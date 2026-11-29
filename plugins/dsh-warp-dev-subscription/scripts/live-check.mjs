#!/usr/bin/env node
// Read-only live check against the signed-in Warp account.
//
//   node scripts/live-check.mjs
//
// Reads the keychain credentials, refreshes if needed, runs the plugin's own
// USAGE_QUERY and prints the shaped snapshot. Creates no runs, spends nothing.
import { createTokenSource } from "../lib/auth.js"
import { USAGE_QUERY, innerUser, warpGraphql } from "../lib/warp/graphql.js"
import { shapeUsage } from "../lib/warp/usage.js"

const tokens = createTokenSource()
const state = await tokens.state()
if (!state.ok) {
  console.error(`Warp credentials unavailable: ${state.error}`)
  process.exit(1)
}
console.log(`credentials ok (${state.email ?? "no email"}, refresh token: ${state.hasRefreshToken})`)

const token = await tokens.token()
const data = await warpGraphql({ token, query: USAGE_QUERY })
if (!innerUser(data)) {
  console.error("Warp returned no user object.")
  process.exit(1)
}
console.log(JSON.stringify(shapeUsage(data), null, 2))
