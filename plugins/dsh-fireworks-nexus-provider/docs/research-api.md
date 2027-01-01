## Goal

Determine whether a public or private API drives https://nexus.fireworks.ai/ and the Nexus desktop app's usage display ("This month — 2% used · Resets Thu, Dec 3", "8% Current session · Resets at 9:17 PM").

## Findings (2026-11-03)

Yes — a private (undocumented but real) REST API on Fireworks' public gateway drives the Nexus Overview/dashboard. Source: `@Applications/Nexus.app/Contents/Resources/node/signin/usage.mjs` (shipped read-only usage reader, v0.1.3 of the desktop app, CLI v0.11.0).

- **Base URL**: `https://api.fireworks.ai/v1/` (overridable via `NEXUS_GATEWAY_URL`)
- **Auth**: `Authorization: Bearer <key>` — a Nexus-minted key stored in the macOS Keychain (per-machine; `~/.nexus/minted-key.json` records `keyId`, `userName`, `displayName`, `createdAt`; `~/.nexus/key-storage.json` says the secret lives in "keychain")
- **Endpoints**:
  - `GET accounts/{accountId}/nexusPlans?pageSize=10` → active plan: `tier` (PRO/TEAMS/ENTERPRISE), `state`, `currentPeriodStartTime`, `currentPeriodEndTime`
  - `GET accounts/{accountId}/users/{userId}/nexusPlanUsage` → `{ monthly: { usedPercent, startTime, endTime }, rollingWindow: { usedPercent, startTime, endTime } }` — **this is the "This month" and "Current session · Resets at …" card data** (rollingWindow = 5-hour session window)
  - `POST accounts/{accountId}/usageCosts:query` body `{ startTime, endTime, scope: "SELF", groupBy: ["DAY","MODEL"] }` → per-day, per-model spend rows (`subtotal` as google.type.Money) — **Milestone 2's model/token breakdown source**
  - `POST accounts/{accountId}/usageSavings:query` → savings vs baseline model (baseline `claude-opus-5-5`), 403 = admin-only, code 9 = not enabled
  - `GET accounts/{accountId}/users/{userId}/usageLimits` → Enterprise member spend limits
- **Semantics**: "2% used" is `monthly.usedPercent`; session window is `rollingWindow.usedPercent` with `endTime` = reset time. `nexusPlanUsage` exposes **percentages only** — but `usageSavings:query` returns dollar amounts to a SELF member key (verified live 2026-11-04: actual $11.58 vs baseline $22.56, savings $10.98, cache hit 92%); see [milestone-2-schema.md](milestone-2-schema.md). Its per-day rows are current even while `usageCosts:query` attribution is still `INCOMPLETE`, though its per-model split is plan-gated (403).
- **Which model is this session running?** The DSH desktop profile routes via `https://api.fireworks.ai/inference/v1` with model id `auto` ("Nexus Auto") — routing is server-side at Fireworks; the client never learns the routed model. Per-model attribution must come from `usageCosts:query` (Milestone 2).

## Findings (2026-11-05): second pass — endpoints the panel doesn't use yet

Source: the CLI shipped inside the desktop app (`Nexus.app/Contents/Resources/cli/nexus-cli.tar.gz`, `packages/setup-cli/lib/fireworks/*`, `keys/*`) plus live probes with the keychain key (read-only GETs, 2026-11-05). All verified 200 unless noted.

- **Identity without `~/.nexus`**: `GET /verifyApiKey` (no `/v1` prefix) → 200 with `x-fireworks-account-id` and `x-fireworks-developer-email` **response headers**, empty body. Lighter than the minted-key record; **in use since 2026-11-05** — `readUsage` discovers the account this way (plus `accounts/{accountId}` for the display name and the users-by-email directory for the seat read's user path), so the panel no longer reads `~/.nexus` at all, and the card's header shows "Signed in as <email> · <tier>".
- **Account**: `GET accounts/{accountId}` → `displayName`, `email`, `state` (`READY`), `productivityOnly` (true = a Nexus account, not a Platform one), `accountType`, `suspendState`, `notificationSettings.monthlySpendThresholds` (the web's spend-alert thresholds, e.g. $100/$1,000/$10,000).
- **Users**: `GET accounts/{accountId}/users?filter=email="…"&pageSize=2` → the member the key belongs to (`name`, `role`, `displayName`, `state`) — an alternative way to resolve the user path from the verifyApiKey email.
- **User**: `GET accounts/{accountId}/users/{userId}` → `email`, `role` (`admin`), `displayName`.
- **User settings**: `GET {userName}/settings` → `shareNexusAnalytics` (the "share anonymous usage data" answer), `disableTraceContentCollection`. Niche; read-only use only.
- **Provider key bindings**: `GET accounts/{accountId}/providerKeyBindings` → per-provider (`anthropic`/`openai`) binding `state` + masked `keyHint`; empty list = no BYO keys. Could render "connected providers" chips.
- **Serverless model catalog**: `GET /v1/serverless/models?use_cases=coding&pageToken=…` (paged, `data[]` + `nextPageToken`) → per model `display_name`, `description`, `contextLength`, `supportsTools`, `serverless_mode` (standard/fast), `aliases` (the `accounts/fireworks/routers/*-latest` ids), `usage_identifier` (the mode's router), and **`pricing[]`** — per-SKU token rates (`LLM input tokens (cached|uncached)`, `LLM output tokens`, `amount` per `1M tokens`). This is the missing bridge for token-level detail: `usageCosts` carries dollars only, but dollars ÷ the row's blended rate ≈ estimated tokens per model/day (clearly labeled as an estimate).
- **Usage limits — not Enterprise-only**: `GET accounts/{accountId}/users/{userId}/usageLimits` → 200 on this Pro (`productivityOnly`) account: `effectiveLimit` (Money, $100 `ACCOUNT_DEFAULT`), `enforcementMode` (`BLOCK`), `used` (Money), `exceededUntil`, `limitOverride`. This is the account's **hard spend cap** — the panel's meters are percent-of-plan, but this gives an absolute dollar gauge (used ÷ effectiveLimit) and a "blocked until" state.
- **`usageCosts:query` groupBy enum (probed)**: `DAY`, `MODEL` accepted; `WEEK` → 400 `invalid value for enum field groupBy`; `USER` with `scope: SELF` → 400 `self_cannot_group_by_user`. So the finest legal splits remain DAY×MODEL; weekly trends must be derived client-side from DAY rows.

## Findings (2026-12-31): Ultra-fast boosts

Source: the Nexus desktop app's shipped `node/signin/ultrafast.mjs` reader (`GetNexusUltrafastStatus`).

- `GET accounts/{accountId}/nexusUltrafastStatus` → `featureAvailable`, `readTime`, `activeWindow: { startTime, endTime }`, and `bankedDuration` (a proto Duration such as `"18000s"`). This is account-scoped; no user path is needed.
- `featureAvailable: false`, HTTP 404, or gRPC `FAILED_PRECONDITION` (code 9) means the account has no Ultra-fast UI. Other failures keep their own error state and never remove plan or seat data.
- `activeWindow` is the boost running now. Correct its timestamps onto the local clock by subtracting `readTime - receivedAt`; retain the server's original `startTime` as the stable window id. The composer pill shows **⚡ Ultra-fast** only while that corrected window contains the local display time, and its popover shows the expiry time/countdown.
- `bankedDuration` is available for a later banked-time display. The endpoint does not expose the banner's speed multiplier, so the pill does not invent an "8×" label.
- The installed Nexus CLI models selected speed as serving-tier router variants: `-fast`/`-fast-latest`, `-ultrafast`, and `-flex` (`model-specs.mjs`). Its boost-banner policy applies account Ultra-fast drops only to Nexus Auto (`auto` or `auto-*`; `mods/ultrafast-fireworks/hooks/frames.mjs`). The DSH plugin therefore shows pinned speed separately from an active bonus drop.

## Findings (2026-12-31): website Analytics tabs

Source: static inspection of the shipped Nexus desktop app/CLI and the public JavaScript chunks for `nexus.fireworks.ai/nexus/usage`. No authenticated website or live gateway probe was used for this pass.

- The website's Usage, Cost, Requests, and Tokens pages call its own Next.js BFF routes: `/api/analytic/account-usage-data`, `/api/analytic/account-usage-filter`, `/api/analytic/metrics-batch`, `/api/analytic/usage-costs`, `/api/analytic/savings`, and `/api/analytic/routing`. Those routes use the website's session cookie, not the Nexus key. `/nexus/usage` redirects to `/login` without that session, so their private request/response schemas are not available to this plugin.
- The gateway still exposes no request or exact token stream. `usageCosts:query` rows carry Money subtotals only. The plugin therefore returns an explicit per-view error for Requests rather than fabricating zeroes.
- The plugin's `analytics` part reuses the existing `usageCosts:query` DAY+MODEL rows behind the spend breakdown; it does not issue a second cost query. Usage and Cost both visualize that billed spend series. The part carries the same `startTime`, `endTime`, `completeness`, and `widened` values as the selected breakdown window.
- Tokens are estimated, not measured: for each billed model/day, `spend ÷ ((uncached-input $/1M + output $/1M) ÷ 2) × 1M`, assuming a 1:1 input:output mix. Rates come from the paged `GET /v1/serverless/models?use_cases=coding&pageSize=100` catalog (`data[]`, `nextPageToken`, `pricing[]`); model `name`, `id`, `usage_identifier`, and `aliases` all resolve to the rate. Unpriced models are excluded and listed in `unrated`. A catalog failure or no priced rows fails only the Tokens view, leaving Cost and the Overview intact.
- A failed `usageCosts` read fails the Analytics part as a whole with the same sanitized error/status as the breakdown. A 401 in breakdown or analytics invalidates the cached key and identity just like the plan/seat reads.

## Acceptance

- [x] Identify API + auth source
- [x] Document endpoints in repo
- [ ] Verify a live read of `nexusPlanUsage` with the local keychain key (no secret exposure)
