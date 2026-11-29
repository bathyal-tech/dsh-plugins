/**
 * Warp Agent (Oz) REST client.
 *
 * Warp does not expose an OpenAI-compatible chat endpoint; the only
 * subscription-backed way to obtain a model answer outside the Warp app is an
 * agent run through the public Oz Agent API:
 *
 *   POST /api/v1/agent/run                    create a run
 *   GET  /api/v1/agent/runs/{runId}           run state
 *   GET  /api/v1/agent/runs/{runId}/conversation   normalized transcript
 *
 * Auth is the same Bearer token the desktop app uses, accepted by the API as a
 * "Warp-issued user token".
 *
 * This is a *task* API, not a token stream: there is no incremental delta
 * channel and no tool-call protocol. The adapter in ../adapter.js therefore
 * runs an agent and reports its final assistant text.
 */
export const OZ_BASE = "https://app.warp.dev/api/v1"

/** Run states that will never change again without user intervention. */
export const TERMINAL_STATES = new Set(["SUCCEEDED", "FAILED", "ERROR", "CANCELLED", "BLOCKED"])

export class OzError extends Error {
  constructor(message, { status, code } = {}) {
    super(message)
    this.name = "OzError"
    this.status = status
    this.code = code
  }
}

async function request(path, { token, method = "GET", body, client = {}, fetch: fetchImpl, signal, timeoutMs = 30_000, base = OZ_BASE } = {}) {
  if (!token) throw new OzError("Warp is not signed in.", { status: 401 })
  // `client` carries transport overrides (a fetch stub in tests, a proxy in
  // production); explicit arguments win over it.
  fetchImpl ??= client.fetch ?? globalThis.fetch
  base = client.base ?? base
  const response = await fetchImpl(`${base}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: signal ?? AbortSignal.timeout(timeoutMs),
  })
  const payload = await response.json().catch(() => null)
  if (!response.ok) {
    const detail = payload?.error?.message || payload?.error || payload?.message || `HTTP ${response.status}`
    throw new OzError(`Warp Agent API ${response.status}: ${detail}`, { status: response.status, code: payload?.error?.code })
  }
  return payload
}

/**
 * Create a run.
 * @param {{token: string, prompt: string, modelId?: string, title?: string, basePrompt?: string, client?: object}} options
 * @returns {Promise<{runId: string, state: string}>}
 */
export async function createRun({ token, prompt, modelId, title, basePrompt, client, ...rest } = {}) {
  const body = {
    prompt,
    ...(title ? { title } : {}),
    config: {
      ...(modelId ? { model_id: modelId } : {}),
      ...(basePrompt ? { base_prompt: basePrompt } : {}),
    },
  }
  const payload = await request("/agent/run", { ...rest, client: { ...client, ...(rest.client ?? {}) }, token, method: "POST", body })
  const runId = payload?.run_id
  if (!runId) throw new OzError("Warp Agent API returned no run id.", { status: 200 })
  return { runId, state: payload?.state ?? "QUEUED", atCapacity: payload?.at_capacity === true }
}

/** One run's details. */
export async function getRun({ token, runId, ...rest } = {}) {
  return request(`/agent/runs/${encodeURIComponent(runId)}`, { ...rest, token })
}

/** A run's normalized conversation. */
export async function getConversation({ token, runId, ...rest } = {}) {
  return request(`/agent/runs/${encodeURIComponent(runId)}/conversation`, { ...rest, token })
}

/** Flatten a conversation's nested steps into ordered messages. */
export function conversationMessages(conversation) {
  const out = []
  const walk = (steps) => {
    for (const step of Array.isArray(steps) ? steps : []) {
      for (const message of Array.isArray(step?.messages) ? step.messages : []) out.push(message)
      walk(step?.steps)
    }
  }
  walk(conversation?.steps)
  return out
}

/**
 * The assistant text of a conversation.
 *
 * Warp interleaves `system` event blocks (skill invocations, tool actions)
 * with assistant text, so the answer is the concatenation of assistant `text`
 * blocks, in order. `event`/`action` blocks are not model prose and are
 * skipped.
 */
export function assistantText(conversation) {
  const parts = []
  for (const message of conversationMessages(conversation)) {
    if (message?.role !== "assistant") continue
    for (const block of Array.isArray(message.content) ? message.content : []) {
      if (block?.type !== "text") continue
      const text = typeof block.text === "string" ? block.text : ""
      if (text) parts.push(text)
    }
  }
  return parts.join("")
}

/** Human-readable failure detail for a terminal run. */
export function failureText(run) {
  const reason = run?.status_message?.message || run?.status?.message || run?.error?.message
  return typeof reason === "string" && reason ? reason : `Warp run ended in state ${run?.state ?? "UNKNOWN"}.`
}

/**
 * Poll a run until it reaches a terminal state.
 *
 * Oz runs are asynchronous by design, so this is a bounded poll rather than a
 * stream. `onState` fires on every observed change; `signal` aborts promptly
 * between polls.
 */
export async function waitForRun({
  token,
  runId,
  pollMs = 1_500,
  timeoutMs = 20 * 60_000,
  onState = () => {},
  sleep = (ms, signal) => new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener("abort", () => {
      clearTimeout(timer)
      reject(new OzError("Warp run wait aborted.", { status: 499 }))
    }, { once: true })
  }),
  signal,
  client,
} = {}) {
  const deadline = Date.now() + timeoutMs
  let last
  for (;;) {
    if (signal?.aborted) throw new OzError("Warp run wait aborted.", { status: 499 })
    const run = await getRun({ token, runId, client, signal })
    if (run?.state !== last) {
      last = run?.state
      onState(run?.state)
    }
    if (TERMINAL_STATES.has(String(run?.state))) return run
    if (Date.now() >= deadline) throw new OzError(`Warp run did not finish within ${Math.round(timeoutMs / 1000)}s.`, { status: 504 })
    await sleep(pollMs, signal)
  }
}
