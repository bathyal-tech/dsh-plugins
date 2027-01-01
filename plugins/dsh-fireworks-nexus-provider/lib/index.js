// dsh-fireworks-nexus-provider — host half.
// Serves the Fireworks Nexus usage data that the Nexus desktop app's Overview
// card shows ("This month — N% used · Resets …", "N% Current session · Resets
// at …") to this plugin's client half, which renders it as a DSH panel.
//
// Data source (see docs/research-api.md): the private REST API on Fireworks'
// public gateway that nexus.fireworks.ai and the Nexus desktop app read:
//   GET {base}/v1/accounts/{account}/nexusPlans
//   GET {base}/v1/accounts/{account}/users/{user}/nexusPlanUsage
// Auth is the per-machine Nexus key the desktop app minted at sign-in, stored
// in the macOS login keychain (service "FireworksAI", account
// "fireworks-api-key"). The key never leaves this process: errors are
// sanitized before they reach the client.
//
// Node builtins only; no runtime dependencies.
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { readFile, writeFile, mkdir } from "node:fs/promises"
import { join, dirname } from "node:path"
import { homedir } from "node:os"

const execFileAsync = promisify(execFile)

const API_PREFIX = "/api/dsh-fireworks-nexus-provider"
const KEYCHAIN_SERVICE = "FireworksAI"
const KEYCHAIN_ACCOUNT = "fireworks-api-key"
const REQUEST_TIMEOUT_MS = 10_000
const CACHE_TTL_MS = 60_000
const SETTINGS_PATH = join(homedir(), ".dsh", "fireworks-nexus-provider.json")
// The pre-rename file is the read fallback (see readSettings) so an upgrade
// keeps the user's display choices; writes always target the new path.
const LEGACY_SETTINGS_PATH = join(homedir(), ".dsh", "nexus-usage-panel.json")
const SPEND_STYLES = ["grid", "table"]

const inject = ["webServer"]

const TIERS = { PRO: "pro", TEAMS: "teams", ENTERPRISE: "enterprise" }

// ---------------------------------------------------------------------------
// credential + account discovery
// ---------------------------------------------------------------------------

/** The stored Nexus key, read fresh on 401. Never logged, never returned. */
async function readKeychainKey() {
  try {
    const { stdout } = await execFileAsync("security", [
      "find-generic-password",
      "-s", KEYCHAIN_SERVICE,
      "-a", KEYCHAIN_ACCOUNT,
      "-w",
    ], { timeout: 60_000 })
    const key = String(stdout).trim()
    if (!key) throw new Error("keychain item is empty")
    return key
  } catch (error) {
    // security's stderr carries the reason (e.g. "User interaction is not
    // allowed" when the item's ACL requires a prompt from this process). The
    // key itself never appears on stderr.
    const stderr = String(error?.stderr ?? "").trim()
    const detail = stderr ? ` (${stderr})` : ""
    throw new Error(`Nexus keychain key unreadable${detail}`)
  }
}

/**
 * Identity from a verifyApiKey response's headers (`x-fireworks-account-id`,
 * `x-fireworks-developer-email`): works with both fetch Headers and plain
 * objects, and answers null when the gateway named nothing.
 */
export function identityFromHeaders(headers) {
  const get = (name) => {
    if (!headers) return undefined
    if (typeof headers.get === "function") {
      const value = headers.get(name) ?? headers.get(name.toLowerCase())
      if (value != null) return String(value)
    }
    return headers[name] ?? headers[name.toLowerCase()]
  }
  const accountId = String(get("x-fireworks-account-id") ?? "").trim() || undefined
  const email = String(get("x-fireworks-developer-email") ?? "").trim() || undefined
  return accountId || email ? { accountId, email } : null
}

/** Who the key belongs to: the gateway's verifyApiKey answers in headers. */
export async function verifyApiKey({ key, fetch: fetchImpl = globalThis.fetch, base = gatewayBase() } = {}) {
  const response = await fetchImpl(`${base}/verifyApiKey`, {
    headers: { Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (!response.ok) throw await apiError(response)
  const identity = identityFromHeaders(response.headers)
  if (!identity?.accountId) throw new Error("Fireworks didn't name the account for this key.")
  return identity
}

/** The account read reduced to header material: display name + a confirmed email. */
export function accountIdentity(account) {
  if (!account || typeof account !== "object") return null
  const displayName = typeof account.displayName === "string" && account.displayName ? account.displayName : undefined
  const email = typeof account.email === "string" && account.email ? account.email : undefined
  return displayName || email ? { displayName, email } : null
}

/** The member record matching the key's email, as a validated user path. */
export function userPathFromDirectory(rows, email) {
  if (!email) return undefined
  const named = (row) => (typeof row?.name === "string" && /^accounts\/[^/]+\/users\/[^/]+$/.test(row.name) ? row.name : undefined)
  const wanted = String(email).toLowerCase()
  const users = Array.isArray(rows) ? rows : Array.isArray(rows?.users) ? rows.users : []
  return users.find((row) => typeof row?.email === "string" && row.email.toLowerCase() === wanted && named(row))?.name
    ?? (users.length === 1 ? named(users[0]) : undefined)
}

/** The REST base the CLI uses: its gateway override, else Fireworks. */
export function gatewayBase(env = process.env) {
  const base = env.NEXUS_GATEWAY_URL?.trim() || "https://api.fireworks.ai"
  return base.replace(/\/+$/, "")
}

// ---------------------------------------------------------------------------
// response shaping (mirrors the desktop app's usage.mjs semantics)
// ---------------------------------------------------------------------------

/** The plan that hasn't ended, if any: an account has at most one. */
export function currentPlan(plans) {
  const plan = (plans ?? []).find((candidate) => candidate?.state && candidate.state !== "ENDED")
  if (!plan || !TIERS[plan.tier]) return null
  return {
    tier: TIERS[plan.tier],
    state: plan.state,
    periodStart: plan.currentPeriodStartTime ?? null,
    periodEnd: plan.currentPeriodEndTime ?? null,
  }
}

const windowOf = (window) => (window
  ? {
      usedPercent: Number(window.usedPercent ?? 0),
      startTime: window.startTime ?? null,
      endTime: window.endTime ?? null,
    }
  : null)

/** Pro/Teams seat usage: monthly + 5-hour rolling (session) window percents. */
export function seatUsage(usage) {
  if (!usage?.monthly) return null
  return { monthly: windowOf(usage.monthly), session: windowOf(usage.rollingWindow) }
}

/** A proto Duration in JSON ("18000s", "1.5s") as seconds. */
export function durationSeconds(value) {
  const match = /^(-?\d+(?:\.\d+)?)s$/.exec(String(value ?? ""))
  return match ? Number(match[1]) : 0
}

/**
 * Ultra-fast's status as the Nexus app reads it. `receivedAt` is the local
 * receive time; the server's readTime corrects activeWindow for clock skew.
 */
export function ultrafastStatus(body, receivedAt) {
  if (!body?.featureAvailable) return { available: false }
  const stamp = (value) => (typeof value === "string" ? Date.parse(value) : NaN)
  const readTime = stamp(body.readTime)
  const received = Number(receivedAt)
  const skew = Number.isFinite(readTime) && Number.isFinite(received) ? readTime - received : 0
  const start = stamp(body.activeWindow?.startTime)
  const end = stamp(body.activeWindow?.endTime)
  const window = Number.isFinite(start) && Number.isFinite(end) && end > start
    ? {
        id: body.activeWindow.startTime,
        startTime: new Date(start - skew).toISOString(),
        endTime: new Date(end - skew).toISOString(),
      }
    : null
  return { available: true, window, bankedSeconds: durationSeconds(body.bankedDuration) }
}

/** gRPC status code in an error body; 9 = FAILED_PRECONDITION. */
async function apiError(response) {
  const body = await response.json().catch(() => null)
  const error = new Error(
    response.status === 401 || response.status === 403
      ? "Fireworks didn't accept this key for usage."
      : `Fireworks answered ${response.status}.`)
  error.status = response.status
  error.code = body?.code
  return error
}

// ---------------------------------------------------------------------------
// Milestone 2: spend-by-model breakdown + savings
// ---------------------------------------------------------------------------

/** google.type.Money as a number of currency units. */
export function moneyValue(money) {
  if (!money) return 0
  return Number(money.units ?? 0) + Number(money.nanos ?? 0) / 1e9
}

const dayKey = (time) => new Date(time).toISOString().slice(0, 10)

/**
 * usageCosts rows (grouped DAY+MODEL, scope SELF) reduced to what the panel
 * draws: per-model totals sorted desc, per-day totals, overall total. Rows
 * carry Money subtotals only — token counts are not exposed.
 */
export function spendSummary(rows, { completeness = null, widened = false } = {}) {
  const totals = {}
  const days = {}
  let currency = "USD"

  for (const row of rows ?? []) {
    const amount = moneyValue(row?.subtotal)
    if (!amount) continue
    const model = row?.dimensions?.model || "other"
    currency = row.subtotal?.currencyCode || currency
    totals[model] = (totals[model] ?? 0) + amount
    const date = row?.dimensions?.startTime && dayKey(row.dimensions.startTime)
    if (date) days[date] = (days[date] ?? 0) + amount
  }

  return {
    currency,
    total: Object.values(totals).reduce((sum, n) => sum + n, 0),
    models: Object.entries(totals).sort(([, a], [, b]) => b - a).map(([model, total]) => ({ model, total })),
    days: Object.entries(days).sort(([a], [b]) => a.localeCompare(b)).map(([date, total]) => ({ date, total })),
    completeness,
    widened,
  }
}

/** Day × model series shared by the Analytics cost and token-estimate views. */
export function seriesSummary(rows, valueOf = (row) => moneyValue(row?.subtotal)) {
  const totals = {}
  const daily = {}
  let currency = "USD"
  for (const row of rows ?? []) {
    const total = Number(valueOf(row)) || 0
    if (!total) continue
    const model = row?.dimensions?.model || "other"
    currency = row?.subtotal?.currencyCode || currency
    totals[model] = (totals[model] ?? 0) + total
    const stamp = row?.dimensions?.startTime
    const parsed = stamp ? new Date(stamp) : null
    if (!parsed || !Number.isFinite(parsed.getTime())) continue
    const date = parsed.toISOString().slice(0, 10)
    const day = daily[date] ?? (daily[date] = { total: 0, models: {} })
    day.total += total
    day.models[model] = (day.models[model] ?? 0) + total
  }
  return {
    currency,
    total: Object.values(totals).reduce((sum, value) => sum + value, 0),
    models: Object.entries(totals).sort(([, a], [, b]) => b - a).map(([model, total]) => ({ model, total })),
    days: Object.entries(daily).sort(([a], [b]) => a.localeCompare(b)).map(([date, day]) => ({
      date,
      total: day.total,
      models: Object.entries(day.models).sort(([, a], [, b]) => b - a).map(([model, total]) => ({ model, total })),
    })),
  }
}

/**
 * Catalog model ids/aliases → blended dollars per 1M tokens. The estimate
 * assumes a 1:1 uncached-input:output mix; it is not a measured token count.
 */
export function catalogRates(rows) {
  const rates = {}
  for (const row of rows ?? []) {
    let input
    let output
    for (const price of row?.pricing ?? []) {
      const amount = typeof price?.amount === "object" ? moneyValue(price.amount) : Number(price?.amount)
      if (!Number.isFinite(amount) || amount < 0) continue
      const sku = String(price?.sku ?? "")
      if (/^LLM input tokens \(uncached\)$/i.test(sku)) input = amount
      else if (/^LLM input tokens \(cached\)$/i.test(sku) && input == null) input = amount
      else if (/^LLM output tokens$/i.test(sku)) output = amount
    }
    if (!Number.isFinite(input) || !Number.isFinite(output) || input + output <= 0) continue
    const rate = (input + output) / 2
    for (const id of [row?.name, row?.id, row?.usage_identifier, ...(Array.isArray(row?.aliases) ? row.aliases : [])]) {
      if (typeof id !== "string" || !id) continue
      rates[id] = rate
      rates[id.split("/").pop()] = rate
    }
  }
  return rates
}

/** Estimated token series from billed rows; unrated models are disclosed. */
export function estimatedTokens(rows, rates) {
  const unrated = new Set()
  const rated = []
  for (const row of rows ?? []) {
    const model = row?.dimensions?.model || "other"
    const spend = moneyValue(row?.subtotal)
    if (!spend) continue
    const rate = Number(rates?.[model] ?? rates?.[model.split("/").pop()])
    if (!Number.isFinite(rate) || rate <= 0) {
      unrated.add(model)
      continue
    }
    rated.push({ dimensions: row.dimensions, tokenCount: (spend / rate) * 1e6 })
  }
  const { currency: _currency, ...series } = seriesSummary(rated, (row) => row.tokenCount)
  return { ...series, unit: "tokens", estimated: true, unrated: [...unrated].sort() }
}

/**
 * usageSavings DAY rows (the pipeline that is current while usageCosts
 * attribution lags) reduced to per-day actual spend. Rows carry no model
 * dimension on this plan — grouping savings by MODEL is plan-gated — so this
 * is a spend timeline, not a breakdown.
 */
export function spendDays(rows) {
  const totals = {}
  let currency = "USD"
  for (const row of rows ?? []) {
    const amount = moneyValue(row?.actualTotalCost)
    if (!amount) continue
    const date = row?.dimensions?.startDate
    if (!date?.year || !date?.month || !date?.day) continue
    currency = row?.actualTotalCost?.currencyCode || currency
    const key = `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`
    totals[key] = (totals[key] ?? 0) + amount
  }
  return {
    currency,
    total: Object.values(totals).reduce((sum, n) => sum + n, 0),
    days: Object.entries(totals).sort(([a], [b]) => a.localeCompare(b)).map(([date, total]) => ({ date, total })),
  }
}

/** The web app's Analytics baseline: usage priced against Opus 5.5. */
export const SAVINGS_BASELINE = { provider: "PROVIDER_ANTHROPIC", id: "claude-opus-5-5" }

/** A model's display name from its id: `claude-opus-5-5` → `Claude Opus 5.5`. */
export function savingsModelName(name) {
  return (String(name).split("/").pop() || String(name))
    .replace(/(^|[-_])(\d{1,2})-(\d{1,2})(?=$|[-_])/g, "$1$2.$3")
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => {
      const versioned = word.replace(/(\d)p(\d)/g, "$1.$2")
      if (/^[a-z]?\d/i.test(versioned) || !/[aeiouy]/i.test(versioned)) return versioned.toUpperCase()
      return versioned.charAt(0).toUpperCase() + versioned.slice(1)
    })
    .join(" ")
}

const savingsRow = (row) => ({
  actual: moneyValue(row?.actualTotalCost),
  baseline: moneyValue(row?.baselineCost),
  saved: moneyValue(row?.estimatedSavings),
  savedFraction: row?.estimatedSavingsFraction ?? null,
  cacheHitFraction: row?.cacheHitRateFraction ?? null,
  currency: row?.actualTotalCost?.currencyCode || row?.estimatedSavings?.currencyCode || "USD",
})

const protoDate = (date) => ({ year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() })

/** Why savings can't be shown: 403 admin-only, FAILED_PRECONDITION while off. */
export function savingsStatus(error) {
  if (error?.status === 403) return "admin-only"
  if (error?.code === 9) return "not-enabled"
  return "error"
}

/** The billing-period spend range: plan start (if underway) else this calendar month, through now. */
export function spendRange(plan, now = new Date()) {
  const periodStart = plan?.periodStart ? new Date(plan.periodStart) : null
  const start = periodStart && periodStart <= now ? periodStart : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  return { start, now }
}

/** A daily-spend display style: "grid" (GitHub-style event grid, the default) or "table". */
export function spendStyleValue(value) {
  return SPEND_STYLES.includes(value) ? value : "grid"
}

/** Whether the ambient composer pill is shown: off only when explicitly false. */
export function pillValue(value) {
  return value !== false
}

// ---------------------------------------------------------------------------
// display settings (persisted under ~/.dsh/fireworks-nexus-provider.json)
// ---------------------------------------------------------------------------

/** The saved display settings; a missing or malformed file answers the
  * defaults. The pre-rename ~/.dsh/nexus-usage-panel.json is read when the
  * new file is missing or malformed, so a rename keeps the user's choices;
  * the first write lands at the new path and wins from then on. */
export async function readSettings(path = SETTINGS_PATH, legacyPath = LEGACY_SETTINGS_PATH) {
  for (const candidate of [path, legacyPath]) {
    if (!candidate) continue
    try {
      const raw = JSON.parse(await readFile(candidate, "utf8"))
      return { spendStyle: spendStyleValue(raw?.spendStyle), pill: pillValue(raw?.pill) }
    } catch {
      // missing or malformed — fall through to the next candidate
    }
  }
  return { spendStyle: spendStyleValue(null), pill: pillValue(null) }
}

/** Persist the display settings. */
export async function writeSettings(settings, path = SETTINGS_PATH) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, JSON.stringify(settings, null, 2) + "\n")
}

/** Read a JSON request body, bounded to a small limit. */
function readJsonBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let body = ""
    req.on("data", (chunk) => {
      body += chunk
      if (body.length > limit) {
        reject(new Error("request body too large"))
        req.destroy()
      }
    })
    req.on("end", () => {
      try { resolve(JSON.parse(body || "{}")) } catch (error) { reject(error) }
    })
    req.on("error", reject)
  })
}

/**
 * Read Overview's numbers with the stored key. The account behind the key is
 * discovered over the gateway itself (verifyApiKey headers, then the account +
 * users reads) — nothing on disk is consulted. Every part is read on its own,
 * so one failing read leaves the others on screen — the same per-part failure
 * policy as the desktop app's Overview. Pass `identity` (a previous result's
 * `identity` value) to skip the discovery reads.
 */
export async function readUsage({ key, identity, fetch: fetchImpl = globalThis.fetch, base = gatewayBase(), now = new Date() } = {}) {
  const failed = (error) => ({
    error: error?.name === "TimeoutError" ? "Fireworks took too long to answer." : error?.message || "Couldn't reach Fireworks.",
    ...(error?.status ? { status: error.status } : {}),
  })

  const call = async (path, init = {}) => {
    const headers = { Authorization: `Bearer ${key}` }
    if (init.body) headers["Content-Type"] = "application/json"
    const response = await fetchImpl(`${base}/v1/${path}`, {
      ...init, headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!response.ok) throw await apiError(response)
    return response.json()
  }

  const result = { ok: true, checkedAt: now.toISOString(), identity: null, identityError: null, plan: null, planError: null, seat: null, seatError: null, ultrafast: null }

  // Identity discovery: verifyApiKey names the account + email in headers; the
  // account read adds the display name; the users directory resolves the user
  // path the seat read needs. Only the first step is required — the rest are
  // context that fails silently.
  const known = {
    accountId: identity?.accountId,
    userName: identity?.userName,
    email: identity?.email,
    displayName: identity?.displayName,
  }
  if (!known.accountId) {
    try {
      const verified = await verifyApiKey({ key, fetch: fetchImpl, base })
      known.accountId = verified.accountId
      known.email = known.email || verified.email
    } catch (error) {
      result.identityError = failed(error)
    }
  }
  const account = known.accountId ? `accounts/${known.accountId}` : undefined
  if (account && !known.displayName) {
    try {
      const detail = accountIdentity(await call(`${account}`))
      if (detail) {
        known.displayName = known.displayName || detail.displayName
        known.email = known.email || detail.email
      }
    } catch {} // header context only — never dim the meters for it
  }
  if (account && !known.userName && known.email) {
    try {
      const directory = await call(`${account}/users?filter=email="${known.email}"&pageSize=2`)
      known.userName = userPathFromDirectory(directory, known.email)
    } catch {} // the seat part states it couldn't resolve the user path
  }
  if (known.accountId) {
    result.identity = {
      accountId: known.accountId,
      ...(known.email ? { email: known.email } : {}),
      ...(known.displayName ? { displayName: known.displayName } : {}),
      ...(known.userName ? { userName: known.userName } : {}),
    }
  }

  const user = known.userName && /^accounts\/[^/]+\/users\/[^/]+$/.test(known.userName) ? known.userName : undefined

  const planPromise = account
    ? call(`${account}/nexusPlans?pageSize=10`).then((body) => currentPlan(body.nexusPlans)).catch(failed)
    : Promise.resolve({ error: "No Nexus account found on this machine." })
  result.plan = await planPromise

  const tier = result.plan && !result.plan.error ? result.plan.tier : null
  // Pro and Teams show the month and the session. Fireworks answers Enterprise
  // FAILED_PRECONDITION ("no active Pro or Team plan"), so it isn't asked.
  const seat = (tier === "pro" || tier === "teams")
    ? (user
        ? call(`${user}/nexusPlanUsage`).then((body) => seatUsage(body)).catch(failed)
        : Promise.resolve({ error: "No Nexus user path known; sign in with the Nexus app." }))
    : Promise.resolve(null)

  // Ultra-fast is account-scoped and independent of the seat meters. The
  // snapshot's `now` is the receive-time reference, keeping skew correction
  // deterministic for injected clocks. 404 / FAILED_PRECONDITION means the
  // account simply doesn't have the feature, not that the usage read failed.
  const ultrafast = account
    ? call(`${account}/nexusUltrafastStatus`)
      .then((body) => ultrafastStatus(body, now.getTime()))
      .catch((error) => (error?.status === 404 || error?.code === 9 ? { available: false } : failed(error)))
    : Promise.resolve(null)

  const [seatResult, ultrafastResult] = await Promise.all([seat, ultrafast])
  result.seat = seatResult
  result.ultrafast = ultrafastResult

  // Milestone 2 reads: per-model/day spend and savings vs the baseline model.
  // Both are optional context; each fails on its own without dimming the meters.
  const range = spendRange(result.plan && !result.plan.error ? result.plan : null, now)
  let analyticsRows = []

  result.breakdown = account
    ? await (async () => {
        const query = async (start) => {
          const rows = []
          let pageToken = ""
          let completeness = null
          for (let page = 0; page < 5; page += 1) {
            const body = await call(`${account}/usageCosts:query`, {
              method: "POST",
              body: JSON.stringify({ startTime: start.toISOString(), endTime: now.toISOString(), scope: "SELF", groupBy: ["DAY", "MODEL"], pageToken }),
            })
            rows.push(...(body.rows ?? []))
            completeness = body.attributionCompleteness ?? completeness
            pageToken = body.nextPageToken ?? ""
            if (!pageToken) break
          }
          return { rows, completeness }
        }

        const period = await query(range.start)
        analyticsRows = period.rows
        let summary = spendSummary(period.rows, { completeness: period.completeness })
        // Attribution lags the meters (INCOMPLETE with no rows early in a
        // period), so an empty period read is retried once over a wider
        // window: prior-period rows already attributed still get displayed.
        if (!summary.models.length && summary.completeness === "INCOMPLETE") {
          try {
            const wide = await query(new Date(now.getTime() - 30 * 86_400_000))
            const wideSummary = spendSummary(wide.rows, { completeness: wide.completeness, widened: true })
            if (wideSummary.models.length) {
              summary = wideSummary
              analyticsRows = wide.rows
            }
          } catch {} // keep the empty period summary rather than failing the part
        }
        return summary
      })().catch(failed)
    : null

  // Analytics reuses the exact DAY+MODEL rows behind the spend breakdown. The
  // website's own BFF routes need a browser session and cannot be called with
  // this key. Requests are not exposed by the gateway; tokens are explicitly
  // estimated from spend and the public model catalog's blended token rate.
  if (!account) {
    result.analytics = null
  } else {
    const analyticsBase = {
      startTime: (result.breakdown?.widened ? new Date(now.getTime() - 30 * 86_400_000) : range.start).toISOString(),
      endTime: now.toISOString(),
      timeZone: "UTC",
      scope: "SELF",
      groupBy: ["DAY", "MODEL"],
      completeness: result.breakdown?.completeness ?? null,
      widened: result.breakdown?.widened ?? false,
    }
    if (result.breakdown?.error) {
      result.analytics = {
        ...analyticsBase,
        error: result.breakdown.error,
        ...(result.breakdown.status ? { status: result.breakdown.status } : {}),
      }
    } else {
      const cost = seriesSummary(analyticsRows)
      let tokens
      if (!cost.models.length) {
        tokens = { error: "No billed model usage is available for token estimates." }
      } else {
        try {
          const catalog = []
          let pageToken = ""
          for (let page = 0; page < 5; page += 1) {
            const query = `serverless/models?use_cases=coding&pageSize=100${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`
            const body = await call(query)
            catalog.push(...(body.data ?? body.models ?? []))
            pageToken = body.nextPageToken ?? ""
            if (!pageToken) break
          }
          tokens = estimatedTokens(analyticsRows, catalogRates(catalog))
          if (!tokens.models.length) tokens = { error: "No catalog pricing is available for the models in this period." }
        } catch (error) {
          tokens = failed(error)
        }
      }
      result.analytics = {
        ...analyticsBase,
        views: {
          cost,
          tokens,
          requests: { error: "Fireworks doesn't expose request counts; the gateway reports spend only." },
        },
      }
    }
  }

  const savingsStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  const savingsEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1))
  result.savings = account
    ? await call(`${account}/usageSavings:query`, {
        method: "POST",
        body: JSON.stringify({ startDate: protoDate(savingsStart), endDate: protoDate(savingsEnd), baseline: SAVINGS_BASELINE, scope: "SELF", timeDimension: "DAY", pageSize: 1000 }),
      })
        .then((body) => ({
          status: "ready",
          month: savingsRow(body.total),
          baselineLabel: savingsModelName(body?.basis?.baselineModelId || SAVINGS_BASELINE.id),
          // Live per-day spend from the savings rows — current even while the
          // usageCosts attribution pipeline is still INCOMPLETE.
          spend: spendDays(body.usageSavings),
        }))
        .catch((error) => ({ status: savingsStatus(error) }))
    : null

  return result
}

// ---------------------------------------------------------------------------
// web routes
// ---------------------------------------------------------------------------

function sendJson(res, code, payload) {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8" })
  res.end(JSON.stringify(payload))
}

export function apply(ctx, config) {
  const cfg = config ?? {}
  if (cfg.enabled === false) return

  let cache = { at: 0, value: null }
  let inflight = null
  let key = undefined
  let identity = null

  async function ensureKey() {
    if (key) return key
    key = cfg.apiKey || process.env.FIREWORKS_NEXUS_KEY || await readKeychainKey()
    return key
  }

  async function snapshot() {
    const now = new Date()
    if (cache.value && now.getTime() - cache.at < CACHE_TTL_MS) return cache.value
    if (!inflight) {
      inflight = (async () => {
        try {
          const value = await readUsage({
            key: await ensureKey(),
            identity,
            base: cfg.gatewayBase || gatewayBase(),
          })
          // Cache the discovered identity so each snapshot costs one read, not
          // a fresh verifyApiKey + account + users round-trip.
          if (value?.identity) identity = value.identity
          cache = { at: Date.now(), value }
          return value
        } finally {
          inflight = null
        }
      })()
    }
    return inflight
  }

  const routes = [
    {
      kind: "exact",
      path: `${API_PREFIX}/usage`,
      handler: async (req, res) => {
        try {
          const value = await snapshot()
          // A stored key can be revoked; forget it (and the identity minted for
          // it) so the next read re-mints from the keychain. A failed part
          // carries the error (and status) in place: plan.error / seat.error.
          if (value?.plan?.status === 401 || value?.seat?.status === 401 || value?.ultrafast?.status === 401 || value?.identityError?.status === 401 || value?.breakdown?.status === 401 || value?.analytics?.status === 401 || value?.analytics?.views?.tokens?.status === 401) {
            key = undefined
            identity = null
          }
          sendJson(res, 200, value)
        } catch (error) {
          sendJson(res, 500, { ok: false, error: String(error?.message ?? error) })
        }
      },
    },
    {
      // Display settings: GET answers the saved style, POST persists a new one.
      kind: "exact",
      path: `${API_PREFIX}/config`,
      handler: async (req, res) => {
        try {
          if (req.method === "POST") {
            const body = await readJsonBody(req)
            if (body.spendStyle !== undefined && !SPEND_STYLES.includes(body.spendStyle)) {
              sendJson(res, 400, { ok: false, error: 'spendStyle must be "grid" or "table"' })
              return
            }
            if (body.pill !== undefined && typeof body.pill !== "boolean") {
              sendJson(res, 400, { ok: false, error: "pill must be a boolean" })
              return
            }
            const current = await readSettings()
            const settings = {
              spendStyle: body.spendStyle === undefined ? current.spendStyle : spendStyleValue(body.spendStyle),
              pill: body.pill === undefined ? current.pill : pillValue(body.pill),
            }
            await writeSettings(settings)
            sendJson(res, 200, { ok: true, ...settings })
          } else {
            sendJson(res, 200, { ok: true, ...(await readSettings()) })
          }
        } catch (error) {
          sendJson(res, 500, { ok: false, error: String(error?.message ?? error) })
        }
      },
    },
  ]

  ctx.effect(() => {
    const disposers = routes.map((route) => ctx.webServer.register(route))
    return () => {
      for (const dispose of disposers) dispose()
    }
  })
}

const __testing = { currentPlan, seatUsage, durationSeconds, ultrafastStatus, gatewayBase, verifyApiKey, identityFromHeaders, accountIdentity, userPathFromDirectory, readUsage, spendSummary, seriesSummary, catalogRates, estimatedTokens, spendDays, savingsModelName, savingsStatus, spendRange, moneyValue, spendStyleValue, pillValue, readSettings, writeSettings }

export { __testing, API_PREFIX, inject }
