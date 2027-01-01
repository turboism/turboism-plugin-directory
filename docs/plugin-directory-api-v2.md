# Turboism Plugin Directory API v2

Status: **Active production contract backed by the signed v2 catalog**
Canonical origin: `https://plugin.turboism.dev`
Machine-readable contract: [`openapi/plugin-directory-v2.openapi.json`](openapi/plugin-directory-v2.openapi.json)

The key words **MUST**, **MUST NOT**, **REQUIRED**, **SHOULD**, and **MAY** are normative.

## 1. Authority and replacement policy

API v2 is the sole production candidate for the Plugin Directory.

The earlier v1 design was never released. The provider MUST NOT deploy v1 endpoints, and Turboism clients MUST NOT read, migrate, or fall back to v1 catalogs. V2 uses its own endpoint paths, media versions, schema versions, signatures, and client cache. Retaining v1 design documents in source is historical only and does not create a compatibility surface.

V2 publishes:

1. a complete signed catalog used as the only remote installation authority; and
2. a filtered, sorted, page-based discovery endpoint for the website and external consumers.

A client MUST NOT install a Java `.jar` or Python `.zip` plugin artifact using only data returned by the dynamic discovery endpoint.

## 2. Scope

### Goals

- Publish official and reviewed third-party Turboism plugins.
- Publish immutable `.jar` and `.zip` artifact identities.
- Require plugin metadata schema v3–v5 for Java `.jar` releases and schema v2–v5 for Python `.zip` releases.
- Bind each release's category and ordered tags to its artifact descriptor.
- Support English (`en`), Simplified Chinese (`zh-Hans`), Traditional Chinese (`zh-Hant`), Japanese (`ja`), and Korean (`ko`) display metadata.
- Support deterministic category/tag search, filtering, sorting, and pagination.
- Support ETag revalidation and offline verified caches.
- Bind installation metadata to an Ed25519-signed catalog.

### Non-goals

The read-only signed catalog API v2 contract itself does not cover:

- Unreviewed direct artifact publishing or bypassing the curated PR and signing pipeline.
- Arbitrary repository federation.
- Dependency resolution by the service.
- Silent installation or automatic updates.
- `.tplugin` assets.
- V1 compatibility, downgrade, cache conversion, or dual-protocol clients.

Companion web and API endpoints on the same deployment — such as the paginated web directory query (`/api/directory`), the curated submission wizard (`/plugins/submit`), chunked staging upload (`/api/submissions/upload-chunk`), headless GitHub Actions OIDC release submission (`/api/submissions/ci-release`), authenticated publisher dashboard query (`/api/submissions/mine`), authenticated author profile management (`/api/profile`), versioned rendered documentation (`/api/rendered-doc`), GitHub/Discord/Google OAuth sign-in and session handling (`/api/auth/github/*`, `/api/auth/discord/*`, `/api/auth/google/*`, `/api/auth/session`, `/api/auth/logout`), plugin media upload (`/api/media/upload`), versioned plugin reviews and author replies (`/api/v2/reviews`, `/api/v2/reviews/reply`), and download/like/rating telemetry (`/api/v2/metrics`, `/api/v2/metrics/download`, `/api/v2/metrics/like`) — operate alongside this contract and never bypass signed catalog verification for client installations.

Published artifacts are hosted on an approved public release host (initially GitHub Releases, including immutable directory-hosted releases staged by the submission workflow).

## 3. Endpoints and representations

| Method         | Path                       | Purpose                          | Trust use                                  |
| -------------- | -------------------------- | -------------------------------- | ------------------------------------------ |
| `GET` / `HEAD` | `/api/v2/catalog.json`     | Complete catalog bytes           | Authoritative after signature verification |
| `GET` / `HEAD` | `/api/v2/catalog.json.sig` | Detached-signature envelope      | Authoritative verifier input               |
| `GET` / `HEAD` | `/api/v2/plugins`          | Filtered and paginated discovery | Display/discovery only                     |

All three catalog and discovery endpoints above:

- MUST use HTTPS in production;
- MUST be anonymously readable;
- MUST return UTF-8 JSON;
- MUST emit `ETag` and honor `If-None-Match` with `304 Not Modified`;
- MUST reject unsupported methods rather than mutate state.

### Companion telemetry, review, and authentication endpoints

| Method                                        | Path                          | Purpose                                                                                                  | Trust use                            |
| --------------------------------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `GET` / `OPTIONS`                             | `/api/v2/metrics`             | Public download, like, and rating aggregation snapshot (optional `?pluginId=<id>` filter)                | Display and telemetry only           |
| `POST` / `OPTIONS`                            | `/api/v2/metrics/download`    | Record a plugin download telemetry event                                                                 | Telemetry only                       |
| `POST` / `OPTIONS`                            | `/api/v2/metrics/like`        | Toggle actor-specific plugin like state                                                                  | Display and telemetry only           |
| `GET` / `POST` / `PUT` / `DELETE` / `OPTIONS` | `/api/v2/reviews`             | List (`GET`, read-only CORS) and same-origin create/update/delete 1–5 star versioned reviews             | Community feedback only              |
| `POST` / `PUT` / `DELETE` / `OPTIONS`         | `/api/v2/reviews/reply`       | Same-origin create/update/delete verified author replies (`OPTIONS` advertises read-only CORS only)      | Community feedback only              |
| `GET`                                         | `/api/directory`              | Paginated, filtered, and sorted web directory listing slice with facet counts and telemetry metrics      | Web discovery display only           |
| `POST`                                        | `/api/submissions/ci-release` | Headless GitHub Actions OIDC release submission for already-claimed third-party repositories             | Authenticated CI submission only     |
| `GET`                                         | `/api/submissions/mine`       | Authenticated publisher dashboard overview of owned plugins, submission PRs, and aggregated review stats | Authenticated publisher display only |
| `GET` / `PUT` / `POST`                        | `/api/profile`                | Authenticated read/update of editable author profile (`nickname`, `website`, `email`)                    | Authenticated profile display only   |
| `GET` / `HEAD`                                | `/api/rendered-doc`           | Sanitized HTML rendering of versioned plugin README and CHANGELOG documents from catalog generations     | Display only                         |

`GET /api/v2/metrics` returns per-plugin aggregated download counts, like counts, and rating aggregates (`ratingCount`, `ratingSum`, and `ratingAverage`) as UTF-8 `application/json`. It accepts an optional reverse-domain `pluginId` query parameter (for example, `?pluginId=<id>`) to scope the snapshot to a single plugin; supplying an invalid `pluginId` returns HTTP `400` (`invalid_plugin_id`). Caching is split by caller identity rather than using catalog `ETag` revalidation: anonymous requests (without a session cookie, `tb_visitor_id` visitor cookie, or `X-Turboism-Client-Id` header) receive `Cache-Control: public, s-maxage=30, stale-while-revalidate=60`, `Vary: Cookie, X-Turboism-Client-Id`, and an empty `likedIds` array, whereas requests carrying an authenticated session cookie, `tb_visitor_id` visitor cookie, or `X-Turboism-Client-Id` header receive `Cache-Control: private, no-store` along with actor-specific `likedIds`. This endpoint is strictly display/telemetry data, never installation authority.

`POST /api/v2/metrics/download` increments plugin download telemetry at most once per identified actor and optional `version` (an authenticated user, `X-Turboism-Client-Id`, or an anonymous source/IP/User-Agent fallback for legacy clients), returning `counted: false` for duplicate attempts, and `POST /api/v2/metrics/like` toggles the caller's like state for a catalog plugin. `/api/v2/reviews` supports reading paginated plugin reviews (`GET`) and authenticated creating/updating (`POST`/`PUT`) or deleting (`DELETE`) 1–5 star versioned reviews, while `/api/v2/reviews/reply` lets verified plugin owners post, edit (`POST`/`PUT`), or remove (`DELETE`) official author replies.

`GET /api/v2/reviews` requires a valid reverse-domain `pluginId` query parameter (missing or invalid values return HTTP `400` `invalid_plugin_id`) and accepts optional query parameters: `page` (positive integer, default `1`), `pageSize` (positive integer, default `10`, maximum `50`), `sort` (`newest`, `rating-desc`, or `rating-asc`; unknown values fall back to `newest`), `rating` (integer `1`–`5`; invalid values return HTTP `400` `invalid_rating_filter`), `pluginVersion` (valid version token; invalid values return HTTP `400` `invalid_plugin_version`), `cubismVersion` (exact Cubism version; invalid values return HTTP `400` `invalid_cubism_version`), and `unreplied` (case-insensitive `true` or `false`; invalid values return HTTP `400` `invalid_unreplied_filter`). Successful responses return UTF-8 `application/json` containing `pluginId`, `summary`, `reviews`, `pagination`, `filters` (echoing `sort`, `rating`, `pluginVersion`, `cubismVersion`, and `unreplied`), and `viewer` (`authenticated`, `canReply`, and `ownReview`). Caching is split by session cookie presence: anonymous requests without a session cookie receive `Cache-Control: public, s-maxage=30, stale-while-revalidate=60` and `Vary: Cookie`, whereas requests carrying a session cookie receive `Cache-Control: private, no-store`. If the review backing store is unavailable, the endpoint returns HTTP `503` (`reviews_unavailable`).

All `POST`, `PUT`, and `DELETE` write operations on `/api/v2/reviews` and `/api/v2/reviews/reply` first enforce same-origin verification and reject cross-origin mutations with HTTP `403` (`cross_origin_rejected`). Write operations that parse a JSON request body — all `POST` and `PUT` requests, as well as `DELETE` requests that omit required query parameters (`pluginId`, and `reviewId` for `/api/v2/reviews/reply`) and fall back to reading a JSON body — require `Content-Type: application/json` and otherwise return HTTP `415` (`unsupported_media_type`); when `DELETE` provides complete valid query parameters, the handler does not read a JSON body. Review endpoints enforce read-only CORS: `OPTIONS` preflight responses advertise only `Access-Control-Allow-Methods: GET, OPTIONS`, and write responses include `X-Content-Type-Options: nosniff` without `Access-Control-Allow-Origin`. Although `/api/v2/reviews/reply` exports an `OPTIONS` handler, it returns the same read-only `GET, OPTIONS` preflight headers and does not permit cross-origin write preflight.

`POST` and `PUT /api/v2/reviews` require an authenticated OAuth session (unauthenticated requests return HTTP `401` `auth_required`) and accept a UTF-8 JSON object body of at most `16,384` bytes (oversized bodies return HTTP `413`). Required fields are `pluginId` (valid reverse-domain identifier; invalid values return HTTP `400` `invalid_plugin_id`), `rating` (integer `1`–`5`; invalid values return HTTP `400` `invalid_rating`), and `pluginVersion` (valid version string; invalid values return HTTP `400` `invalid_plugin_version`). Optional fields are `cubismVersion` (exact Cubism version string such as `5.3` or `5.3.04`, or `null`/empty; invalid values return HTTP `400` `invalid_cubism_version`) and `body` (optional plain-text string with `required: false`, at most `2,000` characters without disallowed control characters; invalid values return HTTP `400` `invalid_review_body`). The web UI operates in rating-only mode and submits `body: ""` by default, while the API retains optional `body` compatibility up to `2,000` characters. Review writes are rate-limited per authenticated actor to at most `15` writes per `60` seconds; exceeding the limit returns HTTP `429` (`rate_limited`) with a `Retry-After` response header. If the target active plugin does not exist in the directory, the endpoint returns HTTP `404` (`plugin_not_found`); if the review backing store is unavailable, it returns HTTP `503` (`reviews_unavailable`).

`GET /api/submissions/mine` serves the authenticated publisher dashboard and requires a valid OAuth session (unauthenticated requests return HTTP `401` `unauthorized`). Its `summary` object distinguishes unreplied review counts for visible versus hidden plugins via `totalUnrepliedReviewCount` and `hiddenUnrepliedReviewCount`, and exposes `metricsAvailable` and `reviewStatsAvailable` booleans indicating whether aggregated telemetry or review statistics are degraded and unavailable. Each entry in `catalogedPlugins` includes `downloads`, `likes`, `ratingCount`, `ratingAverage`, `unrepliedReviewCount`, and `latestReviewAt`. This endpoint is for authenticated publisher dashboard display only and never substitutes for signed catalog verification.

`GET`, `PUT`, and `POST /api/profile` allow an authenticated user to read (`GET`) or upsert (`PUT`/`POST`) their editable author profile (`nickname`, `website`, and `email`). All methods require a valid OAuth session cookie (unauthenticated requests return HTTP `401` `auth_required`) and return `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`. `PUT` and `POST` first enforce same-origin verification (rejecting missing or cross-origin mutations with HTTP `403` `cross_origin_rejected`), require `Content-Type: application/json` (otherwise returning HTTP `415` `unsupported_media_type`), accept a JSON object body of at most `4,096` bytes (oversized payloads return HTTP `413`; empty, non-object, or malformed JSON bodies return HTTP `400` `invalid_request`), and validate each field after trimming: `nickname` MUST be at most `60` characters (`MAX_NICKNAME_LENGTH = 60`) without control characters (`400` `invalid_nickname`), `website` when non-empty MUST be at most `200` characters (`MAX_WEBSITE_LENGTH = 200`) without control characters and use `http://` or `https://` (`400` `invalid_website`), and `email` when non-empty MUST be at most `120` characters (`MAX_EMAIL_LENGTH = 120`) without control characters and match a valid email format (`400` `invalid_email`). Successful responses return HTTP `200` with `{ ok: true, profile: { login, provider, nickname, website, email, updatedAt } }`; if the profile backing store is unavailable, the endpoint returns HTTP `503` (`profile_unavailable`).

`GET` and `HEAD /api/rendered-doc` serve sanitized HTML for a verified visible plugin release's versioned README or CHANGELOG from immutable catalog generation snapshots. The endpoint accepts 6 query parameters: `kind` (`readme` or `changelog`, otherwise HTTP `400` `invalid_kind`), `generationId` (valid generation ID, otherwise HTTP `400` `invalid_generation`), `pluginId` (safe plugin ID token, otherwise HTTP `400` `invalid_plugin_id`), `version` (safe version token, otherwise HTTP `400` `invalid_version`), `locale` (`en`, `zh`, `ja`, or `ko`, otherwise HTTP `400` `invalid_locale`), and optional `idPrefix` (defaults to `readme-` for `readme` or `changelog-` for `changelog`; `readme` permits only `readme-` and `changelog` permits only `changelog-`, `changelog-recommended-`, or `history-changelog-<version>-`, otherwise HTTP `400` `invalid_id_prefix`; malformed request URLs return HTTP `400` `invalid_request`). Successful responses return `Content-Type: application/json; charset=utf-8` with `{ html, locale }` (`HEAD` returns headers without a body) and `X-Content-Type-Options: nosniff`. Caching uses `Cache-Control: public, max-age=31536000, immutable` when the requested `generationId` exists on disk, falls back to `CATALOG_CACHE_CONTROL` (`public, max-age=60, stale-while-revalidate=86400`) when resolved via fallback generation, uses `Cache-Control: public, max-age=60, stale-while-revalidate=300` for HTTP `404` (`not_found`), and `Cache-Control: no-store` for HTTP `400` errors.

`GET /api/directory` serves a paginated, filtered, and sorted web directory listing slice (`items`, `metrics`, `pagination`, and `facets`) backed by cached listing projections and read-only telemetry metrics. It accepts optional query parameters `q`, `category`, repeatable `tag`, `author`, `license`, `trust`, `runtime`, `access`, repeatable `perm`, `cubism`, `cubismVersion`, `turboismApi`, `sort`, `page`, `locale`, and `liked` (`1` to filter to the caller's liked plugins). Responses always include `X-Content-Type-Options: nosniff`; public queries return `Cache-Control: public, s-maxage=30, stale-while-revalidate=60`, whereas `liked=1` queries return `Cache-Control: no-store` with `Vary: Cookie, X-Turboism-Client-Id`. This endpoint is for web discovery display only and never substitutes for signed catalog verification.

`POST /api/submissions/ci-release` handles headless GitHub Actions OIDC release submissions for already-claimed third-party repositories. Callers MUST authenticate with `Authorization: Bearer <github-oidc-jwt>` (missing or invalid tokens return HTTP `401` `unauthorized`); the handler verifies the RS256 OIDC JWT against the deployment origin audience (`config.publicAppOrigin`, canonically `https://turboism.dev`), validates repository ownership `repoId` binding and default-branch `.github/turboism-publishers.json` `trustedWorkflows` authorization, accepts a bounded JSON object body with `repository` (defaulting to the OIDC `repository` claim), `tag` (defaulting to the OIDC tag ref when `ref` starts with `refs/tags/`), and optional `assetFileName` and `dryRun` boolean, and runs authoritative preflight and fail-closed auto-merge policy evaluation before opening or merging a curated catalog PR. Directory-hosted plugins (`DIRECTORY_HOSTED_REPO_ID`) and unclaimed repositories are rejected with HTTP `403` (`repository_not_claimed`).

#### Authorizing workflows via `.github/turboism-publishers.json`

The target repository's default branch MUST contain `.github/turboism-publishers.json` with a non-empty `trustedWorkflows` array (up to `20` entries). Each entry MUST reference `.github/workflows/<name>.yml` or `.yaml` without `..` path traversal, and MAY be declared either as a plain workflow path string or as an object restricting execution to a specific GitHub Deployment Environment (non-empty string up to `100` characters without leading/trailing whitespace or control characters). Existing `publishers` entries remain fully compatible alongside `trustedWorkflows`:

```json
{
  "publishers": ["your-github-login"],
  "trustedWorkflows": [
    ".github/workflows/turboism-release.yml",
    {
      "workflow": ".github/workflows/turboism-release-prod.yml",
      "environment": "release"
    }
  ]
}
```

#### GitHub Actions workflow example (`POST /api/submissions/ci-release`)

Grant `permissions.id-token: write` so GitHub Actions can issue an OIDC JWT for the directory's origin audience (`https://turboism.dev` in production). For initial verification, include `"dryRun": true` in the JSON payload: the server runs full OIDC verification, manifest authorization, and package preflight checks, returning HTTP `200` with `X-Turboism-Dry-Run: true` without creating a catalog PR. Remove `"dryRun": true` (or set it to `false`) for production releases:

```yaml
name: Publish to Turboism Plugin Directory

on:
  release:
    types: [published]

permissions:
  contents: read
  id-token: write

jobs:
  publish-to-directory:
    runs-on: ubuntu-latest
    # Optional: match trustedWorkflows[].environment when configured
    # environment: release
    steps:
      - name: Submit release via GitHub Actions OIDC
        env:
          OIDC_AUDIENCE: https://turboism.dev
          CI_RELEASE_URL: https://turboism.dev/plugins/api/submissions/ci-release
          PLUGIN_REPOSITORY: owner/repo
          RELEASE_TAG: ${{ github.event.release.tag_name }}
        run: |
          set -euo pipefail
          ENCODED_AUDIENCE="$(jq -rn --arg v "${OIDC_AUDIENCE}" '$v | @uri')"
          OIDC_TOKEN="$(
            curl --fail --silent --show-error \
              -H "Authorization: bearer ${ACTIONS_ID_TOKEN_REQUEST_TOKEN}" \
              "${ACTIONS_ID_TOKEN_REQUEST_URL}&audience=${ENCODED_AUDIENCE}" \
            | jq -er '.value'
          )"
          # Add --argjson dryRun true (and dryRun: $dryRun) to validate without opening a PR.
          # Add --arg assetFileName "my-plugin-1.0.0.jar" if the release has multiple archives.
          PAYLOAD="$(
            jq -n \
              --arg repository "${PLUGIN_REPOSITORY}" \
              --arg tag "${RELEASE_TAG}" \
              '{repository: $repository, tag: $tag}'
          )"
          curl --fail-with-body --silent --show-error \
            -X POST "${CI_RELEASE_URL}" \
            -H "Authorization: Bearer ${OIDC_TOKEN}" \
            -H "Content-Type: application/json" \
            -d "${PAYLOAD}"
```

#### Disallowed OIDC trigger events

To prevent fork or pull-request workflow abuse, `POST /api/submissions/ci-release` unconditionally rejects OIDC tokens issued from pull request contexts (`oidc_untrusted_context`, HTTP `403`):

- Disallowed `event_name` values: `pull_request`, `pull_request_target`, `pull_request_review`, and `pull_request_review_comment`.
- Any token whose `ref` starts with `refs/pull/` or includes a non-empty `head_ref`.
- Any token whose `job_workflow_ref` belongs to a different repository than the `repository` claim.

#### Common `ci-release` OIDC error codes

| HTTP  | Error code                                                 | Cause & resolution                                                                                                                                                                                                                                                                                     |
| ----- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `401` | `unauthorized`                                             | Missing `Authorization: Bearer <jwt>` header. Ensure the step requests a token from `ACTIONS_ID_TOKEN_REQUEST_URL` and passes it in the `Authorization` header.                                                                                                                                        |
| `401` | `oidc_audience_invalid`                                    | JWT `aud` claim does not match the deployment origin (`https://turboism.dev`). Pass `audience=https%3A%2F%2Fturboism.dev` when requesting the OIDC token.                                                                                                                                              |
| `401` | `oidc_token_expired` / `oidc_token_replayed`               | Token expired or its `jti` was already consumed. Request a fresh OIDC token immediately before calling `POST /api/submissions/ci-release`.                                                                                                                                                             |
| `403` | `oidc_untrusted_context`                                   | Triggered from a disallowed PR/fork event (`pull_request`, `pull_request_target`, `pull_request_review`, `pull_request_review_comment`, `refs/pull/*`, or non-empty `head_ref`) or cross-repo reusable workflow. Trigger from `release`, tag `push`, or `workflow_dispatch` in the claimed repository. |
| `403` | `repository_not_claimed`                                   | Repository has not been claimed yet or is directory-hosted (`DIRECTORY_HOSTED_REPO_ID`). Complete the initial third-party GitHub claim via `/plugins/submit` first.                                                                                                                                    |
| `403` | `oidc_repository_mismatch` / `oidc_repository_id_mismatch` | Request `repository` does not match the OIDC `repository` claim, or the OIDC `repository_id` differs from the claimed `repoId`.                                                                                                                                                                        |
| `403` | `publisher_verification_failed`                            | Default-branch `.github/turboism-publishers.json` is missing, malformed, or does not list the executing `job_workflow_ref` path (and matching `environment` if configured) in `trustedWorkflows`.                                                                                                      |
| `400` | `invalid_release_tag`                                      | Missing `tag` when the workflow `ref` is not `refs/tags/<tag>`. Pass `tag` explicitly in the JSON request body (for example from `github.event.release.tag_name`).                                                                                                                                     |
| `503` | `oidc_jwks_fetch_failed`                                   | Temporary failure fetching GitHub OIDC JWKS keys. Retry the workflow job.                                                                                                                                                                                                                              |

Authenticated companion operations (submissions, dashboard edits, media uploads, reviews, and likes) use OAuth session routes under `/api/auth/github/*`, `/api/auth/discord/*`, and `/api/auth/google/*` (each providing `login` and `callback` endpoints), along with `/api/auth/session` and `/api/auth/logout`. GitHub sign-in is required for GitHub Release imports and repository ownership verification.

Catalog clients send:

```http
Accept: application/vnd.turboism.plugin-catalog+json;version=2
Accept-Encoding: identity
```

The signature representation is `application/vnd.turboism.plugin-catalog-signature+json;version=2`; search is `application/vnd.turboism.plugin-search+json;version=2`.

The production catalog endpoint MUST return identity-encoded bytes without `Content-Encoding` for an identity request.

## 4. Complete catalog and signature

The complete body conforms to OpenAPI `PluginCatalog` with:

```json
{
  "format": "turboism.plugin.catalog",
  "schemaVersion": 2,
  "catalogVersion": 1,
  "publishedAt": "2026-08-15T00:00:00Z",
  "plugins": []
}
```

Limits:

- catalog body: at most 5 MiB;
- plugins: at most 10,000;
- releases per plugin: at most 100;
- deterministic object keys and array order in published bytes.

A publisher increments `catalogVersion` for every semantic catalog change. Rebuilding identical bytes MUST NOT increment it.

Within a catalog, plugin IDs and slugs are unique and release versions are unique within a plugin. Every artifact URL is immutable. Hashes are lowercase SHA-256. Each artifact is either a Java `.jar` (`artifact.fileName` ends in `.jar`, media type `application/java-archive`, size 1 through 32 MiB inclusive) or a Python `.zip` (`artifact.fileName` ends in `.zip`, media type `application/zip`, size 1 through 32 MiB inclusive, at most 128 MiB uncompressed and 2,048 entries).

The detached envelope is:

```json
{
  "format": "turboism.plugin.catalog.signature",
  "schemaVersion": 2,
  "algorithm": "Ed25519",
  "keyId": "turboism-official-v1",
  "catalogSha256": "<SHA-256 of exact catalog bytes>",
  "signature": "<base64 Ed25519 signature over exact catalog bytes>"
}
```

The key ID versions trust material, not the API shape. Reusing `turboism-official-v1` for v2 is valid only because it has not yet been provisioned or activated for a production v1 catalog.

Verification order is normative:

1. reject an unknown format, schema version, algorithm, or key ID;
2. hash the exact identity-encoded catalog bytes;
3. compare `catalogSha256` in constant time;
4. verify Ed25519 over the exact bytes;
5. parse JSON only after steps 1–4 pass;
6. validate strict schema v2 and all semantic rules.

The private key MUST NOT enter either repository, client resources, Gradle configuration, logs, fixtures, or release artifacts. Clients embed only reviewed public keys. Rotation requires a client release trusting old and new key IDs before provider activation.

## 5. Catalog model

### 5.1 Plugin identity

A plugin contains stable listing identity and publisher information:

- `id`, `slug`, default English `name` and `summary`;
- optional `zh-Hans`, `zh-Hant`, `ja`, and `ko` localized name/summary;
- `trust`: `official` or `reviewed-third-party`;
- `author`, `license`, `repository`, `support`;
- one or more retained releases.

Classification is release-owned in v2. A plugin object has no top-level `category` or `tags`.

`trust=official` means the artifact followed the Turboism official publication process. `reviewed-third-party` does not imply Turboism authorship, security certification, or continuing compatibility support.

### 5.2 Release and descriptor classification

Every release is backed by either a Java `.jar` whose `META-INF/turboism/plugin.json` has `schemaVersion` 3, 4, or 5, or a Python `.zip` whose `plugin.json` has `schemaVersion` 2, 3, 4, or 5.

Required release fields include:

- strict `version` (`MAJOR.MINOR.PATCH`, no prerelease suffix);
- `channel`: `stable` or `preview`;
- `status`: `active` or `yanked`;
- UTC `publishedAt`;
- `category`: lowercase kebab-case, 2–32 characters;
- `tags`: ordered, unique lowercase kebab-case values, each 2–32 characters, at most 12;
- `turboismApi` using Turboism's exact, bounded half-open `[a,b)`, or unbounded half-open `[a,)` grammar;
- `requiresCubism`, `cubismVersions`, and `platforms`;
- normalized dependencies and permissions;
- optional `hotReload`, `runtime` (`java` or `python`), and `requiresPython` (optional PEP 440 Python version specifier for Python releases, e.g. `">=3.10,<3.14"`);
- `releaseUrl`, optional `sourceRevision`, and `artifact`.

The category and tag sequence MUST exactly equal the admitted descriptor's `category` and `tags` (Java schema v3–v5, Python schema v2–v5); tag order is significant for binding even though query membership is set-like.

For `trust=official`, category MUST be one of the reviewed runtime registry values at publication time:

```text
modeling workflow appearance analysis performance integration system development
```

A reviewed third-party category may be any valid v3 token. Clients preserve the signed raw token for equality and filtering, but MAY present an unregistered token through the runtime's localized `other` fallback.

When `requiresCubism=true`, `cubismVersions` contains at least one exact reviewed Editor release. When false, it is empty. Core runtime version MUST NOT be substituted for Cubism Editor release identity.

A yanked release remains identifiable in the signed catalog but MUST NOT be offered for a new install or update.

### 5.3 Artifact-to-descriptor binding

Before publication, every release must be backed by a strictly inspected Java `.jar` or Python `.zip` artifact. The publisher requires:

- artifact SHA-256 and byte length equal `artifact.sha256` and `artifact.size`;
- for Java `.jar` (`application/java-archive`, up to 32 MiB compressed, 128 MiB uncompressed, 65,536 entries): exactly one `META-INF/turboism/plugin.json` (at most 1 MiB) with `schemaVersion` 3, 4, or 5;
- for Python `.zip` (`application/zip`, up to 32 MiB compressed, 128 MiB uncompressed, 2,048 entries): exactly one `plugin.json` (at most 64 KiB) at archive root or inside a single top-level folder, with `schemaVersion` 2, 3, 4, or 5, case-insensitive `language` `"py"` or `"python"`, and valid PEP 440 `python.requiresPython` when declared;
- descriptor SHA-256 equals `artifact.descriptorSha256`;
- descriptor ID and version equal plugin ID and release version;
- descriptor `turboismApi`, `environment.requiresCubism`, permissions, and dependencies agree with the release after documented default normalization;
- release `category` equals descriptor category;
- release `tags` equals the descriptor's immutable ordered tag list;
- the artifact passes Turboism's strict Java `.jar` or Python `.zip` archive and static capability audit policy (see [Submission Security Gate](submission-security-gate.md) for auto-merge eligibility, manual review triggers, and capability-to-permission mappings).

Permissions normalize omitted descriptor scope to `application`; catalog reasons remain required. Dependencies normalize omitted type to `required` and ordering to `none`. For Python `.zip` manifests, omitted or `null` `environment` / `environment.requiresCubism` defaults to `true` (matching `Turboism`'s `PythonPluginManifestReader.normalize`), so Cubism-independent Python plugins must declare `"environment": { "requiresCubism": false }`.

### 5.4 Example

```json
{
  "format": "turboism.plugin.catalog",
  "schemaVersion": 2,
  "catalogVersion": 1,
  "publishedAt": "2026-08-15T00:00:00Z",
  "plugins": [
    {
      "id": "dev.turboism.plugin.project-inspector",
      "slug": "project-inspector",
      "name": "Project Inspector",
      "summary": "Inspect the active Cubism project and workspace.",
      "localizations": {},
      "trust": "official",
      "author": "Turboism Contributors",
      "license": "Project License",
      "repository": "https://github.com/turboism/Turboism",
      "support": "https://github.com/turboism/Turboism/issues",
      "releases": [
        {
          "version": "0.1.0",
          "channel": "preview",
          "status": "active",
          "publishedAt": "2026-08-15T00:00:00Z",
          "category": "development",
          "tags": ["project", "inspection"],
          "turboismApi": "[0.1.0,0.2.0)",
          "requiresCubism": true,
          "cubismVersions": ["5.3.02"],
          "platforms": ["windows-x64"],
          "dependencies": [],
          "permissions": [],
          "releaseUrl": "https://github.com/turboism/turboism-releases/releases/tag/v0.1.0",
          "sourceRevision": "0123456789abcdef0123456789abcdef01234567",
          "artifact": {
            "mediaType": "application/java-archive",
            "fileName": "turboism-plugin-project-inspector-0.1.0.jar",
            "url": "https://github.com/turboism/turboism-releases/releases/download/v0.1.0/turboism-plugin-project-inspector-0.1.0.jar",
            "sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
            "descriptorSha256": "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
            "size": 123456
          }
        }
      ]
    }
  ]
}
```

## 6. Discovery query

`GET /api/v2/plugins` accepts:

| Parameter       | Cardinality | Default        | Constraint                                           |
| --------------- | ----------: | -------------- | ---------------------------------------------------- |
| `q`             |         one | empty          | trimmed literal, at most 200 Unicode code points     |
| `trust`         |    repeated | all            | official / reviewed-third-party                      |
| `category`      |    repeated | all            | v3 category token                                    |
| `tag`           |    repeated | all            | v3 tag token                                         |
| `channel`       |    repeated | all            | stable / preview                                     |
| `turboismApi`   |         one | unset          | strict version                                       |
| `cubismVersion` |         one | unset          | exact Editor release                                 |
| `platform`      |    repeated | all            | currently windows-x64                                |
| `runtime`       |    repeated | all            | java / python                                        |
| `locale`        |         one | en             | en / zh-Hans / zh-Hant / ja / ko                     |
| `sort`          |         one | published-desc | published-desc / updated-desc / name-asc / name-desc |
| `page`          |         one | 1              | integer >= 1                                         |
| `pageSize`      |         one | 20             | 1–100                                                |

Repeated values within a field are OR. Different fields are AND. Duplicate repeated values normalize to one. Unknown parameters and duplicate scalar parameters return `400 invalid_query`.

The service normalizes text with Unicode NFKC and locale-independent lowercase. `q` is one literal substring, not regex or fuzzy search.

Release selection is deterministic:

1. start with active releases;
2. apply channel, Turboism API, exact Cubism Editor release, platform, runtime, category, and tag filters;
3. apply `q` to plugin ID/slug/localized name/summary and to each candidate release's category/tags;
4. select the highest matching strict version;
5. filter and sort plugins before pagination.

If `q` matches only release classification, the selected release itself must contain that match. `latestCompatibleRelease` therefore owns the category/tags shown by a search item. Search items do not duplicate classification at plugin level.

All sort orders use plugin ID ascending as final tie-breaker. Pages are one-based; zero results have `totalPages=0`; out-of-range pages return `200` with `items=[]`.

The dynamic response is discovery-only. Before download, clients re-resolve the exact plugin/release from a locally verified complete v2 catalog and require equality for artifact identity, status, compatibility, category, and ordered tags.

## 7. Client behavior

Turboism's built-in store fetches and verifies the complete catalog, then filters and paginates its immutable local snapshot. It does not call dynamic search per keystroke.

The v2 client:

- uses a separate v2 cache namespace;
- never imports or trusts a v1 cache;
- never falls back to v1 endpoints;
- defaults to compatible active releases, page 1, page size 20, current locale, current Turboism API, exact Editor release when known, and windows-x64;
- fails closed for Cubism-bound releases when exact Editor release is unknown;
- supports local installed/update/local-newer/local-build/pending-restart state without sending that state to the service;
- re-resolves category/tags and artifact identity immediately before staging.

## 8. Publication and security invariants

Publication fails before deployment when:

- schema or semantic validation fails;
- IDs, slugs, or release versions duplicate;
- any Java release descriptor is not schema v3–v5 or any Python release descriptor is not schema v2–v5;
- category/tags or other bound descriptor metadata differ;
- an official category is outside the reviewed registry;
- an artifact is unavailable anonymously, redirects outside the approved host set, or downgrades HTTPS;
- size, artifact hash (`.jar` or `.zip`), descriptor hash, identity, or strict Java `.jar` / Python `.zip` archive and capability audit policy differs;
- a yanked release is selected as current;
- signing fails or verification with the committed production public key fails;
- generated search results differ from equivalent local filtering fixtures.

Catalog versions and published assets are immutable. Corrections require a new plugin version or catalog version; assets are never overwritten.

## 9. Errors and evolution

Errors use the standard envelope `{ "error": { "code", "message", "field"? } }` with codes `invalid_query`, `not_acceptable`, `catalog_invalid`, and `catalog_unavailable`. Responses never expose paths, stacks, secrets, private signing details, or signed redirect query strings.

Catalog, signature, and search objects are strict. Adding, removing, or redefining fields after v2 production release requires a future endpoint/schema version. Unknown security enums or schema versions fail closed and retain the last verified compatible v2 cache.

Because v1 was never released, v2 has no runtime downgrade or migration behavior. `/api/v1` is not a compatibility surface.

## 10. Provider acceptance gates

Automated checks must prove:

1. OpenAPI parses and every local `$ref` resolves;
2. empty and populated catalogs validate;
3. every release is descriptor-bound to an admitted schema (Java schema v3–v5, Python schema v2–v5);
4. category/tag token bounds, uniqueness, order, official-registry policy, and exact descriptor equality;
5. duplicate IDs/slugs/releases and unknown fields reject;
6. every query boundary, category/tag OR semantics, and cross-field AND semantics;
7. compatibility filtering reuses frozen version semantics and does not confuse Core with Editor version;
8. deterministic sorts and pagination edges;
9. ETag 304 has no body;
10. exact catalog/signature bytes verify with a deterministic test Ed25519 key;
11. tampered catalog/signature/hash/key/artifact (`.jar` or `.zip`)/descriptor/category/tag fixtures fail closed;
12. production identity encoding and anonymous artifact (`.jar` or `.zip`) download are measured after key/catalog provisioning.

The implementation is production-ready only while gates 1–11 and the repository lint, typecheck, and build gates pass. Activation requires gate 12 to run against the deployed canonical origin with the committed production allowlist. Run:

```bash
node scripts/catalog-v2/ingest-official-release.mjs verify-production \
  --base-url https://plugin.turboism.dev \
  --keys lib/catalog-v2/trusted-keys.json
```

This gate requires exact identity-encoded catalog/signature bytes, production-key verification, redirect-safe HTTPS downloads confined to the approved GitHub Release host set, and anonymous size/SHA-256 verification for every cataloged Java `.jar` or Python `.zip` artifact. A legitimately empty verified catalog reports zero measured artifacts; that is not non-empty artifact evidence and MUST NOT be represented as such.

Provider fixtures do not constitute production endpoint or artifact evidence. Production serves the live signed v2 catalog (`catalog/v2/catalog.json` and `catalog/v2/catalog.json.sig`); no catalog entry or anonymous artifact evidence may be fabricated.
