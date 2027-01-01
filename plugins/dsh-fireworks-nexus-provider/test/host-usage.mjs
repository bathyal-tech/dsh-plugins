// Host-half test: response shaping and the read pipeline against a mocked
// gateway. Run: node test/host-usage.mjs
import assert from "node:assert/strict"
import { unlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { __testing } from "../lib/index.js"

const { currentPlan, seatUsage, durationSeconds, ultrafastStatus, gatewayBase, verifyApiKey, identityFromHeaders, accountIdentity, userPathFromDirectory, readUsage, spendSummary, seriesSummary, catalogRates, estimatedTokens, spendDays, savingsModelName, savingsStatus, spendRange, moneyValue, spendStyleValue, pillValue, readSettings, writeSettings } = __testing

// A pre-discovered identity for pipeline tests: with it, readUsage makes no
// discovery reads (verifyApiKey / account / users directory) at all.
const knownIdentity = { accountId: "acct", userName: "accounts/acct/users/u1", email: "brady@example.com", displayName: "Brady" }

// currentPlan picks the non-ended plan and maps tier names.
const plans = [
  { tier: "PRO", state: "ENDED" },
  { tier: "PRO", state: "ACTIVE", currentPeriodStartTime: "2026-11-03T00:00:00Z", currentPeriodEndTime: "2026-12-03T00:00:00Z" },
]
const plan = currentPlan(plans)
assert.equal(plan.tier, "pro")
assert.equal(plan.periodEnd, "2026-12-03T00:00:00Z")
assert.equal(currentPlan([{ tier: "PRO", state: "ENDED" }]), null)

// seatUsage maps monthly + rollingWindow percents.
const seat = seatUsage({ monthly: { usedPercent: 2.573, startTime: "a", endTime: "b" }, rollingWindow: { usedPercent: 12.8, startTime: "c", endTime: "d" } })
assert.equal(seat.monthly.usedPercent, 2.573)
assert.equal(seat.session.endTime, "d")
assert.equal(seatUsage(null), null)
assert.equal(seatUsage({ rollingWindow: { usedPercent: 1 } }), null)

// Ultra-fast mirrors the desktop reader: proto durations, feature gating, and
// activeWindow timestamps corrected onto the local clock with readTime.
assert.equal(durationSeconds("18000s"), 18000)
assert.equal(durationSeconds("1.5s"), 1.5)
assert.equal(durationSeconds("nonsense"), 0)
const boostReceivedAt = Date.parse("2026-12-31T12:00:00Z")
const boost = ultrafastStatus({
  featureAvailable: true,
  readTime: "2026-12-31T12:00:02Z",
  activeWindow: { startTime: "2026-12-31T11:30:00Z", endTime: "2026-12-31T16:00:00Z" },
  bankedDuration: "300s",
}, boostReceivedAt)
assert.deepEqual(boost, {
  available: true,
  window: { id: "2026-12-31T11:30:00Z", startTime: "2026-12-31T11:29:58.000Z", endTime: "2026-12-31T15:59:58.000Z" },
  bankedSeconds: 300,
})
assert.deepEqual(ultrafastStatus({ featureAvailable: false }, boostReceivedAt), { available: false })
assert.deepEqual(ultrafastStatus({ featureAvailable: true }, boostReceivedAt), { available: true, window: null, bankedSeconds: 0 })

// gatewayBase honors the override and strips trailing slashes.
assert.equal(gatewayBase({}), "https://api.fireworks.ai")
assert.equal(gatewayBase({ NEXUS_GATEWAY_URL: "http://localhost:8080/" }), "http://localhost:8080")

// readUsage shapes a full Overview read from the endpoints. The period
// usageCosts read is empty+INCOMPLETE (attribution lag), so readUsage retries
// over a wider window, which carries rows; usageSavings DAY rows also carry
// live per-day spend.
const costRows = [
  { dimensions: { startTime: "2026-10-28T10:00:00Z", model: "accounts/fireworks/models/kimi-k2p5" }, subtotal: { currencyCode: "USD", units: "0", nanos: 5e8 } },
  { dimensions: { startTime: "2026-11-04T01:00:00Z", model: "accounts/fireworks/models/glm-5p3" }, subtotal: { currencyCode: "USD", units: "1", nanos: 0 } },
]
const savingsResponse = {
  basis: { baselineModelId: "claude-opus-5-5" },
  usageSavings: [
    { dimensions: { startDate: { year: 2026, month: 11, day: 3 } }, actualTotalCost: { currencyCode: "USD", units: "4", nanos: 25e7 } },
    { dimensions: { startDate: { year: 2026, month: 11, day: 4 } }, actualTotalCost: { currencyCode: "USD", units: "7", nanos: 5e8 } },
  ],
  total: { actualTotalCost: { currencyCode: "USD", units: "1", nanos: 5e8 }, baselineCost: { currencyCode: "USD", units: "3", nanos: 0 }, estimatedSavings: { currencyCode: "USD", units: "1", nanos: 5e8 }, estimatedSavingsFraction: 0.5, cacheHitRateFraction: 0.25 },
}
const catalogRows = [
  { name: "accounts/fireworks/models/glm-5p3", aliases: ["glm-5p3-latest"], pricing: [{ sku: "LLM input tokens (uncached)", amount: "1" }, { sku: "LLM output tokens", amount: { units: "3", nanos: 0 } }] },
  { name: "accounts/fireworks/models/kimi-k2p5", pricing: [{ sku: "LLM input tokens (uncached)", amount: "0.5" }, { sku: "LLM output tokens", amount: "1.5" }] },
]
const responses = {
  "accounts/acct/nexusPlans?pageSize=10": { nexusPlans: plans },
  "accounts/acct/users/u1/nexusPlanUsage": { monthly: { usedPercent: 2.5, endTime: "2026-12-03T00:00:00Z" }, rollingWindow: { usedPercent: 12.9, endTime: "2026-11-04T05:17:52Z" } },
  "accounts/acct/nexusUltrafastStatus": {
    featureAvailable: true,
    readTime: "2026-11-04T12:00:00Z",
    activeWindow: { startTime: "2026-11-04T11:30:00Z", endTime: "2026-11-04T16:00:00Z" },
    bankedDuration: "300s",
  },
  "accounts/acct/usageSavings:query": savingsResponse,
  "serverless/models?use_cases=coding&pageSize=100": { data: catalogRows, nextPageToken: "" },
}
let costCalls = []
const value = await readUsage({
  key: "k", identity: knownIdentity,
  now: new Date("2026-11-04T12:00:00Z"),
  fetch: async (url, init) => {
    const path = url.replace(/^https:\/\/api\.fireworks\.ai\/v1\//, "")
    if (path === "accounts/acct/usageCosts:query") {
      const { startTime } = JSON.parse(init?.body ?? "{}")
      costCalls.push(startTime)
      const widened = startTime.startsWith("2026-10-")
      return { ok: true, json: async () => ({ attributionCompleteness: "INCOMPLETE", rows: widened ? costRows : [], nextPageToken: "" }) }
    }
    const body = responses[path]
    if (!body) throw new Error(`unexpected path ${path}`)
    return { ok: true, json: async () => body }
  },
})
assert.equal(value.ok, true)
assert.equal(value.plan.tier, "pro")
assert.equal(value.seat.monthly.usedPercent, 2.5)
assert.equal(value.seat.session.usedPercent, 12.9)
assert.equal(value.ultrafast.available, true)
assert.equal(value.ultrafast.window.endTime, "2026-11-04T16:00:00.000Z")
assert.equal(value.ultrafast.bankedSeconds, 300)
assert.equal(value.planError, null)
assert.equal(value.seatError, null)
// Milestone 2 reads: the empty period read widened to 30 days, where rows live.
assert.equal(costCalls.length, 2, `period + widened usageCosts reads (got ${costCalls.length})`)
assert.ok(costCalls[0].startsWith("2026-11-03"), `first read starts at the period (${costCalls[0]})`)
assert.ok(costCalls[1].startsWith("2026-10-05"), `second read widens 30 days (${costCalls[1]})`)
assert.equal(value.breakdown.models.length, 2)
assert.equal(value.breakdown.models[0].model, "accounts/fireworks/models/glm-5p3")
assert.equal(value.breakdown.models[0].total, 1)
assert.equal(value.breakdown.completeness, "INCOMPLETE")
assert.equal(value.breakdown.widened, true)
assert.deepEqual(value.breakdown.days.map((d) => d.date), ["2026-10-28", "2026-11-04"])
assert.equal(value.analytics.scope, "SELF")
assert.equal(value.analytics.timeZone, "UTC")
assert.equal(value.analytics.endTime, "2026-11-04T12:00:00.000Z")
assert.ok(value.analytics.startTime.startsWith("2026-10-05"), "analytics uses the same widened window as the breakdown")
assert.equal(value.analytics.widened, true)
assert.equal(value.analytics.views.cost.total, 1.5)
assert.deepEqual(value.analytics.views.cost.days, [
  { date: "2026-10-28", total: 0.5, models: [{ model: "accounts/fireworks/models/kimi-k2p5", total: 0.5 }] },
  { date: "2026-11-04", total: 1, models: [{ model: "accounts/fireworks/models/glm-5p3", total: 1 }] },
])
assert.equal(value.analytics.views.tokens.total, 1_000_000, "spend / blended rate estimates tokens per model")
assert.equal(value.analytics.views.tokens.unit, "tokens")
assert.equal(value.analytics.views.tokens.estimated, true)
assert.deepEqual(value.analytics.views.tokens.unrated, [])
assert.match(value.analytics.views.requests.error, /doesn't expose request counts/, "Requests is explicitly unavailable, not zero")
assert.equal(value.savings.status, "ready")
assert.equal(value.savings.month.saved, 1.5)
assert.equal(value.savings.month.cacheHitFraction, 0.25)
assert.equal(value.savings.baselineLabel, "Claude Opus 5.5")
assert.equal(value.savings.spend.total, 11.75)
assert.deepEqual(value.savings.spend.days.map((d) => d.date), ["2026-11-03", "2026-11-04"])

// A period read that already has rows never triggers the widened retry.
let widenAttempted = false
const attributed = await readUsage({
  key: "k", identity: knownIdentity,
  now: new Date("2026-11-04T12:00:00Z"),
  fetch: async (url, init) => {
    const path = url.replace(/^https:\/\/api\.fireworks\.ai\/v1\//, "")
    if (path === "accounts/acct/usageCosts:query") {
      const { startTime } = JSON.parse(init?.body ?? "{}")
      if (!startTime.startsWith("2026-11-03")) widenAttempted = true
      return { ok: true, json: async () => ({ attributionCompleteness: "COMPLETE", rows: costRows.slice(1), nextPageToken: "" }) }
    }
    if (path === "accounts/acct/nexusPlans?pageSize=10") return { ok: true, json: async () => ({ nexusPlans: plans }) }
    if (path === "accounts/acct/users/u1/nexusPlanUsage") return { ok: true, json: async () => ({ monthly: { usedPercent: 2.5 }, rollingWindow: { usedPercent: 1 } }) }
    return { ok: true, json: async () => ({}) }
  },
})
assert.equal(widenAttempted, false, "no widened read when the period has rows")
assert.equal(attributed.breakdown.widened, false)
assert.equal(attributed.breakdown.completeness, "COMPLETE")
assert.equal(attributed.analytics.views.cost.total, 1)
assert.match(attributed.analytics.views.tokens.error, /No catalog pricing/, "catalog failure is isolated to the Tokens tab")
assert.equal(attributed.plan.tier, "pro", "catalog failure never removes the plan")

// A failing widened read leaves the (empty) period summary, not an error part.
const widenFailed = await readUsage({
  key: "k", identity: knownIdentity,
  now: new Date("2026-11-04T12:00:00Z"),
  fetch: async (url, init) => {
    const path = url.replace(/^https:\/\/api\.fireworks\.ai\/v1\//, "")
    if (path === "accounts/acct/usageCosts:query") {
      const { startTime } = JSON.parse(init?.body ?? "{}")
      if (!startTime.startsWith("2026-11-03")) throw new Error("gateway exploded")
      return { ok: true, json: async () => ({ attributionCompleteness: "INCOMPLETE", rows: [], nextPageToken: "" }) }
    }
    if (path === "accounts/acct/nexusPlans?pageSize=10") return { ok: true, json: async () => ({ nexusPlans: plans }) }
    if (path === "accounts/acct/users/u1/nexusPlanUsage") return { ok: true, json: async () => ({ monthly: { usedPercent: 2.5 }, rollingWindow: { usedPercent: 1 } }) }
    return { ok: true, json: async () => ({}) }
  },
})
assert.equal(widenFailed.breakdown.error, undefined, "widened-read failure keeps the empty period summary")
assert.deepEqual(widenFailed.breakdown.models, [])
assert.equal(widenFailed.breakdown.widened, false)

// Pure shapers
assert.equal(moneyValue({ units: "2", nanos: 5e8 }), 2.5)
assert.deepEqual(seriesSummary(costRows).days, value.analytics.views.cost.days)
const rates = catalogRates(catalogRows)
assert.equal(rates["glm-5p3"], 2)
assert.equal(rates["glm-5p3-latest"], 2, "catalog aliases resolve to the same rate")
assert.equal(rates["accounts/fireworks/models/kimi-k2p5"], 1)
assert.equal(estimatedTokens(costRows, rates).total, 1_000_000)
assert.deepEqual(estimatedTokens([{ dimensions: { startTime: "2026-11-04T00:00:00Z", model: "unpriced" }, subtotal: { units: "1" } }], rates).unrated, ["unpriced"])

// The display style: "grid" is the default, unknown values fall back to it.
assert.equal(spendStyleValue("grid"), "grid")
assert.equal(spendStyleValue("table"), "table")
assert.equal(spendStyleValue("bogus"), "grid")
assert.equal(spendStyleValue(undefined), "grid")
assert.equal(spendStyleValue(null), "grid")

// Display settings persist to disk; a missing or malformed file answers the default.
const settingsPath = join(tmpdir(), `fireworks-nexus-provider-test-${process.pid}.json`)
// readSettings falls back to the real legacy ~/.dsh/nexus-usage-panel.json by
// default, so every call here pins the fallback too — otherwise the
// developer's own legacy file would leak into the test.
const legacySettingsPath = join(tmpdir(), `fireworks-nexus-provider-test-${process.pid}-legacy.json`)
await writeSettings({ spendStyle: "table" }, settingsPath)
assert.deepEqual(await readSettings(settingsPath, legacySettingsPath), { spendStyle: "table", pill: true }, "the composer pill defaults on")
await writeSettings({ spendStyle: spendStyleValue("nonsense"), pill: false }, settingsPath)
assert.deepEqual(await readSettings(settingsPath, legacySettingsPath), { spendStyle: "grid", pill: false }, "the pill setting survives a roundtrip")
await writeSettings({ spendStyle: "grid", pill: pillValue(false) }, settingsPath)
assert.deepEqual(await readSettings(settingsPath, legacySettingsPath), { spendStyle: "grid", pill: false })
await unlink(settingsPath)
assert.deepEqual(await readSettings(settingsPath, legacySettingsPath), { spendStyle: "grid", pill: true }, "missing settings file answers the defaults")
await writeSettings({ spendStyle: "table", pill: false }, legacySettingsPath)
assert.deepEqual(await readSettings(settingsPath, legacySettingsPath), { spendStyle: "table", pill: false }, "the pre-rename settings file is read until the new one exists")
await writeSettings({ spendStyle: "grid", pill: true }, settingsPath)
assert.deepEqual(await readSettings(settingsPath, legacySettingsPath), { spendStyle: "grid", pill: true }, "the new settings file wins once written")
await unlink(legacySettingsPath)
assert.equal(moneyValue(null), 0)
assert.equal(spendSummary([]).models.length, 0)
assert.deepEqual(spendDays([]), { currency: "USD", total: 0, days: [] })
assert.equal(spendDays(null).days.length, 0)
assert.deepEqual(spendDays(savingsResponse.usageSavings).days, [
  { date: "2026-11-03", total: 4.25 },
  { date: "2026-11-04", total: 7.5 },
])
assert.equal(savingsModelName("glm-5p3"), "GLM 5.3")
assert.equal(savingsStatus({ status: 403 }), "admin-only")
assert.equal(savingsStatus({ code: 9 }), "not-enabled")
assert.equal(savingsStatus({}), "error")
// spendRange uses the plan period when underway
const range = spendRange(plan, new Date("2026-11-04T00:00:00Z"))
assert.equal(range.start.toISOString(), "2026-11-03T00:00:00.000Z")

// A failing plan read leaves seat as null and records the error, sanitized.
const failed = await readUsage({
  key: "k", identity: knownIdentity,
  fetch: async () => ({ ok: false, status: 401, json: async () => ({ code: 16 }) }),
})
assert.equal(failed.plan.error, "Fireworks didn't accept this key for usage.")
assert.equal(failed.plan.status, 401, "the error part carries the status so the route can forget the key")
assert.equal(failed.seat, null)
assert.equal(failed.analytics.error, "Fireworks didn't accept this key for usage.")
assert.equal(failed.analytics.status, 401, "analytics preserves the 401 for credential invalidation")

// Enterprise tiers skip the seat read entirely.
const enterprise = await readUsage({
  key: "k", identity: knownIdentity,
  fetch: async (url) => url.endsWith("nexusPlans?pageSize=10")
    ? { ok: true, json: async () => ({ nexusPlans: [{ tier: "ENTERPRISE", state: "ACTIVE" }] }) }
    : { ok: false, status: 500, json: async () => ({}) },
})
assert.equal(enterprise.plan.tier, "enterprise")
assert.equal(enterprise.seat, null)

// Ultra-fast's absent-feature answers are not errors and never dim other parts.
const noBoost = await readUsage({
  key: "k", identity: knownIdentity,
  fetch: async (url) => url.endsWith("/nexusUltrafastStatus")
    ? { ok: false, status: 404, json: async () => ({}) }
    : { ok: true, json: async () => ({}) },
})
assert.deepEqual(noBoost.ultrafast, { available: false })

const noBoostPrecondition = await readUsage({
  key: "k", identity: knownIdentity,
  fetch: async (url) => url.endsWith("/nexusUltrafastStatus")
    ? { ok: false, status: 400, json: async () => ({ code: 9 }) }
    : { ok: true, json: async () => ({}) },
})
assert.deepEqual(noBoostPrecondition.ultrafast, { available: false })

const failedBoost = await readUsage({
  key: "k", identity: knownIdentity,
  fetch: async (url) => url.endsWith("/nexusUltrafastStatus")
    ? { ok: false, status: 500, json: async () => ({}) }
    : { ok: true, json: async () => ({}) },
})
assert.equal(failedBoost.ultrafast.error, "Fireworks answered 500.")

// Identity discovery: verifyApiKey names the account + email in headers (no
// /v1 prefix), the account read adds the display name, and the users directory
// resolves the user path — nothing under ~/.nexus is consulted.
const discovered = await readUsage({
  key: "k",
  now: new Date("2026-11-04T12:00:00Z"),
  fetch: async (url) => {
    if (url === "https://api.fireworks.ai/verifyApiKey") {
      return {
        ok: true,
        headers: { get: (name) => ({ "x-fireworks-account-id": "acct", "x-fireworks-developer-email": "Brady@Example.com" }[String(name).toLowerCase()] ?? null) },
        json: async () => ({}),
      }
    }
    const path = url.replace(/^https:\/\/api\.fireworks\.ai\/v1\//, "")
    if (path === "accounts/acct") return { ok: true, json: async () => ({ displayName: "Brady", email: "brady@example.com", state: "READY", productivityOnly: true }) }
    if (path === 'accounts/acct/users?filter=email="Brady@Example.com"&pageSize=2') return { ok: true, json: async () => ({ users: [{ name: "accounts/acct/users/u1", email: "brady@example.com", role: "admin", state: "ACTIVE" }] }) }
    if (path === "accounts/acct/nexusPlans?pageSize=10") return { ok: true, json: async () => ({ nexusPlans: plans }) }
    if (path === "accounts/acct/users/u1/nexusPlanUsage") return { ok: true, json: async () => ({ monthly: { usedPercent: 2.5, endTime: "2026-12-03T00:00:00Z" }, rollingWindow: { usedPercent: 12.9, endTime: "2026-11-04T05:17:52Z" } }) }
    if (path === "accounts/acct/usageSavings:query") return { ok: true, json: async () => savingsResponse }
    if (path === "accounts/acct/usageCosts:query") return { ok: true, json: async () => ({ attributionCompleteness: "COMPLETE", rows: costRows.slice(1), nextPageToken: "" }) }
    throw new Error(`unexpected path ${url}`)
  },
})
assert.equal(discovered.identityError, null)
assert.deepEqual(discovered.identity, { accountId: "acct", email: "Brady@Example.com", displayName: "Brady", userName: "accounts/acct/users/u1" })
assert.equal(discovered.plan.tier, "pro")
assert.equal(discovered.seat.monthly.usedPercent, 2.5, "the user path resolved from the email reaches the seat read")

// A failing verifyApiKey leaves a sanitized identityError and no account-scoped reads.
const deadIdentity = await readUsage({
  key: "k",
  fetch: async (url) => {
    if (url === "https://api.fireworks.ai/verifyApiKey") return { ok: false, status: 401, json: async () => ({ code: 16 }) }
    throw new Error(`unexpected path ${url}`)
  },
})
assert.equal(deadIdentity.identity, null)
assert.equal(deadIdentity.identityError.error, "Fireworks didn't accept this key for usage.")
assert.equal(deadIdentity.identityError.status, 401)
assert.equal(deadIdentity.plan.error, "No Nexus account found on this machine.")
assert.equal(deadIdentity.breakdown, null)
assert.equal(deadIdentity.analytics, null)
assert.equal(deadIdentity.savings, null)
assert.equal(deadIdentity.ultrafast, null)

// A passed-in identity skips every discovery read, verifyApiKey included.
let sawDiscovery = false
await readUsage({
  key: "k", identity: knownIdentity,
  fetch: async (url) => {
    if (url.endsWith("/verifyApiKey") || /\/v1\/accounts\/acct$/.test(url) || url.includes("/users?")) sawDiscovery = true
    return { ok: true, json: async () => ({}) }
  },
})
assert.equal(sawDiscovery, false, "no discovery reads when the identity is already known")

// verifyApiKey itself: Authorization-only GET on the bare gateway, headers parsed.
const verified = await verifyApiKey({
  key: "k", base: "http://localhost:9999",
  fetch: async (url, init) => {
    assert.equal(url, "http://localhost:9999/verifyApiKey")
    assert.equal(init.headers.Authorization, "Bearer k")
    return { ok: true, headers: { get: (name) => (name === "x-fireworks-account-id" ? "acct" : name === "x-fireworks-developer-email" ? "a@b.c" : null) }, json: async () => "" }
  },
})
assert.equal(verified.accountId, "acct")
assert.equal(verified.email, "a@b.c")
await assert.rejects(
  verifyApiKey({ key: "k", base: "http://localhost:9999", fetch: async () => ({ ok: true, headers: {}, json: async () => "" }) }),
  /didn't name the account/,
)

// Pure identity shapers.
const fromHeaders = identityFromHeaders({ get: (name) => ({ "x-fireworks-account-id": "acct" }[name] ?? null) })
assert.equal(fromHeaders.accountId, "acct")
assert.equal(fromHeaders.email, undefined)
assert.equal(identityFromHeaders({ "x-fireworks-developer-email": "a@b.c" }).email, "a@b.c")
assert.equal(identityFromHeaders(null), null)
const directory = [
  { name: "accounts/acct/users/u2", email: "someone@else.com" },
  { name: "accounts/acct/users/u1", email: "Brady@Example.com" },
]
assert.equal(userPathFromDirectory({ users: directory }, "brady@example.com"), "accounts/acct/users/u1", "email match wins, case-insensitive")
assert.equal(userPathFromDirectory([{ name: "accounts/acct/users/u9" }], "brady@example.com"), "accounts/acct/users/u9", "a lone well-named row is a fallback")
assert.equal(userPathFromDirectory([{ name: "bogus" }, { name: "accounts/acct/users/u8" }], "brady@example.com"), undefined, "invalid names never match")
assert.equal(userPathFromDirectory([], "brady@example.com"), undefined)
assert.equal(userPathFromDirectory(directory), undefined)
assert.deepEqual(accountIdentity({ displayName: "Brady", email: "brady@example.com", state: "READY" }), { displayName: "Brady", email: "brady@example.com" })
assert.equal(accountIdentity({ state: "READY" }), null)
assert.equal(accountIdentity(null), null)

console.log("host-usage: ok")
