// Client render test: evaluate the bundle with stubbed window/require, drive
// apply() through a fake slots ledger, and render the registered component
// with a fake fetch. Walks the element tree and asserts the dashboard text.
// This catches render-time ReferenceErrors (e.g. misnamed JSX runtime) that a
// syntax check cannot.
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const source = await readFile(join(here, "..", "lib", "client.js"), "utf8")

// ---- stubs ----------------------------------------------------------------

const analyticsViews = Object.fromEntries([
  ["cost", 1.5],
  ["requests", 120],
  ["tokens", 1_250_000],
].map(([metric, total]) => [metric, {
  currency: metric === "cost" ? "USD" : undefined,
  models: [{ model: "accounts/fireworks/models/glm-5p3", total: total * 0.75 }, { model: "accounts/fireworks/models/kimi-k2p5", total: total * 0.25 }],
  days: [
    { date: "2026-11-03", total: total * 0.4, models: [{ model: "accounts/fireworks/models/glm-5p3", total: total * 0.3 }, { model: "accounts/fireworks/models/kimi-k2p5", total: total * 0.1 }] },
    { date: "2026-11-04", total: total * 0.6, models: [{ model: "accounts/fireworks/models/glm-5p3", total: total * 0.45 }, { model: "accounts/fireworks/models/kimi-k2p5", total: total * 0.15 }] },
  ],
}]))
analyticsViews.tokens.estimated = true
analyticsViews.tokens.unrated = ["accounts/fireworks/models/unpriced-test"]

const USAGE = {
  ok: true,
  checkedAt: "2026-11-04T00:00:00Z",
  identity: { accountId: "acct", email: "brady@example.com", displayName: "Brady", userName: "accounts/acct/users/u1" },
  identityError: null,
  plan: { tier: "pro", state: "ACTIVE", periodStart: "2026-11-03T00:00:00Z", periodEnd: "2026-12-03T00:00:00Z" },
  planError: null,
  seat: {
    monthly: { usedPercent: 2.57, startTime: "2026-11-03T00:00:00Z", endTime: "2026-12-03T00:00:00Z" },
    session: { usedPercent: 12.86, startTime: "2026-11-04T00:17:52Z", endTime: "2026-11-04T05:17:52Z" },
  },
  seatError: null,
  ultrafast: {
    available: true,
    window: { id: "2026-11-04T00:00:00Z", startTime: "2026-11-04T00:00:00Z", endTime: "2026-11-04T04:00:00Z" },
    bankedSeconds: 300,
  },
  breakdown: {
    currency: "USD", total: 1.5, completeness: "COMPLETE",
    models: [{ model: "accounts/fireworks/models/glm-5p3", total: 1 }, { model: "accounts/fireworks/models/kimi-k2p5", total: 0.5 }],
    days: [],
  },
  savings: { status: "ready", baselineLabel: "Claude Opus 5.5", month: { saved: 6.64, savedFraction: 0.67, cacheHitFraction: 0.95, currency: "USD" }, spend: { currency: "USD", total: 11.75, days: [{ date: "2026-11-03", total: 4.25 }, { date: "2026-11-04", total: 7.5 }] } },
  analytics: {
    scope: "TEAM",
    endTime: "2026-11-04T23:59:59Z",
    views: analyticsViews,
  },
}

const CONFIG = { ok: true, spendStyle: "grid" }
const configPosts = []
globalThis.fetch = async (url, init) => {
  const target = String(url)
  if (target.includes("/api/dsh-fireworks-nexus-provider/config")) {
    assert.ok(!init?.method || init.method === "POST", `unexpected config method ${init?.method}`)
    if (init?.method === "POST") {
      const body = JSON.parse(init.body)
      assert.ok(Object.keys(body).length === 1, "config POST carries one setting")
      assert.ok(body.spendStyle !== undefined || body.pill !== undefined, "known config fields only")
      configPosts.push(body)
      return { json: async () => ({ ok: true, ...body }) }
    }
    return { json: async () => CONFIG }
  }
  assert.ok(target.includes("/api/dsh-fireworks-nexus-provider/usage"), `unexpected fetch ${target}`)
  return { json: async () => USAGE }
}
globalThis.setInterval = () => 0
globalThis.clearInterval = () => {}

let rerender = null
let stateSlots = []
let refSlots = []
let stateCursor = 0
let effectRan = false

/** Remount the fake component tree with optional slot-0 state. */
const resetHooks = (first) => {
  stateSlots = first === undefined ? [] : [first]
  refSlots = []
  stateCursor = 0
}

/** Slot-indexed hook fakes: one component instance per render pass, so a
  * component may call useState/useRef several times in a stable order, and
  * refs persist across re-renders like React's. */
const fakeReact = {
  useState(init) {
    const index = stateCursor++
    if (!(index in stateSlots)) stateSlots[index] = typeof init === "function" ? init() : init
    return [stateSlots[index], (v) => { stateSlots[index] = typeof v === "function" ? v(stateSlots[index]) : v; rerender?.() }]
  },
  useEffect(fn) {
    if (!effectRan) { effectRan = true; fn() }
  },
  useRef(init) {
    const index = stateCursor++
    if (!(index in refSlots)) refSlots[index] = { current: init }
    return refSlots[index]
  },
}

const fakeJsx = {
  jsx: (type, props, key) => ({ type, props: props ?? {}, key }),
  jsxs: (type, props, key) => ({ type, props: props ?? {}, key }),
}

const fakeRequire = (name) => {
  if (name === "react") return fakeReact
  if (name === "react/jsx-runtime") return fakeJsx
  throw new Error(`unexpected require: ${name}`)
}

// ---- evaluate the bundle ---------------------------------------------------

let captured = null
const window = { __ModuleLoader__: { load: (entry) => { captured = entry } } }
new Function("window", source)(window)
assert.ok(captured, "bundle registered with the ModuleLoader")
assert.equal(captured.id, "dsh-fireworks-nexus-provider")

const mod = captured.factory(fakeRequire)
assert.equal(typeof mod.apply, "function")
assert.deepEqual(mod.inject, ["slots"])

// ---- drive apply() through a fake slots ledger -----------------------------

let Component = null
let PillComponent = null
let pillInject = null
let SpeedOptionComponent = null
let SpeedPaneComponent = null
let speedOptionInject = null
let speedPaneInject = null
const speedSelections = []
// Minimal model-directory store: the pill derives the selected provider from
// it and stays hidden for non-Nexus routes.
const makeModelStore = (provider) => {
  const groups = [{ id: "fireworks", models: [
    { id: "auto", name: "Nexus Auto" },
    { id: "glm-5p3-flash", name: "GLM 5.3 Flash", reasoning: { efforts: [{ id: "high" }] } },
    { id: "glm-5p3-flash-ultrafast", name: "GLM 5.3 Flash Ultra-fast", reasoning: { efforts: [{ id: "high" }] } },
    { id: "glm-5p3-flash-flex", name: "GLM 5.3 Flash Flex", reasoning: { efforts: [] } },
  ] }]
  let snapshot = { status: "ready", current: provider ? { provider, model: "auto" } : null, groups, failures: [], pending: null }
  const listeners = new Set()
  return {
    getStore: () => ({
      getSnapshot: () => snapshot,
      subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn) },
    }),
    setProvider(next) {
      snapshot = { ...snapshot, current: next ? { provider: next, model: "auto" } : null }
      for (const fn of listeners) fn()
    },
    setModel(model, reasoningEffort) {
      snapshot = { ...snapshot, current: { provider: "fireworks", model, ...(reasoningEffort ? { reasoningEffort } : {}) } }
      for (const fn of listeners) fn()
    },
  }
}
const modelStores = new Map()
const ctx = {
  inject(services, fn) {
    assert.deepEqual(services, ["modelDirectories"], "the pill depends on the model directory")
    fn({
      slots: ctx.slots,
      modelDirectories: {
        directoryFor(sessionId) {
          if (!modelStores.has(sessionId)) modelStores.set(sessionId, makeModelStore("fireworks"))
          return {
            store: modelStores.get(sessionId).getStore(),
            select: async (selection) => {
              speedSelections.push(selection)
              modelStores.get(sessionId).setModel(selection.model, selection.reasoningEffort)
              return { ok: true }
            },
          }
        },
      },
    })
  },
  slots: {
    inject(name, fn) {
      assert.ok(["settings.section", "conversation.composer.dock", "conversation.input.model.options", "conversation.input.model.pane"].includes(name),
        `unexpected slot injection ${name}`)
      fn()
    },
    register(props, component) {
      if (props.name !== "conversation.input.model.pane") assert.ok(String(props.id).startsWith("dsh-fireworks-nexus-provider"), "registrations carry the plugin id")
      if (props.name === "settings.section") {
        assert.equal(props.order, 40, "settings card keeps its pinned order")
        Component = component
      } else if (props.name === "conversation.composer.dock") {
        assert.equal(typeof props.order, "number", "pill registers with an order")
        assert.equal(typeof props.inject, "function", "the pill resolves the session model directory")
        pillInject = props.inject("session-1")
        PillComponent = component
      } else if (props.name === "conversation.input.model.options") {
        assert.equal(props.id, "dsh-fireworks-nexus-provider.speed")
        speedOptionInject = props.inject("session-1")
        SpeedOptionComponent = component
      } else if (props.name === "conversation.input.model.pane") {
        assert.equal(props.key, "nexus-speed")
        speedPaneInject = props.inject("session-1")
        SpeedPaneComponent = component
      } else {
        assert.fail(`unexpected slot registration ${props.name}`)
      }
    },
  },
}
mod.apply(ctx)
assert.ok(Component, "a component was registered")
assert.ok(PillComponent, "the composer-dock pill was registered")
assert.ok(pillInject?.modelStore, "the pill receives the model store")
assert.ok(SpeedOptionComponent && SpeedPaneComponent, "the model menu receives a Speed row and pane")

// ---- render with the fake fetch -------------------------------------------

let lastTree = null
const render = () => { stateCursor = 0; lastTree = Component({}) }
rerender = render
render()
await new Promise((resolve) => setTimeout(resolve, 20))

const strings = []
const walk = (node, sink = strings) => {
  if (node == null || typeof node === "boolean") return
  if (typeof node === "string" || typeof node === "number") { sink.push(String(node)); return }
  if (Array.isArray(node)) { node.forEach((n) => walk(n, sink)); return }
  if (typeof node === "object" && "props" in node) {
    // Function components render by invocation, as React does.
    if (typeof node.type === "function") { walk(node.type(node.props), sink); return }
    walk(node.props.children, sink)
  }
}
walk(lastTree)
const text = strings.join(" ")

// Meter fill widths must reflect the real fractions (regression: the 0.2.0
// Meter treated 0–1 fractions as 0–100 percents, rendering a 2.6% fill as a
// 0.026%-wide sliver).
const widths = []
const walkWidths = (node) => {
  if (node == null || typeof node === "boolean") return
  if (Array.isArray(node)) { node.forEach(walkWidths); return }
  if (typeof node === "object" && "props" in node) {
    if (typeof node.type === "function") { walkWidths(node.type(node.props)); return }
    const width = node.props?.style?.width
    if (typeof width === "string" && width.endsWith("%") && width !== "100%") widths.push(width)
    walkWidths(node.props.children)
  }
}
walkWidths(lastTree)
assert.ok(widths.includes("2.57%"), `monthly meter fill 2.57% (got: ${widths.join(", ")})`)
assert.ok(widths.includes("12.86%"), `session meter fill 12.86% (got: ${widths.join(", ")})`)
assert.ok(widths.includes("50%"), `second model meter fill 50% (got: ${widths.join(", ")})`)

assert.ok(text.includes("This month"), `monthly header rendered (got: ${text.slice(0, 200)})`)
assert.ok(text.includes("2.6%"), "monthly percent rendered")
assert.ok(text.includes("12.9%") || text.includes("13%"), "session percent rendered")
assert.ok(text.includes("Resets"), "reset text rendered")
assert.ok(text.includes("Pro"), "tier badge rendered")
assert.ok(text.includes("Signed in as brady@example.com · Pro"), `identity header rendered (got: ${text.slice(0, 200)})`)
assert.ok(text.includes("Spend by model"), "breakdown section rendered")
assert.ok(text.includes("accounts/fireworks/models/glm-5p3"), "model row rendered")
assert.ok(text.includes("Daily spend · live"), "live spend trend rendered")
// The daily-spend default is the GitHub-style grid, not the table.
assert.ok(text.includes("Less") && text.includes("More"), "grid legend rendered")
assert.ok(text.includes("Total $11.75"), "grid total rendered")
assert.ok(strings.includes("▦") && strings.includes("☰"), "grid/table picker rendered")
assert.ok(strings.includes("Nov"), "grid month label rendered")
assert.ok(!/\bDay\b/.test(text), "table header absent in the default grid view")
// Grid cells carry branded hover tooltips ("date · amount", "no spend" for gaps).
const tips = []
const walkTips = (node) => {
  if (node == null || typeof node === "boolean") return
  if (Array.isArray(node)) { node.forEach(walkTips); return }
  if (typeof node === "string" || typeof node === "number") return
  if (typeof node.type === "function") { walkTips(node.type(node.props)); return }
  if (typeof node.props?.["data-tip"] === "string") tips.push(node.props["data-tip"])
  walkTips(node.props?.children)
}
walkTips(lastTree)
assert.ok(tips.includes("Tue, Nov 3 · $4.25"), `day tooltip rendered (got: ${tips.join(" | ")})`)
assert.ok(tips.includes("Wed, Nov 4 · $7.50"), "second day tooltip rendered")
assert.ok(text.includes("$1.50 this period"), "attributed window total rendered")
assert.ok(text.includes("$6.64"), "savings amount rendered")
assert.ok(text.includes("cache hit"), "cache hit rendered")
assert.ok(text.includes("Analytics"), "analytics section rendered")
for (const label of ["Usage", "Cost", "Requests", "Tokens"]) assert.ok(strings.includes(label), `${label} analytics tab rendered`)
assert.ok(text.includes("TOTAL SPEND"), "Usage binds to the gateway's billed spend series")
assert.ok(text.includes("Shown in UTC"), "analytics chart declares its UTC buckets")
assert.ok(!text.includes("undefined"), "no undefined leaked into text")

// Analytics tabs all use the same day × model model. Switching metrics updates
// the title, total, formatting, and stacked series without another fetch.
const findByRole = (node, role, label) => {
  if (node == null || typeof node === "boolean" || typeof node === "string" || typeof node === "number") return null
  if (Array.isArray(node)) {
    for (const child of node) { const hit = findByRole(child, role, label); if (hit) return hit }
    return null
  }
  if (typeof node.type === "function") return findByRole(node.type(node.props), role, label)
  if (node.props?.role === role && (!label || node.props?.children === label || node.props?.["aria-label"] === label)) return node
  return findByRole(node.props?.children, role, label)
}
const findElement = (node, predicate) => {
  if (node == null || typeof node === "boolean" || typeof node === "string" || typeof node === "number") return null
  if (Array.isArray(node)) {
    for (const child of node) { const hit = findElement(child, predicate); if (hit) return hit }
    return null
  }
  if (typeof node.type === "function") return findElement(node.type(node.props), predicate)
  if (predicate(node)) return node
  return findElement(node.props?.children, predicate)
}
const tokensTab = findByRole(lastTree, "tab", "Tokens")
assert.ok(tokensTab, "Tokens tab is interactive")
assert.equal(tokensTab.props["aria-selected"], false, "inactive tabs announce their state")
assert.equal(tokensTab.props.tabIndex, -1, "inactive tabs leave the tab order")
const usageTab = findByRole(lastTree, "tab", "Usage")
assert.equal(usageTab.props["aria-selected"], true, "Usage starts selected")
assert.equal(usageTab.props.tabIndex, 0, "selected tab is focusable")
const initialUsageStrings = []
walk(findByRole(lastTree, "tabpanel"), initialUsageStrings)
assert.ok(initialUsageStrings.join(" ").includes("$1.50"), "Usage formats its billed spend total and chart as currency")
let focusedTab = null
usageTab.props.onKeyDown({ key: "ArrowRight", currentTarget: { parentElement: { children: [{}, { focus: () => { focusedTab = "Cost" } }] } }, preventDefault: () => {} })
assert.equal(focusedTab, "Cost", "arrow keys move focus with the selected tab")
tokensTab.props.onClick()
let analyticsStrings = []
walk(lastTree, analyticsStrings)
let analyticsText = analyticsStrings.join(" ")
assert.ok(analyticsText.includes("Nexus Usage - Tokens"), "Tokens chart title rendered")
assert.ok(analyticsText.includes("1.25M"), "Tokens total uses compact formatting")
assert.ok(analyticsText.includes("glm-5p3") && analyticsText.includes("kimi-k2p5"), "model legend rendered")
assert.ok(analyticsText.includes("Estimated from billed spend") && analyticsText.includes("Excluded unpriced models: unpriced-test"), "estimated tokens and unpriced models are disclosed")
findByRole(lastTree, "tab", "Cost").props.onClick()
analyticsStrings = []
walk(lastTree, analyticsStrings)
assert.ok(analyticsStrings.join(" ").includes("$1.50"), "Cost total uses currency formatting")
findByRole(lastTree, "tab", "Requests").props.onClick()
analyticsStrings = []
walk(lastTree, analyticsStrings)
assert.ok(analyticsStrings.join(" ").includes("TOTAL REQUESTS") && analyticsStrings.join(" ").includes("120"), "Requests total rendered")
const requestsTab = findByRole(lastTree, "tab", "Requests")
const requestsPanel = findByRole(lastTree, "tabpanel")
assert.equal(requestsTab.props["aria-selected"], true, "clicked tab is selected")
assert.equal(requestsTab.props["aria-controls"], requestsPanel.props.id, "tab points at its panel")
assert.equal(requestsPanel.props["aria-labelledby"], requestsTab.props.id, "panel points back at its tab")

// Filtering, grouping, and range controls update the visible rows through the UI.
const filtersButton = findElement(lastTree, (node) => node.type === "button" && String(node.props.children).startsWith("☷ Filters"))
assert.equal(filtersButton.props["aria-controls"], "nexus-analytics-filters")
filtersButton.props.onClick()
let allModelsButton = findElement(lastTree, (node) => node.type === "button" && node.props.children === "All models")
assert.equal(allModelsButton.props["aria-pressed"], true, "All models is active by default")
findElement(lastTree, (node) => node.type === "button" && node.props.children === "glm-5p3").props.onClick()
assert.equal(findElement(lastTree, (node) => node.type === "button" && node.props.children === "✓ glm-5p3").props["aria-pressed"], true, "filter chip announces selection")
allModelsButton = findElement(lastTree, (node) => node.type === "button" && node.props.children === "All models")
assert.equal(allModelsButton.props["aria-pressed"], false, "All models clears when a filter is active")
analyticsStrings = []
walk(lastTree, analyticsStrings)
assert.ok(analyticsStrings.join(" ").includes("90"), "filtering recomputes the visible requests total")
allModelsButton.props.onClick()
findElement(lastTree, (node) => node.type === "button" && String(node.props.children).startsWith("☷ Filters")).props.onClick()
findElement(lastTree, (node) => node.type === "select" && node.props["aria-label"] === "Group analytics").props.onChange({ target: { value: "TOTAL" } })
analyticsStrings = []
walk(findByRole(lastTree, "tabpanel"), analyticsStrings)
analyticsText = analyticsStrings.join(" ")
assert.ok(analyticsText.includes("All models") && !analyticsText.includes("kimi-k2p5"), "Total grouping collapses the model series")
findElement(lastTree, (node) => node.type === "select" && node.props["aria-label"] === "Analytics date range").props.onChange({ target: { value: 30 } })
analyticsStrings = []
walk(lastTree, analyticsStrings)
analyticsText = analyticsStrings.join(" ")
assert.ok(analyticsText.includes("2026-10-06") && analyticsText.includes("2026-11-04"), "30-day UTC window includes empty leading days")
assert.equal(findElement(lastTree, (node) => node.type === "button" && node.props["aria-label"] === "Download analytics CSV").props.disabled, false, "CSV export is enabled when filtered rows exist")

const analyticsSummary = mod.__testing.summarizeAnalytics(USAGE.analytics.views.tokens, 14, ["accounts/fireworks/models/glm-5p3"])
assert.equal(analyticsSummary.total, 937500, "model filtering recomputes the visible total")
assert.equal(mod.__testing.summarizeAnalytics(USAGE.analytics.views.tokens, 1).total, 750000, "UTC range selection truncates older days")
assert.equal(mod.__testing.analyticsChartMax(76_930_000), 80_000_000, "chart rounds to the website-style gridline")
assert.equal(mod.__testing.analyticsChartMax(0.03, 0.01), 0.04, "small cost axes use cent-sized gridlines")
assert.equal(mod.__testing.analyticsChartMax(1, 1), 4, "request axes never show fractional ticks")
const allTokens = mod.__testing.summarizeAnalytics(USAGE.analytics.views.tokens, 14)
const kimiTokens = mod.__testing.summarizeAnalytics(USAGE.analytics.views.tokens, 14, ["accounts/fireworks/models/kimi-k2p5"])
assert.equal(kimiTokens.models[0].color, allTokens.models.find((entry) => entry.model.includes("kimi")).color, "model colors stay fixed when filtering")
const gapped = mod.__testing.summarizeAnalytics({
  days: [{ date: "2026-11-04", total: 5, models: [{ model: "m", total: 5 }] }], models: [{ model: "m", total: 5 }],
}, 3, [], "2026-11-06T12:00:00Z")
assert.deepEqual(gapped.days.map((day) => [day.date, day.total]), [["2026-11-04", 5], ["2026-11-05", 0], ["2026-11-06", 0]], "missing UTC days stay on the time axis")
const manyModels = Array.from({ length: 8 }, (_, index) => ({ model: `accounts/fireworks/models/m${index + 1}`, total: 10 }))
const otherCsv = mod.__testing.analyticsCsv({ id: "tokens", label: "Tokens" }, mod.__testing.summarizeAnalytics({
  days: [{ date: "2026-11-04", models: manyModels.map((entry) => ({ ...entry, total: 10 })) }], models: manyModels,
}, 1), "MODEL")
assert.ok(otherCsv.includes('"Other","Tokens","","20"'), "more than six models fold into an Other CSV row")
const csv = mod.__testing.analyticsCsv({ id: "tokens", label: "Tokens" }, analyticsSummary, "MODEL")
assert.ok(csv.includes('"2026-11-03","glm-5p3","Tokens","","375000"'), "CSV exports filtered model rows")
assert.ok(!csv.includes("kimi-k2p5"), "CSV excludes filtered-out models")

// Second pass: attribution still pending (INCOMPLETE, no rows) → the panel
// keeps the section alive with the pending note and the live spend trend.
resetHooks({ loading: false, error: null, usage: { ...USAGE, breakdown: { currency: "USD", total: 0, models: [], days: [], completeness: "INCOMPLETE", widened: false } } })
rerender()
const pendingStrings = []
walk(lastTree, pendingStrings)
const pendingText = pendingStrings.join(" ")
assert.ok(pendingText.includes("Model attribution pending"), `pending note rendered (got: ${pendingText.slice(0, 300)})`)
assert.ok(pendingText.includes("$11.75 this month · live"), "live spend total labeled while pending")
assert.ok(pendingText.includes("Daily spend · live"), "live spend trend still rendered while pending")
assert.ok(!pendingText.includes("undefined"), "no undefined leaked into pending text")

// Analytics is an independent part: it remains visible when plan/seat reads fail.
resetHooks({ loading: false, error: null, usage: { ...USAGE, plan: { error: "Plan read failed." }, seat: null } })
rerender()
const analyticsOnlyStrings = []
walk(lastTree, analyticsOnlyStrings)
assert.ok(analyticsOnlyStrings.join(" ").includes("TOTAL SPEND"), "analytics survives plan/seat failure")
assert.ok(analyticsOnlyStrings.join(" ").includes("No seat usage reported"), "the missing quota part states its own empty state")

// A failing metric reports its own error, never a zero total that looks real.
resetHooks({ loading: false, error: null, usage: { ...USAGE, analytics: {
  ...USAGE.analytics, scope: "SELF", views: { ...USAGE.analytics.views, cost: { ...USAGE.analytics.views.cost, error: "Spend analytics unavailable." } },
} } })
rerender()
const analyticsErrorStrings = []
walk(lastTree, analyticsErrorStrings)
const analyticsErrorText = analyticsErrorStrings.join(" ")
assert.ok(analyticsErrorText.includes("Spend analytics unavailable."), "per-tab analytics error rendered")
assert.ok(!analyticsErrorText.includes("TOTAL SPEND"), "failed metric hides its total")
assert.ok(analyticsErrorText.includes("View: Just me"), "only an explicit TEAM scope is labeled Team")
assert.equal(findElement(lastTree, (node) => node.type === "button" && node.props["aria-label"] === "Download analytics CSV").props.disabled, true, "CSV export is disabled on a failed metric")

// Older host halves may not return analytics at all: the overview still works.
resetHooks({ loading: false, error: null, usage: { ...USAGE, analytics: null } })
rerender()
const noAnalyticsStrings = []
walk(lastTree, noAnalyticsStrings)
assert.ok(!noAnalyticsStrings.join(" ").includes("Analytics"), "missing analytics leaves the existing card intact")
assert.ok(noAnalyticsStrings.join(" ").includes("This month"), "overview still renders without analytics")

// ---- cache behavior ---------------------------------------------------------
// Reopening the settings page remounts the card; with a cached snapshot it
// must paint instantly (no "Loading" flash), show the updating indicator while
// a background refresh runs, and clear it when the refresh lands.
let fetchCount = 0
const baseFetch = globalThis.fetch
globalThis.fetch = async (url, init) => { fetchCount += 1; return baseFetch(url, init) }

resetHooks()
effectRan = false
mod.__testing.setUsageCache(USAGE, Date.now() - 10 * 60_000) // 10 min old → stale
render()
const instantStrings = []
walk(lastTree, instantStrings)
const instantText = instantStrings.join(" ")
assert.ok(instantText.includes("This month"), `cached card painted instantly (got: ${instantText.slice(0, 200)})`)
assert.ok(instantText.includes("Updating"), "updating indicator shown during background refresh")
assert.ok(!instantText.includes("Loading Nexus usage"), "no loading flash over cached data")
assert.ok(instantText.includes("2.6%"), "cached data actually rendered")

await new Promise((resolve) => setTimeout(resolve, 20))
const refreshedStrings = []
walk(lastTree, refreshedStrings)
const refreshedText = refreshedStrings.join(" ")
assert.ok(refreshedText.includes("This month"), "card still rendered after background refresh")
assert.ok(!refreshedText.includes("Updating"), "updating indicator cleared once refresh lands")
assert.ok(!refreshedText.includes("Loading Nexus usage"), "no loading state after refresh")

// A cache fetched moments ago is fresh: the refetch is skipped entirely.
resetHooks()
effectRan = false
const fetchesBefore = fetchCount
mod.__testing.setUsageCache(USAGE, Date.now())
render()
await new Promise((resolve) => setTimeout(resolve, 20))
assert.equal(fetchCount, fetchesBefore, "fresh cache skips the background refetch")
const freshStrings = []
walk(lastTree, freshStrings)
assert.ok(!freshStrings.join(" ").includes("Updating"), "no indicator when nothing is fetching")

// ---- display-style switch ---------------------------------------------------
// Clicking the picker's table button switches the section to the table view
// and persists the choice through the config route.
const findButton = (node, glyph) => {
  if (node == null || typeof node === "boolean") return null
  if (Array.isArray(node)) {
    for (const child of node) { const hit = findButton(child, glyph); if (hit) return hit }
    return null
  }
  if (typeof node === "string" || typeof node === "number") return null
  if (typeof node.type === "function") return findButton(node.type(node.props), glyph)
  if (node.props?.children === glyph && typeof node.props?.onClick === "function") return node
  return findButton(node.props?.children, glyph)
}
const tableButton = findButton(lastTree, "☰")
assert.ok(tableButton, "table-style picker button rendered")
assert.equal(tableButton.props["aria-pressed"], false, "table button starts unpressed")
tableButton.props.onClick()
const tableStrings = []
walk(lastTree, tableStrings)
const tableText = tableStrings.join(" ")
assert.ok(/\bDay\b/.test(tableText), "table header rendered after switching styles")
assert.ok(tableText.includes("Tue, Nov 3"), "per-day row rendered in the table view")
assert.ok(tableText.includes("Total $11.75"), "total row rendered in the table view")
assert.ok(tableText.includes("$4.25"), "per-day amount rendered in the table view")
assert.deepEqual(configPosts, [{ spendStyle: "table" }], "the style choice was POSTed to the config route")

// ---- composer pill switch ---------------------------------------------------
// The settings card carries a switch for the ambient pill; flipping it hides
// the pill for the page and persists the choice through the config route.
const findSwitch = (node) => {
  if (node == null || typeof node === "boolean") return null
  if (Array.isArray(node)) {
    for (const child of node) { const hit = findSwitch(child); if (hit) return hit }
    return null
  }
  if (typeof node === "string" || typeof node === "number") return null
  if (typeof node.type === "function") return findSwitch(node.type(node.props))
  if (node.props?.role === "switch") return node
  return findSwitch(node.props?.children)
}
await new Promise((resolve) => setTimeout(resolve, 20))
let pillSwitch = findSwitch(lastTree)
assert.ok(pillSwitch, "the settings card renders the composer-pill switch")
assert.equal(pillSwitch.props["aria-checked"], true, "the composer pill starts on")
pillSwitch.props.onClick()
assert.deepEqual(configPosts.at(-1), { pill: false }, "the switch persists the choice")
assert.equal(mod.__testing.getPillEnabled(), false, "the pill is switched off for the page")

// A background refresh landing must keep the chosen style (regression: the
// poll used to replace the whole state object and reset the view to grid).
effectRan = false
mod.__testing.setUsageCache(USAGE, Date.now() - 10 * 60_000) // stale → the remount refreshes
render()
await new Promise((resolve) => setTimeout(resolve, 20))
const afterRefreshStrings = []
walk(lastTree, afterRefreshStrings)
assert.ok(/\bDay\b/.test(afterRefreshStrings.join(" ")), "the table view survives a background refresh")
assert.ok(afterRefreshStrings.join(" ").includes("Total $11.75"), "the card still renders after the refresh")

// Remounting the card keeps the in-page choice: the picker sets a session
// override that paints instantly and outlives persistence failures.
resetHooks()
effectRan = false
render()
const remountStrings = []
walk(lastTree, remountStrings)
assert.ok(/\bDay\b/.test(remountStrings.join(" ")), "the session style paints instantly on remount")
await new Promise((resolve) => setTimeout(resolve, 20))
const settledStrings = []
walk(lastTree, settledStrings)
assert.ok(/\bDay\b/.test(settledStrings.join(" ")), "the session style survives the config load on remount")

// ---- ambient pill (conversation.composer.dock) --------------------------------
// The pill shares the settings card's snapshot: a fresh cache paints instantly
// and skips the refetch entirely. The chip stays neutral (host-chip styling) and
// the detail panel opens on click with a label/value table; thresholds color
// the numbers at 70%/90%; countdowns come from the pill's own display clock; a
// failed read renders "unavailable" with the reason instead of guessing plenty.
const renderPill = () => { stateCursor = 0; lastTree = PillComponent(pillInject) }
rerender = renderPill
mod.__testing.setPillEnabled(true)
resetHooks()
effectRan = false
const fetchesAtPill = fetchCount
renderPill()
await new Promise((resolve) => setTimeout(resolve, 20))
assert.equal(fetchCount, fetchesAtPill, "fresh shared cache: the pill skips the refetch")

const findByClass = (node, className) => {
  if (node == null || typeof node === "boolean") return null
  if (Array.isArray(node)) {
    for (const child of node) { const hit = findByClass(child, className); if (hit) return hit }
    return null
  }
  if (typeof node === "string" || typeof node === "number") return null
  if (typeof node.type === "function") return findByClass(node.type(node.props), className)
  if (typeof node.props?.className === "string" && node.props.className.split(/\s+/).includes(className)) return node
  return findByClass(node.props?.children, className)
}
let chip = findByClass(lastTree, "dsh-nexus-pill")
assert.ok(chip, "the pill renders as a chip button")
assert.equal(chip.type, "button", "the chip is a button")
assert.equal(chip.props["aria-haspopup"], "dialog", "the chip advertises its popover")
assert.equal(chip.props["aria-expanded"], false, "the panel starts closed")
let pillStrings = []
walk(lastTree, pillStrings)
let pillText = pillStrings.join(" ")
assert.ok(pillText.includes("Nexus"), `pill rendered (got: ${pillText.slice(0, 200)})`)
assert.ok(pillText.includes("2.6%"), "pill monthly percent rendered")
assert.ok(pillText.includes("13%"), "pill session percent rendered")
assert.ok(!pillText.includes("Nexus …"), "no loading state over cached data")
assert.ok(!pillText.includes("⟳"), "no refresh indicator when nothing is fetching")
assert.ok(!pillText.includes("undefined"), "no undefined leaked into the pill")
// Closed by default: no table content in the tree.
assert.ok(!pillText.includes("Month resets"), "the detail table stays closed until clicked")

// Open the panel: the header + a label/value table with both windows.
chip.props.onClick()
pillStrings = []
walk(lastTree, pillStrings)
pillText = pillStrings.join(" ")
chip = findByClass(lastTree, "dsh-nexus-pill")
assert.equal(chip.props["aria-expanded"], true, "clicking the chip expands the panel")
assert.ok(pillText.includes("Nexus usage"), "panel header rendered")
assert.ok(pillText.includes("Pro"), "panel header carries the plan tier")
assert.ok(pillText.includes("This month"), "month row rendered")
assert.ok(pillText.includes("2.6% used"), "month percent rendered in the table")
assert.ok(pillText.includes("Current session"), "session row rendered")
assert.ok(pillText.includes("13% used"), "session percent rendered in the table")
assert.ok(pillText.includes("Month resets") && pillText.includes("Session resets"), "reset rows rendered")
const panelNode = (function findPanel(node) {
  if (node == null || typeof node === "boolean") return null
  if (Array.isArray(node)) {
    for (const child of node) { const hit = findPanel(child); if (hit) return hit }
    return null
  }
  if (typeof node === "string" || typeof node === "number") return null
  if (typeof node.type === "function") return findPanel(node.type(node.props))
  if (node.props?.role === "dialog") return node
  return findPanel(node.props?.children)
})(lastTree)
assert.ok(panelNode, "the detail panel renders as a dialog")
assert.equal(panelNode.props.style.position, "absolute", "the panel is anchored inside the chip root")
assert.equal(panelNode.props.style.left, 0, "the panel aligns with the start of the chip")
assert.equal(panelNode.props.style.bottom, "calc(100% + 6px)", "the panel opens above the chip")
assert.equal(panelNode.props.style.width, 264, "the panel matches the host popover width")

// Clicking the chip again closes it.
chip.props.onClick()
pillStrings = []
walk(lastTree, pillStrings)
chip = findByClass(lastTree, "dsh-nexus-pill")
assert.equal(chip.props["aria-expanded"], false, "clicking again collapses the panel")
assert.ok(!pillStrings.join(" ").includes("Month resets"), "table content is gone when closed")

// The settings switch drives every mounted pill: off renders nothing, on restores it.
mod.__testing.setPillEnabled(false)
renderPill()
assert.equal(lastTree, null, "a switched-off pill renders nothing")
mod.__testing.setPillEnabled(true)
renderPill()
assert.ok(findByClass(lastTree, "dsh-nexus-pill"), "switching the pill back on restores it")

// Deterministic countdowns: pin the pill's display clock and re-render. The
// reset *dates/times* are viewer-locale/timezone formatted, so only the
// timezone-independent countdown strings are asserted.
const PILL_NOW = new Date("2026-11-04T01:00:00Z")
resetHooks({ loading: false, refreshing: false, usage: USAGE, error: null, now: PILL_NOW })
renderPill()
chip = findByClass(lastTree, "dsh-nexus-pill")
chip.props.onClick()
pillStrings = []
walk(lastTree, pillStrings)
pillText = pillStrings.join(" ")
assert.ok(pillText.includes("in 29d"), `monthly countdown rendered (got: ${pillText})`)
assert.ok(pillText.includes("in 4h 18m"), `session countdown rendered (got: ${pillText})`)
assert.ok(chip.props["aria-label"].includes("resets in 29d"), "aria label carries the countdown")
assert.ok(pillText.includes("Bonus"), "the active Ultra-fast boost renders in the pill")
assert.ok(pillText.includes("Chosen speed") && pillText.includes("Auto routing"), "the panel separates chosen Auto routing")
assert.ok(pillText.includes("Bonus Ultra-fast"), "the panel labels the account drop as bonus speed")
assert.ok(pillText.includes("Active · until"), "the boost expiry renders in the detail panel")
assert.ok(pillText.includes("in 3h 0m"), "the boost countdown uses the pill display clock")
assert.ok(chip.props["aria-label"].includes("Speed Auto; Bonus Ultra-fast active, ends in 3h 0m"), "chosen and bonus speed are exposed separately")
const boostBadge = findByClass(lastTree, "dsh-nexus-ultrafast")
assert.equal(boostBadge.props.style.color, "var(--dsw-alias-label-primary, inherit)", "boost text follows the active theme")
assert.equal(boostBadge.props.children[1].props.style.color, "#ec4899", "only the lightning glyph carries the Nexus accent")
const timer = findByClass(lastTree, "dsh-nexus-bonus-timer")
assert.ok(timer, "the bonus carries a ring timer")
assert.equal(timer.props.strokeWidth, 2, "the timer matches the usage ring outline")
assert.equal(timer.props.r, 5.5, "the timer matches the usage ring size")
assert.ok(timer.props.strokeDasharray.startsWith(`${2 * Math.PI * 5.5 * 0.75} `), `timer shows 75% left (got ${timer.props.strokeDasharray})`)
assert.equal(mod.__testing.ultrafastRemainingFraction(USAGE.ultrafast.window, new Date("2026-11-04T04:00:00Z")), 0)

// Expired and merely available (not active) boosts leave the pill unchanged.
resetHooks({ loading: false, refreshing: false, usage: { ...USAGE, ultrafast: { available: true, window: null, bankedSeconds: 300 } }, error: null, now: PILL_NOW })
renderPill()
pillStrings = []
walk(lastTree, pillStrings)
assert.ok(!pillStrings.join(" ").includes("Bonus"), "an available but inactive boost is not shown")

resetHooks({ loading: false, refreshing: false, usage: { ...USAGE, ultrafast: { available: true, window: { ...USAGE.ultrafast.window, endTime: "2026-11-04T00:30:00Z" } } }, error: null, now: PILL_NOW })
renderPill()
pillStrings = []
walk(lastTree, pillStrings)
assert.ok(!pillStrings.join(" ").includes("Bonus"), "an expired boost disappears without waiting for a refresh")

resetHooks({ loading: false, refreshing: false, usage: { ...USAGE, ultrafast: { ...USAGE.ultrafast, window: { ...USAGE.ultrafast.window, endTime: new Date(PILL_NOW.getTime() + 30_000).toISOString() } } }, error: null, now: PILL_NOW })
renderPill()
pillStrings = []
walk(lastTree, pillStrings)
assert.ok(pillStrings.join(" ").includes("Bonus"), "the boost stays visible through its last minute")
chip = findByClass(lastTree, "dsh-nexus-pill")
assert.ok(chip.props["aria-label"].includes("Bonus Ultra-fast active, ends in <1m"), "the final minute is not announced as ending now")
chip.props.onClick()
pillStrings = []
walk(lastTree, pillStrings)
assert.ok(pillStrings.join(" ").includes("in <1m"), "the final-minute countdown does not say now while active")

// Thresholds: 75.4% monthly → warn tone, 93.2% session → limit tone.
resetHooks({ loading: false, refreshing: false, usage: { ...USAGE, seat: {
  monthly: { ...USAGE.seat.monthly, usedPercent: 75.4 },
  session: { ...USAGE.seat.session, usedPercent: 93.2 },
} }, error: null, now: PILL_NOW })
renderPill()
const toneColors = []
const walkTones = (node) => {
  if (node == null || typeof node === "boolean") return
  if (Array.isArray(node)) { node.forEach(walkTones); return }
  if (typeof node === "string" || typeof node === "number") return
  if (typeof node.type === "function") { walkTones(node.type(node.props)); return }
  const color = node.props?.style?.color
  if (typeof color === "string" && color.includes("state-")) toneColors.push(color)
  walkTones(node.props?.children)
}
walkTones(lastTree)
assert.ok(toneColors.includes("var(--dsw-alias-state-warn-primary, #b45309)"), `warn tone at 70%+ (got: ${toneColors.join(" | ")})`)
assert.ok(toneColors.includes("var(--dsw-alias-state-error-primary, #dc2626)"), `limit tone at 90%+ (got: ${toneColors.join(" | ")})`)
pillStrings = []
walk(lastTree, pillStrings)
pillText = pillStrings.join(" ")
assert.ok(pillText.includes("75%") && pillText.includes("93%"), "threshold percents rendered")

// Windows render as little circular trackers (the host context-meter drawing).
const countClass = (node, className) => {
  if (node == null || typeof node === "boolean") return 0
  if (Array.isArray(node)) return node.reduce((sum, child) => sum + countClass(child, className), 0)
  if (typeof node === "string" || typeof node === "number") return 0
  if (typeof node.type === "function") return countClass(node.type(node.props), className)
  const own = typeof node.props?.className === "string" && node.props.className.split(/\s+/).includes(className) ? 1 : 0
  return own + countClass(node.props?.children, className)
}
assert.equal(countClass(lastTree, "dsh-nexus-ring"), 2, "one ring tracker per window")
const ringDashes = []
const walkRings = (node) => {
  if (node == null || typeof node === "boolean") return
  if (Array.isArray(node)) { node.forEach(walkRings); return }
  if (typeof node === "string" || typeof node === "number") return
  if (typeof node.type === "function") { walkRings(node.type(node.props)); return }
  if (typeof node.props?.className === "string" && node.props.className.split(/\s+/).includes("dsh-nexus-ring")) {
    ringDashes.push(node.props.strokeDasharray)
  }
  walkRings(node.props?.children)
}
walkRings(lastTree)
assert.ok(ringDashes.every((dash) => typeof dash === "string" && dash.endsWith("34.55751918948772")), `rings draw a real fraction (got: ${ringDashes.join(" | ")})`)

// An active boost remains useful even if the plan/seat parts fail.
resetHooks({ loading: false, refreshing: false, usage: { ...USAGE, plan: { error: "Plan read failed." }, seat: null }, error: null, now: PILL_NOW })
renderPill()
pillStrings = []
walk(lastTree, pillStrings)
pillText = pillStrings.join(" ")
assert.ok(pillText.includes("Bonus") && !pillText.includes("unavailable"), "an active boost survives failed usage parts")
chip = findByClass(lastTree, "dsh-nexus-pill")
assert.ok(chip.props["aria-label"].includes("Nexus usage unavailable: Plan read failed.; Speed Auto; Bonus Ultra-fast active"), "assistive technology hears both the boost and the failed usage read")
chip.props.onClick()
pillStrings = []
walk(lastTree, pillStrings)
pillText = pillStrings.join(" ")
assert.ok(pillText.includes("Unavailable") && pillText.includes("Plan read failed."), "the boost popover still names the failed usage read")
assert.ok(!pillText.includes("Not offered on this plan"), "a failed plan is not misreported as an active plan without seat usage")

// Without an active boost, a failed read is "unavailable" with the reason —
// never guessed as plentiful.
resetHooks({ loading: false, refreshing: false, usage: { ...USAGE, plan: { error: "No Nexus account found on this machine." }, seat: null, ultrafast: null }, error: null, now: PILL_NOW })
renderPill()
pillStrings = []
walk(lastTree, pillStrings)
pillText = pillStrings.join(" ")
assert.ok(pillText.includes("Nexus usage unavailable"), `unavailable state rendered (got: ${pillText})`)
chip = findByClass(lastTree, "dsh-nexus-pill")
chip.props.onClick()
pillStrings = []
walk(lastTree, pillStrings)
pillText = pillStrings.join(" ")
assert.ok(pillText.includes("Unavailable") && pillText.includes("No Nexus account found"), "unavailable panel names the reason")

// Cold start with a failing fetch shows the transport error, not a blank pill.
resetHooks({ loading: false, refreshing: false, usage: null, error: "fetch failed", now: PILL_NOW })
renderPill()
chip = findByClass(lastTree, "dsh-nexus-pill")
chip.props.onClick()
pillStrings = []
walk(lastTree, pillStrings)
pillText = pillStrings.join(" ")
assert.ok(pillText.includes("Nexus usage unavailable"), "cold-start failure renders the unavailable pill")
assert.ok(pillText.includes("fetch failed"), "cold-start panel carries the transport error")

// The pill only exists for Nexus (Fireworks) routes: selecting another
// provider's model in the session hides it, and picking the Nexus model again
// restores it.
const sessionStore = modelStores.get("session-1")
sessionStore.setProvider("deepseek-account")
resetHooks()
renderPill()
assert.equal(lastTree, null, "a non-Nexus model hides the pill")
sessionStore.setProvider("fireworks")
resetHooks()
renderPill()
assert.ok(findByClass(lastTree, "dsh-nexus-pill"), "switching back to the Nexus model restores the pill")

// ---- Speed selector ------------------------------------------------------------
const { speedTierOf, speedChoices, speedSelection } = mod.__testing
assert.equal(speedTierOf("auto"), "auto")
assert.equal(speedTierOf("kimi-fast-latest"), "fast")
assert.equal(speedTierOf("glm-5p3-flash-ultrafast"), "ultrafast")
assert.equal(speedTierOf("glm-5p3-flash-flex"), "flex")
sessionStore.setModel("glm-5p3-flash", "high")
const speedSnapshot = speedOptionInject.modelStore.getSnapshot()
assert.deepEqual(speedChoices(speedSnapshot).map((choice) => choice.label), ["Standard", "Ultra-fast", "Flex"])
assert.deepEqual(speedSelection(speedSnapshot, speedChoices(speedSnapshot)[1].model), { provider: "fireworks", model: "glm-5p3-flash-ultrafast", reasoningEffort: "high" })
assert.deepEqual(speedSelection(speedSnapshot, speedChoices(speedSnapshot)[2].model), { provider: "fireworks", model: "glm-5p3-flash-flex" }, "unsupported effort is dropped")

let openedPane = null
resetHooks()
effectRan = false
const speedRow = SpeedOptionComponent({ ...speedOptionInject, locked: false, openPane: (pane) => { openedPane = pane } })
assert.equal(speedRow.props["data-model-menu-pane"], "nexus-speed")
assert.equal(speedRow.props.role, "menuitem")
assert.ok(JSON.stringify(speedRow).includes("Standard"), "the root row shows the selected speed")
speedRow.props.onClick()
assert.deepEqual(openedPane, { key: "nexus-speed", title: "Speed" })

let dismissed = false
resetHooks()
effectRan = false
const speedPane = SpeedPaneComponent({ ...speedPaneInject, locked: false, dismiss: () => { dismissed = true }, reportFailure: assert.fail })
const ultraButton = speedPane.props.children.find((child) => child.key === "ultrafast")
assert.equal(ultraButton.props.role, "menuitemradio")
ultraButton.props.onClick()
await new Promise((resolve) => setTimeout(resolve, 0))
assert.deepEqual(speedSelections.at(-1), { provider: "fireworks", model: "glm-5p3-flash-ultrafast", reasoningEffort: "high" })
assert.equal(dismissed, true, "a successful speed choice closes the model menu")

// A pinned Ultra-fast model is the chosen speed, while account bonus drops apply only to Auto.
rerender = renderPill
resetHooks({ loading: false, refreshing: false, usage: USAGE, error: null, now: PILL_NOW })
renderPill()
pillStrings = []
walk(lastTree, pillStrings)
pillText = pillStrings.join(" ")
assert.ok(pillText.includes("Ultra-fast") && !pillText.includes("Bonus"), "pinned Ultra-fast is not confused with bonus speed")
chip = findByClass(lastTree, "dsh-nexus-pill")
assert.ok(chip.props["aria-label"].includes("Speed Ultra-fast"))
assert.ok(!chip.props["aria-label"].includes("Bonus"))

mod.__testing.clearUsageCache()
globalThis.fetch = baseFetch

console.log("client-render: ok")
console.log("rendered text:", text.slice(0, 300))
