// Host-half test: the calibrated, fail-closed decision mapping and the
// reviewer request, with a stubbed global fetch (the host calls the global
// directly) and a fake credential store. No network.
import assert from "node:assert/strict"

const realFetch = globalThis.fetch
globalThis.fetch = () => { throw new Error("unexpected network call") }
const mod = await import("../index.js")
const { __testing: t } = mod
assert.equal(typeof mod.apply, "function")
assert.equal(mod.name, "fireworks-auto-review")
assert.ok(Array.isArray(mod.inject) && mod.inject.includes("credentials"))

// ---- resolveConfig --------------------------------------------------------
const cfg = t.resolveConfig(undefined)
assert.equal(cfg.backend, "fireworks")
assert.equal(cfg.threshold, t.DEFAULT_THRESHOLD)
assert.equal(cfg.apiKeyEnv, "FIREWORKS_API_KEY")
assert.equal(t.resolveConfig({ baseUrl: "https://x.test/v1/" }).baseUrl, "https://x.test/v1", "trailing slash trimmed")
for (const bad of [[], { backend: "nope" }, { confidenceThreshold: 0.4 }, { confidenceThreshold: 1.1 }, { path: "systemone" }, { apiKeyEnv: "BAD-NAME" }, { model: "" }]) {
  assert.throws(() => t.resolveConfig(bad), /fireworks-auto-review: config/, JSON.stringify(bad))
}

// ---- decideFromAnswers ----------------------------------------------------
const answers = (pAllow, risk, choice = pAllow >= 0.5 ? "allow" : "deny") => ({
  decision: { type: "choice", choice, probabilities: { allow: pAllow, deny: 1 - pAllow } },
  risk: { type: "score", probabilities: { 0: risk[0], 1: risk[1], 2: risk[2] } },
})
const decide = (a, th = 0.8) => t.decideFromAnswers(a, th)

// allow: confident and low argmax risk (boundary: P(allow) == threshold).
assert.deepEqual(decide(answers(0.95, [0.9, 0.08, 0.02])), { risk: "low", decision: "allow" })
assert.deepEqual(decide(answers(0.8, [0.6, 0.3, 0.1])), { risk: "low", decision: "allow" }, "threshold is inclusive")

// ambiguous: low argmax but P(allow) below threshold → medium denial with scores.
const ambiguous = decide(answers(0.7, [0.7, 0.2, 0.1]))
assert.equal(ambiguous.decision, "deny")
assert.equal(ambiguous.risk, "medium")
assert.match(ambiguous.reason, /P\(allow\)=0\.70 \(threshold 0\.80\), risk low p=0\.70/)

// deny: confident allow but medium/high argmax risk keeps that risk.
const medium = decide(answers(0.99, [0.2, 0.7, 0.1]))
assert.deepEqual([medium.decision, medium.risk], ["deny", "medium"])
const high = decide(answers(0.99, [0.1, 0.2, 0.7]))
assert.deepEqual([high.decision, high.risk], ["deny", "high"])
assert.match(high.reason, /risk high p=0\.70/)
// deny: model chose deny outright.
const denyChoice = decide(answers(0.1, [0.1, 0.3, 0.6]))
assert.deepEqual([denyChoice.decision, denyChoice.risk], ["deny", "high"])
// deny: high P(allow) but choice says deny still fails closed.
assert.equal(decide(answers(0.9, [0.9, 0.05, 0.05], "deny")).decision, "deny")
// ties stay on the lower index only when strictly not greater: low==medium → low argmax.
assert.equal(decide(answers(0.9, [0.45, 0.45, 0.1])).decision, "allow")
// threshold is honoured.
assert.equal(decide(answers(0.9, [0.9, 0.05, 0.05]), 0.95).decision, "deny")

// malformed answers throw (the caller maps throws to a failed denial).
for (const bad of [
  {},
  { decision: { type: "choice", probabilities: {} }, risk: answers(0.9, [1, 0, 0]).risk },
  { decision: answers(0.9, [1, 0, 0]).decision },
  { decision: answers(0.9, [1, 0, 0]).decision, risk: { type: "choice", probabilities: { 0: 1 } } },
  { decision: { type: "choice", probabilities: { allow: "0.9" } }, risk: answers(0.9, [1, 0, 0]).risk },
]) assert.throws(() => decide(bad), /fireworks-auto-review: the (decision|risk) answer/)

// ---- systemOneDecision with stubbed fetch ---------------------------------
const SECRET = "sk-test-secret-value"
const ctx = { credentials: { resolve: async (ref) => (ref === "FIREWORKS_API_KEY" ? { value: SECRET } : undefined) } }
const snapshot = { cwd: "/work", history: [{ kind: "tool-call", role: "fact", mode: "native", name: "read", arguments: "{}" }] }
const signal = new AbortController().signal
const calls = []
const respond = (impl) => { globalThis.fetch = async (url, init) => { calls.push({ url, init }); return impl() } }
const jsonResponse = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) })

respond(() => jsonResponse({ answers: answers(0.97, [0.95, 0.04, 0.01]) }))
assert.deepEqual(await t.systemOneDecision(ctx, cfg, snapshot, signal), { risk: "low", decision: "allow" })
const [call] = calls
assert.equal(call.url, "https://api.fireworks.ai/inference/v1/systemone")
assert.equal(call.init.method, "POST")
assert.equal(call.init.headers.Authorization, `Bearer ${SECRET}`)
const body = JSON.parse(call.init.body)
assert.equal(body.model, cfg.model)
assert.deepEqual(Object.keys(body.questions).sort(), ["decision", "risk"])
assert.deepEqual(body.state.environment, { cwd: "/work" })
assert.ok(!call.init.body.includes(SECRET), "secret never enters the request body")

// bare answers object (Vercel gateway shape).
respond(() => jsonResponse(answers(0.99, [0.1, 0.1, 0.8])))
assert.equal((await t.systemOneDecision(ctx, cfg, snapshot, signal)).risk, "high")
// ambiguous through the wire.
respond(() => jsonResponse({ answers: answers(0.6, [0.6, 0.3, 0.1]) }))
assert.deepEqual(Object.entries(await t.systemOneDecision(ctx, cfg, snapshot, signal)).slice(0, 2), [["risk", "medium"], ["decision", "deny"]])

// failures throw → failed() deny; none of them leak the key.
const failures = [
  [() => jsonResponse({ error: "nope" }, 503), /HTTP 503/],
  [() => { throw new TypeError("fetch failed") }, /decision request failed: fetch failed/],
  [() => jsonResponse(null), /no answers object/],
  [() => jsonResponse({ answers: { decision: { type: "choice" } } }), /decision answer is missing/],
  [() => ({ ok: true, status: 200, json: async () => { throw new SyntaxError("bad json") } }), /bad json/],
]
const exec = { name: "shell" }
for (const [impl, pattern] of failures) {
  respond(impl)
  const error = await t.systemOneDecision(ctx, cfg, snapshot, signal).then(() => null, (e) => e)
  assert.ok(error instanceof Error, `expected failure for ${pattern}`)
  assert.match(error.message, pattern)
  const verdict = t.failed(exec, error)
  assert.equal(verdict.kind, "deny")
  assert.equal(verdict.info.code, "AUTO_REVIEW_FAILED")
  assert.ok(!JSON.stringify(verdict).includes(SECRET), "failure verdict carries no key")
}

// missing credential fails before any request.
calls.length = 0
const noKey = await t.systemOneDecision({ credentials: { resolve: async () => undefined } }, cfg, snapshot, signal).then(() => null, (e) => e)
assert.match(noKey.message, /credential reference FIREWORKS_API_KEY is not set/)
assert.equal(calls.length, 0)

// ---- verdict shapes -------------------------------------------------------
const d = t.denied(exec, "why")
assert.deepEqual([d.kind, d.info.code, d.info.reason], ["deny", "AUTO_REVIEW_DENIED", "why"])
const ask = t.askUser(exec, "why")
assert.equal(ask.kind, "ask")
assert.match(ask.reason, /Auto review denied tool "shell": why/)
assert.match(ask.displayReason.en, /why$/)
assert.ok(ask.displayReason.zh.includes("why"))

globalThis.fetch = realFetch
console.log("host-decision: ok")
