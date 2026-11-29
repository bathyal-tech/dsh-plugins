# @local/fireworks-auto-review

Per-tool authorization review for the DeepSeek Harness **Auto review** permission preset, powered by the [Fireworks Muse Glimmer recipe](https://fireworks.ai/blog/train-muse-glimmer-for-free) ([System One decisions API](https://docs.fireworks.ai/api-reference/post-systemone)).

Forked from `@deepseek-ai/dsh-experimental-auto-review` (MIT). The session snapshot, fixed review policy, strict risk/decision protocol, and preset lifecycle are unchanged; only the reviewer is replaced.

## How the recipe powers the reviewer

The shipped plugin spends a full chat completion per tool call: the reviewer generates a `{"risk","decision"}` JSON object. This fork uses the blog's core idea instead — a decision model that reads the situation once and emits **calibrated option probabilities directly, without generating text**:

- The review input (fixed policy + environment + retained session history + pending call) becomes the System One **`state`**. Fireworks caches the state across requests, replacing the shipped plugin's prompt-prefix KV-cache reuse story.
- One request scores two typed questions: a `choice` question over `allow`/`deny` (the K-way answer distribution from the blog) and a `score` question over `low`/`medium`/`high` risk.
- The strict shipped protocol is preserved through a calibrated, fail-closed mapping:
  - **allow** = `P(allow) ≥ confidenceThreshold` (default 0.80, the blog's "≥80% confidence → 86.8% correct" operating point) **and** argmax risk is `low`;
  - otherwise **deny** (a low argmax with low confidence reports an ambiguous `medium` denial), with the scored probabilities as the denial reason. Under the `ask` policy a denial asks the user; under `never` it is final.

Because no tokens are generated (`output_tokens` is always zero), review latency tracks one state read plus two probability heads — the blog's "System One is 2–3× faster" serving story applied to authorization.

## Model

- Jev (`typesafe-ai/jev` / `typesafe/jev-1.13` / `jev-latest`, same model on every door) — TypeSafe's System One decision model, the one the blog's tuned Glimmer was benchmarked against. Billed on input only at $0.042/1M tokens. The shipped patch row defaults to the `jevmodel` backend for its free trial tokens; see [Backends](#backends) for every door and its key.
- Fireworks System One: `accounts/fireworks/models/rune`, or your own tuned Glimmer adapter — follow the blog's free SFT through November 30 (K-way cross-entropy on your own saved review decisions) and set `model` to its path. Needs a Fireworks Platform key; a Nexus-plan key does not serve this endpoint.

## Backends

Every backend serves the same decision shape — the review snapshot as `state`, one `choice` question (allow/deny) and one `score` question (risk) — so switching is a one-field config change. All bill on input only.

| `backend` | Endpoint | Default model | Key variable | Notes |
|---|---|---|---|---|
| `jevmodel` | `https://jevmodel.org/v1/systemone` | `jev-latest` | `JEVMODEL_API_KEY` | 10k free input tokens anonymous, +100k after sign-in, then packs from $9.90. Independent reseller, not affiliated with TypeSafe — fine for trialing, consider a first-party door for production. |
| `vercel` | `https://ai-gateway.vercel.sh/v1/evaluate` | `typesafe-ai/jev` | `AI_GATEWAY_API_KEY` | $0.042/1M input. Jev requires **paid** AI credits; free-tier teams get `RestrictedModelsError`. |
| `typesafe` | `https://api.typesafe.ai/v1/systemone` | `jev-latest` | `TYPESAFE_API_KEY` | $0.042/1M input. First-party; console keys are early access and may be gated. |
| `openrouter` | `https://openrouter.ai/api/v1/systemone` | `typesafe/jev-1.13` | `OPENROUTER_API_KEY` | $0.042/1M input. Same request format as TypeSafe. |
| `fireworks` | `https://api.fireworks.ai/inference/v1/systemone` | `accounts/fireworks/models/rune` | `FIREWORKS_API_KEY` | Needs a Fireworks **Platform** key; a Nexus-plan key does not include this endpoint. Swap in your tuned Muse Glimmer adapter's model path. |

## Configuration (edit the row in the profile's `cordis.patch.yml`)

Every field is optional; unset fields fall back to the chosen backend's defaults. The shipped patch row sets only `backend: jevmodel` and `confidenceThreshold: 0.8`.

| Field | Default | Meaning |
|---|---|---|
| `backend` | `fireworks` | One of the backends above |
| `model` | per backend | Model id sent in the request |
| `baseUrl` | per backend | Inference root |
| `path` | per backend | Request path appended to `baseUrl` — the full endpoint is `<baseUrl><path>` |
| `apiKeyEnv` | per backend | Credential reference name; the value lives in the credential store or that environment variable |
| `confidenceThreshold` | `0.8` | Minimum calibrated `P(allow)` to auto-allow a low-risk call |

## Usage

Select **Auto review** in the composer menu or `/permission` picker, exactly like the shipped experimental plugin.

### Providing the key

The reviewer resolves its key per review through the credential store (`ctx.credentials`), which layers a stored value over the launching environment and `.env` files. Two ways to set it:

- **Settings panel (recommended):** the Web GUI's settings page has a **Fireworks auto review** section with a write-only masked input. Saving stores the key in the credential store (never in configuration, never displayed back); a rotated key applies to the very next review with no restart. The panel shows whether the key is set and where it comes from — configured / source / writable only, never the value.
- **Environment:** export the chosen backend's key variable (see [Backends](#backends)) before launching the Harness. A stored key outranks the exported one.

A missing key fails the reviewed call closed (`AUTO_REVIEW_FAILED`), never open.
