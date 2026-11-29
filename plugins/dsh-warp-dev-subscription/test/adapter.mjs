// The warp-oz adapter: prompt rendering and the stream it replays.
// Run: node test/adapter.mjs
import assert from "node:assert/strict"
import { MODELS, ROUTE, WarpOzAdapter, estimateTokens, renderPrompt } from "../lib/adapter.js"

// ── prompt rendering ────────────────────────────────────────────────────────
const system = "You are DSH."
const messages = [
  { role: "user", content: [{ type: "text", text: "Hello there." }] },
  { role: "assistant", content: [{ type: "text", text: "Hi." }, { type: "reasoning", text: "secret thought" }] },
  { role: "user", content: [{ type: "text", text: "Again." }, { type: "image", ref: "img" }] },
]
const prompt = renderPrompt({ system, messages })
assert.equal(prompt, "You are DSH.\n\nUser:\nHello there.\n\nAssistant:\nHi.\n\nUser:\nAgain.\n[image omitted]")
// Reasoning never leaks into the forwarded prompt.
assert.ok(!prompt.includes("secret thought"))
assert.equal(renderPrompt({ messages: [] }), "")
assert.equal(renderPrompt({}), "")
assert.equal(renderPrompt({ messages: [{ role: "user", content: [] }] }), "")
assert.equal(renderPrompt({ messages: [{ role: "user", content: [{ type: "file", name: "a.pdf" }] }] }), "User:\n[file omitted: a.pdf]")
assert.equal(renderPrompt({ messages: [{ role: "tool", content: [{ type: "tool-call", name: "bash", arguments: "{}" }] }] }), "Tool:\n[tool call bash] {}")
// The agent loop supplies the system prompt in messages, not options.system.
const loopMessages = [
  { role: "system", content: [{ type: "text", text: "Follow the system instructions." }] },
  { role: "developer", content: [{ type: "text", text: "Updated instructions." }] },
  ...messages.slice(0, 2),
  { role: "user", content: [{ type: "text", text: "What did I say?" }] },
]
assert.equal(renderPrompt({ messages: loopMessages }), "System:\nFollow the system instructions.\n\nDeveloper:\nUpdated instructions.\n\nUser:\nHello there.\n\nAssistant:\nHi.\n\nUser:\nWhat did I say?")

assert.equal(estimateTokens("abcd"), 1)
assert.equal(estimateTokens(""), 0)

// ── adapter surface ─────────────────────────────────────────────────────────
const adapter = new WarpOzAdapter({ resolveToken: async () => "tok" })
assert.equal(adapter.providerInfo(ROUTE).name, "Warp")
assert.equal(adapter.imageRequestPricing(ROUTE, "auto"), undefined)
assert.deepEqual(adapter.imageRequestTarget(ROUTE, "auto", { width: 640, height: 480, bytes: 1000 }), {
  width: 640, height: 480, maxBytes: 1000,
})
const models = await adapter.listModels()
assert.deepEqual(models.map((m) => m.id), MODELS.map((m) => m.id))
assert.equal(models[0].provider, ROUTE)
const resolved = await adapter.resolveModel(ROUTE, "auto-genius")
assert.equal(resolved.context.contextWindow, 200_000)
assert.equal(resolved.defaultMaxTokens, 32_000)
const unknownModel = await adapter.resolveModel(ROUTE, "something-new")
assert.equal(unknownModel.id, "something-new")

// ── stream: success ─────────────────────────────────────────────────────────
function stubFetch({ state = "SUCCEEDED", conversation, onRun } = {}) {
  const calls = []
  const fetch = async (url, init = {}) => {
    calls.push({ url, init })
    if (url.endsWith("/agent/run")) {
      onRun?.(JSON.parse(init.body))
      return { ok: true, status: 200, json: async () => ({ run_id: "run-1", state: "QUEUED" }) }
    }
    if (url.endsWith("/conversation")) {
      return { ok: true, status: 200, json: async () => conversation ?? { steps: [] } }
    }
    if (url.includes("/agent/runs/run-1")) {
      return { ok: true, status: 200, json: async () => ({ run_id: "run-1", state }) }
    }
    throw new Error(`unexpected url ${url}`)
  }
  return { fetch, calls }
}

let sentBody
const { fetch } = stubFetch({
  onRun: (body) => { sentBody = body },
  conversation: {
    conversation_id: "c1",
    steps: [{
      id: "s1",
      messages: [
        { role: "system", content: [{ type: "event", event: "invoke_skill" }] },
        { role: "assistant", content: [{ type: "text", text: "The answer is 42." }] },
      ],
      steps: [],
    }],
  },
})
const progress = []
const okAdapter = new WarpOzAdapter({
  resolveToken: async () => "tok",
  client: { fetch },
  pollMs: 0,
  timeoutMs: 5_000,
  onProgress: (event) => progress.push(event),
})

const chunks = []
for await (const chunk of okAdapter.stream({ provider: ROUTE, model: "auto", system: "sys", messages: [{ role: "user", content: [{ type: "text", text: "q" }] }] })) {
  chunks.push(chunk)
}
assert.deepEqual(chunks.map((c) => c.type), ["block-start", "text-delta", "block-end", "usage", "finish"])
assert.equal(chunks[0].blockType, "text")
assert.equal(chunks[1].text, "The answer is 42.")
assert.deepEqual(chunks[2].block, { type: "text", text: "The answer is 42." })
assert.equal(chunks[3].usage.totalTokens, chunks[3].usage.inputTokens + chunks[3].usage.outputTokens)
assert.deepEqual(chunks[4].reason, { kind: "stop" })
assert.equal(sentBody.prompt, "sys\n\nUser:\nq")
// `auto` is the default and is not forwarded as a model override.
assert.equal(sentBody.config.model_id, undefined)
assert.deepEqual(progress.map((event) => event.kind), ["auth", "creating", "started", "state", "transcript", "first-text", "completed"])
assert.ok(progress.every((event) => Number.isFinite(event.elapsedMs) && event.elapsedMs >= 0))
assert.ok(progress.every((event, i) => i === 0 || event.elapsedMs >= progress[i - 1].elapsedMs))
assert.equal(progress.find((event) => event.kind === "creating").promptChars, sentBody.prompt.length)
assert.ok(!JSON.stringify(progress).includes("The answer is 42."))
assert.ok(!JSON.stringify(progress).includes('"tok"'))
assert.ok(!JSON.stringify(progress).includes("sys\\n"))

// Follow-up requests retain all prior text and the current system role.
const followupChunks = []
for await (const chunk of okAdapter.stream({ provider: ROUTE, model: "auto", messages: loopMessages })) followupChunks.push(chunk)
assert.equal(sentBody.prompt, renderPrompt({ messages: loopMessages }))
assert.equal(followupChunks.at(-1).reason.kind, "stop")

// ── stream: a model override is forwarded ───────────────────────────────────
let overrideBody
const override = new WarpOzAdapter({
  resolveToken: async () => "tok",
  client: { fetch: stubFetch({ onRun: (body) => { overrideBody = body } }).fetch },
  pollMs: 0,
})
for await (const _ of override.stream({ provider: ROUTE, model: "auto-genius", messages: [{ role: "user", content: [{ type: "text", text: "q" }] }] })) { /* drain */ }
assert.equal(overrideBody.config.model_id, "auto-genius")

// ── stream: failures ────────────────────────────────────────────────────────
const failure = new WarpOzAdapter({
  resolveToken: async () => "tok",
  client: { fetch: stubFetch({ state: "FAILED" }).fetch },
  pollMs: 0,
})
const failureChunks = []
for await (const chunk of failure.stream({ provider: ROUTE, model: "auto", messages: [{ role: "user", content: [{ type: "text", text: "q" }] }] })) failureChunks.push(chunk)
assert.equal(failureChunks.length, 1)
assert.equal(failureChunks[0].type, "finish")
assert.equal(failureChunks[0].reason.kind, "error")
assert.equal(failureChunks[0].reason.failure.code, "OZ_FAILED")

const cancelled = new WarpOzAdapter({
  resolveToken: async () => "tok",
  client: { fetch: stubFetch({ state: "CANCELLED" }).fetch },
  pollMs: 0,
})
const cancelledChunks = []
for await (const chunk of cancelled.stream({ provider: ROUTE, model: "auto", messages: [{ role: "user", content: [{ type: "text", text: "q" }] }] })) cancelledChunks.push(chunk)
assert.equal(cancelledChunks[0].reason.kind, "aborted")

// BLOCKED must fail promptly instead of polling for the full 20-minute budget.
const blocked = new WarpOzAdapter({
  resolveToken: async () => "tok",
  client: { fetch: stubFetch({ state: "BLOCKED" }).fetch },
  pollMs: 0,
})
const blockedChunks = []
for await (const chunk of blocked.stream({ model: "auto", messages })) blockedChunks.push(chunk)
assert.equal(blockedChunks[0].reason.failure.code, "OZ_BLOCKED")

// A transport failure while creating the run is reported, not thrown.
const broken = new WarpOzAdapter({
  resolveToken: async () => "tok",
  client: { fetch: async () => ({ ok: false, status: 402, json: async () => ({ error: { message: "Insufficient credits" } }) }) },
})
const brokenChunks = []
for await (const chunk of broken.stream({ provider: ROUTE, model: "auto", messages: [{ role: "user", content: [{ type: "text", text: "q" }] }] })) brokenChunks.push(chunk)
assert.equal(brokenChunks[0].reason.failure.code, "402")
assert.match(brokenChunks[0].reason.failure.message, /Insufficient credits/)

// A credential failure is likewise a finish, never an exception into the loop.
const unauthenticated = new WarpOzAdapter({ resolveToken: async () => { throw new Error("No Warp credentials") } })
const unauthenticatedChunks = []
for await (const chunk of unauthenticated.stream({ provider: ROUTE, model: "auto", messages: [{ role: "user", content: [{ type: "text", text: "q" }] }] })) unauthenticatedChunks.push(chunk)
assert.equal(unauthenticatedChunks[0].type, "finish")
assert.match(unauthenticatedChunks[0].reason.failure.message, /No Warp credentials/)

// An empty prompt short-circuits without calling Warp at all.
let touched = false
const emptyPrompt = new WarpOzAdapter({
  resolveToken: async () => "tok",
  client: { fetch: async () => { touched = true; throw new Error("should not fetch") } },
})
const emptyChunks = []
for await (const chunk of emptyPrompt.stream({ provider: ROUTE, model: "auto", messages: [] })) emptyChunks.push(chunk)
assert.equal(touched, false)
assert.deepEqual(emptyChunks.map((c) => c.type), ["block-start", "block-end", "finish"])

// prepareCall wires the exact model through to its stream.
const prepared = await okAdapter.prepareCall(ROUTE, "auto")
assert.equal(prepared.model.id, "auto")
const preparedChunks = []
for await (const chunk of prepared.stream({ provider: ROUTE, model: "auto", system: "s", messages: [{ role: "user", content: [{ type: "text", text: "q" }] }] })) preparedChunks.push(chunk)
assert.equal(preparedChunks.at(-1).reason.kind, "stop")

console.log("adapter ok")
