/**
 * Warp GraphQL client.
 *
 * Warp's desktop app talks to https://app.warp.dev/graphql/v2 with a Bearer
 * id_token. The endpoint is schema-first: introspection is disabled and the
 * server rejects unknown fields, so every query here is the exact selection
 * set verified against the live API.
 *
 * Two conventions matter when editing the queries:
 *   - `requestContext` is a required argument carrying `osContext` and
 *     `clientContext`; both are input objects the server accepts empty.
 *   - The user payload hangs off `user { ... on UserOutput { user { … } } }`;
 *     `requestLimitInfo` is on the inner `User`, not on the output wrapper.
 */
import { DEFAULT_FIREBASE_API_KEY } from '../auth.js'

export const GRAPHQL_ENDPOINT = "https://app.warp.dev/graphql/v2"

/** The empty request context every operation needs. */
export const REQUEST_CONTEXT = { osContext: {}, clientContext: {} }

/**
 * Plan, credit and billing-cycle usage for the signed-in account.
 *
 * Verified field set (anything beyond it fails validation server-side):
 * request limit + counters, AI credit availability, billing metadata and the
 * workspace billing cycle window.
 */
export const USAGE_QUERY = `query DshWarpUsage($ctx: RequestContext!) {
  user(requestContext: $ctx) {
    ... on UserOutput {
      user {
        requestLimitInfo {
          isUnlimited
          requestLimit
          requestsUsedSinceLastRefresh
          includedUsageCents
          usageCentsUsedSinceLastRefresh
          nextRefreshTime
          requestLimitRefreshDuration
          isUnlimitedVoice
          voiceRequestLimit
          voiceRequestsUsedSinceLastRefresh
          isUnlimitedCodebaseIndices
          maxCodebaseIndices
          maxFilesPerRepo
          embeddingGenerationBatchSize
        }
        aiCreditAvailability { available denialReason creditSource }
        billingMetadata { customerType delinquencyStatus }
        workspaces {
          uid
          name
          billingCycleUsageHistory { currentPeriodStart currentPeriodEnd }
        }
      }
    }
  }
}`

/** Which user an id token belongs to; used to label the panel. */
export const IDENTITY_QUERY = `query DshWarpIdentity($ctx: RequestContext!) {
  user(requestContext: $ctx) {
    ... on UserOutput {
      user { workspaces { uid name } }
    }
  }
}`

/** A non-2xx or GraphQL-error answer, carrying the HTTP status. */
export class WarpGraphqlError extends Error {
  constructor(message, { status, errors } = {}) {
    super(message)
    this.name = "WarpGraphqlError"
    this.status = status
    this.errors = errors
  }
}

/**
 * POST one GraphQL operation.
 * @param {object} options
 * @param {string} options.token - bearer id token.
 * @param {string} options.query - operation document.
 * @param {object} [options.variables]
 * @param {string} [options.operationName]
 */
export async function warpGraphql({
  token,
  query,
  variables = { ctx: REQUEST_CONTEXT },
  operationName,
  endpoint = GRAPHQL_ENDPOINT,
  fetch: fetchImpl = globalThis.fetch,
  signal,
  timeoutMs = 20_000,
} = {}) {
  if (!token) throw new WarpGraphqlError("Warp is not signed in.", { status: 401 })
  const response = await fetchImpl(endpoint, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ query, variables, ...(operationName ? { operationName } : {}) }),
    signal: signal ?? AbortSignal.timeout(timeoutMs),
  })

  const body = await response.json().catch(() => null)

  if (!response.ok) {
    // A 401 body is JSON ({ error: "ID token has expired at: …" }) rather than
    // GraphQL errors; surface the server's wording when it supplies one.
    const detail = body?.error || body?.message || `HTTP ${response.status}`
    throw new WarpGraphqlError(`Warp answered ${response.status}: ${detail}`, { status: response.status })
  }
  if (Array.isArray(body?.errors) && body.errors.length > 0) {
    const first = body.errors[0]?.message || "GraphQL error"
    throw new WarpGraphqlError(`Warp rejected the query: ${first}`, { status: response.status, errors: body.errors })
  }
  return body?.data ?? null
}

/** The inner `User` object of a usage/identity payload, or null. */
export function innerUser(data) {
  const user = data?.user
  if (!user || typeof user !== "object") return null
  const inner = user.user
  return inner && typeof inner === "object" ? inner : null
}

/** Firebase API key the token refresher uses; env override wins. */
export function firebaseApiKey(env = process.env) {
  return env.WARP_FIREBASE_API_KEY?.trim() || DEFAULT_FIREBASE_API_KEY
}
