// Oz REST client: request shapes, transcript flattening, polling.
// Run: node test/oz-client.mjs
import assert from "node:assert/strict"
import {
  OzError,
  assistantText,
  conversationMessages,
  createRun,
  failureText,
  getConversation,
  getRun,
  waitForRun,
} from "../lib/warp/oz.js"

// createRun sends the documented body and returns the id.
let seen
const created = await createRun({
  token: "t",
  prompt: "hello",
  modelId: "auto-genius",
  title: "T",
  fetch: async (url, init) => {
    seen = { url, init }
    return { ok: true, status: 200, json: async () => ({ run_id: "r1", task_id: "r1", state: "QUEUED" }) }
  },
})
assert.equal(created.runId, "r1")
assert.equal(created.state, "QUEUED")
assert.equal(seen.url, "https://app.warp.dev/api/v1/agent/run")
assert.equal(seen.init.method, "POST")
assert.equal(seen.init.headers.authorization, "Bearer t")
const body = JSON.parse(seen.init.body)
assert.equal(body.prompt, "hello")
assert.equal(body.config.model_id, "auto-genius")
assert.equal(body.title, "T")

// `auto` is not forwarded as a model override by the adapter, but the client
// itself always sends what it is given.
// A missing run id is a hard error, not a silent empty run.
await assert.rejects(
  createRun({ token: "t", prompt: "x", fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }) }),
  /no run id/,
)
// HTTP errors surface the server's wording and status.
await assert.rejects(
  createRun({ token: "t", prompt: "x", fetch: async () => ({ ok: false, status: 402, json: async () => ({ error: { message: "Insufficient credits" } }) }) }),
  (error) => error instanceof OzError && error.status === 402 && /Insufficient credits/.test(error.message),
)
await assert.rejects(createRun({ prompt: "x" }), /not signed in/)

// getRun / getConversation hit the documented paths.
await getRun({ token: "t", runId: "a b", fetch: async (url) => { assert.equal(url, "https://app.warp.dev/api/v1/agent/runs/a%20b"); return { ok: true, json: async () => ({}) } } })
await getConversation({ token: "t", runId: "r1", fetch: async (url) => { assert.equal(url, "https://app.warp.dev/api/v1/agent/runs/r1/conversation"); return { ok: true, json: async () => ({}) } } })

// Nested steps flatten depth-first, in order.
const conversation = {
  conversation_id: "c1",
  steps: [{
    id: "s1",
    messages: [
      { role: "system", content: [{ type: "event", event: "invoke_skill" }] },
      { role: "assistant", content: [{ type: "text", text: "First answer." }] },
    ],
    steps: [{
      id: "s2",
      messages: [{ role: "assistant", content: [{ type: "text", text: "Nested." }, { type: "action", name: "read_file" }] }],
      steps: [],
    }],
  }, {
    id: "s3",
    messages: [{ role: "user", content: [{ type: "text", text: "q" }] }],
    steps: [],
  }],
}
assert.equal(conversationMessages(conversation).length, 4)
assert.equal(conversationMessages(conversation)[2].content[0].text, "Nested.")
assert.equal(assistantText(conversation), "First answer.Nested.")
assert.equal(assistantText({ steps: [] }), "")
assert.equal(conversationMessages(null).length, 0)

assert.equal(failureText({ state: "FAILED", status_message: { message: "boom" } }), "boom")
assert.equal(failureText({ state: "FAILED", status: { message: "nested" } }), "nested")
assert.equal(failureText({ state: "ERROR" }), "Warp run ended in state ERROR.")

// waitForRun polls until terminal and reports transitions.
const states = ["QUEUED", "PENDING", "INPROGRESS", "SUCCEEDED"]
const observed = []
let call = 0
const run = await waitForRun({
  token: "t",
  runId: "r1",
  pollMs: 0,
  sleep: async () => {},
  onState: (state) => observed.push(state),
  client: { fetch: async () => ({ ok: true, json: async () => ({ state: states[Math.min(call++, states.length - 1)] }) }) },
})
assert.equal(run.state, "SUCCEEDED")
assert.deepEqual(observed, ["QUEUED", "PENDING", "INPROGRESS", "SUCCEEDED"])

// A terminal failure still returns (the caller decides what it means).
const failed = await waitForRun({
  token: "t", runId: "r1", pollMs: 0, sleep: async () => {},
  client: { fetch: async () => ({ ok: true, json: async () => ({ state: "FAILED", status_message: { message: "nope" } }) }) },
})
assert.equal(failed.state, "FAILED")

let blockedPolls = 0
const blocked = await waitForRun({
  token: "t", runId: "r1", pollMs: 0,
  sleep: async () => { throw new Error("must not poll a blocked run again") },
  client: { fetch: async () => {
    blockedPolls++
    return { ok: true, json: async () => ({ state: "BLOCKED" }) }
  } },
})
assert.equal(blocked.state, "BLOCKED")
assert.equal(blockedPolls, 1)

// Timeout and abort are distinct failures.
await assert.rejects(
  waitForRun({ token: "t", runId: "r1", pollMs: 0, timeoutMs: -1, sleep: async () => {}, client: { fetch: async () => ({ ok: true, json: async () => ({ state: "INPROGRESS" }) }) } }),
  (error) => error instanceof OzError && error.status === 504,
)
const abort = new AbortController()
abort.abort()
await assert.rejects(
  waitForRun({ token: "t", runId: "r1", signal: abort.signal, client: { fetch: async () => ({ ok: true, json: async () => ({ state: "INPROGRESS" }) }) } }),
  (error) => error instanceof OzError && error.status === 499,
)

console.log("oz-client ok")
