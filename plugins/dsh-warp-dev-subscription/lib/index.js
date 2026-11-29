/**
 * dsh-warp-dev-subscription — host half.
 *
 * Two capabilities over one credential source:
 *
 *   1. Usage. `/api/dsh-warp/usage` answers the plan tier, the AI-request and
 *      AI-credit windows, reset times and voice/codebase extras, read from the
 *      same private GraphQL API the Warp app uses.
 *
 *   2. A model provider. When `config.provider` is true the `warp-oz` route is
 *      registered with the harness LLM, so Warp subscription capacity becomes
 *      selectable in the model picker. Every completion is a real Oz agent run
 *      and therefore spends Warp credits — hence the opt-in default.
 *
 * Credentials never leave this process: `createTokenSource` reads the macOS
 * login keychain (or `WARP_REFRESH_TOKEN` / `config.refreshToken`), refreshes
 * through Firebase, and hands the bearer token only to Warp's own hosts.
 */
import { createTokenSource, DEFAULT_FIREBASE_API_KEY } from "./auth.js"
import { WarpOzAdapter, ROUTE } from "./adapter.js"
import { IDENTITY_QUERY, USAGE_QUERY, innerUser, warpGraphql } from "./warp/graphql.js"
import { shapeIdentity, shapeUsage } from "./warp/usage.js"

export const name = "warp-dev-subscription"

/** `webServer` is required for the panel; `llm` is used when the provider is enabled. */
export const inject = ["webServer", "llm"]

export const API_PREFIX = "/api/dsh-warp"

const CACHE_TTL_MS = 60_000

function sendJson(res, code, payload) {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" })
  res.end(JSON.stringify(payload))
}

export function apply(ctx, config) {
  const cfg = config ?? {}
  const tokens = createTokenSource({
    configToken: cfg.token,
    configRefresh: cfg.refreshToken ?? process.env.WARP_REFRESH_TOKEN,
    apiKey: cfg.firebaseApiKey ?? DEFAULT_FIREBASE_API_KEY,
  })

  const log = (message) => ctx.logger?.debug?.(`warp-dev-subscription: ${message}`)

  // ── usage read ────────────────────────────────────────────────────────────
  let cache = null
  let inflight = null

  async function readUsage() {
    const token = await tokens.token()
    const data = await warpGraphql({ token, query: USAGE_QUERY })
    if (!innerUser(data)) throw new Error("Warp returned no user for this token.")
    return shapeUsage(data)
  }

  async function snapshot() {
    if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.value
    if (!inflight) {
      inflight = (async () => {
        try {
          const value = await readUsage()
          cache = { at: Date.now(), value }
          return value
        } catch (error) {
          // A stale-but-present snapshot beats an error card; a 401 is the one
          // case where the credential itself is in question.
          if (error?.status === 401) tokens.invalidate()
          if (cache?.value) return { ...cache.value, stale: true, error: String(error?.message ?? error) }
          return { ok: false, checkedAt: new Date().toISOString(), error: String(error?.message ?? error) }
        } finally {
          inflight = null
        }
      })()
    }
    return inflight
  }

  // ── provider ──────────────────────────────────────────────────────────────
  let registration
  if (cfg.provider === true && typeof ctx.llm?.registerAdapter === "function") {
    const adapter = new WarpOzAdapter({
      resolveToken: () => tokens.token(),
      name: cfg.providerName ?? "Warp (Oz)",
      basePrompt: cfg.basePrompt,
      pollMs: cfg.pollMs,
      timeoutMs: cfg.timeoutMs,
      onProgress: (event) => log(JSON.stringify(event)),
    })
    registration = ctx.llm.registerAdapter([ROUTE], adapter)
    ctx.llm.registerConfigurableProviders?.([{
      provider: ROUTE,
      displayName: cfg.providerName ?? "Warp (Oz)",
      settingsNs: ctx.fiber?.entry?.options?.id ?? name,
      settingsPath: [],
    }])
    log(`registered provider route ${ROUTE}`)
  } else if (cfg.provider === true) {
    log("provider requested but this composition has no llm service")
  }

  // ── routes ────────────────────────────────────────────────────────────────
  const routes = [
    {
      kind: "exact",
      path: `${API_PREFIX}/usage`,
      handler: async (_req, res) => {
        const value = await snapshot()
        sendJson(res, 200, value)
      },
    },
    {
      kind: "exact",
      path: `${API_PREFIX}/status`,
      handler: async (_req, res) => {
        const auth = await tokens.state()
        const identity = auth.ok
          ? await warpGraphql({ token: await tokens.token(), query: IDENTITY_QUERY })
              .then(shapeIdentity)
              .catch(() => null)
          : null
        sendJson(res, 200, {
          ok: auth.ok,
          auth,
          identity,
          provider: { enabled: cfg.provider === true, registered: Boolean(registration), route: ROUTE },
          apiPrefix: API_PREFIX,
        })
      },
    },
    {
      kind: "exact",
      path: `${API_PREFIX}/refresh`,
      handler: async (_req, res) => {
        cache = null
        const value = await snapshot()
        sendJson(res, 200, value)
      },
    },
  ]

  ctx.effect(() => {
    const disposers = routes.map((route) => ctx.webServer.register(route))
    return () => {
      for (const dispose of disposers) dispose()
      registration?.dispose?.()
    }
  })
}

export { WarpOzAdapter, ROUTE } from "./adapter.js"
export { createTokenSource } from "./auth.js"
export { __testing } from "./warp/usage.js"
