# How the Warp API surface was established

Notes for anyone touching `lib/warp/*`. Everything below was verified against a
live account and the Warp client binary at `~/.warp/tui/versions/*/warp-tui-stable`
(version `v0.2026.11.11.08.17.stable_01`).

## Credentials

The Warp app and the Warp Agent CLI share one keychain item:

```
service  dev.warp.Warp-Stable.tui
account  User
value    {"id_token":{"id_token":"<jwt>","refresh_token":"<opaque>",
          "expiration_time":"2026-11-13T22:53:47.569146-08:00"},
          "email":"…","local_id":"…"}
```

The JWT is a Firebase token for project `astral-field-294621`. Refresh:

```
POST https://securetoken.googleapis.com/v1/token?key=<firebase web key>
     grant_type=refresh_token&refresh_token=<token>
→ { id_token, access_token, refresh_token, expires_in }
```

`id_token === access_token` on this flow. The web key is the one the client
binary embeds (`AIzaSy…`, 39 chars); a 400 `API key not valid` means the key was
transcribed wrong, not that the refresh token is dead.

## GraphQL: `https://app.warp.dev/graphql/v2`

- Introspection is disabled (`__schema` and `__type` both refuse).
- Unknown fields are a hard `GRAPHQL_VALIDATION_FAILED`, but the error message
  names the offending field — that is the discovery channel used here.
- `crates/graphql/src/api/queries/get_request_limit_info.rs` exists in the
  binary's symbol table, which is what pointed at `requestLimitInfo`.

### Required argument

Every operation needs `requestContext`:

```graphql
user(requestContext: {osContext: {}, clientContext: {}})
```

`RequestContext` requires `osContext: OSContext!` and `clientContext: ClientContext!`;
both accept empty objects, and no other fields are required.

### The nesting trap

`requestLimitInfo` is **not** on `RootQuery` and **not** on `UserOutput`:

```
Cannot query field "requestLimitInfo" on type "RootQuery".
Cannot query field "requestLimitInfo" on type "UserResult".
Cannot query field "requestLimitInfo" on type "UserOutput".
```

It is on the inner `User`, reached through an inline fragment:

```graphql
user(requestContext: $ctx) {
  ... on UserOutput {
    user { requestLimitInfo { … } }
  }
}
```

### Fields that exist (verified)

`RequestLimitInfo`: `isUnlimited`, `requestLimit`, `requestsUsedSinceLastRefresh`,
`includedUsageCents`, `usageCentsUsedSinceLastRefresh`, `nextRefreshTime`,
`requestLimitRefreshDuration`, `isUnlimitedVoice`, `voiceRequestLimit`,
`voiceRequestsUsedSinceLastRefresh`, `isUnlimitedCodebaseIndices`,
`maxCodebaseIndices`, `maxFilesPerRepo`, `embeddingGenerationBatchSize`.

`AICreditAvailability`: `available`, `denialReason`, `creditSource`.
`BillingMetadata`: `customerType`, `delinquencyStatus`, `serviceAgreements`.
`Workspace`: `uid`, `name`, `billingMetadata`, `billingCycleUsageHistory`.
`BillingCycleUsageHistory`: `currentPeriodStart`, `currentPeriodEnd`, `summaries`;
`BillingCycleUsageSummary`: `periodStart`, `periodEnd`.

Values observed on a Build plan: `customerType: "BUILD"`,
`creditSource: "BASE_LIMIT"`, `requestLimitRefreshDuration: "MONTHLY"`.

Fields that look plausible but do **not** exist: `isRequestLimitProrated`,
`currentPeriodStart`/`currentPeriodEnd` on `RequestLimitInfo`,
`includedUsageCredits`, `usageCreditsUsedSinceLastRefresh`, `billingCycleUsageHistory`
on `User`, `bonusGrantsInfo` on `User`, `usageCents`/`creditsUsed` on
`BillingCycleUsageSummary`.

### Why not a chat endpoint

`generateDialogue` is a GraphQL mutation (used by Warp's own inline actions), not
a streaming chat API, and its result union is not enumerable without
introspection. Probing `/api/v1/{chat/completions,ai/stream,…}` returns the web
app's HTML shell, i.e. no such route.

## REST: Oz Agent API

`https://docs.warp.dev/openapi.json` (OpenAPI 3.2.0, "Warp Platform API") is the
authoritative description. Base URL `https://app.warp.dev/api/v1`, bearer auth
documented as "a Warp API key or a supported Warp-issued user token" — the
desktop id token works.

Relevant operations: `POST /agent/run`, `GET /agent/runs/{runId}`,
`GET /agent/runs/{runId}/conversation`, `GET /agent/models`.

The conversation is a tree of steps; assistant prose is the `text` content blocks
of `role: "assistant"` messages, with `event`/`action` blocks interleaved that are
not model prose.

Run states: `QUEUED`, `PENDING`, `CLAIMED`, `INPROGRESS`, `SUCCEEDED`, `FAILED`,
`BLOCKED`, `ERROR`, `CANCELLED`.

## Harness adapter contract

Taken from the installed `app.asar` declarations: `providerInfo`,
`providerRetryPolicy`, `imageRequestPricing`, `imageRequestTarget`, `listModels`,
`resolveModel`, `prepareCall`, `stream`. `stream` yields `block-start`,
`text-delta`, `reasoning-delta`, `tool-call-delta`, `block-end`, `usage`, `finish`;
`finish.reason` is `{kind:'stop'}`, `{kind:'tool-calls'}`, `{kind:'max-tokens'}`,
`{kind:'aborted',failure}` or `{kind:'error',failure}`.
