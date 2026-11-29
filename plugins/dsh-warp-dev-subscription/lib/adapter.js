/**
 * The `warp-oz` provider adapter.
 *
 * The harness adapter contract is structural — `registerAdapter()` validates by
 * calling the methods — so this class does not import a version-pinned base
 * class and can mount on any kernel line that supplies the same surface.
 *
 * Transport reality: Warp exposes no chat-completion stream, so one DSH model
 * call becomes one Oz agent run. The prompt is rendered from the DSH message
 * list (system prompt + conversation), the run is polled to completion, and the
 * final assistant text is replayed as the ordinary block protocol. There are no
 * tool calls: Warp's agent owns its own tool loop server-side.
 */
import { assistantText, createRun, failureText, getConversation, waitForRun } from "./warp/oz.js"

export const ROUTE = "warp-oz"

/** Models advertised for the route, matching Oz's own model ids. */
export const MODELS = [
  { id: "auto", name: "Warp Auto", description: "Oz picks the model for the task.", contextWindow: 200_000 },
  { id: "auto-efficient", name: "Warp Auto (cost-efficient)", description: "Cheapest capable Oz route.", contextWindow: 200_000 },
  { id: "auto-genius", name: "Warp Auto (genius)", description: "Strongest Oz route.", contextWindow: 200_000 },
]

const DEFAULT_CONTEXT_WINDOW = 200_000
const DEFAULT_MAX_TOKENS = 32_000

/** Flatten one content block to prompt text. */
function blockText(block) {
  if (!block || typeof block !== "object") return ""
  if (block.type === "text") return typeof block.text === "string" ? block.text : ""
  if (block.type === "reasoning") return ""
  if (block.type === "tool-call") return `[tool call ${block.name ?? ""}] ${block.arguments ?? ""}`.trim()
  if (block.type === "image") return "[image omitted]"
  if (block.type === "file") return `[file omitted: ${block.name ?? block.path ?? "attachment"}]`
  return ""
}

/** One DSH message as a labelled prompt section. */
function messageText(message) {
  const body = (Array.isArray(message?.content) ? message.content : [])
    .map(blockText)
    .filter(Boolean)
    .join("\n")
  if (!body) return ""
  const role = { system: "System", developer: "Developer", user: "User", assistant: "Assistant", tool: "Tool" }[message?.role] ?? "Tool"
  return `${role}:\n${body}`
}

/**
 * Render the harness message list into one Oz prompt.
 *
 * Oz accepts a single prompt string; system instructions are folded in front
 * because the API has no separate system channel (`config.base_prompt` rewrites
 * the agent's own base prompt, which is a different thing).
 */
export function renderPrompt({ system, messages } = {}) {
  const sections = []
  if (typeof system === "string" && system.trim()) sections.push(system.trim())
  for (const message of Array.isArray(messages) ? messages : []) {
    const text = messageText(message)
    if (text) sections.push(text)
  }
  return sections.join("\n\n").trim()
}

/** Rough token estimate: ~4 characters per token. */
export function estimateTokens(text) {
  return Math.ceil(String(text ?? "").length / 4)
}

export class WarpOzAdapter {
  /**
   * @param {object} options
   * @param {() => Promise<string>} options.resolveToken - Bearer token source.
   * @param {string} [options.name] - display name for the provider route.
   * @param {string} [options.basePrompt] - Oz agent base prompt override.
   * @param {number} [options.pollMs]
   * @param {number} [options.timeoutMs]
   * @param {object} [options.client] - fetch overrides for tests.
   * @param {(event: object) => void} [options.onProgress]
   */
  constructor({
    resolveToken,
    name = "Warp",
    basePrompt,
    pollMs = 1_500,
    timeoutMs = 20 * 60_000,
    client,
    onProgress = () => {},
  } = {}) {
    this.resolveToken = resolveToken
    this.name = name
    this.basePrompt = basePrompt
    this.pollMs = pollMs
    this.timeoutMs = timeoutMs
    this.client = client
    this.onProgress = onProgress
  }

  providerInfo(provider) {
    return { id: provider, name: this.name }
  }

  providerRetryPolicy() {
    return undefined
  }

  // Structural adapters do not inherit these defaults from DSH's LlmAdapter.
  // Compaction asks for pricing even when a conversation contains only text.
  imageRequestPricing() {
    return undefined
  }

  imageRequestTarget(_provider, _model, image) {
    return { width: image.width, height: image.height, maxBytes: image.bytes }
  }

  async listModels() {
    return MODELS.map((model) => ({ provider: ROUTE, ...model }))
  }

  async resolveModel(provider, model) {
    const known = MODELS.find((entry) => entry.id === model)
    return {
      provider,
      id: model,
      name: known?.name ?? model,
      description: known?.description,
      context: { contextWindow: known?.contextWindow ?? DEFAULT_CONTEXT_WINDOW },
      defaultMaxTokens: DEFAULT_MAX_TOKENS,
      inputModalities: ["text"],
    }
  }

  async prepareCall(provider, model) {
    return {
      model: await this.resolveModel(provider, model),
      stream: (options) => this.stream({ ...options, provider, model }),
    }
  }

  /**
   * Run one Oz agent run and replay its answer as harness stream chunks.
   * Yields `block-start` / `text-delta` / `block-end` / `usage` / `finish`.
   */
  async *stream(options = {}) {
    const { messages, system, model, signal } = options
    const prompt = renderPrompt({ system, messages })
    const startedAt = Date.now()
    const progress = (event) => this.onProgress({ ...event, elapsedMs: Date.now() - startedAt })

    if (!prompt) {
      yield { type: "block-start", index: 0, blockType: "text" }
      yield { type: "block-end", index: 0, block: { type: "text", text: "" } }
      yield { type: "finish", reason: { kind: "stop" } }
      return
    }

    let token
    try {
      progress({ kind: "auth" })
      token = await this.resolveToken()
    } catch (error) {
      yield { type: "finish", reason: { kind: "error", failure: { message: String(error?.message ?? error), code: String(error?.code ?? "OZ_AUTH") } } }
      return
    }

    let runId
    try {
      progress({ kind: "creating", model: model ?? "auto", promptChars: prompt.length })
      const created = await createRun({
        token,
        prompt,
        modelId: model && model !== "auto" ? model : undefined,
        title: prompt.split("\n")[0].slice(0, 80),
        basePrompt: this.basePrompt,
        client: this.client,
        signal,
      })
      runId = created.runId
      progress({ kind: "started", runId, state: created.state, atCapacity: created.atCapacity })
    } catch (error) {
      yield { type: "finish", reason: { kind: "error", failure: { message: String(error?.message ?? error), code: String(error?.code ?? error?.status ?? "OZ_RUN_CREATE") } } }
      return
    }

    let run
    try {
      run = await waitForRun({
        token,
        runId,
        pollMs: this.pollMs,
        timeoutMs: this.timeoutMs,
        signal,
        client: this.client,
        onState: (state) => progress({ kind: "state", runId, state }),
      })
    } catch (error) {
      yield { type: "finish", reason: { kind: "error", failure: { message: String(error?.message ?? error), code: String(error?.code ?? error?.status ?? "OZ_RUN_WAIT") } } }
      return
    }

    if (run?.state === "CANCELLED") {
      yield { type: "finish", reason: { kind: "aborted", failure: { message: failureText(run), code: "OZ_CANCELLED" } } }
      return
    }
    if (run?.state !== "SUCCEEDED") {
      yield { type: "finish", reason: { kind: "error", failure: { message: failureText(run), code: `OZ_${run?.state ?? "UNKNOWN"}` } } }
      return
    }

    let text = ""
    try {
      progress({ kind: "transcript", runId })
      const conversation = await getConversation({ token, runId, client: this.client, signal })
      text = assistantText(conversation)
    } catch (error) {
      yield { type: "finish", reason: { kind: "error", failure: { message: String(error?.message ?? error), code: "OZ_TRANSCRIPT" } } }
      return
    }

    yield { type: "block-start", index: 0, blockType: "text" }
    if (text) {
      progress({ kind: "first-text", runId })
      yield { type: "text-delta", index: 0, text }
    }
    yield { type: "block-end", index: 0, block: { type: "text", text } }

    const inputTokens = estimateTokens(prompt)
    const outputTokens = estimateTokens(text)
    yield { type: "usage", usage: { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens } }
    progress({ kind: "completed", runId })
    yield { type: "finish", reason: { kind: "stop" } }
  }
}
