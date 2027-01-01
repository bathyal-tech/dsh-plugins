// dsh-fireworks-nexus-provider — client half.
// Renders the Fireworks Nexus usage dashboard ("This month — N% used · Resets
// …", "N% Current session · Resets at …") as a "Nexus Usage" settings page in
// the DSH Web GUI, mirroring the Nexus desktop app's Overview card. Reads the
// host half's /api/dsh-fireworks-nexus-provider/usage route; no other data
// source.
window.__ModuleLoader__.load({
	id: "dsh-fireworks-nexus-provider",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let react_jsx_runtime = require("react/jsx-runtime");
		let react = require("react");

		const API_PREFIX = "/api/dsh-fireworks-nexus-provider";

		// Nexus-dark palette; stays legible in either DSH theme.
		const COLORS = {
			cardBg: "rgba(147, 51, 104, 0.16)",
			cardBorder: "rgba(236, 72, 153, 0.22)",
			label: "var(--dsw-alias-label-primary, inherit)",
			muted: "var(--dsw-alias-label-tertiary, rgba(128,128,128,0.9))",
			pink: "#ec4899",
			pinkDim: "rgba(236, 72, 153, 0.25)",
		};

		const fetchUsage = () => fetch(`${API_PREFIX}/usage`, { credentials: "same-origin" })
			.then((r) => r.json());

		// Plugin config (persisted host-side at ~/.dsh/fireworks-nexus-provider.json):
		// the daily-spend display style ("grid" default, "table" the other
		// value) and whether the ambient composer pill is shown. Read once per
		// page load; the settings card writes changes back best-effort.
		const fetchConfig = () => fetch(`${API_PREFIX}/config`, { credentials: "same-origin" })
			.then((r) => r.json());

		const saveConfig = (patch) => fetch(`${API_PREFIX}/config`, {
			credentials: "same-origin", method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(patch),
		}).then((r) => r.json());

		// The in-page choice made through the picker: it wins over the saved
		// config for this page load, so the toggle works even while the host
		// half (which persists the setting) is not yet serving the route.
		let sessionStyle = null;
		let configPromise = null;
		const loadConfig = () => {
			if (!configPromise) {
				configPromise = fetchConfig()
					.then((config) => ({
						spendStyle: config?.spendStyle === "table" ? "table" : "grid",
						pill: config?.pill !== false,
					}))
					.catch(() => ({ spendStyle: "grid", pill: true }));
			}
			return configPromise;
		};
		const loadStyleConfig = () => (sessionStyle ? Promise.resolve(sessionStyle) : loadConfig().then((config) => config.spendStyle));

		// The composer pill is on by default; the saved config or the settings
		// card's switch turns it off without a reload. Watchers re-render every
		// mounted pill (one per session dock).
		let pillEnabled = true;
		const pillWatchers = new Set();
		function setPillEnabled(value) {
			const next = value !== false;
			if (next === pillEnabled) return;
			pillEnabled = next;
			for (const watcher of pillWatchers) watcher(next);
		}

		// Last successful usage snapshot, shared across mounts of the card so
		// reopening the settings page paints instantly and refreshes in the
		// background instead of showing a blank "Loading" state.
		const USAGE_CACHE_TTL_MS = 30_000; // within this window a refetch is skipped entirely
		let usageCache = null; // { usage, cachedAt }

		const isUsageCacheFresh = () => !!usageCache && Date.now() - usageCache.cachedAt < USAGE_CACHE_TTL_MS;

		/** Initial card state: cached data paints immediately when present. */
		function initialUsageState() {
			if (usageCache) {
				return { loading: false, refreshing: !isUsageCacheFresh(), usage: usageCache.usage, error: null, spendStyle: sessionStyle, pill: null };
			}
			return { loading: true, refreshing: false, usage: null, error: null, spendStyle: sessionStyle, pill: null };
		}

		/** "Thu, Dec 3" in the viewer's locale/timezone. */
		function formatResetDate(iso) {
			if (!iso) return "";
			const date = new Date(iso);
			if (Number.isNaN(date.getTime())) return "";
			return date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
		}

		/** "9:17 PM" in the viewer's locale/timezone. */
		function formatResetTime(iso) {
			if (!iso) return "";
			const date = new Date(iso);
			if (Number.isNaN(date.getTime())) return "";
			return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
		}

		const percentLabel = (value) => `${(Number(value) || 0).toFixed(value != null && value < 10 ? 1 : 0).replace(/\.0$/, "")}%`;

		/** "$1.23" in the row's currency. */
		function moneyLabel(amount, currency = "USD") {
			try {
				return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(Number(amount) || 0);
			} catch {
				return `$${(Number(amount) || 0).toFixed(2)}`;
			}
		}

		function Meter({ fraction, height = 6 }) {
			const pct = Math.max(0, Math.min(1, Number(fraction) || 0)) * 100;
			return react_jsx_runtime.jsx("div", {
				style: { background: COLORS.pinkDim, borderRadius: 999, height, overflow: "hidden", width: "100%" },
				children: react_jsx_runtime.jsx("div", {
					style: { background: COLORS.pink, borderRadius: 999, height: "100%", minWidth: pct > 0 ? 8 : 0, transition: "width .3s ease", width: `${pct}%` },
				}),
			});
		}

		function TierBadge({ tier }) {
			if (!tier) return null;
			const label = tier.charAt(0).toUpperCase() + tier.slice(1);
			return react_jsx_runtime.jsx("span", {
				style: {
					background: "rgba(236, 72, 153, 0.25)", borderRadius: 6, color: "#f9a8d4",
					fontSize: 11, fontWeight: 600, letterSpacing: "0.02em", padding: "2px 8px",
				},
				children: label,
			});
		}

		/** One window's row: percent big, "used · Resets …" beside it, meter below. */
		function WindowRow({ percent, resetAt, kind }) {
			const isSession = kind === "session";
			const reset = isSession ? formatResetTime(resetAt) : formatResetDate(resetAt);
			return react_jsx_runtime.jsxs("div", { children: [
				react_jsx_runtime.jsxs("div", { style: { alignItems: "baseline", display: "flex", flexWrap: "wrap", gap: 6 }, children: [
					react_jsx_runtime.jsx("span", {
						style: { color: COLORS.label, fontSize: isSession ? 15 : 24, fontWeight: 700 },
						children: `${percentLabel(percent)}${isSession ? "" : ""}`,
					}),
					react_jsx_runtime.jsxs("span", { style: { color: COLORS.muted, fontSize: 13 }, children: [
						isSession ? "Current session" : "used",
						reset ? ` · Resets ${isSession ? "at " : ""}${reset}` : "",
					] }),
				] }),
				react_jsx_runtime.jsx("div", { style: { marginTop: isSession ? 0 : 8 }, children:
					isSession
						? null
						: react_jsx_runtime.jsx(Meter, { fraction: (Number(percent) || 0) / 100 }),
				}),
			] });
		}

		/** "Thu, Dec 3" for a YYYY-MM-DD day key (noon-anchored so TZ shifts can't move the date). */
		function formatDayLabel(iso) {
			const date = new Date(`${iso}T12:00:00`);
			if (Number.isNaN(date.getTime())) return iso;
			return date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
		}

		// Contribution-grid palette: Nexus pink, five intensity steps (0 = no spend).
		const GRID_LEVELS = [
			"rgba(236, 72, 153, 0.08)",
			"rgba(236, 72, 153, 0.35)",
			"rgba(236, 72, 153, 0.60)",
			"#ec4899",
			"#be185d",
		];
		const GRID_CELL = 13; // square cell px, GitHub-style
		const GRID_GAP = 3;

		/** Local YYYY-MM-DD for a Date, matching the host's day keys. */
		function dayKeyOf(date) {
			return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
		}

		/** Weeks (columns) of 7 day cells covering the spend window, Sunday-aligned like GitHub's grid. Days outside the window render as placeholders. */
		function spendWeeks(days) {
			const totals = new Map(days.map((day) => [day.date, Number(day.total) || 0]));
			const first = new Date(`${days[0].date}T12:00:00`);
			const last = new Date(`${days[days.length - 1].date}T12:00:00`);
			const start = new Date(first);
			start.setDate(start.getDate() - start.getDay());
			const weeks = [];
			for (let cursor = new Date(start); cursor <= last; cursor.setDate(cursor.getDate() + 7)) {
				const week = [];
				for (let offset = 0; offset < 7; offset += 1) {
					const day = new Date(cursor);
					day.setDate(day.getDate() + offset);
					const key = dayKeyOf(day);
					week.push({ key, total: totals.get(key) ?? 0, inWindow: day >= first && day <= last });
				}
				weeks.push(week);
			}
			return weeks;
		}

		/** Intensity bucket 0–4 for a day's spend against the window max. */
		function spendLevel(total, max) {
			if (!total) return 0;
			const ratio = total / (max || 1);
			if (ratio <= 0.25) return 1;
			if (ratio <= 0.5) return 2;
			if (ratio <= 0.75) return 3;
			return 4;
		}

		/** Hover-tooltip CSS for the grid cells, injected once per page. */
		let tooltipStylesReady = false;
		function ensureTooltipStyles() {
			if (tooltipStylesReady || typeof document === "undefined" || !document.head) return;
			tooltipStylesReady = true;
			const style = document.createElement("style");
			style.id = "dsh-fireworks-nexus-provider-tooltip";
			style.textContent = [
				".dsh-nexus-tip{position:relative}",
				".dsh-nexus-tip:hover{z-index:2}",
				".dsh-nexus-tip::after{content:attr(data-tip);position:absolute;bottom:calc(100% + 5px);left:50%;transform:translateX(-50%);"
					+ "background:rgba(59,15,42,0.96);border:1px solid rgba(236,72,153,0.4);border-radius:6px;"
					+ "box-shadow:0 4px 12px rgba(0,0,0,0.35);color:#f9a8d4;font-size:11px;font-weight:500;"
					+ "line-height:1.4;padding:3px 7px;white-space:nowrap;opacity:0;pointer-events:none;"
					+ "transition:opacity .12s ease .18s}",
				".dsh-nexus-tip:hover::after{opacity:1}",
			].join("\n");
			document.head.appendChild(style);
		}

		/** Hover-only accent for the composer pill: the chip stays neutral (like the
		  * host's composer chips) until hovered/focused/expanded, then takes the
		  * Nexus pink tint + outline. Injected once per page. */
		let pillStylesReady = false;
		function ensurePillStyles() {
			if (pillStylesReady || typeof document === "undefined" || !document.head) return;
			pillStylesReady = true;
			const style = document.createElement("style");
			style.id = "dsh-fireworks-nexus-provider-pill";
			style.textContent = [
				".dsh-nexus-pill{background:transparent;color:var(--dsw-alias-label-tertiary,rgba(128,128,128,0.9))}",
				"@media (hover:hover){.dsh-nexus-pill:hover{background:rgba(236,72,153,0.12);box-shadow:inset 0 0 0 1px rgba(236,72,153,0.55)}}",
				".dsh-nexus-pill:hover .dsh-nexus-pill-label{color:#f9a8d4}",
				".dsh-nexus-pill[aria-expanded=true]{background:rgba(236,72,153,0.16);box-shadow:inset 0 0 0 1px rgba(236,72,153,0.6)}",
				".dsh-nexus-pill[aria-expanded=true] .dsh-nexus-pill-label{color:#f9a8d4}",
				".dsh-nexus-pill:focus-visible{outline:2px solid rgba(236,72,153,0.7);outline-offset:-2px}",
			].join("\n");
			document.head.appendChild(style);
		}

		/** GitHub-style contribution grid of the daily spend, Nexus-pink heat levels. */
		function SpendGrid({ spend }) {
			const days = spend?.days ?? [];
			if (!days.length) return null;
			ensureTooltipStyles();
			const weeks = spendWeeks(days);
			const max = Math.max(...days.map((day) => Number(day.total) || 0)) || 1;
			const cell = (level) => ({ background: GRID_LEVELS[level], borderRadius: 3, height: GRID_CELL, width: GRID_CELL });
			// Month labels appear above the column where the month changes, as on GitHub.
			const monthLabels = [];
			let previousMonth = null;
			const columns = weeks.map((week, index) => {
				const monthStart = new Date(`${week[0].key}T12:00:00`);
				const month = monthStart.getMonth();
				monthLabels.push(month !== previousMonth ? monthStart.toLocaleDateString(undefined, { month: "short" }) : "");
				previousMonth = month;
				return react_jsx_runtime.jsx("div", { style: { display: "flex", flexDirection: "column", gap: GRID_GAP }, children:
					week.map(({ key, total, inWindow }) => (inWindow
						? react_jsx_runtime.jsx("div", {
							className: "dsh-nexus-tip",
							"data-tip": `${formatDayLabel(key)} · ${total ? moneyLabel(total, spend.currency) : "no spend"}`,
							style: cell(spendLevel(total, max)),
						}, key)
						: react_jsx_runtime.jsx("div", { style: { ...cell(0), background: "transparent" } }, key))),
				}, `week-${index}`);
			});
			const weekdayLabels = ["", "Mon", "", "Wed", "", "Fri", ""];
			return react_jsx_runtime.jsxs("div", {
				style: { display: "flex", flexDirection: "column", gap: 4, marginTop: 6 },
				children: [
					react_jsx_runtime.jsxs("div", { style: { display: "flex", gap: GRID_GAP }, children: [
						react_jsx_runtime.jsx("div", { style: { display: "flex", flexDirection: "column", gap: GRID_GAP, width: 26 }, children:
							weekdayLabels.map((label, index) => react_jsx_runtime.jsx("div", {
								style: { color: COLORS.muted, fontSize: 9, height: GRID_CELL, lineHeight: `${GRID_CELL}px` },
								children: label,
							}, `weekday-${index}`)) }),
						react_jsx_runtime.jsxs("div", { style: { display: "flex", flexDirection: "column", gap: 4 }, children: [
							react_jsx_runtime.jsxs("div", { style: { display: "flex", gap: GRID_GAP }, children: [
								react_jsx_runtime.jsx("div", { style: { width: 0 }, children: "" }),
								...monthLabels.map((label, index) => react_jsx_runtime.jsx("div", {
									style: { color: COLORS.muted, fontSize: 9, overflow: "visible", whiteSpace: "nowrap", width: GRID_CELL },
									children: label,
								}, `month-${index}`)),
							] }),
							react_jsx_runtime.jsx("div", { role: "img", "aria-label": `Daily spend ${days[0].date} through ${days[days.length - 1].date}`, style: { display: "flex", gap: GRID_GAP }, children: columns }),
						] }),
					] }),
					react_jsx_runtime.jsxs("div", { style: { alignItems: "center", display: "flex", gap: 6, justifyContent: "space-between", marginTop: 2 }, children: [
						react_jsx_runtime.jsx("span", { style: { color: COLORS.muted, fontSize: 11, fontVariantNumeric: "tabular-nums" }, children: `Total ${moneyLabel(spend.total, spend.currency)}` }),
						react_jsx_runtime.jsxs("div", { style: { alignItems: "center", display: "flex", gap: 3 }, children: [
							react_jsx_runtime.jsx("span", { style: { color: COLORS.muted, fontSize: 10 }, children: "Less" }),
							...GRID_LEVELS.map((color, index) => react_jsx_runtime.jsx("div", { style: { background: color, borderRadius: 2, height: 9, width: 9 } }, `legend-${index}`)),
							react_jsx_runtime.jsx("span", { style: { color: COLORS.muted, fontSize: 10 }, children: "More" }),
						] }),
					] }),
				],
			});
		}

		/** Grid/Table picker for the daily-spend section. */
		function StyleToggle({ style, onStyleChange }) {
			const option = (value, glyph, label) => react_jsx_runtime.jsx("button", {
				"aria-label": label,
				"aria-pressed": style === value,
				onClick: () => onStyleChange(value),
				style: {
					background: style === value ? "rgba(236, 72, 153, 0.25)" : "transparent",
					border: `1px solid ${style === value ? COLORS.pink : COLORS.pinkDim}`,
					borderRadius: 6, color: style === value ? "#f9a8d4" : COLORS.muted,
					cursor: "pointer", fontSize: 10, lineHeight: 1, padding: "3px 6px",
				},
				title: label,
				type: "button",
				children: glyph,
			}, value);
			return react_jsx_runtime.jsxs("div", { style: { display: "flex", gap: 4 }, children: [
				option("grid", "▦", "Grid view"),
				option("table", "☰", "Table view"),
			] });
		}

		/** Per-day spend table (live savings pipeline), newest day last. */
		function SpendTable({ spend }) {
			const days = spend?.days ?? [];
			if (!days.length) return null;
			const rowStyle = { display: "flex", justifyContent: "space-between", padding: "3px 0" };
			return react_jsx_runtime.jsx("div", {
				style: { borderTop: "1px solid rgba(236,72,153,0.18)", fontSize: 12, marginTop: 6 },
				role: "table",
				children: [
					react_jsx_runtime.jsxs("div", { role: "row", style: { ...rowStyle, color: COLORS.muted, fontSize: 11 }, children: [
						react_jsx_runtime.jsx("span", { role: "columnheader", children: "Day" }),
						react_jsx_runtime.jsx("span", { role: "columnheader", children: "Spend" }),
					] }, "header"),
					days.map(({ date, total }) => react_jsx_runtime.jsxs("div", { role: "row", style: { ...rowStyle, borderBottom: "1px solid rgba(236,72,153,0.12)" }, children: [
						react_jsx_runtime.jsx("span", { role: "cell", children: formatDayLabel(date) }),
						react_jsx_runtime.jsx("span", { role: "cell", style: { color: COLORS.muted, fontVariantNumeric: "tabular-nums" }, children: moneyLabel(total, spend.currency) }),
					] }, date)),
					react_jsx_runtime.jsxs("div", { role: "row", style: { ...rowStyle, fontWeight: 600 }, children: [
						react_jsx_runtime.jsx("span", { role: "cell", children: "Total" }),
						react_jsx_runtime.jsx("span", { role: "cell", style: { fontVariantNumeric: "tabular-nums" }, children: moneyLabel(spend.total, spend.currency) }),
					] }, "total"),
				],
			});
		}

		/** Daily spend section (live savings pipeline): GitHub-style grid by
		  * default, table on the saved preference; the picker persists the choice. */
		function SpendTrend({ spend, style, onStyleChange }) {
			const days = spend?.days ?? [];
			if (!days.length) return null;
			return react_jsx_runtime.jsxs("div", { style: { marginTop: 10 }, children: [
				react_jsx_runtime.jsxs("div", { style: { color: COLORS.muted, display: "flex", fontSize: 11, gap: 6, justifyContent: "space-between" }, children: [
					react_jsx_runtime.jsx("span", { children: "Daily spend · live" }),
					react_jsx_runtime.jsxs("div", { style: { alignItems: "center", display: "flex", gap: 8 }, children: [
						react_jsx_runtime.jsx("span", { children: `${days[0].date.slice(5)} → ${days[days.length - 1].date.slice(5)}` }),
						react_jsx_runtime.jsx(StyleToggle, { style, onStyleChange }),
					] }),
				] }),
				style === "table"
					? react_jsx_runtime.jsx(SpendTable, { spend })
					: react_jsx_runtime.jsx(SpendGrid, { spend }),
			] });
		}

		/** Per-model spend rows for the billing period (usageCosts DAY+MODEL, SELF).
		  * While Fireworks' attribution pipeline lags (INCOMPLETE, no rows yet), the
		  * live spend total + daily trend from the savings pipeline still show. */
		function BreakdownSection({ breakdown, spend, spendStyle, onSpendStyleChange }) {
			const hasSpend = !!spend?.days?.length;
			if (!breakdown || breakdown.error) {
				if (!hasSpend) return null;
				return react_jsx_runtime.jsx("div", { style: { borderTop: "1px solid rgba(236,72,153,0.18)", marginTop: 16, paddingTop: 14 }, children:
					react_jsx_runtime.jsx(SpendTrend, { spend, style: spendStyle, onStyleChange: onSpendStyleChange }) });
			}
			const models = breakdown.models ?? [];
			const windowLabel = breakdown.widened ? "last 30 days" : "this period";
			const header = react_jsx_runtime.jsxs("div", { style: { alignItems: "baseline", display: "flex", gap: 8, justifyContent: "space-between" }, children: [
				react_jsx_runtime.jsx("span", { style: { fontSize: 13, fontWeight: 600, opacity: 0.9 }, children: "Spend by model" }),
				react_jsx_runtime.jsx("span", { style: { color: COLORS.muted, fontSize: 12 }, children: models.length
					? `${moneyLabel(breakdown.total, breakdown.currency)} ${windowLabel}`
					: hasSpend ? `${moneyLabel(spend.total, spend.currency)} this month · live` : null }),
			] });
			if (!models.length) {
				return react_jsx_runtime.jsxs("div", { style: { borderTop: "1px solid rgba(236,72,153,0.18)", marginTop: 16, paddingTop: 14 }, children: [
					header,
					react_jsx_runtime.jsx("div", { style: { color: COLORS.muted, fontSize: 12, marginTop: 6 }, children:
						"Model attribution pending — Fireworks fills in per-model spend with a few hours' billing lag." }),
					hasSpend ? react_jsx_runtime.jsx(SpendTrend, { spend, style: spendStyle, onStyleChange: onSpendStyleChange }) : null,
				] });
			}
			const max = models[0]?.total || 1;
			return react_jsx_runtime.jsxs("div", { style: { borderTop: "1px solid rgba(236,72,153,0.18)", marginTop: 16, paddingTop: 14 }, children: [
				header,
				react_jsx_runtime.jsx("div", { style: { display: "flex", flexDirection: "column", gap: 8, marginTop: 10 }, children:
					models.map(({ model, total }) => react_jsx_runtime.jsxs("div", { children: [
						react_jsx_runtime.jsxs("div", { style: { alignItems: "baseline", display: "flex", justifyContent: "space-between" }, children: [
							react_jsx_runtime.jsx("span", { style: { fontSize: 12, opacity: 0.9 }, children: model }),
							react_jsx_runtime.jsx("span", { style: { color: COLORS.muted, fontSize: 12 }, children: moneyLabel(total, breakdown.currency) }),
						] }),
						react_jsx_runtime.jsx("div", { style: { marginTop: 3 }, children: react_jsx_runtime.jsx(Meter, { fraction: total / max, height: 4 }) }),
					], key: model })),
				}),
				hasSpend ? react_jsx_runtime.jsx(SpendTrend, { spend, style: spendStyle, onStyleChange: onSpendStyleChange }) : null,
			] });
		}

		/** Savings vs the baseline model + cache hit rate (usageSavings, SELF). */
		function SavingsLine({ savings }) {
			if (!savings || savings.status !== "ready" || !savings.month) return null;
			const { saved, savedFraction, cacheHitFraction, currency } = savings.month;
			if (!saved && cacheHitFraction == null) return null;
			const parts = [];
			if (saved) parts.push(`Est. savings ${moneyLabel(saved, currency)} vs ${savings.baselineLabel}`);
			if (savedFraction != null) parts.push(`${percentLabel(savedFraction * 100)} off`);
			if (cacheHitFraction != null) parts.push(`cache hit ${percentLabel(cacheHitFraction * 100)}`);
			return react_jsx_runtime.jsx("div", {
				style: { color: "#f9a8d4", fontSize: 12, marginTop: 14, opacity: 0.9 },
				children: parts.join(" · "),
			});
		}

		//#region analytics
		// The Nexus web Analytics surface: four metric tabs over a common
		// day × model shape. Filtering/grouping/range changes are local views of
		// the sanitized host snapshot, so switching tabs never triggers a burst of
		// gateway reads and the composer pill keeps sharing the same cache.
		const ANALYTICS_TABS = [
			{ id: "usage", view: "cost", kind: "cost", label: "Usage", title: "Nexus Usage - Spend", total: "TOTAL SPEND", description: "Billed spend over time" },
			{ id: "cost", view: "cost", kind: "cost", label: "Cost", title: "Nexus Usage - Cost", total: "TOTAL COST", description: "Cost over time" },
			{ id: "requests", view: "requests", kind: "requests", label: "Requests", title: "Nexus Usage - Requests", total: "TOTAL REQUESTS", description: "Requests over time" },
			{ id: "tokens", view: "tokens", kind: "tokens", label: "Tokens", title: "Nexus Usage - Tokens", total: "TOTAL TOKENS", description: "Estimated tokens over time" },
		];
		const ANALYTICS_COLORS = ["#f9a8d4", "#d946a8", "#a78bfa", "#8b5cf6", "#22d3ee", "#34d399", "#fbbf24"];

		function analyticsModelName(model) {
			return String(model || "other").split("/").pop() || "other";
		}

		function compactNumber(value) {
			const number = Number(value) || 0;
			try {
				return new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 2 }).format(number);
			} catch {
				if (Math.abs(number) >= 1e9) return `${(number / 1e9).toFixed(2).replace(/\.0+$/, "")}B`;
				if (Math.abs(number) >= 1e6) return `${(number / 1e6).toFixed(2).replace(/\.0+$/, "")}M`;
				if (Math.abs(number) >= 1e3) return `${(number / 1e3).toFixed(2).replace(/\.0+$/, "")}K`;
				return String(Math.round(number * 100) / 100);
			}
		}

		function analyticsValue(value, tab, currency, full = false) {
			const number = Number(value) || 0;
			const kind = typeof tab === "string" ? tab : tab.kind || tab.id;
			if (kind === "cost") return moneyLabel(number, currency);
			if (full) {
				try { return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(number); } catch { return String(number); }
			}
			return compactNumber(number);
		}

		/** UTC day label; analytics buckets never move with the viewer's timezone. */
		function analyticsDayLabel(date) {
			const parsed = new Date(`${date}T00:00:00Z`);
			if (Number.isNaN(parsed.getTime())) return date;
			return parsed.toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
		}

		/** Select the visible UTC window and models, then recompute all totals. */
		function summarizeAnalytics(view, rangeDays = 14, selectedModels = [], endTime = null) {
			const source = Array.isArray(view?.days) ? view.days : [];
			const last = source.at(-1)?.date;
			const requestedEnd = typeof endTime === "string" && /^\d{4}-\d{2}-\d{2}/.test(endTime) ? endTime.slice(0, 10) : null;
			const end = new Date(`${requestedEnd || last || new Date().toISOString().slice(0, 10)}T00:00:00Z`);
			const cutoff = new Date(end);
			cutoff.setUTCDate(cutoff.getUTCDate() - Math.max(1, Number(rangeDays) || 14) + 1);
			const selected = new Set(selectedModels);
			const byDate = new Map(source.map((day) => [day.date, day]));
			const days = [];
			// Emit every UTC day, including zero days, so missing buckets do not
			// compress time or make a 30-day window silently shorter.
			for (const cursor = new Date(cutoff); cursor <= end; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
				const date = cursor.toISOString().slice(0, 10);
				const day = byDate.get(date);
				const sourceModels = Array.isArray(day?.models) ? day.models : [];
				const models = sourceModels.filter((entry) => !selected.size || selected.has(entry.model)).map((entry) => ({
					model: entry.model || "other", total: Number(entry.total) || 0,
				}));
				// Older/simpler host responses may carry only a day total. Keep that
				// aggregate visible until a specific model filter is applied.
				if (!sourceModels.length && !selected.size && Number(day?.total)) models.push({ model: "total", total: Number(day.total) || 0 });
				days.push({ date, models, total: models.reduce((sum, entry) => sum + entry.total, 0) });
			}
			const totals = new Map();
			for (const day of days) for (const entry of day.models) totals.set(entry.model, (totals.get(entry.model) || 0) + entry.total);
			const sourceOrder = Array.isArray(view?.models) && view.models.length ? view.models.map((entry) => entry.model) : [...totals.keys()];
			const colorFor = new Map(sourceOrder.map((model, index) => [model, ANALYTICS_COLORS[index % ANALYTICS_COLORS.length]]));
			const models = [...totals].sort(([, a], [, b]) => b - a).map(([model, total], index) => ({
				model, total, color: colorFor.get(model) || ANALYTICS_COLORS[index % ANALYTICS_COLORS.length],
			}));
			return { days, models, total: days.reduce((sum, day) => sum + day.total, 0), currency: view?.currency };
		}

		/** Four readable gridlines, rounded to a compact 1/2/2.5/5 step. */
		function analyticsChartMax(value, minimumStep = 0) {
			const max = Math.max(0, Number(value) || 0);
			if (!max) return 1;
			const rough = max / 4;
			const magnitude = 10 ** Math.floor(Math.log10(rough));
			const normalized = rough / magnitude;
			const step = [1, 2, 2.5, 5, 10].find((candidate) => candidate >= normalized) || 10;
			return Math.max(Number(minimumStep) || 0, step * magnitude) * 4;
		}

		/** Top models plus Other, keeping the stacked chart and legend legible. */
		function analyticsSeries(summary, groupBy) {
			if (groupBy === "TOTAL") return [{ model: "total", label: "All models", color: ANALYTICS_COLORS[0] }];
			const top = summary.models.slice(0, 6).map((entry, index) => ({
				model: entry.model, label: analyticsModelName(entry.model), color: entry.color || ANALYTICS_COLORS[index],
			}));
			if (summary.models.length > 6) top.push({ model: "other", label: "Other", color: ANALYTICS_COLORS[6] });
			return top;
		}

		function analyticsSegment(day, seriesEntry, summary) {
			if (seriesEntry.model === "total") return day.total;
			if (seriesEntry.model !== "other") return day.models.find((entry) => entry.model === seriesEntry.model)?.total || 0;
			const visible = new Set(summary.models.slice(0, 6).map((entry) => entry.model));
			return day.models.filter((entry) => !visible.has(entry.model)).reduce((sum, entry) => sum + entry.total, 0);
		}

		/** Responsive, accessible stacked bars with native SVG hover titles. */
		function AnalyticsChart({ summary, tab, currency, groupBy }) {
			const width = 760;
			const height = 286;
			const margin = { top: 18, right: 12, bottom: 40, left: 62 };
			const plotWidth = width - margin.left - margin.right;
			const plotHeight = height - margin.top - margin.bottom;
			const maxValue = Math.max(...summary.days.map((day) => day.total), 0);
			const max = analyticsChartMax(maxValue, tab.kind === "cost" ? 0.01 : 1);
			const series = analyticsSeries(summary, groupBy);
			const band = plotWidth / Math.max(1, summary.days.length);
			const barWidth = Math.min(52, Math.max(5, band * 0.64));
			const labelEvery = Math.max(1, Math.ceil(summary.days.length / 7));
			const ticks = [0, 1, 2, 3, 4].map((index) => (max * index) / 4);
			return react_jsx_runtime.jsxs("div", { children: [
				react_jsx_runtime.jsxs("svg", {
					role: "img", "aria-label": `${tab.title}: ${analyticsValue(summary.total, tab, currency, true)} total`,
					viewBox: `0 0 ${width} ${height}`, style: { display: "block", height: "auto", overflow: "visible", width: "100%" },
					children: [
						...ticks.map((tick) => {
							const y = margin.top + plotHeight - (tick / max) * plotHeight;
							return react_jsx_runtime.jsxs("g", { children: [
								react_jsx_runtime.jsx("line", { x1: margin.left, x2: width - margin.right, y1: y, y2: y, stroke: "var(--dsw-alias-border-l1, rgba(128,128,128,0.22))", strokeWidth: 1 }),
								react_jsx_runtime.jsx("text", { x: margin.left - 10, y: y + 4, textAnchor: "end", fill: COLORS.muted, fontSize: 11, children: analyticsValue(tick, tab, currency) }),
							] }, `tick-${tick}`);
						}),
						...summary.days.map((day, dayIndex) => {
							const x = margin.left + dayIndex * band + (band - barWidth) / 2;
							let stacked = 0;
							return react_jsx_runtime.jsxs("g", { children: [
								...series.map((seriesEntry) => {
									const value = analyticsSegment(day, seriesEntry, summary);
									const segmentHeight = (value / max) * plotHeight;
									const y = margin.top + plotHeight - ((stacked + value) / max) * plotHeight;
									stacked += value;
									if (!value) return null;
									return react_jsx_runtime.jsx("rect", {
										x, y, width: barWidth, height: Math.max(1, segmentHeight), fill: seriesEntry.color, rx: Math.min(2, segmentHeight / 2),
										children: react_jsx_runtime.jsx("title", { children: `${analyticsDayLabel(day.date)} · ${seriesEntry.label}: ${analyticsValue(value, tab, currency, true)}` }),
									}, `${day.date}-${seriesEntry.model}`);
								}),
								(dayIndex % labelEvery === 0 || dayIndex === summary.days.length - 1)
									? react_jsx_runtime.jsx("text", { x: margin.left + dayIndex * band + band / 2, y: height - 12, textAnchor: "middle", fill: COLORS.muted, fontSize: 11, children: analyticsDayLabel(day.date) })
									: null,
							] }, day.date);
						}),
					],
				}),
				react_jsx_runtime.jsxs("table", {
					style: { border: 0, clip: "rect(0 0 0 0)", height: 1, margin: -1, overflow: "hidden", padding: 0, position: "absolute", width: 1 },
					children: [
						react_jsx_runtime.jsx("caption", { children: `${tab.title} daily values by model` }),
						react_jsx_runtime.jsx("thead", { children: react_jsx_runtime.jsxs("tr", { children: [
							react_jsx_runtime.jsx("th", { children: "Date" }), react_jsx_runtime.jsx("th", { children: "Model" }), react_jsx_runtime.jsx("th", { children: "Value" }),
						] }) }),
						react_jsx_runtime.jsx("tbody", { children: summary.days.flatMap((day) => series.map((entry) => react_jsx_runtime.jsxs("tr", { children: [
							react_jsx_runtime.jsx("td", { children: day.date }),
							react_jsx_runtime.jsx("td", { children: entry.label }),
							react_jsx_runtime.jsx("td", { children: analyticsValue(analyticsSegment(day, entry, summary), tab, currency, true) }),
						] }, `${day.date}-${entry.model}`))) }),
					],
				}),
				react_jsx_runtime.jsx("div", {
					style: { display: "flex", flexWrap: "wrap", gap: "7px 16px", justifyContent: "center", marginTop: 8 },
					children: series.map((entry) => react_jsx_runtime.jsxs("span", { style: { alignItems: "center", color: COLORS.muted, display: "inline-flex", fontSize: 11, gap: 6 }, children: [
						react_jsx_runtime.jsx("span", { style: { background: entry.color, borderRadius: 999, flex: "none", height: 7, width: 7 } }),
						react_jsx_runtime.jsx("span", { children: entry.label }),
					] }, entry.model)),
				}),
			] });
		}

		const analyticsControlStyle = {
			background: "var(--dsw-alias-bg-layer-1, rgba(128,128,128,0.08))", border: "1px solid var(--dsw-alias-border-l1, rgba(128,128,128,0.24))",
			borderRadius: 7, color: COLORS.label, font: "inherit", fontSize: 12, minHeight: 30, padding: "4px 9px",
		};

		/** CSV mirrors exactly the filtered/grouped rows visible in the chart. */
		function analyticsCsv(tab, summary, groupBy) {
			const escape = (value) => `"${String(value ?? "").replace(/"/g, '""')}"`;
			const series = analyticsSeries(summary, groupBy);
			const rows = [["Date", "Model", "Metric", "Currency", "Value"]];
			for (const day of summary.days) for (const entry of series) {
				rows.push([day.date, entry.label, tab.label, summary.currency || "", analyticsSegment(day, entry, summary)]);
			}
			return rows.map((row) => row.map(escape).join(",")).join("\n") + "\n";
		}

		function downloadAnalyticsCsv(tab, summary, groupBy) {
			if (typeof document === "undefined" || !document.createElement || typeof Blob === "undefined" || typeof URL === "undefined") return false;
			const url = URL.createObjectURL(new Blob([analyticsCsv(tab, summary, groupBy)], { type: "text/csv;charset=utf-8" }));
			const link = document.createElement("a");
			link.href = url;
			link.download = `nexus-${tab.id}-${summary.days[0]?.date || "empty"}-${summary.days.at(-1)?.date || "empty"}.csv`;
			document.body?.appendChild(link);
			link.click();
			link.remove();
			setTimeout(() => URL.revokeObjectURL(url), 0);
			return true;
		}

		function AnalyticsPanel({ analytics, controls, onChange, refreshing, onRefresh, checkedAt, refreshError }) {
			if (!analytics) return null;
			const tab = ANALYTICS_TABS.find((entry) => entry.id === controls.tab) || ANALYTICS_TABS[0];
			const view = analytics.views?.[tab.view || tab.id];
			const panelError = analytics.error || view?.error;
			const allModels = view?.models ?? [];
			const selectedModels = (controls.models ?? []).filter((model) => allModels.some((entry) => entry.model === model));
			const summary = summarizeAnalytics(view, controls.range, selectedModels, analytics.endTime);
			const scope = analytics.scope === "TEAM" ? "Team" : analytics.scope === "SELF" ? "Just me" : "Account";
			const updatedAt = formatResetTime(checkedAt);
			const canExport = !!summary.total && !panelError;
			const update = (patch) => onChange({ ...controls, ...patch });
			const toggleModel = (model) => update({ models: selectedModels.includes(model) ? selectedModels.filter((entry) => entry !== model) : [...selectedModels, model] });
			return react_jsx_runtime.jsxs("section", {
				"aria-label": "Analytics", style: { borderTop: "1px solid rgba(236,72,153,0.18)", marginTop: 20, paddingTop: 18 },
				children: [
					react_jsx_runtime.jsx("h2", { style: { fontSize: 20, fontWeight: 650, margin: 0 }, children: "Analytics" }),
					react_jsx_runtime.jsx("div", {
						role: "tablist", "aria-label": "Analytics metrics", style: { display: "flex", gap: 20, marginTop: 14, overflowX: "auto" },
						children: ANALYTICS_TABS.map((entry, index) => react_jsx_runtime.jsx("button", {
							role: "tab", "aria-selected": controls.tab === entry.id, "aria-controls": `nexus-analytics-${entry.id}`, id: `nexus-analytics-tab-${entry.id}`,
							tabIndex: controls.tab === entry.id ? 0 : -1, onClick: () => update({ tab: entry.id }), type: "button",
							onKeyDown: (event) => {
								let next = null;
								if (event.key === "ArrowRight") next = (index + 1) % ANALYTICS_TABS.length;
								if (event.key === "ArrowLeft") next = (index - 1 + ANALYTICS_TABS.length) % ANALYTICS_TABS.length;
								if (event.key === "Home") next = 0;
								if (event.key === "End") next = ANALYTICS_TABS.length - 1;
								if (next == null) return;
								event.preventDefault();
								update({ tab: ANALYTICS_TABS[next].id });
								event.currentTarget?.parentElement?.children?.[next]?.focus?.();
							},
							style: {
								background: controls.tab === entry.id ? "rgba(236,72,153,0.14)" : "transparent",
								border: "none", borderBottom: `2px solid ${controls.tab === entry.id ? COLORS.pink : "transparent"}`, borderRadius: 6,
								color: controls.tab === entry.id ? COLORS.label : COLORS.muted, cursor: "pointer", flex: "none", font: "inherit", fontSize: 13,
								fontWeight: controls.tab === entry.id ? 600 : 400, padding: "7px 11px",
							}, children: entry.label,
						}, entry.id)),
					}),
					react_jsx_runtime.jsxs("div", {
						style: { alignItems: "center", borderTop: "1px solid var(--dsw-alias-border-l1, rgba(128,128,128,0.18))", display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10, paddingTop: 12 },
						children: [
							react_jsx_runtime.jsx("span", { style: { color: COLORS.muted, fontSize: 12 }, children: `View: ${scope}` }),
							react_jsx_runtime.jsx("button", {
								"aria-controls": "nexus-analytics-filters", "aria-expanded": !!controls.filters,
								onClick: () => update({ filters: !controls.filters }), style: { ...analyticsControlStyle, cursor: "pointer" }, type: "button",
								children: `☷ Filters${selectedModels.length ? ` (${selectedModels.length})` : ""}`,
							}),
							react_jsx_runtime.jsxs("label", { style: { color: COLORS.muted, fontSize: 12 }, children: [
								"Group by: ",
								react_jsx_runtime.jsxs("select", {
									"aria-label": "Group analytics", value: controls.groupBy, onChange: (event) => update({ groupBy: event.target.value }), style: analyticsControlStyle,
									children: [react_jsx_runtime.jsx("option", { value: "MODEL", children: "Model" }, "MODEL"), react_jsx_runtime.jsx("option", { value: "TOTAL", children: "Total" }, "TOTAL")],
								}),
							] }),
							react_jsx_runtime.jsxs("select", {
								"aria-label": "Analytics date range", value: controls.range, onChange: (event) => update({ range: Number(event.target.value) }), style: analyticsControlStyle,
								children: [7, 14, 30].map((days) => react_jsx_runtime.jsx("option", { value: days, children: `Last ${days} days UTC` }, days)),
							}),
							react_jsx_runtime.jsx("span", { style: { flex: 1 } }),
							react_jsx_runtime.jsx("button", {
								"aria-label": "Refresh analytics", disabled: refreshing, onClick: onRefresh, type: "button",
								title: refreshing ? "Refreshing analytics…" : `Refresh analytics${updatedAt ? ` · updated ${updatedAt}` : ""}`,
								style: { ...analyticsControlStyle, cursor: refreshing ? "wait" : "pointer", opacity: refreshing ? 0.6 : 1 }, children: "⟳",
							}),
							react_jsx_runtime.jsx("button", {
								"aria-label": "Download analytics CSV", disabled: !canExport, onClick: () => downloadAnalyticsCsv(tab, summary, controls.groupBy), title: "Download the filtered rows as CSV", type: "button",
								style: { ...analyticsControlStyle, cursor: canExport ? "pointer" : "default", opacity: canExport ? 1 : 0.5 }, children: "↓",
							}),
						],
					}),
					refreshError ? react_jsx_runtime.jsx("div", { role: "alert", style: { color: "var(--dsw-alias-state-error-primary, #dc2626)", fontSize: 12, marginTop: 8 }, children: `Couldn't refresh analytics: ${refreshError}` }) : null,
					controls.filters ? react_jsx_runtime.jsxs("div", {
						id: "nexus-analytics-filters",
						style: { background: "var(--dsw-alias-bg-layer-1, rgba(128,128,128,0.06))", borderRadius: 8, display: "flex", flexWrap: "wrap", gap: 6, marginTop: 10, padding: 10 },
						children: [
							react_jsx_runtime.jsx("button", {
								"aria-pressed": selectedModels.length === 0, onClick: () => update({ models: [] }), type: "button",
								style: { ...analyticsControlStyle, background: selectedModels.length === 0 ? "rgba(236,72,153,0.18)" : undefined, cursor: "pointer", minHeight: 26 }, children: "All models",
							}),
							...allModels.map((entry) => react_jsx_runtime.jsx("button", {
								"aria-pressed": selectedModels.includes(entry.model), onClick: () => toggleModel(entry.model), type: "button",
								style: {
									...analyticsControlStyle, background: selectedModels.includes(entry.model) ? "rgba(236,72,153,0.18)" : undefined,
									borderColor: selectedModels.includes(entry.model) ? COLORS.pink : "var(--dsw-alias-border-l1, rgba(128,128,128,0.24))", cursor: "pointer", minHeight: 26,
								},
								children: `${selectedModels.includes(entry.model) ? "✓ " : ""}${analyticsModelName(entry.model)}`,
							}, entry.model)),
						],
					}) : null,
					react_jsx_runtime.jsx("div", { style: { background: "rgba(236,72,153,0.08)", borderRadius: 7, color: COLORS.muted, fontSize: 12, lineHeight: 1.5, marginTop: 12, padding: "9px 12px" }, children: "Includes Fireworks models and closed-model token usage. CSV exports contain the filtered analytics rows shown here." }),
					react_jsx_runtime.jsxs("div", {
						id: `nexus-analytics-${tab.id}`, role: "tabpanel", "aria-labelledby": `nexus-analytics-tab-${tab.id}`,
						style: { background: "rgba(236,72,153,0.06)", border: "1px solid rgba(236,72,153,0.12)", borderRadius: 12, marginTop: 12, padding: "16px 18px" },
						children: [
							react_jsx_runtime.jsxs("div", { style: { alignItems: "start", display: "flex", gap: 16, justifyContent: "space-between" }, children: [
								react_jsx_runtime.jsxs("div", { children: [
									react_jsx_runtime.jsx("h3", { style: { fontSize: 15, fontWeight: 650, margin: 0 }, children: tab.title }),
									react_jsx_runtime.jsx("div", { style: { color: COLORS.muted, fontSize: 11, marginTop: 3 }, children: `${tab.description}${controls.groupBy === "MODEL" ? " by Model" : ""}. Shown in UTC` }),
								] }),
								panelError ? null : react_jsx_runtime.jsxs("div", { style: { textAlign: "right" }, children: [
									react_jsx_runtime.jsx("div", { style: { color: COLORS.muted, fontSize: 10, letterSpacing: "0.04em" }, children: tab.total }),
									react_jsx_runtime.jsx("div", { style: { fontSize: 23, fontWeight: 700, marginTop: 2 }, children: analyticsValue(summary.total, tab, view?.currency) }),
								] }),
							] }),
							panelError
								? react_jsx_runtime.jsx("div", { role: "status", style: { color: COLORS.muted, fontSize: 12, marginTop: 28, textAlign: "center" }, children: panelError })
								: summary.days.length && summary.total
									? react_jsx_runtime.jsxs("div", { style: { marginTop: 12 }, children: [
										view?.estimated || view?.unrated?.length || analytics.completeness === "INCOMPLETE" || analytics.widened
											? react_jsx_runtime.jsxs("div", { style: { color: COLORS.muted, fontSize: 11, lineHeight: 1.5, marginBottom: 10 }, children: [
												view?.estimated ? react_jsx_runtime.jsx("div", { children: "Estimated from billed spend and blended catalog token rates (1:1 input/output), not measured token counts." }) : null,
												view?.unrated?.length ? react_jsx_runtime.jsx("div", { children: `Excluded unpriced models: ${view.unrated.map(analyticsModelName).join(", ")}.` }) : null,
												analytics.completeness === "INCOMPLETE" ? react_jsx_runtime.jsx("div", { children: "Fireworks attribution is still catching up; figures may be incomplete." }) : null,
												analytics.widened ? react_jsx_runtime.jsx("div", { children: "Showing a wider window because this period's attribution is pending." }) : null,
											] }) : null,
										react_jsx_runtime.jsx(AnalyticsChart, { summary, tab, currency: view?.currency, groupBy: controls.groupBy }),
									] })
									: react_jsx_runtime.jsx("div", { role: "status", style: { color: COLORS.muted, fontSize: 12, marginTop: 28, textAlign: "center" }, children: selectedModels.length ? "No usage for the selected models in this period." : "No analytics reported for this period." }),
						],
					}),
				],
			});
		}
		//#endregion

		/** Identity header: "Signed in as <email> · Pro" — the email comes from
		  * the gateway's verifyApiKey/account reads, the tier from the active plan. */
		function IdentityLine({ identity, tier }) {
			const email = identity?.email;
			if (!email) return null;
			const tierLabel = typeof tier === "string" && tier ? tier.charAt(0).toUpperCase() + tier.slice(1) : null;
			return react_jsx_runtime.jsx("div", {
				style: { color: COLORS.muted, fontSize: 12, marginTop: 3 },
				children: `Signed in as ${email}${tierLabel ? ` · ${tierLabel}` : ""}`,
			});
		}

		/** The card: "This month" header + tier badge, then month and session rows. */
		function UsageCard() {
			const [state, setState] = react.useState(initialUsageState);
			const refreshRef = react.useRef(null);
			const [analyticsControls, setAnalyticsControls] = react.useState({ tab: "usage", range: 14, groupBy: "MODEL", models: [], filters: false });
			react.useEffect(() => {
				let alive = true;
				// The saved display config (style + pill visibility) is read once
				// per page load; a POST from this card updates local state directly,
				// so no poll is needed.
				loadConfig().then((config) => {
					if (!alive) return;
					setPillEnabled(config.pill);
					setState((prev) => ({
						...prev,
						spendStyle: prev.spendStyle ?? (sessionStyle || config.spendStyle),
						pill: prev.pill ?? config.pill,
					}));
				});
				const tick = () => {
					setState((prev) => ({ ...prev, refreshing: true, refreshError: null }));
					fetchUsage().then((usage) => {
						if (!alive) return;
						if (usage && usage.ok !== false) usageCache = { usage, cachedAt: Date.now() };
						// Spread prev: a poll landing must not drop the chosen display style.
						setState((prev) => ({ ...prev, loading: false, refreshing: false, refreshError: null, usage, error: usage?.ok === false ? usage.error : null }));
					}).catch((error) => {
						if (!alive) return;
						// A failed refresh keeps the cached card on screen; only a
						// cold start (no cached data) falls back to the error state.
						const message = String(error?.message ?? error);
						setState((prev) => prev.usage
							? { ...prev, refreshing: false, refreshError: message }
							: { loading: false, usage: null, error: message });
					});
				};
				refreshRef.current = tick;
				// Fresh cache: skip the refetch, the 60s poll picks it up soon enough.
				if (!isUsageCacheFresh()) tick();
				const timer = setInterval(tick, 60_000);
				return () => { alive = false; refreshRef.current = null; clearInterval(timer); };
			}, []);

			if (state.loading) {
				return react_jsx_runtime.jsx("div", { style: { color: COLORS.muted, padding: 24 }, children: "Loading Nexus usage…" });
			}

			const usage = state.usage;
			const seat = usage?.seat;
			const plan = usage?.plan && !usage.plan.error ? usage.plan : null;
			const spendStyle = state.spendStyle === "table" ? "table" : "grid";
			/** Switch the daily-spend display. The choice always applies for this
			  * page (sessionStyle); persisting it host-side is best-effort, so a
			  * failed save (e.g. the host half not yet restarted) never reverts. */
			const changeSpendStyle = (style) => {
				sessionStyle = style;
				setState((prev) => ({ ...prev, spendStyle: style }));
				saveConfig({ spendStyle: style }).catch(() => {});
			};
			/** Show/hide the composer pill: applies instantly for the page and
			  * persists host-side best-effort (a failed save never reverts). */
			const changePill = (value) => {
				setPillEnabled(value);
				setState((prev) => ({ ...prev, pill: value }));
				saveConfig({ pill: value }).catch(() => {});
			};
			const pillShown = state.pill !== false;

			if (!usage || usage.ok === false || (!seat && !plan && !usage.analytics)) {
				return react_jsx_runtime.jsxs("div", { style: { color: COLORS.muted, padding: 24 }, children: [
					"Couldn't read Nexus usage.",
					(usage?.identityError?.error || usage?.plan?.error || usage?.seat?.error || state.error)
						? react_jsx_runtime.jsx("div", { style: { fontSize: 12, marginTop: 6 }, children: usage?.identityError?.error || usage?.plan?.error || usage?.seat?.error || state.error })
						: null,
					react_jsx_runtime.jsx("div", { style: { fontSize: 12, marginTop: 6 }, children: "Sign in to the Nexus desktop app first — this panel reads the same key." }),
				] });
			}

			return react_jsx_runtime.jsx("div", {
				style: {
					background: COLORS.cardBg, border: `1px solid ${COLORS.cardBorder}`, borderRadius: 16,
					color: COLORS.label, maxWidth: 760, padding: "20px 24px",
				},
				children: react_jsx_runtime.jsxs("div", { children: [
					react_jsx_runtime.jsxs("div", { style: { alignItems: "center", display: "flex", justifyContent: "space-between" }, children: [
						react_jsx_runtime.jsx("span", { style: { fontSize: 14, fontWeight: 600, opacity: 0.9 }, children: "This month" }),
						react_jsx_runtime.jsxs("span", { style: { alignItems: "center", display: "flex", gap: 8 }, children: [
							state.refreshing ? react_jsx_runtime.jsx("span", {
								style: { color: COLORS.muted, fontSize: 11 },
								children: "⟳ Updating…",
							}) : null,
							react_jsx_runtime.jsx(TierBadge, { tier: plan?.tier }),
						] }),
					] }),
					plan?.error ? react_jsx_runtime.jsx("div", { style: { color: COLORS.muted, fontSize: 12, marginTop: 4 }, children: plan.error }) : null,
					react_jsx_runtime.jsx(IdentityLine, { identity: usage?.identity, tier: plan?.tier }),
					react_jsx_runtime.jsx("div", { style: { marginTop: 8 }, children: seat
						? react_jsx_runtime.jsx(WindowRow, { kind: "monthly", percent: seat.monthly?.usedPercent, resetAt: seat.monthly?.endTime })
						: react_jsx_runtime.jsx("div", { style: { color: COLORS.muted, fontSize: 13 }, children: seat?.error || "No seat usage reported." }) }),
					seat?.session ? react_jsx_runtime.jsxs("div", { style: {
						borderTop: "1px solid rgba(236,72,153,0.18)", marginTop: 16, paddingTop: 14,
						alignItems: "center", display: "flex", gap: 16,
					}, children: [
						react_jsx_runtime.jsx("div", { style: { flex: "0 0 auto" }, children:
							react_jsx_runtime.jsx(WindowRow, { kind: "session", percent: seat.session.usedPercent, resetAt: seat.session.endTime }) }),
						react_jsx_runtime.jsx("div", { style: { flex: 1 }, children: react_jsx_runtime.jsx(Meter, { fraction: (Number(seat.session.usedPercent) || 0) / 100 }) }),
					] }) : null,
					react_jsx_runtime.jsx(BreakdownSection, { breakdown: usage.breakdown, spend: usage.savings?.spend, spendStyle, onSpendStyleChange: changeSpendStyle }),
					react_jsx_runtime.jsx(SavingsLine, { savings: usage.savings }),
					react_jsx_runtime.jsx(AnalyticsPanel, {
						analytics: usage.analytics, controls: analyticsControls, onChange: setAnalyticsControls,
						refreshing: state.refreshing, onRefresh: () => refreshRef.current?.(),
						checkedAt: usage.checkedAt, refreshError: state.refreshError,
					}),
					react_jsx_runtime.jsx("div", {
						style: { alignItems: "center", borderTop: "1px solid rgba(236,72,153,0.18)", display: "flex", gap: 8, justifyContent: "space-between", marginTop: 14, paddingTop: 12 },
						children: [
							react_jsx_runtime.jsxs("div", { children: [
								react_jsx_runtime.jsx("div", { style: { fontSize: 12 }, children: "Composer pill" }),
								react_jsx_runtime.jsx("div", { style: { color: COLORS.muted, fontSize: 11 }, children: "Show the month/session usage tracker below the composer." }),
							] }),
							react_jsx_runtime.jsx("button", {
								"aria-checked": pillShown, "aria-label": "Show the composer usage pill", role: "switch", type: "button",
								onClick: () => changePill(!pillShown),
								style: {
									alignItems: "center", background: pillShown ? "rgba(236,72,153,0.85)" : "rgba(128,128,128,0.25)",
									border: "none", borderRadius: 999, cursor: "pointer", display: "inline-flex", flex: "none",
									height: 18, justifyContent: pillShown ? "flex-end" : "flex-start", padding: 2, width: 30,
								},
								children: react_jsx_runtime.jsx("span", { style: { background: "#fff", borderRadius: 999, display: "block", height: 14, width: 14 } }),
							}),
						],
					}),
				] }),
			});
		}

		//#region ambient usage pill (conversation.composer.dock)
		// A compact always-visible indicator below the composer, styled exactly
		// like the host's own dock chips (ContextMeter): same font-size/line-height
		// CSS variables, 1px 8px padding, no border, neutral until hover/focus/
		// expanded, then the Nexus pink tint + outline via box-shadow (no layout
		// shift). Clicking toggles a detail panel anchored to the chip's start
		// edge — absolutely positioned inside the chip (the composer seat has
		// `will-change: transform`, so a fixed panel would be offset) and shaped
		// like the host's 264px dock popovers. Reset countdowns are display-only
		// and recomputed locally; a hidden page polls nothing; a failed read shows
		// "unavailable" with the reason instead of guessing plenty. Shares the
		// module-level usageCache with the settings card — the host's 60s cache
		// plus in-flight dedup keeps both surfaces to one gateway read.

		const PANEL_WIDTH = 264;
		const WARN_PERCENT = 70;
		const LIMIT_PERCENT = 90;

		// Nexus routes are served by the `fireworks` model provider (row
		// `llm-pi-ai` in the profile patch, model `auto`): the pill is ambient
		// for that route only, so it disappears when another provider's model
		// is selected in the session.
		const NEXUS_PROVIDER_IDS = new Set(["fireworks"]);
		const TRANSIENT_DIRECTORY_STATES = new Set(["loading", "error"]);
		const TONES = {
			quiet: { ring: "var(--dsw-alias-label-tertiary, rgba(128,128,128,0.9))", text: COLORS.muted },
			warn: { ring: "var(--dsw-alias-state-warn-primary, #f59e0b)", text: "var(--dsw-alias-state-warn-primary, #b45309)" },
			limit: { ring: "var(--dsw-alias-state-error-primary, #ef4444)", text: "var(--dsw-alias-state-error-primary, #dc2626)" },
		};

		/** Warn/limit tone for a used percent (the host defaults missing to 0). */
		function windowTone(percent) {
			const value = Number(percent) || 0;
			if (value >= LIMIT_PERCENT) return "limit";
			if (value >= WARN_PERCENT) return "warn";
			return "quiet";
		}

		/** "in 12m" / "in 4h 18m" / "in 29d" — display-only, never authoritative. */
		function countdownLabel(iso, now = new Date()) {
			if (!iso) return "";
			const end = new Date(iso);
			if (Number.isNaN(end.getTime())) return "";
			const minutes = Math.round((end.getTime() - now.getTime()) / 60_000);
			if (minutes <= 0) return "now";
			if (minutes < 60) return `in ${minutes}m`;
			const hours = Math.floor(minutes / 60);
			if (hours < 48) return `in ${hours}h ${minutes % 60}m`;
			return `in ${Math.round(hours / 24)}d`;
		}

		/** The active boost only: expired/future windows never linger in the dock. */
		function activeUltrafastWindow(ultrafast, now = new Date()) {
			if (!ultrafast?.available || ultrafast.error || !ultrafast.window) return null;
			const start = Date.parse(ultrafast.window.startTime);
			const end = Date.parse(ultrafast.window.endTime);
			const at = now.getTime();
			return Number.isFinite(start) && Number.isFinite(end) && start <= at && at < end ? ultrafast.window : null;
		}

		/** The active boost's remaining time; don't call the last minute "now". */
		function ultrafastCountdownLabel(iso, now = new Date()) {
			const remaining = Date.parse(iso) - now.getTime();
			if (remaining > 0 && remaining < 60_000) return "in <1m";
			return countdownLabel(iso, now);
		}

		/** Share of the active boost window still left, 0–1. */
		function ultrafastRemainingFraction(window, now = new Date()) {
			const start = Date.parse(window?.startTime);
			const end = Date.parse(window?.endTime);
			if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
			return Math.max(0, Math.min(1, (end - now.getTime()) / (end - start)));
		}

		/** The pill's windows: month + session percents with their reset times. */
		function pillWindows(usage) {
			const seat = usage?.seat && !usage.seat.error ? usage.seat : null;
			const windows = [];
			if (seat?.monthly) windows.push({ label: "month", monthly: true, percent: Number(seat.monthly.usedPercent) || 0, resetAt: seat.monthly.endTime });
			if (seat?.session) windows.push({ label: "session", monthly: false, percent: Number(seat.session.usedPercent) || 0, resetAt: seat.session.endTime });
			return windows;
		}

		/** Ring geometry, matching the host ContextMeter (14px viewBox, 2px stroke). */
		const RING_RADIUS = 5.5;
		const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

		/** A little circular usage tracker, same drawing as the host context meter. */
		function UsageRing({ percent, tone }) {
			const value = Math.max(0, Math.min(100, Number(percent) || 0));
			return react_jsx_runtime.jsxs("svg", {
				"aria-hidden": true, height: 14, style: { flex: "none" }, viewBox: "0 0 14 14", width: 14,
				children: [
					react_jsx_runtime.jsx("circle", {
						cx: 7, cy: 7, fill: "none", r: RING_RADIUS,
						stroke: "var(--dsw-alias-border-l3, rgba(255,255,255,0.14))", strokeWidth: 2,
					}),
					react_jsx_runtime.jsx("circle", {
						className: "dsh-nexus-ring", cx: 7, cy: 7, fill: "none", r: RING_RADIUS,
						stroke: TONES[tone].ring, strokeLinecap: "round", strokeWidth: 2,
						strokeDasharray: `${(RING_CIRCUMFERENCE * value) / 100} ${RING_CIRCUMFERENCE}`,
						transform: "rotate(-90 7 7)",
					}),
				],
			});
		}

		/** Bonus-window timer, drawn like the usage rings: the arc is the time left. */
		function BonusTimer({ fraction }) {
			const value = Math.max(0, Math.min(1, Number(fraction) || 0));
			return react_jsx_runtime.jsxs("svg", {
				"aria-hidden": true, height: 14, style: { flex: "none" }, viewBox: "0 0 14 14", width: 14,
				children: [
					react_jsx_runtime.jsx("circle", {
						cx: 7, cy: 7, fill: "none", r: RING_RADIUS,
						stroke: "var(--dsw-alias-border-l3, rgba(255,255,255,0.14))", strokeWidth: 2,
					}),
					react_jsx_runtime.jsx("circle", {
						className: "dsh-nexus-bonus-timer", cx: 7, cy: 7, fill: "none", r: RING_RADIUS,
						stroke: COLORS.pink, strokeLinecap: "round", strokeWidth: 2,
						strokeDasharray: `${RING_CIRCUMFERENCE * value} ${RING_CIRCUMFERENCE}`,
						transform: "rotate(-90 7 7)",
					}),
				],
			});
		}

		/** Chip shell: the host composer chip's exact metrics — the color and
		  * outline live in ensurePillStyles so they apply on hover/expanded. */
		const pillButtonStyle = () => ({
			alignItems: "center", border: "none", borderRadius: "var(--dsw-radius-sm, 6px)",
			cursor: "pointer", display: "inline-flex", flex: "none", fontFamily: "inherit",
			fontSize: "var(--dsh-content-font-size-secondary, 13px)", fontVariantNumeric: "tabular-nums",
			gap: 6, lineHeight: "calc(20px + var(--dsh-content-font-delta-secondary, 0px))",
			margin: 0, padding: "1px 8px", whiteSpace: "nowrap",
		});

		/** Latest model-directory snapshot for a session's store (null when absent). */
		function readModelSnapshot(store) {
			if (!store || typeof store.getSnapshot !== "function") return null;
			try {
				return store.getSnapshot();
			} catch {
				return null;
			}
		}

		/** The provider id selected in a model-directory snapshot, if known. */
		function providerOf(store, previous = null) {
			const snapshot = readModelSnapshot(store);
			const provider = snapshot?.current?.provider;
			if (typeof provider === "string") return provider;
			// The host publishes loading/error + current:null while it reconnects or
			// rebuilds; keep the last known provider so the pill does not blink.
			if (snapshot && TRANSIENT_DIRECTORY_STATES.has(snapshot.status)) return previous;
			return null;
		}

		/** Whether a provider id is a Nexus (Fireworks) route. */
		function isNexusProvider(provider) {
			return typeof provider === "string" && NEXUS_PROVIDER_IDS.has(provider);
		}

		/** Whether the pill belongs on screen for this provider (unknown → yes). */
		function showsFor(provider, hasStore) {
			return !hasStore || provider == null || isNexusProvider(provider);
		}

		const SPEED_LABELS = { standard: "Standard", fast: "Fast", ultrafast: "Ultra-fast", flex: "Flex" };
		const SPEED_ORDER = ["standard", "fast", "ultrafast", "flex"];

		/** A Nexus model id's chosen serving tier. Auto is a router, not a pinned speed. */
		function speedTierOf(model) {
			const id = String(model ?? "").toLowerCase();
			if (id === "auto" || id.startsWith("auto-")) return "auto";
			if (/-ultrafast(?:-us)?(?:-latest)?$/.test(id)) return "ultrafast";
			if (/-flex(?:-spot)?$/.test(id)) return "flex";
			if (/-fast(?:-us)?(?:-latest)?$/.test(id)) return "fast";
			return "standard";
		}

		/** The standard-family stem shared by a model's serving variants. */
		function speedStem(model) {
			const id = String(model ?? "");
			if (speedTierOf(id) === "auto") return null;
			return id
				.replace(/-ultrafast(?=(?:-us)?(?:-latest)?$)/i, "")
				.replace(/-flex(?:-spot)?$/i, "")
				.replace(/-fast(?=(?:-us)?(?:-latest)?$)/i, "");
		}

		/** Catalog-backed speed variants for the selected Nexus model. */
		function speedChoices(snapshot) {
			const current = snapshot?.current;
			if (!isNexusProvider(current?.provider)) return [];
			const stem = speedStem(current.model);
			if (!stem) return [];
			const group = (snapshot.groups ?? []).find((candidate) => candidate?.id === current.provider);
			const models = Array.isArray(group?.models) ? group.models : [];
			const choices = [];
			for (const model of models) {
				if (!model || typeof model.id !== "string" || speedStem(model.id) !== stem) continue;
				const tier = speedTierOf(model.id);
				if (!SPEED_LABELS[tier] || choices.some((choice) => choice.tier === tier)) continue;
				choices.push({ tier, label: SPEED_LABELS[tier], model });
			}
			return choices.sort((a, b) => SPEED_ORDER.indexOf(a.tier) - SPEED_ORDER.indexOf(b.tier));
		}

		/** Keep the selected effort only when the target speed variant offers it. */
		function speedSelection(snapshot, target) {
			const effort = snapshot?.current?.reasoningEffort;
			const efforts = Array.isArray(target?.reasoning?.efforts) ? target.reasoning.efforts : [];
			return {
				provider: snapshot.current.provider,
				model: target.id,
				...(effort && efforts.some((level) => level?.id === effort) ? { reasoningEffort: effort } : {}),
			};
		}

		/** Follow one session model-directory snapshot. */
		function useModelSnapshot(store) {
			const [snapshot, setSnapshot] = react.useState(() => readModelSnapshot(store));
			react.useEffect(() => {
				const sync = () => setSnapshot(readModelSnapshot(store));
				sync();
				return store && typeof store.subscribe === "function" ? store.subscribe(sync) : undefined;
			}, [store]);
			return snapshot;
		}

		const menuRowStyle = {
			alignItems: "center", background: "transparent", border: 0, borderRadius: 6, color: "inherit",
			cursor: "pointer", display: "flex", font: "inherit", gap: 8, minHeight: 32, padding: "6px 8px",
			textAlign: "left", width: "100%",
		};

		/** Root model-menu row for selected-model speed variants. */
		function SpeedOption({ modelStore, locked, openPane }) {
			const snapshot = useModelSnapshot(modelStore);
			const choices = speedChoices(snapshot);
			if (choices.length < 2) return null;
			const selected = choices.find((choice) => choice.model.id === snapshot.current.model) ?? choices[0];
			return react_jsx_runtime.jsxs("button", {
				"data-model-menu-pane": "nexus-speed", disabled: locked, role: "menuitem", style: menuRowStyle, type: "button",
				onClick: () => openPane({ key: "nexus-speed", title: "Speed" }),
				children: [
					react_jsx_runtime.jsx("span", { style: { flex: 1 }, children: "Speed" }),
					react_jsx_runtime.jsx("span", { style: { color: COLORS.muted }, children: selected.label }),
					react_jsx_runtime.jsx("span", { "aria-hidden": true, style: { color: COLORS.muted }, children: "›" }),
				],
			});
		}

		/** Detail pane that pins one catalog serving tier for the selected model. */
		function SpeedPane({ modelStore, selectModel, locked, dismiss, reportFailure }) {
			const snapshot = useModelSnapshot(modelStore);
			const choices = speedChoices(snapshot);
			if (choices.length < 2) return null;
			const choose = async (choice) => {
				if (choice.model.id === snapshot.current.model) {
					dismiss();
					return;
				}
				try {
					const result = await selectModel(speedSelection(snapshot, choice.model));
					if (result?.ok === false) {
						reportFailure(`${result.error?.code ?? "error"}: ${result.error?.message ?? "Couldn't change speed."}`);
						return;
					}
					dismiss();
				} catch (error) {
					reportFailure(String(error?.message ?? error));
				}
			};
			return react_jsx_runtime.jsx("div", { role: "menu", "aria-label": "Speed", children: choices.map((choice, index) => {
				const checked = choice.model.id === snapshot.current.model;
				return react_jsx_runtime.jsxs("button", {
					"aria-checked": checked, autoFocus: checked || (index === 0 && !choices.some((item) => item.model.id === snapshot.current.model)),
					disabled: locked, role: "menuitemradio", style: menuRowStyle, type: "button",
					onClick: () => { void choose(choice); },
					children: [
						react_jsx_runtime.jsxs("span", { style: { display: "flex", flex: 1, flexDirection: "column" }, children: [
							react_jsx_runtime.jsx("span", { children: choice.label }),
							react_jsx_runtime.jsx("span", { style: { color: COLORS.muted, fontSize: 11 }, children: choice.model.name ?? choice.model.id }),
						] }),
						react_jsx_runtime.jsx("span", { "aria-hidden": true, children: checked ? "✓" : "" }),
					],
				}, choice.tier);
			}) });
		}

		/** The composer-dock pill: ambient month/session meters + click-open table. */
		function UsagePill({ modelStore }) {
			const [state, setState] = react.useState(() => (usageCache
				? { loading: false, refreshing: !isUsageCacheFresh(), usage: usageCache.usage, error: null, now: new Date() }
				: { loading: true, refreshing: false, usage: null, error: null, now: new Date() }));
			const [open, setOpenState] = react.useState(false);
			const [visible, setVisible] = react.useState(pillEnabled);
			// The selected model's provider: the pill is only ambient for Nexus
			// (Fireworks) routes, so another provider's model hides it. The ref
			// mirrors it for the long-lived poll effect.
			const [modelProvider, setModelProvider] = react.useState(() => providerOf(modelStore));
			const [modelId, setModelId] = react.useState(() => readModelSnapshot(modelStore)?.current?.model ?? null);
			const providerRef = react.useRef(modelProvider);
			const openRef = react.useRef(false);
			const rootRef = react.useRef(null);
			const panelRef = react.useRef(null);
			const setOpen = (value) => { openRef.current = value; setOpenState(value); };

			// Without a model directory (older host, tests) or before a selection is
			// known, routing is unknown and the pill keeps its historical always-on
			// behavior; only a positively different provider hides it.
			const routeShown = showsFor(modelProvider, !!modelStore);

			react.useEffect(() => {
				let alive = true;
				// Follow the session's model selection: switching to or away from a
				// Nexus route shows/hides the pill without a remount.
				const sync = () => {
					const next = providerOf(modelStore, providerRef.current);
					providerRef.current = next;
					if (alive) {
						setModelProvider(next);
						const model = readModelSnapshot(modelStore)?.current?.model;
						if (typeof model === "string") setModelId(model);
					}
				};
				const unsubscribeModel = modelStore && typeof modelStore.subscribe === "function"
					? modelStore.subscribe(sync)
					: null;
				sync();
				const hidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";
				const tick = () => {
					// Hidden page, pill switched off, non-Nexus model, or a fresh
					// shared snapshot: no polling busywork.
					if (!pillEnabled || !showsFor(providerRef.current, !!modelStore) || hidden() || isUsageCacheFresh()) return;
					setState((prev) => ({ ...prev, refreshing: true }));
					fetchUsage().then((usage) => {
						if (!alive) return;
						if (usage && usage.ok !== false) usageCache = { usage, cachedAt: Date.now() };
						setState((prev) => ({ ...prev, loading: false, refreshing: false, usage, error: usage?.ok === false ? usage.error : null, now: new Date() }));
					}).catch((error) => {
						if (!alive) return;
						// A failed refresh keeps the last pill on screen; only a cold
						// start falls back to the unavailable state.
						const message = String(error?.message ?? error);
						setState((prev) => (prev.usage
							? { ...prev, refreshing: false }
							: { loading: false, refreshing: false, usage: null, error: message }));
					});
				};
				tick();
				const poll = setInterval(tick, 60_000);
				// Countdowns are display-only; a local clock keeps them honest.
				const clock = setInterval(() => { if (alive) setState((prev) => ({ ...prev, now: new Date() })) }, 30_000);

				// Escape and outside-pointer dismissal for the click-open panel.
				const within = (node, target) => !!node && typeof node.contains === "function" && node.contains(target);
				const onPointerDown = (event) => {
					if (!openRef.current) return;
					const target = event?.target;
					if (within(rootRef.current, target) || within(panelRef.current, target)) return;
					openRef.current = false;
					setOpenState(false);
				};
				const onKeyDown = (event) => {
					if (event?.key !== "Escape" || !openRef.current) return;
					openRef.current = false;
					setOpenState(false);
				};
				const onVisible = () => { if (!hidden()) tick(); };
				// The settings card's switch flips the module-level flag; every
				// mounted pill follows it (and refreshes when switched back on).
				const onPillChange = (value) => {
					setVisible(value);
					if (value) tick();
				};
				pillWatchers.add(onPillChange);
				loadConfig().then((config) => setPillEnabled(config.pill));
				if (typeof document !== "undefined" && document.addEventListener) {
					document.addEventListener("pointerdown", onPointerDown);
					document.addEventListener("keydown", onKeyDown);
					document.addEventListener("visibilitychange", onVisible);
				}
				return () => {
					alive = false;
					if (unsubscribeModel) unsubscribeModel();
					pillWatchers.delete(onPillChange);
					clearInterval(poll);
					clearInterval(clock);
					if (typeof document !== "undefined" && document.removeEventListener) {
						document.removeEventListener("pointerdown", onPointerDown);
						document.removeEventListener("keydown", onKeyDown);
						document.removeEventListener("visibilitychange", onVisible);
					}
				};
			}, [routeShown]);

			// Switched off, or the session is on a different model provider:
			// nothing to show and nothing to poll.
			if (!visible || !routeShown) return null;

			ensurePillStyles();
			const usage = state.usage;
			const plan = usage?.plan && !usage.plan.error ? usage.plan : null;
			const windows = pillWindows(usage);
			const chosenSpeed = modelId ? speedTierOf(modelId) : null;
			const chosenSpeedLabel = chosenSpeed === "auto" ? "Auto" : SPEED_LABELS[chosenSpeed] ?? null;
			// Fireworks applies account drops to Nexus Auto, not to a concrete pinned model.
			const bonusEligible = !modelId || chosenSpeed === "auto";
			const ultrafastWindow = bonusEligible ? activeUltrafastWindow(usage?.ultrafast, state.now) : null;
			const ultrafastCountdown = ultrafastCountdownLabel(ultrafastWindow?.endTime, state.now);
			const usageUnavailable = !state.loading && (!usage || usage.ok === false || (!windows.length && !plan));
			const unavailable = usageUnavailable && !ultrafastWindow;
			const reason = usage?.plan?.error || usage?.seat?.error
				|| usage?.planError?.error || usage?.seatError?.error
				|| state.error || "usage unreadable";
			const tier = plan?.tier ? plan.tier.charAt(0).toUpperCase() + plan.tier.slice(1) : null;

			const windowSummary = windows.map((window) => {
				const countdown = countdownLabel(window.resetAt, state.now);
				return `${window.label} ${percentLabel(window.percent)} used${countdown ? `, resets ${countdown}` : ""}`;
			});
			const speedSummary = chosenSpeedLabel ? `Speed ${chosenSpeedLabel}` : "";
			const boostSummary = `Bonus Ultra-fast active${ultrafastCountdown ? `, ends ${ultrafastCountdown}` : ""}`;
			const usageSummary = usageUnavailable
				? `Nexus usage unavailable: ${reason}`
				: `Nexus usage: ${windowSummary.join("; ")}`;
			const ariaLabel = state.loading ? "Nexus usage: reading"
				: [usageSummary, speedSummary, ultrafastWindow ? boostSummary : ""].filter(Boolean).join("; ");

			const toggle = () => setOpen(!openRef.current);

			const row = (label, value, tone) => react_jsx_runtime.jsxs("div", {
				style: { display: "flex", gap: 12, justifyContent: "space-between", padding: "2px 0" },
				children: [
					react_jsx_runtime.jsx("span", { style: { color: COLORS.muted }, children: label }),
					react_jsx_runtime.jsx("span", {
						style: { color: TONES[tone ?? "quiet"].text, fontVariantNumeric: "tabular-nums", textAlign: "right" },
						children: value,
					}),
				],
			}, label);

			const tableRows = [];
			if (chosenSpeedLabel) tableRows.push(row("Chosen speed", chosenSpeed === "auto" ? "Auto routing" : chosenSpeedLabel));
			if (ultrafastWindow) {
				const until = formatResetTime(ultrafastWindow.endTime);
				tableRows.push(row("Bonus Ultra-fast", ["Active", until && `until ${until}`, ultrafastCountdown].filter(Boolean).join(" · ")));
			}
			if (state.loading) {
				tableRows.push(row("Status", "Reading usage…"));
			} else if (usageUnavailable) {
				tableRows.push(row("Status", "Unavailable"));
				tableRows.push(row("Reason", reason));
			} else if (!windows.length && plan) {
				tableRows.push(row("Plan", tier || "Active"));
				tableRows.push(row("Seat usage", "Not offered on this plan"));
			} else {
				for (const window of windows) {
					const tone = windowTone(window.percent);
					const reset = window.monthly ? formatResetDate(window.resetAt) : formatResetTime(window.resetAt);
					const countdown = countdownLabel(window.resetAt, state.now);
					tableRows.push(row(window.monthly ? "This month" : "Current session", `${percentLabel(window.percent)} used`, tone));
					tableRows.push(row(window.monthly ? "Month resets" : "Session resets", [reset, countdown].filter(Boolean).join(" · ")));
				}
			}

			const panel = open ? react_jsx_runtime.jsx("div", {
				ref: panelRef, role: "dialog", "aria-label": "Nexus usage details",
				style: {
					position: "absolute", left: 0, bottom: "calc(100% + 6px)", zIndex: 1100,
					width: PANEL_WIDTH, maxWidth: "calc(100vw - 24px)", boxSizing: "border-box", borderRadius: 10,
					background: "var(--dsw-specific-menu, rgba(30,30,34,0.94))",
					backdropFilter: "var(--dsw-menu-backdrop-filter, blur(12px))",
					boxShadow: "var(--dsw-elevation-prominent, 0 8px 24px rgba(0,0,0,0.35))",
					border: "1px solid rgba(236,72,153,0.25)", color: COLORS.muted,
					fontSize: 12, lineHeight: "20px", padding: 12,
				},
				children: [
					react_jsx_runtime.jsxs("div", { style: { alignItems: "center", display: "flex", gap: 6 }, children: [
						react_jsx_runtime.jsx("span", { style: { color: COLORS.label, fontWeight: 600 }, children: "Nexus usage" }),
						react_jsx_runtime.jsx("span", { style: { color: "#f9a8d4", fontWeight: 600, marginLeft: "auto" }, children: tier || "" }),
					] }),
					react_jsx_runtime.jsx("div", { style: { background: COLORS.pinkDim, height: 1, margin: "8px 0 4px" } }),
					...tableRows,
				],
			}) : null;

			const chip = react_jsx_runtime.jsx("button", {
				"aria-expanded": open, "aria-haspopup": "dialog", "aria-label": ariaLabel,
				className: "dsh-nexus-pill", onClick: toggle, style: pillButtonStyle(), type: "button",
				children: state.loading
					? react_jsx_runtime.jsx("span", { className: "dsh-nexus-pill-label", children: "Nexus …" })
					: unavailable
						? react_jsx_runtime.jsx("span", { className: "dsh-nexus-pill-label", children: "Nexus usage unavailable" })
						: [
							react_jsx_runtime.jsx("span", { className: "dsh-nexus-pill-label", children: "Nexus" }, "label"),
							...windows.map((window) => {
								const tone = windowTone(window.percent);
								return react_jsx_runtime.jsxs("span", { style: { alignItems: "center", display: "inline-flex", gap: 4 }, children: [
									react_jsx_runtime.jsx(UsageRing, { percent: window.percent, tone }),
									react_jsx_runtime.jsx("span", { style: { color: COLORS.muted }, children: window.label }),
									react_jsx_runtime.jsx("span", { className: "dsh-nexus-pill-num", style: { color: TONES[tone].text }, children: percentLabel(window.percent) }),
								] }, window.label);
							}),
							tier && !windows.length ? react_jsx_runtime.jsx("span", { children: tier }) : null,
							chosenSpeed && chosenSpeed !== "standard" && chosenSpeed !== "auto" ? react_jsx_runtime.jsx("span", {
								className: "dsh-nexus-speed",
								style: { color: COLORS.label, fontWeight: 600 },
								title: `Chosen speed: ${chosenSpeedLabel}`,
								children: chosenSpeedLabel,
							}, "speed") : null,
							ultrafastWindow ? react_jsx_runtime.jsxs("span", {
								className: "dsh-nexus-ultrafast",
								style: { alignItems: "center", color: COLORS.label, display: "inline-flex", fontWeight: 600, gap: 3 },
								title: `Bonus Ultra-fast active until ${formatResetTime(ultrafastWindow.endTime)}`,
								children: [
									react_jsx_runtime.jsx(BonusTimer, { fraction: ultrafastRemainingFraction(ultrafastWindow, state.now) }, "timer"),
									react_jsx_runtime.jsx("span", { "aria-hidden": true, style: { color: COLORS.pink }, children: "⚡" }, "bolt"),
									"Bonus",
								],
							}, "ultrafast") : null,
							state.refreshing ? react_jsx_runtime.jsx("span", { "aria-hidden": true, children: "⟳" }) : null,
						],
			});

			return react_jsx_runtime.jsxs("div", {
				ref: rootRef, style: { display: "inline-flex", flex: "none", position: "relative" },
				children: [chip, panel],
			});
		}
		//#endregion



		//#region client plugin
		/** Required services (cordis fiber inject): the settings page slot ledger. */
		const inject = ["slots"];

		/** Register the "Nexus Usage" settings page and the ambient composer pill. */
		function apply(ctx) {
			ctx.slots.inject("settings.section", () => ctx.slots.register({
				name: "settings.section",
				id: "dsh-fireworks-nexus-provider",
				order: 40,
				label: () => "Nexus Usage",
			}, UsageCard));
			// The pill follows the session's selected model: Nexus routes get the
			// usage tracker, every other provider's model leaves the dock alone.
			// The model directory is optional so a host without it still mounts
			// the pill (reported as routing-unknown, i.e. always shown).
			ctx.inject(["modelDirectories"], (scope) => {
				// Speed is a catalog-backed model variant, so the model menu writes it
				// through the same session directory as DSH's built-in model picker.
				scope.slots.inject("conversation.input.model.options", () => scope.slots.register({
					name: "conversation.input.model.options",
					id: "dsh-fireworks-nexus-provider.speed",
					order: 20,
					label: () => "Speed",
					inject: (sessionId) => ({ modelStore: scope.modelDirectories.directoryFor(sessionId).store }),
				}, SpeedOption));
				scope.slots.inject("conversation.input.model.pane", () => scope.slots.register({
					name: "conversation.input.model.pane",
					key: "nexus-speed",
					inject: (sessionId) => {
						const directory = scope.modelDirectories.directoryFor(sessionId);
						return { modelStore: directory.store, selectModel: (selection) => directory.select(selection) };
					},
				}, SpeedPane));
				scope.slots.inject("conversation.composer.dock", () => scope.slots.register({
					name: "conversation.composer.dock",
					id: "dsh-fireworks-nexus-provider",
					order: 50,
					label: () => "Nexus Usage",
					inject: (sessionId) => ({
						modelStore: scope.modelDirectories.directoryFor(sessionId).store,
					}),
				}, UsagePill));
			});
		}
		//#endregion

		exports.apply = apply;
		exports.inject = inject;
		// Test hooks only: seed/clear the usage snapshot cache from test scripts.
		exports.__testing = {
			setUsageCache: (usage, cachedAt = Date.now()) => { usageCache = { usage, cachedAt }; },
			clearUsageCache: () => { usageCache = null; },
			setPillEnabled,
			getPillEnabled: () => pillEnabled,
			speedTierOf,
			speedChoices,
			speedSelection,
			ultrafastRemainingFraction,
			summarizeAnalytics,
			analyticsChartMax,
			analyticsCsv,
			analyticsValue,
		};
		return module.exports;
	}
});
