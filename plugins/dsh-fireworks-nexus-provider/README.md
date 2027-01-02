# dsh-fireworks-nexus-provider

Nexus usage dashboard panel for the [DeepSeek Harness](https://github.com/deepseek-ai) (DSH) Web GUI.
It mirrors the **Fireworks Nexus** desktop app's Overview card — plan tier badge, "This month — N% used · Resets <date>", and "N% Current session · Resets at <time>" with pink meters — as a **Nexus Usage** page in the DSH Web GUI, includes the website's four-tab **Analytics** surface, goes beyond the Overview with a **per-model spend breakdown** and an **estimated savings + cache-hit** line, and keeps the numbers ambient with a **usage pill below the composer**.

![What it mirrors: the Nexus Overview usage card](docs/nexus-overview.webp)

## How it works

The panel reads the same private REST API that [nexus.fireworks.ai](https://nexus.fireworks.ai/) and the Nexus desktop app read — see [docs/research-api.md](docs/research-api.md) for the full endpoint map:

| Endpoint | Purpose |
|---|---|
| `GET /verifyApiKey` | Identity of the key: account id + developer email in response headers (no `~/.nexus` file is ever read) |
| `GET /v1/accounts/{account}` | Account display name/email — the card's "Signed in as <email> · Pro" header |
| `GET /v1/accounts/{account}/users?filter=email="…"` | Resolves the member path the seat read needs |
| `GET /v1/accounts/{account}/nexusPlans` | Active plan tier + billing period |
| `GET /v1/accounts/{account}/users/{user}/nexusPlanUsage` | `monthly` and 5-hour `rollingWindow` usage percents + reset times |
| `GET /v1/accounts/{account}/nexusUltrafastStatus` | Ultra-fast availability, active boost window, and banked duration |
| `POST /v1/accounts/{account}/usageCosts:query` | (Milestone 2) per-day, per-model spend — lags the meters with billing attribution |
| `POST /v1/accounts/{account}/usageSavings:query` | (Milestone 2) live per-day spend, estimated savings + cache-hit rate |
| `GET /v1/serverless/models?use_cases=coding` | Model aliases + input/output token rates used only for clearly labeled token estimates |

Auth uses the per-machine key the Nexus desktop app minted at sign-in, stored in the **macOS login keychain** (service `FireworksAI`, account `fireworks-api-key`). The key never leaves the host process; the browser only ever sees sanitized percentages. Overrides: `FIREWORKS_NEXUS_KEY` env or the plugin's `apiKey` config; gateway override via `NEXUS_GATEWAY_URL` / `gatewayBase` config.

Note: `nexusPlanUsage` exposes **percentages of your plan limits only** — but the savings endpoint does return dollar spend to a member key (see [docs/milestone-2-schema.md](docs/milestone-2-schema.md)). Per-model spend arrives only through `usageCosts:query`, whose attribution **lags the meters** (`INCOMPLETE`, no rows early in a period): while it's pending, the panel shows an attribution-pending note plus a **live daily-spend trend** read from the savings pipeline, and widens the model query to the last 30 days so prior-period rows display as soon as they're attributed. DSH sessions themselves run through Nexus Auto (`api.fireworks.ai/inference/v1`, model `auto`); Fireworks routes server-side and does not echo the routed model id to the client.

The daily-spend trend renders as a **GitHub-style contribution grid** (Sunday-aligned weeks, month labels, Nexus-pink heat levels, Less→More legend) by default, with branded hover tooltips on each day (`Tue, Nov 3 · $4.25`, "no spend" for gaps); the ▦/☰ picker on the section header switches to a per-day table. The choice is a host-side setting persisted at `~/.dsh/fireworks-nexus-provider.json` (the pre-rename `~/.dsh/nexus-usage-panel.json` is read as a fallback, so an upgrade keeps your choices) and served from `GET/POST /api/dsh-fireworks-nexus-provider/config` (`{"spendStyle": "grid" | "table"}`, anything else falls back to `grid`).

## Analytics

The settings page also carries the Nexus website's **Usage**, **Cost**, **Requests**, and **Tokens** tabs. Usage shows the gateway's billed spend series; Cost shows the same day-by-model spend data. **Tokens are estimates**, derived on the host from billed spend and blended catalog rates (1:1 input/output), with unpriced models disclosed and excluded. The gateway exposes no request counts to a Nexus key, so **Requests states that it is unavailable** instead of drawing zeros. These tabs are not the website's session-authenticated BFF analytics: they use only data the Nexus key can read.

Each available tab shows a UTC day-by-day stacked model chart, a period total, and a model legend, with zero-value days retained on the axis. The toolbar supports 7/14/30-day UTC windows, model filters, Model/Total grouping, refresh, and CSV export; exports contain exactly the filtered rows shown in the chart. Switching tabs and changing these controls reuses the sanitized usage snapshot rather than issuing another gateway read, and each metric reports its own error, estimate, attribution-lag, or empty state without removing the Overview meters or composer pill.

## The composer pill

Besides the settings page, the plugin renders a compact **usage pill in the `conversation.composer.dock` slot** (below the composer card), following the conventions of the DSH usage-plugin ecosystem ([dsh-subusage](https://github.com/KouzakiUmi/dsh-subusage), [dsh-usage-mini](https://github.com/teethyachi/dsh-usage-mini)) and the host's own composer chips (the `ContextMeter` pattern):

- **Only for the Nexus model** — the pill follows the session's selected model: it renders only while the `fireworks` provider (Nexus Auto) is in force and disappears as soon as another provider's model is picked, so the dock stays clean for non-Nexus routes. It reads the provider from the shared `modelDirectories` directory (`ctx.inject(["modelDirectories"])` + the slot's `inject(sessionId)`), keeping the last known provider through the host's transient loading/error snapshots so a reconnect does not blink it; if no model directory exists (older host) routing is unknown and the pill keeps its always-on behavior.
- **Host-chip styling** — 13px tabular text like the other chips under the input, neutral by default (transparent background/border); the Nexus pink tint and outline appear **only on hover, focus, or while expanded**. One tiny bar per quota window (month + session), amber at ≥70% used, red at ≥90% (`--dsw-alias-state-warn-primary` / `--dsw-alias-state-error-primary`).
- **Chosen speed vs bonus speed** — the selected model's serving tier is the chosen speed (`-fast`, `-ultrafast`, `-flex`, otherwise Standard; Nexus Auto is “Auto routing”). A pinned speed shows as text in the chip. An account-wide Ultra-fast drop from `nexusUltrafastStatus` is labeled **⚡ Bonus** and applies only while Nexus Auto is selected, matching the Nexus CLI's boost scope.
- **Speed in the model selector** — when the selected Fireworks model has catalog sibling speeds, the composer model menu adds a **Speed** row. Its pane selects the matching provider/model variant through DSH's shared model directory and preserves reasoning effort only when the target variant advertises it.
- **Click-open detail panel** — a fixed-position popover (the same 264px-wide shell as the host's dock popovers) with a **label/value table**: "This month · 2.6% used", "Month resets · Thu, Dec 3 · in 29d", the session rows likewise, and the plan tier in the header (Fireworks pink accents kept). Click the chip again, press Escape, or click elsewhere to dismiss; the panel flips below the chip when there is no room above.
- **On by default, switchable off** — the **Composer pill** switch at the bottom of the Nexus Usage settings page hides the pill for the page immediately and persists the choice (`pill` in `~/.dsh/fireworks-nexus-provider.json`, served by `GET/POST /api/dsh-fireworks-nexus-provider/config` alongside the spend style).
- **Failures are stated, never guessed.** A failing read renders a muted "Nexus usage unavailable" chip whose panel names the reason; a failed *refresh* keeps the last chip on screen.
- **No polling busywork.** The pill shares the settings card's snapshot and the host's 60-second cache + in-flight dedup, so both surfaces together still cost at most one gateway read per minute; a hidden page polls nothing and resumes on `visibilitychange`. Reset countdowns are display-only, recomputed on a local 30-second clock.

The same `GET /api/dsh-fireworks-nexus-provider/usage` route serves the pill, the card, and any third-party consumer — the sanitized JSON (percents + reset times, no secrets) is deliberately close to the loopback "linked provider" contract that dsh-subusage already uses for Trae, so upstreaming a `nexus` linked channel there is a small follow-up rather than a rewrite.

## Install

In the DSH Web GUI, open **Plugins → Discover → Add index source** and enter `https://github.com/bathyal-tech/dsh-plugins`, then install **Nexus usage**. Open **Settings → Nexus Usage**.

From a clone of `bathyal-tech/dsh-plugins`, run this command at the repository root to install the current source:

```sh
dsh plugin --profile desktop add "link:$PWD/plugins/dsh-fireworks-nexus-provider"
```

- macOS only for the keychain read (the Nexus desktop app must be signed in once); the account itself is discovered from the gateway (`verifyApiKey` + `accounts/{id}`), not from disk.
- One gateway read per minute (cached; identity discovery is cached per key); each of identity/plan/seat fails independently, like the app.

## Development

```sh
npm test          # host shaping + client smoke
```

Repo layout: `lib/index.js` (host: cordis plugin, serves `/api/dsh-fireworks-nexus-provider/usage`), `lib/client.js` (browser module: the dashboard card in the `settings.section` slot + the usage pill in the `conversation.composer.dock` slot), `cordis.patch.yml` (bundle row).

## Roadmap

- [Plugin issues](https://github.com/bathyal-tech/dsh-plugins/issues)
- Milestone 2 (#3): per-model spend via `usageCosts:query` — model rows render as soon as attribution completes; until then the panel shows live spend + savings. Exact token and request counts are not exposed by any verified endpoint; the Tokens tab labels catalog-rate estimates and Requests is unavailable.

## License

MIT
