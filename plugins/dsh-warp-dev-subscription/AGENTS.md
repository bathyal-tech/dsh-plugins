# AGENTS.md

## What this repo is

A DeepSeek Harness plugin (`dsh-*` bundle) with two halves:

- `lib/index.js` — host: `/api/dsh-warp/*` routes and the optional `warp-oz` LLM route.
- `lib/client.js` — browser: a settings section and a composer pill, loaded by `window.__ModuleLoader__`.

Supporting modules: `lib/auth.js` (keychain + Firebase refresh), `lib/warp/graphql.js`
(usage query), `lib/warp/usage.js` (pure shaping), `lib/warp/oz.js` (Agent API),
`lib/adapter.js` (DSH LLM adapter).

## Commands

```bash
npm test                      # all five suites
node scripts/live-check.mjs   # read-only live read (needs Warp sign-in)
```

## Rules

- **Never spend credits in tests.** No test creates an Oz run; `test/adapter.mjs`
  stubs every fetch. Only `provider: true` in real use creates runs.
- **Never log or return tokens.** `createTokenSource` hands the bearer to Warp
  hosts only; routes expose plan data, never credentials.
- GraphQL selection sets are exact. Adding a field requires a live probe — the
  server rejects unknown fields and introspection is off. Record what you learn
  in `docs/research.md`.
- The client half is hand-written ESM wrapped in the module-loader factory; it
  must not import at top level beyond `react` and `react/jsx-runtime`.

## Conventions

- Node builtins only in host code; no runtime dependencies.
- Pure helpers live in `lib/warp/*` and are exported through `__testing` for tests.
- Comments explain the non-obvious (why the nesting is what it is, why a poll
  instead of a stream), not what the code literally does.
