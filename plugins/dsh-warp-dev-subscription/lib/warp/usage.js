/**
 * Shape Warp's usage payload for the panel.
 *
 * Pure functions only: the numeric wrangling the tests pin, separate from the
 * HTTP call that produces the payload.
 */

/** Summarized AI credit state, in the vocabulary the panel renders. */
export function creditState(availability) {
  if (!availability || typeof availability !== "object") return "unknown"
  const { available, denialReason } = availability
  if (available === true) return "available"
  switch (String(denialReason ?? "").toUpperCase()) {
    case "NO_CREDITS":
    case "OVERAGE":
      return "exhausted"
    case "PLAN_LIMIT":
      return "plan-limit"
    case "NONE":
      return available === false ? "unavailable" : "unknown"
    default:
      return "unknown"
  }
}

/** "MONTHLY" → "Monthly", "FIVE_HOURS" → "Every 5 hours". */
export function refreshLabel(duration) {
  switch (String(duration ?? "").toUpperCase()) {
    case "MONTHLY": return "Monthly"
    case "WEEKLY": return "Weekly"
    case "DAILY": return "Daily"
    case "EVERY_TWO_WEEKS": return "Every 2 weeks"
    case "FIVE_HOURS": return "Every 5 hours"
    case "": return ""
    default: {
      const words = String(duration).toLowerCase().replace(/_/g, " ")
      return words.charAt(0).toUpperCase() + words.slice(1)
    }
  }
}

/** "BUILD" → "Build", "PRO" → "Pro". */
export function planLabel(customerType) {
  const raw = String(customerType ?? "").trim()
  if (!raw) return ""
  return raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase()
}

/**
 * A fraction of the period used, clamped to [0, 1], or null when the plan is
 * unlimited / has no usable counters.
 */
export function usedFraction(used, limit, isUnlimited) {
  if (isUnlimited) return null
  const total = Number(limit)
  const spent = Number(used)
  if (!Number.isFinite(total) || total <= 0) return null
  if (!Number.isFinite(spent) || spent < 0) return 0
  return Math.min(1, spent / total)
}

/** Both request-count and dollar meters for one billing window. */
export function usageWindows(info) {
  if (!info || typeof info !== "object") return []
  const windows = [{
    key: "requests",
    label: "AI requests",
    isUnlimited: info.isUnlimited === true,
    used: Number(info.requestsUsedSinceLastRefresh ?? 0),
    limit: Number(info.requestLimit ?? 0),
    unit: "requests",
  }, {
    key: "credits",
    label: "AI credits",
    isUnlimited: false,
    used: Number(info.usageCentsUsedSinceLastRefresh ?? 0),
    limit: Number(info.includedUsageCents ?? 0),
    unit: "cents",
  }]
  for (const window of windows) {
    window.fraction = usedFraction(window.used, window.limit, window.isUnlimited)
  }
  return windows
}

/** Voice + codebase-index extras, shown as a secondary list. */
export function extras(info) {
  if (!info || typeof info !== "object") return []
  const rows = []
  rows.push({
    key: "voice",
    label: "Voice requests",
    value: info.isUnlimitedVoice ? "Unlimited" : `${Number(info.voiceRequestsUsedSinceLastRefresh ?? 0)} / ${Number(info.voiceRequestLimit ?? 0)}`,
  })
  rows.push({
    key: "codebase",
    label: "Codebase indices",
    value: info.isUnlimitedCodebaseIndices ? "Unlimited" : `${Number(info.maxCodebaseIndices ?? 0)} max`,
  })
  return rows
}

/**
 * Reduce one GraphQL usage payload to the panel's snapshot.
 * Missing sections become null rather than throwing, so a partial read still
 * paints what it has.
 */
export function shapeUsage(data, { checkedAt = new Date().toISOString() } = {}) {
  const user = data?.user?.user && typeof data.user.user === "object" ? data.user.user : null
  const info = user?.requestLimitInfo && typeof user.requestLimitInfo === "object" ? user.requestLimitInfo : null
  const availability = user?.aiCreditAvailability && typeof user.aiCreditAvailability === "object"
    ? user.aiCreditAvailability
    : null
  const billing = user?.billingMetadata && typeof user.billingMetadata === "object" ? user.billingMetadata : null
  const workspace = Array.isArray(user?.workspaces) ? user.workspaces[0] : undefined
  const cycle = workspace?.billingCycleUsageHistory && typeof workspace.billingCycleUsageHistory === "object"
    ? workspace.billingCycleUsageHistory
    : null

  return {
    ok: Boolean(info || availability),
    checkedAt,
    workspace: workspace && typeof workspace.name === "string"
      ? { uid: workspace.uid ?? null, name: workspace.name }
      : null,
    plan: {
      customerType: billing?.customerType ?? null,
      label: planLabel(billing?.customerType),
      delinquency: billing?.delinquencyStatus ?? null,
    },
    credits: availability
      ? { state: creditState(availability), source: availability.creditSource ?? null, denialReason: availability.denialReason ?? null }
      : null,
    windows: usageWindows(info),
    extras: extras(info),
    period: {
      start: cycle?.currentPeriodStart ?? null,
      end: cycle?.currentPeriodEnd ?? null,
      nextRefresh: info?.nextRefreshTime ?? null,
      cadence: refreshLabel(info?.requestLimitRefreshDuration),
    },
  }
}

/** Identity summary from the identity query. */
export function shapeIdentity(data) {
  const user = data?.user?.user && typeof data.user.user === "object" ? data.user.user : null
  const workspace = Array.isArray(user?.workspaces) ? user.workspaces[0] : undefined
  return {
    ok: Boolean(workspace),
    workspace: workspace && typeof workspace.name === "string" ? workspace.name : null,
  }
}

/** Test hooks: every pure helper above. */
export const __testing = {
  creditState,
  refreshLabel,
  planLabel,
  usedFraction,
  usageWindows,
  extras,
  shapeUsage,
  shapeIdentity,
}
