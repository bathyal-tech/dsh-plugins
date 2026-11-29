// Auth module: stored-blob parsing, JWT expiry, refresh and the token source.
// Run: node test/host-auth.mjs
import assert from "node:assert/strict"
import {
  createTokenSource,
  decodeJwtClaims,
  expiryMs,
  parseStoredAuth,
  refreshIdToken,
  tokenExpiry,
} from "../lib/auth.js"

const jwt = (claims) => `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.y`

assert.equal(expiryMs("2026-11-13T22:53:47.569146-08:00"), Date.parse("2026-11-13T22:53:47.569146-08:00"))
assert.equal(expiryMs("nonsense"), undefined)
assert.equal(decodeJwtClaims(jwt({ exp: 100 })).exp, 100)
assert.equal(decodeJwtClaims("a.b.c"), null)
assert.equal(tokenExpiry(jwt({ exp: 1700000000 }), 0), 1700000000 * 1000)
assert.equal(tokenExpiry("bad", 42), 42)

// The real blob's shape.
const stored = parseStoredAuth(JSON.stringify({
  id_token: { id_token: jwt({ exp: 2000 }), refresh_token: "rt", expiration_time: "2026-11-13T22:53:47-08:00" },
  email: "warp.dev@example.com",
}))
assert.equal(stored.email, "warp.dev@example.com")
assert.equal(stored.refreshToken, "rt")
assert.equal(stored.expiresAt, Date.parse("2026-11-13T22:53:47-08:00"))
assert.equal(parseStoredAuth("not json"), null)
assert.equal(parseStoredAuth(JSON.stringify({ email: "x" })), null)
// Top-level refresh_token is the older shape.
assert.equal(parseStoredAuth(JSON.stringify({ id_token: { id_token: jwt({ exp: 1 }) }, refresh_token: "top" })).refreshToken, "top")

// refreshIdToken maps the securetoken response.
const refreshed = await refreshIdToken({
  refreshToken: "rt",
  fetch: async (url, init) => {
    assert.match(url, /securetoken\.googleapis\.com\/v1\/token\?key=/)
    assert.match(String(init.body), /grant_type=refresh_token/)
    return { ok: true, status: 200, json: async () => ({ id_token: jwt({ exp: 9999 }), refresh_token: "rt2", expires_in: "3600" }) }
  },
})
assert.equal(refreshed.refreshToken, "rt2")
assert.ok(refreshed.expiresAt > Date.now() + 3_000_000)
await assert.rejects(
  refreshIdToken({ refreshToken: "rt", fetch: async () => ({ ok: false, status: 400, json: async () => ({ error: { message: "API key not valid." } }) }) }),
  /API key not valid/,
)

// Token source: fresh token is reused; expired one refreshes once for N callers.
let reads = 0
let refreshes = 0
const now = { value: 1_000_000 }
const source = createTokenSource({
  read: async () => { reads += 1; return { idToken: jwt({ exp: 1 }), refreshToken: "rt", expiresAt: now.value - 1 } },
  refresh: async ({ refreshToken }) => { refreshes += 1; assert.equal(refreshToken, "rt"); return { idToken: jwt({ exp: 9_999_999_999 / 1000 }), refreshToken: "rt2", expiresAt: now.value + 3_600_000 } },
  now: () => now.value,
})
const [a, b] = await Promise.all([source.token(), source.token()])
assert.equal(a, b)
assert.equal(reads, 1)
assert.equal(refreshes, 1)
assert.equal((await source.state()).hasRefreshToken, true)

// A fresh stored token is used without a refresh.
const freshSource = createTokenSource({
  read: async () => ({ idToken: jwt({ exp: 9_999_999_999 }), refreshToken: "rt", expiresAt: Date.now() + 3_600_000 }),
  refresh: async () => { throw new Error("should not refresh") },
})
assert.ok((await freshSource.token()).startsWith("x."))

// No credentials at all is a legible error, not a crash.
const empty = createTokenSource({ read: async () => null })
await assert.rejects(empty.token(), /No Warp credentials/)
assert.equal((await empty.state()).ok, false)

// 401 recovery: invalidate() re-reads the keychain.
let reads2 = 0
const recover = createTokenSource({
  read: async () => { reads2 += 1; return { idToken: jwt({ exp: 9_999_999_999 }), refreshToken: "rt" } },
})
await recover.token()
recover.invalidate()
await recover.token()
assert.equal(reads2, 2)

console.log("host-auth ok")
