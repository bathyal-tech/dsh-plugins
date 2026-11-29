# dsh-warp-dev-subscription

Warp (warp.dev) subscription support for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (`dsh`).

Two capabilities over one credential source:

1. **Usage panel** — plan tier, AI-request and AI-credit windows, reset times, voice/codebase extras, read from the same private GraphQL API the Warp app uses.
2. **`warp-oz` model provider** — Warp Agent (Oz) runs registered as a selectable DSH LLM route (opt-in).

Nothing leaves your machine except calls to Warp's own hosts. Credentials are read from the macOS login keychain and used in-process only; no token is ever returned to the browser.

## Install

```bash
dsh plugin --profile desktop add "link:$(pwd)"  # Run from this plugin directory.
```

Restart `dsh` (or the desktop app). The panel appears under **Settings → Warp Subscription**, and a compact pill sits in the composer dock.

The plugin reads the credentials the Warp app (or the Warp Agent CLI) already stored. Sign in to either once; no API key needs to be copied anywhere.

## Configuration

| Key | Default | Meaning |
| --- | --- | --- |
| `provider` | `false` | Register the `warp-oz` LLM route. |
| `providerName` | `Warp (Oz)` | Display name for the route. |
| `basePrompt` | — | Oz `config.base_prompt` override for runs. |
| `refreshToken` | `env WARP_REFRESH_TOKEN` | Refresh token when the keychain is unavailable. |
| `token` | — | A short-lived id token, for tests only. |
| `firebaseApiKey` | Warp's public web key | Override the Firebase key used to refresh. |
| `pollMs` | `1500` | Run-state poll interval. |
| `timeoutMs` | `1200000` | Run wait budget (20 min). |

`provider` is off by default because **every completion creates a real cloud agent run and spends Warp credits**.

## How the provider works

Warp exposes no OpenAI-compatible chat endpoint. The only subscription-backed way to get a model answer outside the Warp app is the public [Oz Agent API](https://docs.warp.dev/openapi.yaml):

```
POST /api/v1/agent/run                      create a run
GET  /api/v1/agent/runs/{runId}             run state
GET  /api/v1/agent/runs/{runId}/conversation  normalized transcript
```

So one DSH model call becomes one agent run:

- `system` + the DSH message list are rendered into a single prompt (`User:` / `Assistant:` sections; reasoning blocks are never forwarded, images and files become placeholders).
- The run is polled to a terminal state.
- The final assistant text is replayed as the ordinary block protocol (`block-start` → `text-delta` → `block-end` → `usage` → `finish`).

Consequences worth knowing:

- **No tool calls.** Warp's agent runs its own server-side tool loop; DSH tools are not offered to the model.
- **Latency is a run, not a stream.** The answer arrives in one chunk at the end.
- **Token counts are estimated** (~4 chars/token) because Oz reports no per-request usage for this path.

## Usage panel data

`GET /api/dsh-warp/usage` — plan, windows, period, extras (60 s cache, `?`-free).
`GET /api/dsh-warp/status` — credential and provider state.
`POST /api/dsh-warp/refresh` — drop the cache and re-read.

Verified against a live account:

```json
{
  "plan": { "label": "Build", "delinquency": "NO_DELINQUENCY" },
  "credits": { "state": "available", "source": "BASE_LIMIT" },
  "windows": [
    { "key": "requests", "used": 127, "limit": 1111, "fraction": 0.114 },
    { "key": "credits", "used": 230.09, "limit": 2000, "fraction": 0.115 }
  ],
  "period": { "end": "2026-12-14T05:55:13Z", "cadence": "Monthly" }
}
```

See [docs/research.md](docs/research.md) for how the API surface was established.

## Development

```bash
npm test                 # auth, usage shaping, Oz client, adapter, client smoke
node scripts/live-check.mjs   # read-only live read against your account
```

## Notes

- Warp's GraphQL endpoint has introspection disabled and rejects unknown fields, so queries in `lib/warp/graphql.js` are exact selection sets. Re-verify before adding a field.
- `requestLimitInfo` lives on the inner `User`, not on `UserOutput`:
  `user(requestContext: …) { ... on UserOutput { user { requestLimitInfo { … } } } }`.
- The keychain blob is `dev.warp.Warp-Stable.tui` / account `User`; its `id_token` is a Firebase token refreshed via `securetoken.googleapis.com`.

## License

MIT
