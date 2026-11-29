// dsh-warp-dev-subscription — client half.
//
// A "Warp Subscription" settings page plus a composer pill. Both read the host
// half's /api/dsh-warp routes; no other data source, no credential ever reaches
// the browser.
window.__ModuleLoader__.load({
	id: "dsh-warp-dev-subscription",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let react_jsx_runtime = require("react/jsx-runtime");
		let react = require("react");

		const API_PREFIX = "/api/dsh-warp";
		const CACHE_TTL_MS = 30_000;

		// Locale binding; falls back to the inline dictionary when the client
		// context has no locale service (host-only composition, tests).
		const makeT = (ctx) => {
			if (ctx.locale) return ctx.locale.bind("client");
			return (key, vars) => {
				let out = DICT_EN[key] ?? key;
				for (const [name, value] of Object.entries(vars ?? {})) out = out.replace(`{${name}}`, value);
				return out;
			};
		};

		const COLORS = {
			accent: "#01a4ff",
			accentDim: "rgba(1, 164, 255, 0.22)",
			cardBg: "rgba(1, 164, 255, 0.10)",
			cardBorder: "rgba(1, 164, 255, 0.24)",
			label: "var(--dsw-alias-label-primary, inherit)",
			muted: "var(--dsw-alias-label-tertiary, rgba(128,128,128,0.9))",
			warn: "#f5a524",
			bad: "#f2555a",
			good: "#34c759",
		};

		const fetchJson = (path, init) => fetch(`${API_PREFIX}${path}`, { credentials: "same-origin", ...init })
			.then((response) => response.json());

		const fetchUsage = () => fetchJson("/usage");
		const fetchStatus = () => fetchJson("/status");
		const refreshUsage = () => fetchJson("/refresh", { method: "POST" });

		// Client-namespace locale dictionaries (inline: hand-written factory may
		// not import beyond react/jsx-runtime at module scope).
		const DICT_EN = {
			settingsLabel: "Warp Subscription",
			pillLabel: "Warp Usage",
		};
		const DICT_ZH = {
			settingsLabel: "Warp 订阅",
			pillLabel: "Warp 用量",
		};
		const isFresh = () => Boolean(usageCache) && Date.now() - usageCache.at < CACHE_TTL_MS;

		function formatDate(iso) {
			if (!iso) return "";
			const date = new Date(iso);
			if (Number.isNaN(date.getTime())) return "";
			return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
		}

		function formatTime(iso) {
			if (!iso) return "";
			const date = new Date(iso);
			if (Number.isNaN(date.getTime())) return "";
			return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
		}

		function countdown(iso, now = Date.now()) {
			if (!iso) return "";
			const target = new Date(iso).getTime();
			if (!Number.isFinite(target)) return "";
			let delta = Math.max(0, target - now);
			const days = Math.floor(delta / 86_400_000);
			delta -= days * 86_400_000;
			const hours = Math.floor(delta / 3_600_000);
			delta -= hours * 3_600_000;
			const minutes = Math.floor(delta / 60_000);
			if (days > 0) return `${days}d ${hours}h`;
			if (hours > 0) return `${hours}h ${minutes}m`;
			return `${minutes}m`;
		}

		const percent = (fraction) => (fraction === null || fraction === undefined ? null : Math.round(fraction * 100));

		function toneFor(fraction) {
			if (fraction === null || fraction === undefined) return "quiet";
			if (fraction >= 0.95) return "bad";
			if (fraction >= 0.8) return "warn";
			return "good";
		}

		const TONE_COLOR = { good: COLORS.good, warn: COLORS.warn, bad: COLORS.bad, quiet: COLORS.muted };

		function money(cents) {
			const value = Number(cents) || 0;
			return `$${(value / 100).toFixed(2)}`;
		}

		function amount(window) {
			if (window.unit === "cents") return `${money(window.used)} of ${money(window.limit)}`;
			return `${window.used.toLocaleString()} of ${window.limit.toLocaleString()}`;
		}

		function Meter({ fraction, tone }) {
			const pct = Math.max(0, Math.min(1, Number(fraction) || 0)) * 100;
			return react_jsx_runtime.jsx("div", {
				style: { background: COLORS.accentDim, borderRadius: 999, height: 6, overflow: "hidden", width: "100%" },
				children: react_jsx_runtime.jsx("div", {
					style: { background: TONE_COLOR[tone], borderRadius: 999, height: "100%", width: `${pct}%` },
				}),
			});
		}

		function Row({ label, children }) {
			return react_jsx_runtime.jsxs("div", {
				style: { display: "flex", gap: 12, justifyContent: "space-between", padding: "3px 0", fontSize: 12 },
				children: [
					react_jsx_runtime.jsx("span", { style: { color: COLORS.muted }, children: label }),
					react_jsx_runtime.jsx("span", { style: { color: COLORS.label, fontVariantNumeric: "tabular-nums", textAlign: "right" }, children }),
				],
			});
		}

		function windowBlock(window) {
			const pct = percent(window.fraction);
			const tone = toneFor(window.fraction);
			return react_jsx_runtime.jsxs("div", { style: { display: "grid", gap: 4 }, children: [
				react_jsx_runtime.jsxs("div", { style: { display: "flex", gap: 8, justifyContent: "space-between", alignItems: "baseline" }, children: [
					react_jsx_runtime.jsx("span", { style: { color: COLORS.label, fontWeight: 600 }, children: window.label }),
					react_jsx_runtime.jsx("span", { style: { color: TONE_COLOR[tone], fontVariantNumeric: "tabular-nums" }, children: window.isUnlimited ? "Unlimited" : pct === null ? "—" : `${pct}%` }),
				] }),
				window.isUnlimited ? null : react_jsx_runtime.jsx(Meter, { fraction: window.fraction, tone }),
				react_jsx_runtime.jsx("div", { style: { color: COLORS.muted, fontSize: 11 }, children: window.isUnlimited ? "No limit on this plan" : amount(window) }),
			] }, window.key);
		}

		function UsageCard() {
			const [state, setState] = react.useState(() => usageCache
				? { loading: false, usage: usageCache.value, error: null }
				: { loading: true, usage: null, error: null });
			const [status, setStatus] = react.useState(null);

			react.useEffect(() => {
				let live = true;
				const load = () => {
					if (isFresh()) {
						setState({ loading: false, usage: usageCache.value, error: null });
						return;
					}
					fetchUsage()
						.then((usage) => {
							usageCache = { at: Date.now(), value: usage };
							if (live) setState({ loading: false, usage, error: null });
						})
						.catch((error) => live && setState({ loading: false, usage: null, error: String(error?.message ?? error) }));
				};
				load();
				fetchStatus().then((value) => live && setStatus(value)).catch(() => {});
				return () => { live = false; };
			}, []);

			const usage = state.usage || {};
			const unavailable = state.loading === false && (!usage.ok || usage.error);
			const refresh = () => {
				usageCache = null;
				setState({ loading: true, usage: null, error: null });
				refreshUsage()
					.then((value) => {
						usageCache = { at: Date.now(), value };
						setState({ loading: false, usage: value, error: null });
					})
					.catch((error) => setState({ loading: false, usage: null, error: String(error?.message ?? error) }));
			};

			const card = {
				background: COLORS.cardBg,
				border: `1px solid ${COLORS.cardBorder}`,
				borderRadius: 12,
				padding: 16,
				display: "grid",
				gap: 12,
				maxWidth: 560,
			};

			if (state.loading) {
				return react_jsx_runtime.jsx("div", { style: card, children: react_jsx_runtime.jsx("div", { style: { color: COLORS.muted }, children: "Reading Warp usage…" }) });
			}

			if (unavailable) {
				return react_jsx_runtime.jsxs("div", { style: card, children: [
					react_jsx_runtime.jsx("div", { style: { color: COLORS.label, fontWeight: 600 }, children: "Warp usage unavailable" }),
					react_jsx_runtime.jsx("div", { style: { color: COLORS.muted, fontSize: 12 }, children: usage.error || state.error || "No Warp credentials found on this machine." }),
					react_jsx_runtime.jsxs("div", { style: { color: COLORS.muted, fontSize: 12 }, children: [
						"Sign in to the Warp app or the Warp Agent CLI once; this panel reads the credentials that install already stores.",
					] }),
					react_jsx_runtime.jsx("button", { onClick: refresh, type: "button", style: buttonStyle(), children: "Retry" }),
				] });
			}

			const plan = usage.plan || {};
			const credits = usage.credits || {};
			const period = usage.period || {};
			const windows = Array.isArray(usage.windows) ? usage.windows : [];
			const extras = Array.isArray(usage.extras) ? usage.extras : [];

			return react_jsx_runtime.jsxs("div", { style: card, children: [
				react_jsx_runtime.jsxs("div", { style: { alignItems: "center", display: "flex", gap: 8 }, children: [
					react_jsx_runtime.jsx("span", { style: { color: COLORS.label, fontWeight: 600, fontSize: 14 }, children: "Warp subscription" }),
					plan.label ? react_jsx_runtime.jsx("span", { style: { background: COLORS.accentDim, borderRadius: 999, color: COLORS.accent, fontSize: 11, fontWeight: 600, padding: "1px 8px" }, children: plan.label }) : null,
					usage.stale ? react_jsx_runtime.jsx("span", { style: { color: COLORS.warn, fontSize: 11 }, children: "stale" }) : null,
					react_jsx_runtime.jsx("button", { onClick: refresh, type: "button", style: { ...buttonStyle(), marginLeft: "auto" }, children: "Refresh" }),
				] }),
				usage.workspace?.name ? react_jsx_runtime.jsx("div", { style: { color: COLORS.muted, fontSize: 12 }, children: usage.workspace.name }) : null,
				react_jsx_runtime.jsx("div", { style: { background: COLORS.accentDim, height: 1 } }),
				...windows.map(windowBlock),
				period.end ? react_jsx_runtime.jsxs("div", { style: { color: COLORS.muted, fontSize: 12 }, children: [
					`Resets ${formatDate(period.end)}${period.cadence ? ` · ${period.cadence.toLowerCase()}` : ""} · in ${countdown(period.end)}`,
				] }) : null,
				period.nextRefresh ? react_jsx_runtime.jsx(Row, { label: "Next refresh", children: `${formatDate(period.nextRefresh)} ${formatTime(period.nextRefresh)}` }) : null,
				credits.state ? react_jsx_runtime.jsx(Row, { label: "AI credits", children: credits.state === "available" ? `Available${credits.source ? ` · ${credits.source.replace(/_/g, " ").toLowerCase()}` : ""}` : credits.denialReason ?? credits.state }) : null,
				plan.delinquency && plan.delinquency !== "NO_DELINQUENCY" ? react_jsx_runtime.jsx(Row, { label: "Billing", children: plan.delinquency.replace(/_/g, " ").toLowerCase() }) : null,
				...extras.map((extra) => react_jsx_runtime.jsx(Row, { label: extra.label, children: extra.value }, extra.key)),
				status?.provider ? react_jsx_runtime.jsx(Row, {
					label: "Oz model provider",
					children: status.provider.registered ? `On · ${status.provider.route}` : status.provider.enabled ? "Configured, not registered" : "Off",
				}) : null,
				usage.checkedAt ? react_jsx_runtime.jsx("div", { style: { color: COLORS.muted, fontSize: 11 }, children: `Read ${formatTime(usage.checkedAt)}` }) : null,
			] });
		}

		function buttonStyle() {
			return {
				background: "transparent",
				border: `1px solid ${COLORS.cardBorder}`,
				borderRadius: 8,
				color: COLORS.accent,
				cursor: "pointer",
				fontSize: 12,
				padding: "3px 10px",
			};
		}

		/** Compact composer pill: plan badge + worst-window percentage. */
		function UsagePill() {
			const [state, setState] = react.useState(() => usageCache
				? { loading: false, usage: usageCache.value }
				: { loading: true, usage: null });

			react.useEffect(() => {
				let live = true;
				if (isFresh()) return () => { live = false; };
				fetchUsage()
					.then((usage) => {
						usageCache = { at: Date.now(), value: usage };
						if (live) setState({ loading: false, usage });
					})
					.catch(() => live && setState({ loading: false, usage: null }));
				return () => { live = false; };
			}, []);

			const usage = state.usage;
			if (state.loading) return react_jsx_runtime.jsx("span", { style: { color: COLORS.muted, fontSize: 11 }, children: "Warp …" });
			if (!usage?.ok) return null;

			const worst = (usage.windows || [])
				.filter((window) => window.fraction !== null && window.fraction !== undefined)
				.sort((a, b) => b.fraction - a.fraction)[0];
			const pct = percent(worst?.fraction);
			const tone = toneFor(worst?.fraction);

			return react_jsx_runtime.jsxs("span", {
				title: (usage.windows || []).map((window) => `${window.label}: ${window.isUnlimited ? "unlimited" : `${percent(window.fraction)}%`}`).join(" · "),
				style: { alignItems: "center", display: "inline-flex", gap: 5, fontSize: 11 },
				children: [
					react_jsx_runtime.jsx("span", { style: { color: COLORS.muted }, children: "Warp" }),
					pct === null
						? react_jsx_runtime.jsx("span", { style: { color: COLORS.muted }, children: "unlimited" })
						: react_jsx_runtime.jsx("span", { style: { color: TONE_COLOR[tone], fontVariantNumeric: "tabular-nums" }, children: `${pct}%` }),
				],
			});
		}

		const inject = ["slots", "locale"];

		function apply(ctx) {
			ctx.locale?.register("client", {
				zh: DICT_ZH,
				en: DICT_EN,
			});
			const t = makeT(ctx);

			ctx.slots.inject("settings.section", () => ctx.slots.register({
				name: "settings.section",
				id: "dsh-warp-dev-subscription",
				order: 45,
				label: () => t("settingsLabel"),
			}, UsageCard));
			ctx.slots.inject("conversation.composer.dock", () => ctx.slots.register({
				name: "conversation.composer.dock",
				id: "dsh-warp-dev-subscription",
				order: 55,
				label: () => t("pillLabel"),
			}, UsagePill));
		}

		exports.apply = apply;
		exports.inject = inject;
		exports.__testing = {
			setUsageCache: (usage, at = Date.now()) => { usageCache = { usage, at }; },
			clearUsageCache: () => { usageCache = null; },
			countdown,
			percent,
			toneFor,
			money,
			amount,
		};
		return module.exports;
	}
});
