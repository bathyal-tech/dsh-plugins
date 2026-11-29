// Usage shaping: the pure reductions the panel draws.
// Run: node test/host-usage.mjs
import assert from "node:assert/strict"
import { __testing } from "../lib/warp/usage.js"

const { creditState, refreshLabel, planLabel, usedFraction, usageWindows, extras, shapeUsage, shapeIdentity } = __testing

assert.equal(creditState({ available: true }), "available")
assert.equal(creditState({ available: false, denialReason: "NO_CREDITS" }), "exhausted")
assert.equal(creditState({ available: false, denialReason: "PLAN_LIMIT" }), "plan-limit")
assert.equal(creditState({ available: false, denialReason: "NONE" }), "unavailable")
assert.equal(creditState({ available: false, denialReason: "SOMETHING_NEW" }), "unknown")
assert.equal(creditState(null), "unknown")

assert.equal(refreshLabel("MONTHLY"), "Monthly")
assert.equal(refreshLabel("EVERY_TWO_WEEKS"), "Every 2 weeks")
assert.equal(refreshLabel("FIVE_HOURS"), "Every 5 hours")
assert.equal(refreshLabel("odd_duration"), "Odd duration")
assert.equal(refreshLabel(null), "")
assert.equal(planLabel("BUILD"), "Build")
assert.equal(planLabel(""), "")

assert.equal(usedFraction(5, 10, false), 0.5)
assert.equal(usedFraction(20, 10, false), 1)
assert.equal(usedFraction(5, 0, false), null)
assert.equal(usedFraction(5, 10, true), null)
assert.equal(usedFraction(-1, 10, false), 0)

const windows = usageWindows({ requestLimit: 1111, requestsUsedSinceLastRefresh: 52, includedUsageCents: 2000, usageCentsUsedSinceLastRefresh: 95.13 })
assert.equal(windows.length, 2)
assert.equal(windows[0].key, "requests")
assert.ok(Math.abs(windows[0].fraction - 52 / 1111) < 1e-9)
assert.equal(windows[1].unit, "cents")
assert.ok(Math.abs(windows[1].fraction - 95.13 / 2000) < 1e-9)
assert.equal(usageWindows({ isUnlimited: true, requestLimit: 10 })[0].fraction, null)
assert.deepEqual(usageWindows(null), [])

const extraRows = extras({ isUnlimitedVoice: false, voiceRequestsUsedSinceLastRefresh: 1, voiceRequestLimit: 3, isUnlimitedCodebaseIndices: true })
assert.equal(extraRows[0].value, "1 / 3")
assert.equal(extraRows[1].value, "Unlimited")

// The live payload shape, as returned by the verified query.
const live = {
  user: {
    user: {
      requestLimitInfo: {
        isUnlimited: false, requestLimit: 1111, requestsUsedSinceLastRefresh: 52,
        includedUsageCents: 2000, usageCentsUsedSinceLastRefresh: 95.1302016,
        nextRefreshTime: "2026-12-14T05:55:13Z", requestLimitRefreshDuration: "MONTHLY",
        isUnlimitedVoice: false, voiceRequestLimit: 999999, voiceRequestsUsedSinceLastRefresh: 0,
        isUnlimitedCodebaseIndices: false, maxCodebaseIndices: 40,
      },
      aiCreditAvailability: { available: true, denialReason: "NONE", creditSource: "BASE_LIMIT" },
      billingMetadata: { customerType: "BUILD", delinquencyStatus: "NO_DELINQUENCY" },
      workspaces: [{
        uid: "4LUqJnpXnwFRU6HuggBAAt",
        name: "Team",
        billingCycleUsageHistory: { currentPeriodStart: "2026-11-14T05:55:13Z", currentPeriodEnd: "2026-12-14T05:55:13Z" },
      }],
    },
  },
}
const shaped = shapeUsage(live, { checkedAt: "2026-11-14T06:00:00Z" })
assert.equal(shaped.ok, true)
assert.equal(shaped.plan.label, "Build")
assert.equal(shaped.credits.state, "available")
assert.equal(shaped.credits.source, "BASE_LIMIT")
assert.equal(shaped.period.end, "2026-12-14T05:55:13Z")
assert.equal(shaped.period.cadence, "Monthly")
assert.equal(shaped.workspace.name, "Team")
assert.equal(shaped.checkedAt, "2026-11-14T06:00:00Z")
assert.equal(shaped.windows[0].fraction, 52 / 1111)

// Partial payloads degrade instead of throwing.
const partial = shapeUsage({ user: { user: { requestLimitInfo: { requestLimit: 10 } } } })
assert.equal(partial.ok, true)
assert.equal(partial.plan.label, "")
assert.equal(partial.credits, null)
assert.equal(partial.period.end, null)
assert.equal(shapeUsage({}).ok, false)
assert.equal(shapeUsage(null).ok, false)

assert.deepEqual(shapeIdentity(live), { ok: true, workspace: "Team" })
assert.deepEqual(shapeIdentity({}), { ok: false, workspace: null })

console.log("host-usage ok")
