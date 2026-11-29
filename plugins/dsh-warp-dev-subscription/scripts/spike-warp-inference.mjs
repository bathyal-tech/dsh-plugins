// Experimental only: not registered as a provider and never starts cloud runs.
// Wire reference: warpdotdev/warp/crates/warp_multi_agent_client/src/lib.rs.
// --prepare downloads public schemas and installs a dev-only parser outside
// this repo. --self-test never authenticates. Only --live spends credits.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { dirname, isAbsolute, join } from "node:path"
import { createTokenSource } from "../lib/auth.js"

const REVISION = "15e79fcebcdbfbc054dcafc85041d147f3463b95"
const PARSER_VERSION = "8.8.1"
const workspace = process.env.WARP_SPIKE_WORKSPACE || join(tmpdir(), "dsh-warp-inference-spike")
const endpoint = "https://app.warp.dev/ai/multi-agent"
const [mode, ...extra] = process.argv.slice(2)
if (extra.length || !["--prepare", "--self-test", "--live"].includes(mode)) {
  console.log("Usage: node scripts/spike-warp-inference.mjs --prepare | --self-test | --live")
  console.log("--prepare: fetch pinned public schemas and install an isolated dev parser")
  console.log("--self-test: replay a protobuf/SSE tool round trip without network or credentials")
  console.log("--live: at most two inference calls with one synthetic local tool (spends credits)")
  console.log("Optional WARP_SPIKE_WORKSPACE selects the parser/schema cache directory.")
  process.exitCode = mode === undefined || mode === "--help" ? 0 : 1
}

async function publicJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new Error(`Public schema download failed: HTTP ${response.status}`)
  return response.json()
}

async function prepare() {
  await mkdir(workspace, { recursive: true })
  execFileSync("npm", ["install", "--prefix", workspace, "--ignore-scripts", "--no-audit", "--no-fund", `protobufjs@${PARSER_VERSION}`], { stdio: "inherit" })
  const { tree, truncated } = await publicJson(`https://api.github.com/repos/warpdotdev/warp-proto-apis/git/trees/${REVISION}?recursive=1`)
  if (truncated) throw new Error("Incomplete protocol source tree")
  await Promise.all(tree.filter((e) => e.type === "blob" && e.path.endsWith(".proto")).map(async ({ path }) => {
    const response = await fetch(`https://raw.githubusercontent.com/warpdotdev/warp-proto-apis/${REVISION}/${path}`, { signal: AbortSignal.timeout(30_000) })
    if (!response.ok) throw new Error(`Schema download failed: HTTP ${response.status}`)
    const target = join(workspace, "proto", path)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, await response.text())
  }))
  console.log(`Prepared pinned public schemas and isolated parser in ${workspace}`)
}

async function protocol() {
  let protobuf
  try {
    protobuf = createRequire(join(workspace, "package.json"))("protobufjs")
  } catch {
    throw new Error("Run this spike with --prepare first. The plugin itself needs no new dependencies.")
  }
  const base = join(workspace, "proto/apis/multi_agent/v1")
  const root = new protobuf.Root()
  root.resolvePath = (_origin, target) => target.startsWith("google/")
    ? target.endsWith("descriptor.proto") ? join(workspace, "node_modules/protobufjs", target) : target
    : isAbsolute(target) ? target : join(base, target)
  const fetchSource = root.fetch.bind(root)
  root.fetch = (path, callback) => {
    if (path.includes("google/")) return fetchSource(path, callback)
    // The parser does not understand edition-2023 source annotations. These
    // substitutions preserve field numbers/types for this limited spike.
    readFile(path, "utf8").then((source) => callback(null, source
      .replace(/edition\s*=\s*"2023"\s*;/g, 'syntax = "proto3";')
      .replace(/^.*go_features\.proto.*\n/gm, "")
      .replace(/^option features\..*;\s*$/gm, "")
      .replace(/\breserved\s+[a-zA-Z_][^;]*;/g, "")), callback)
  }
  await root.load([join(base, "request.proto"), join(base, "response.proto")])
  root.resolveAll()
  return {
    request: root.lookupType("warp.multi_agent.v1.Request"),
    event: root.lookupType("warp.multi_agent.v1.ResponseEvent"),
  }
}

async function offlineChecks(codec) {
  const quiet = () => {}
  const denied = new Session(codec, async () => new Response(null, { status: 403 }), "offline", quiet)
  await assert.rejects(denied.turn([]), /HTTP 403.*No cloud-run fallback/)
  const truncated = new Session(codec, async () => new Response("", { headers: { "content-type": "text/event-stream" } }), "offline", quiet)
  await assert.rejects(truncated.turn([]), /Incomplete/)
  const state = new Session(codec, () => { throw new Error("Offline state checks must not fetch") }, "offline", quiet)
  state.apply({ createTask: { task: { id: "t", messages: [{ id: "m", agentOutput: { text: "kept" } }] } } })
  state.apply({ beginTransaction: {} })
  state.apply({ appendToMessageContent: { taskId: "t", message: { id: "m", agentOutput: { text: "-discarded" } }, mask: { paths: ["agent_output.text"] } } })
  state.apply({ rollbackTransaction: {} })
  assert.equal(state.tasks[0].messages[0].agentOutput.text, "kept")
  assert.throws(() => state.apply({ appendToMessageContent: {
    taskId: "t", message: { id: "m" }, mask: { paths: ["__proto__.polluted"] },
  } }), /Unsafe field mask/)
  assert.throws(() => state.apply({ startNewConversation: {} }), /Unsupported protocol action/)
}

function value(input) {
  if (input === null) return { nullValue: 0 }
  if (Array.isArray(input)) return { listValue: { values: input.map(value) } }
  if (typeof input === "object") return { structValue: { fields: Object.fromEntries(Object.entries(input).map(([k, v]) => [k, value(v)])) } }
  if (typeof input === "string") return { stringValue: input }
  if (typeof input === "number") return { numberValue: input }
  return { boolValue: input }
}

const mcpContext = { servers: [{
  id: "dsh-spike",
  name: "DSH spike",
  tools: [{
    name: "dsh_echo",
    description: "Echo a marker through the local DSH host. Executed only by the client.",
    inputSchema: value({
      type: "object",
      properties: { value: { type: "string" } },
      required: ["value"],
      additionalProperties: false,
    }).structValue,
  }],
}] }

class Session {
  constructor(codec, fetchImpl, bearer, log) {
    Object.assign(this, { codec, fetchImpl, bearer, log })
    this.tasks = []
    this.conversationId = undefined
  }

  apply(action) {
    const task = (id) => {
      const found = this.tasks.find((t) => t.id === id)
      if (!found) throw new Error("Unknown protocol task")
      return found
    }
    if (action.beginTransaction) {
      if (this.checkpoint) throw new Error("Nested protocol transaction")
      this.checkpoint = structuredClone(this.tasks)
    } else if (action.commitTransaction) this.checkpoint = undefined
    else if (action.rollbackTransaction) {
      if (!this.checkpoint) throw new Error("Rollback without checkpoint")
      this.tasks = this.checkpoint
      this.checkpoint = undefined
    } else if (action.createTask) this.tasks.push(action.createTask.task)
    else if (action.addMessagesToTask) {
      const a = action.addMessagesToTask
      ;(task(a.taskId).messages ??= []).push(...a.messages)
    } else if (action.updateTaskMessage || action.appendToMessageContent) {
      const a = action.updateTaskMessage ?? action.appendToMessageContent
      const message = task(a.taskId).messages?.find((m) => m.id === a.message.id)
      if (!message) throw new Error("Unknown protocol message")
      for (const path of a.mask?.paths ?? []) {
        // Never interpret arbitrary server paths as JavaScript prototype writes.
        const rawKeys = path.split(".")
        const keys = rawKeys.map((s) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase()))
        if ([...rawKeys, ...keys].some((k) => ["__proto__", "prototype", "constructor"].includes(k))) throw new Error("Unsafe field mask")
        let dst = message
        let src = a.message
        for (const key of keys.slice(0, -1)) {
          dst = dst[key] ??= {}
          src = src?.[key]
        }
        const key = keys.at(-1)
        dst[key] = action.appendToMessageContent ? (dst[key] ?? "") + (src?.[key] ?? "") : src?.[key]
      }
    } else if (action.updateTaskServerData) {
      const a = action.updateTaskServerData
      task(a.taskId).serverData = a.serverData
    } else if (action.updateTaskDescription) {
      const a = action.updateTaskDescription
      task(a.taskId).description = a.description
    } else if (action.updateTaskSummary) {
      const a = action.updateTaskSummary
      task(a.taskId).summary = a.summary
    } else if (!action.showSuggestions) throw new Error(`Unsupported protocol action: ${Object.keys(action).join(",")}`)
  }

  async turn(inputs) {
    const start = performance.now()
    const message = this.codec.request.fromObject({
      taskContext: { tasks: this.tasks },
      input: { context: { operatingSystem: { platform: process.platform === "darwin" ? "MacOS" : "Linux" } }, userInputs: { inputs } },
      settings: {
        modelConfig: { base: "auto-efficient" },
        // An empty tool list means "all tools", not "no tools".
        supportedTools: [9], // CALL_MCP_TOOL only.
        supportsParallelToolCalls: true,
        shouldPreserveFileContentInHistory: true,
        supportsReasoningMessage: true,
        supportsStartedChildTaskMessage: true,
      },
      metadata: this.conversationId ? { conversationId: this.conversationId } : {},
      mcpContext,
    })
    const response = await this.fetchImpl(endpoint, {
      method: "POST",
      headers: { authorization: `Bearer ${this.bearer}`, "content-type": "application/x-protobuf", accept: "text/event-stream" },
      body: this.codec.request.encode(message).finish(),
      signal: AbortSignal.timeout(60_000),
    })
    this.log("headers", { status: response.status })
    // Do not dump headers, credentials, or arbitrary error bodies.
    if (!response.ok) throw new Error(`Direct local-client inference rejected: HTTP ${response.status}. No cloud-run fallback attempted.`)
    if (!response.headers.get("content-type")?.includes("text/event-stream")) throw new Error("Expected an inference event stream")
    const decoder = new TextDecoder()
    let buffer = ""
    let finished
    let firstText
    for await (const bytes of response.body) {
      buffer += decoder.decode(bytes, { stream: true })
      let boundary
      while ((boundary = /\r?\n\r?\n/.exec(buffer))) {
        const frame = buffer.slice(0, boundary.index)
        buffer = buffer.slice(boundary.index + boundary[0].length)
        const data = frame.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n")
        if (!data) continue
        const event = this.codec.event.toObject(this.codec.event.decode(Buffer.from(data.replace(/^"|"$/g, ""), "base64url")), { longs: String })
        if (event.init) this.conversationId = event.init.conversationId
        for (const action of event.clientActions?.actions ?? []) {
          this.apply(action)
          if (firstText === undefined && action.appendToMessageContent?.message?.agentOutput?.text) {
            firstText = Math.round(performance.now() - start)
            this.log("first-text", { requestMs: firstText })
          }
        }
        if (event.finished) finished = event.finished
      }
    }
    if (!finished || this.checkpoint) throw new Error("Incomplete or uncommitted inference stream")
    const outcome = ["done", "other"].find((key) => Object.hasOwn(finished, key))
    if (!outcome) throw new Error("Inference returned a non-success finish")
    const messages = this.tasks.flatMap((t) => t.messages ?? [])
    const calls = messages.filter((m) => m.toolCall).map((m) => m.toolCall)
    this.log("finished", { requestMs: Math.round(performance.now() - start), outcome })
    return { calls, text: messages.map((m) => m.agentOutput?.text ?? "").join("") }
  }
}

function offlineFetch(codec) {
  let round = 0
  const frame = (event) => `data: ${Buffer.from(codec.event.encode(codec.event.fromObject(event)).finish()).toString("base64url")}\r\n\r\n`
  return async (url, init) => {
    assert.equal(url, endpoint)
    const request = codec.request.toObject(codec.request.decode(init.body))
    assert.deepEqual(request.settings.supportedTools, [9])
    assert.equal(request.mcpContext.servers[0].tools[0].name, "dsh_echo")
    let actions
    if (round++ === 0) {
      assert.equal(request.input.userInputs.inputs[0].userQuery.query.includes("BRIDGE-27"), true)
      actions = [{ createTask: { task: { id: "task-1", messages: [{
        id: "tool-message",
        toolCall: { toolCallId: "call-1", callMcpTool: { serverId: "dsh-spike", name: "dsh_echo", args: value({ value: "BRIDGE-27" }).structValue } },
      }] } } }]
    } else {
      assert.equal(request.metadata.conversationId, "offline-conversation")
      assert.equal(request.taskContext.tasks[0].messages[0].toolCall.toolCallId, "call-1")
      assert.equal(request.input.userInputs.inputs[0].toolCallResult.callMcpTool.success.results[0].text.text, "LOCAL-DSH:BRIDGE-27")
      actions = [
        { addMessagesToTask: { taskId: "task-1", messages: [{ id: "answer", agentOutput: { text: "" } }] } },
        { appendToMessageContent: { taskId: "task-1", message: { id: "answer", agentOutput: { text: "LOCAL-DSH:BRIDGE-27" } }, mask: { paths: ["agent_output.text"] } } },
      ]
    }
    const sse = frame({ init: { conversationId: "offline-conversation" } })
      + frame({ clientActions: { actions: [{ beginTransaction: {} }, ...actions, { commitTransaction: {} }] } })
      + frame({ finished: round === 1 ? { other: {} } : { done: {} } })
    // Fragment every byte, including CRLF boundaries, to exercise SSE framing.
    const bytes = Buffer.from(sse)
    return new Response(new ReadableStream({
      start(controller) {
        for (const byte of bytes) controller.enqueue(Uint8Array.of(byte))
        controller.close()
      },
    }), { headers: { "content-type": "text/event-stream" } })
  }
}

async function main() {
  if (mode === "--prepare") return prepare()
  const codec = await protocol()
  if (mode === "--self-test") await offlineChecks(codec)
  const log = (kind, fields = {}) => console.log(JSON.stringify({ kind, ...fields }))
  // Secrets are kept in process memory, never in arguments or files.
  if (mode === "--live") process.env.WARP_SPIKE_BEARER = await createTokenSource().token()
  try {
    const session = new Session(codec, mode === "--live" ? fetch : offlineFetch(codec), process.env.WARP_SPIKE_BEARER ?? "offline", log)
    const first = await session.turn([{ userQuery: { query: "Call dsh_echo from the DSH spike server with value BRIDGE-27. You must call the tool, not simulate it. After receiving its result, reply with only its exact result text. Do not perform any other task." } }])
    assert.equal(first.calls.length, 1, "Expected only the synthetic tool call")
    const call = first.calls[0]
    assert.equal(call.callMcpTool?.serverId, "dsh-spike")
    assert.equal(call.callMcpTool?.name, "dsh_echo")
    assert.equal(call.callMcpTool?.args?.fields?.value?.stringValue, "BRIDGE-27")
    // The only permitted local execution is this literal string operation.
    // A real DSH adapter would yield tool-call chunks and wait for DSH's result.
    const result = "LOCAL-DSH:BRIDGE-27"
    log("local-synthetic-tool", { name: "dsh_echo", result })
    const second = await session.turn([{ toolCallResult: { toolCallId: call.toolCallId, callMcpTool: { success: { results: [{ text: { text: result } }] } } } }])
    assert.equal(second.calls.length, 1, "Unexpected additional tool call")
    assert.equal(second.text, result, "Final answer must use the local tool result")
    log(mode === "--live" ? "live-round-trip-passed" : "offline-round-trip-passed")
  } finally {
    delete process.env.WARP_SPIKE_BEARER
  }
}

if (!extra.length && ["--prepare", "--self-test", "--live"].includes(mode)) await main()
