// @local/fireworks-auto-review — client half.
// A "Fireworks auto review" settings section: shows the reviewer route
// (backend, model, threshold, endpoint) and a write-only masked input for the
// decision API key. The input never displays a stored value — the host route
// answers describe() facts only (configured, source, writable) — and writes
// go through the credential store, so a rotated key applies to the next
// review without a restart or a configuration edit.
window.__ModuleLoader__.load({
	id: "@local/fireworks-auto-review",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let react_jsx_runtime = require("react/jsx-runtime");
		let react = require("react");

		const API_PREFIX = "/api/fireworks-auto-review";

		const COLORS = {
			border: "var(--dsw-alias-stroke-subtle, rgba(128,128,128,0.28))",
			cardBg: "var(--dsw-alias-surface-raised, rgba(128,128,128,0.08))",
			danger: "var(--dsw-alias-functionality-danger, #d93025)",
			label: "var(--dsw-alias-label-primary, inherit)",
			muted: "var(--dsw-alias-label-tertiary, rgba(128,128,128,0.9))",
			ok: "var(--dsw-alias-functionality-success, #1a7f37)",
		};

		const fetchJson = (path, init) => fetch(path, {
			credentials: "same-origin",
			...init,
			...(init?.body !== undefined ? { headers: { "Content-Type": "application/json" } } : {}),
		}).then(async (response) => {
			const payload = await response.json().catch(() => null);
			if (!response.ok || payload?.ok === false) {
				throw new Error(payload?.error || `Request failed (${response.status})`);
			}
			return payload;
		});

		/** The masked input row: password field, Save, and Remove. */
		function KeyField({ config, info, onDone }) {
			const [value, setValue] = react.useState("");
			const [busy, setBusy] = react.useState(false);
			const [error, setError] = react.useState(null);

			const save = async () => {
				if (!value.trim()) return;
				setBusy(true);
				setError(null);
				try {
					await fetchJson(`${API_PREFIX}/key`, {
						method: "POST",
						body: JSON.stringify({ value: value.trim() }),
					});
					setValue("");
					await onDone("Saved. The next review uses the new key.");
				} catch (failure) {
					setError(failure.message);
				} finally {
					setBusy(false);
				}
			};

			const remove = async () => {
				setBusy(true);
				setError(null);
				try {
					const after = await fetchJson(`${API_PREFIX}/key`, { method: "DELETE" });
					await onDone(after.configured
						? "Removed the stored key; it is still provided by the environment."
						: "Removed. Reviews now fail closed until a key is set.");
				} catch (failure) {
					setError(failure.message);
				} finally {
					setBusy(false);
				}
			};

			return react_jsx_runtime.jsxs("div", {
				style: { display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" },
				children: [
					react_jsx_runtime.jsx("input", {
						type: "password",
						placeholder: `Paste ${config?.apiKeyEnv ?? "API key"} (write-only)`,
						value,
						disabled: busy,
						autoComplete: "off",
						spellCheck: false,
						onChange: (event) => setValue(event.target.value),
						onKeyDown: (event) => {
							if (event.key === "Enter") save();
						},
						style: {
							background: "transparent",
							border: `1px solid ${COLORS.border}`,
							borderRadius: 8,
							color: COLORS.label,
							flex: "1 1 240px",
							font: "inherit",
							minWidth: 0,
							padding: "6px 10px",
						},
					}),
					react_jsx_runtime.jsx("button", {
						type: "button",
						disabled: busy || !value.trim(),
						onClick: save,
						style: { border: `1px solid ${COLORS.border}`, borderRadius: 8, cursor: "pointer", font: "inherit", padding: "6px 14px" },
						children: "Save",
					}),
					react_jsx_runtime.jsx("button", {
						type: "button",
						disabled: busy || !info?.configured,
						title: info?.writable ? "Remove the stored key" : "The store is not writable",
						onClick: remove,
						style: { border: `1px solid ${COLORS.border}`, borderRadius: 8, color: COLORS.danger, cursor: "pointer", font: "inherit", padding: "6px 14px" },
						children: "Remove",
					}),
					error ? react_jsx_runtime.jsx("span", { style: { color: COLORS.danger, fontSize: 13 }, children: error }) : null,
				],
			});
		}

		/** One facts row: label left, value right. */
		function FactRow({ label, value }) {
			return react_jsx_runtime.jsxs("div", {
				style: { alignItems: "baseline", display: "flex", gap: 8, justifyContent: "space-between", flexWrap: "wrap" },
				children: [
					react_jsx_runtime.jsx("span", { style: { color: COLORS.muted, fontSize: 13 }, children: label }),
					react_jsx_runtime.jsx("span", { style: { color: COLORS.label, fontSize: 13, fontWeight: 600 }, children: value }),
				],
			});
		}

		/** The settings card: key status badge, masked input, reviewer route. */
		function ReviewCard() {
			const [config, setConfig] = react.useState(null);
			const [info, setInfo] = react.useState(null);
			const [error, setError] = react.useState(null);
			const [notice, setNotice] = react.useState(null);

			const reload = react.useCallback(() => Promise.all([
				fetchJson(`${API_PREFIX}/config`).then(setConfig),
				fetchJson(`${API_PREFIX}/key`).then(setInfo),
			]).then(() => setNotice(null)), []);

			react.useEffect(() => {
				reload().catch((failure) => setError(failure.message));
			}, [reload]);

			const onDone = async (message) => {
				await reload();
				setNotice(message);
			};

			if (error) {
				return react_jsx_runtime.jsx("div", { style: { color: COLORS.danger, fontSize: 14 }, children: `Auto review panel unavailable: ${error}` });
			}
			if (!config || !info) {
				return react_jsx_runtime.jsx("div", { style: { color: COLORS.muted, fontSize: 14 }, children: "Loading…" });
			}

			const source = info.configured
				? (info.source === "environment" ? "Set · environment" : info.source ? `Set · ${String(info.source)}` : "Set")
				: "Not set";

			return react_jsx_runtime.jsxs("div", {
				style: {
					background: COLORS.cardBg,
					border: `1px solid ${COLORS.border}`,
					borderRadius: 12,
					display: "grid",
					gap: 12,
					padding: 16,
				},
				children: [
					react_jsx_runtime.jsxs("div", {
						style: { alignItems: "center", display: "flex", gap: 10, flexWrap: "wrap" },
						children: [
							react_jsx_runtime.jsx("span", { style: { color: COLORS.label, fontSize: 15, fontWeight: 700 }, children: "Decision API key" }),
							react_jsx_runtime.jsx("span", {
								style: {
									border: `1px solid ${info.configured ? COLORS.ok : COLORS.danger}`,
									borderRadius: 999,
									color: info.configured ? COLORS.ok : COLORS.danger,
									fontSize: 11,
									fontWeight: 600,
									padding: "2px 10px",
								},
								children: source,
							}),
						],
					}),
					react_jsx_runtime.jsx(KeyField, { config, info, onDone }),
					notice ? react_jsx_runtime.jsx("div", { style: { color: COLORS.ok, fontSize: 13 }, children: notice }) : null,
					react_jsx_runtime.jsx("div", {
						style: { borderTop: `1px solid ${COLORS.border}`, display: "grid", gap: 6, paddingTop: 12 },
						children: [
							react_jsx_runtime.jsx(FactRow, { label: "Reviewer", value: `${config.model} (${config.backend})` }),
							react_jsx_runtime.jsx(FactRow, { label: "Endpoint", value: config.endpoint }),
							react_jsx_runtime.jsx(FactRow, { label: "Allow threshold", value: `P(allow) ≥ ${config.threshold}` }),
							react_jsx_runtime.jsx(FactRow, { label: "Key reference", value: config.apiKeyEnv }),
						],
					}),
				],
			});
		}

		//#region client plugin
		/** Required services (cordis fiber inject): the settings page slot ledger. */
		const inject = ["slots"];

		/** Register the "Fireworks auto review" settings section. */
		function apply(ctx) {
			ctx.slots.inject("settings.section", () => ctx.slots.register({
				name: "settings.section",
				id: "fireworks-auto-review",
				order: 45,
				label: () => "Fireworks auto review",
			}, ReviewCard));
		}
		//#endregion

		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
