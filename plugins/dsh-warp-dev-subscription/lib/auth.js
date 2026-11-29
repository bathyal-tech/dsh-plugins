/**
 * Warp credential discovery and Firebase token refresh.
 *
 * The Warp app stores a JSON blob in the login keychain under the
 * `dev.warp.Warp-Stable.tui` service, account `User`:
 *
 *   {
 *     "id_token": { "id_token": "<jwt>", "refresh_token": "<opaque>",
 *                   "expiration_time": "2026-11-13T22:53:47.5-08:00" },
 *     "email": "…"
 *   }
 *
 * The id_token is a Firebase token for the `astral-field-294621` project and
 * lives about an hour; the refresh token exchanges it at
 * securetoken.googleapis.com using the client's public web API key. Nothing
 * here logs or returns a token to the browser.
 */
import { execFile } from "node:child_process"
import { promisify } from "node:util"

const execFileAsync = promisify(execFile)

export const KEYCHAIN_SERVICE = "dev.warp.Warp-Stable.tui"
export const KEYCHAIN_ACCOUNT = "User"

/** Public Firebase web key the Warp client ships; overridable for forks. */
export const DEFAULT_FIREBASE_API_KEY = "AIzaSyBdy3O3S9hrdayLJxJ7mriBR4qgUaUygAs"

export const SECURETOKEN_URL = "https://securetoken.googleapis.com/v1/token"

/** Refresh this long before the stored expiry to avoid mid-request 401s. */
export const REFRESH_SKEW_MS = 5 * 60_000

/** Epoch ms from a stored expiration string, or undefined when unusable. */
export function expiryMs(text) {
  const value = Date.parse(String(text ?? ""))
  return Number.isFinite(value) ? value : undefined
}

/** Claims from a JWT without verifying it; null when the shape is wrong. */
export function decodeJwtClaims(token) {
  const parts = String(token ?? "").split(".")
  if (parts.length < 2) return null
  try {
    return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"))
  } catch {
    return null
  }
}

/** Expiry of a JWT in epoch ms, or the fallback when it carries no `exp`. */
export function tokenExpiry(token, fallback) {
  const claims = decodeJwtClaims(token)
  const exp = Number(claims?.exp)
  return Number.isFinite(exp) ? exp * 1000 : fallback
}

/**
 * The parts of the stored blob this plugin uses.
 * @returns {{idToken?: string, refreshToken?: string, expiresAt?: number, email?: string}|null}
 */
export function parseStoredAuth(raw) {
  let value
  try {
    value = JSON.parse(String(raw ?? ""))
  } catch {
    return null
  }
  if (!value || typeof value !== "object") return null
  const inner = value.id_token && typeof value.id_token === "object" ? value.id_token : {}
  const idToken = typeof inner.id_token === "string" && inner.id_token ? inner.id_token : undefined
  const refreshToken = typeof inner.refresh_token === "string" && inner.refresh_token
    ? inner.refresh_token
    : typeof value.refresh_token === "string" && value.refresh_token
      ? value.refresh_token
      : undefined
  if (!idToken && !refreshToken) return null
  const expiresAt = expiryMs(inner.expiration_time) ?? (idToken ? tokenExpiry(idToken, undefined) : undefined)
  const email = typeof value.email === "string" && value.email ? value.email : undefined
  return { idToken, refreshToken, expiresAt, email }
}

/** Read the stored blob from the macOS login keychain (`security` CLI). */
export async function readKeychainAuth() {
  const { stdout } = await execFileAsync("security", [
    "find-generic-password",
    "-s", KEYCHAIN_SERVICE,
    "-a", KEYCHAIN_ACCOUNT,
    "-w",
  ], { timeout: 60_000 })
  return parseStoredAuth(String(stdout).trim())
}

/**
 * Exchange a refresh token for a fresh id token.
 * @returns {Promise<{idToken: string, refreshToken?: string, expiresAt: number}>}
 */
export async function refreshIdToken({ refreshToken, apiKey = DEFAULT_FIREBASE_API_KEY, fetch: fetchImpl = globalThis.fetch } = {}) {
  if (!refreshToken) throw new Error("No Warp refresh token on this machine.")
  const response = await fetchImpl(`${SECURETOKEN_URL}?key=${encodeURIComponent(apiKey)}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken }).toString(),
    signal: AbortSignal.timeout(20_000),
  })
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    const reason = body?.error?.message || `HTTP ${response.status}`
    throw new Error(`Warp token refresh failed: ${reason}`)
  }
  const idToken = body?.id_token || body?.access_token
  if (!idToken) throw new Error("Warp token refresh returned no token.")
  const expiresIn = Number(body?.expires_in)
  return {
    idToken,
    refreshToken: typeof body?.refresh_token === "string" && body.refresh_token ? body.refresh_token : refreshToken,
    expiresAt: Number.isFinite(expiresIn) && expiresIn > 0 ? Date.now() + expiresIn * 1000 : tokenExpiry(idToken, Date.now() + 3_600_000),
  }
}

/**
 * A token source that reads the keychain once and refreshes on demand.
 *
 * Both halves of the plugin share one instance so a Warp usage read and an
 * agent run do not each pay a refresh. `state()` never returns token material.
 */
export function createTokenSource({
  read = readKeychainAuth,
  refresh = refreshIdToken,
  apiKey = DEFAULT_FIREBASE_API_KEY,
  configToken = undefined,
  configRefresh = undefined,
  now = () => Date.now(),
  skewMs = REFRESH_SKEW_MS,
} = {}) {
  let cached
  let inflight = null
  let loading = null
  let lastError

  async function load() {
    if (cached) return cached
    // Concurrent callers share the first read: two parallel token() calls must
    // not hit the keychain (or trigger a prompt) twice.
    if (!loading) {
      loading = readStored().finally(() => { loading = null })
    }
    return loading
  }

  async function readStored() {
    if (cached) return cached
    let stored = null
    if (configToken) {
      stored = { idToken: configToken, expiresAt: tokenExpiry(configToken, undefined) }
    } else if (configRefresh) {
      stored = { refreshToken: configRefresh }
    } else {
      try {
        stored = await read()
      } catch (error) {
        lastError = error
        throw error
      }
    }
    if (!stored) throw new Error("No Warp credentials found on this machine.")
    cached = stored
    return cached
  }

  function fresh(source) {
    if (!source?.idToken) return false
    const expiry = source.expiresAt ?? tokenExpiry(source.idToken, undefined)
    return expiry === undefined ? true : now() + skewMs < expiry
  }

  async function token() {
    const source = await load()
    if (fresh(source)) return source.idToken
    if (!source.refreshToken) {
      if (source.idToken) return source.idToken
      throw new Error("Warp credentials are unreadable and carry no refresh token.")
    }
    if (!inflight) {
      inflight = (async () => {
        const next = await refresh({ refreshToken: source.refreshToken, apiKey })
        cached = { ...source, ...next }
        return cached
      })().finally(() => { inflight = null })
    }
    return (await inflight).idToken
  }

  return {
    token,
    /** Force the next call to re-read the keychain (e.g. after a 401). */
    invalidate() {
      cached = null
      lastError = undefined
    },
    async state() {
      try {
        const source = await load()
        return {
          ok: true,
          email: source.email,
          expiresAt: (source.expiresAt ?? tokenExpiry(source.idToken, undefined)) ?? null,
          hasRefreshToken: Boolean(source.refreshToken),
        }
      } catch (error) {
        lastError = error
        return { ok: false, error: String(error?.message ?? error) }
      }
    },
    get lastError() { return lastError },
  }
}
