# Turboism Plugin Directory

The curated Turboism Plugin Directory, canonically served at [`turboism.dev/plugins`](https://turboism.dev/plugins) while remaining independently deployed.

The directory is live in production and driven by the Ed25519-signed v2 catalog (`catalog/v2/catalog.json`). Entries are reviewed through Git and must meet the directory’s provenance and availability requirements before being listed.

## Local development

```bash
npm install
npm run dev
```

Before a production preview, run `npm run release:check` and `npm run build`.

`npm run release:check` runs all 9 verification tasks concurrently: `test`, `test:brand`, `validate:directory`, `check:permissions`, `check:ast-parity`, `check:publish-contract`, `lint`, `typecheck`, and `format:check`.

## Documentation & Security Gate

- [Plugin Directory API v2 (`docs/plugin-directory-api-v2.md`)](docs/plugin-directory-api-v2.md): signed catalog contract, endpoints, and Java `.jar` / Python `.zip` descriptor binding rules.
- [Submission Security Gate (`docs/submission-security-gate.md`)](docs/submission-security-gate.md): auto-merge eligibility criteria, all 5 manual review reason codes, dual-runtime static capability scanning, `turboism.*` permission mappings, and Python archive extension rules.

## Permission, Python AST & Publish Contract Verification Scripts

The repository includes 7 scripts for keeping SDK permission metadata, Python AST scanning rules, and publish-contract limits aligned (all default to offline CI verification without needing a local `Turboism` checkout):

- `npm run check:permissions`: verifies `lib/permissions/permission-ids.txt`, `lib/permissions/taxonomy.mjs`, and `lib/permissions/titles.mjs` are aligned locally (pass `-- --upstream /path/to/Turboism` to compare against upstream).
- `npm run sync:permissions`: updates the local permission snapshot from an upstream `Turboism` checkout (`npm run sync:permissions -- --upstream /path/to/Turboism`).
- `npm run check:ast-rules`: validates `lib/submissions/python-ast-rules.json` locally (or compares semantically against upstream with `-- --upstream /path/to/Turboism`).
- `npm run sync:ast-rules`: synchronizes `lib/submissions/python-ast-rules.json` from an upstream `Turboism` checkout (`npm run sync:ast-rules -- --upstream /path/to/Turboism`).
- `npm run check:ast-parity`: verifies the JS Python AST scanner against `tests/submissions/python-ast-parity-corpus.json` offline, or runs dual-end parity against `Turboism`'s Python CLI with `-- --upstream /path/to/Turboism`.
- `npm run check:publish-contract`: validates `lib/submissions/publish-contract.json` locally (or compares semantically against upstream with `-- --upstream /path/to/Turboism`, preserving directory-local fields).
- `npm run sync:publish-contract`: synchronizes `lib/submissions/publish-contract.json` from an upstream `Turboism` checkout (`npm run sync:publish-contract -- --upstream /path/to/Turboism`).

## Deployment

Vercel hosts the independently deployed application behind the apex gateway. The UI is built with the `/plugins` base path. `plugin.turboism.dev/api/*` remains the stable machine-facing API contract and is rewritten internally to the base-path build; legacy browser pages redirect to `turboism.dev/plugins`. For a provider-equivalent local build, link the repository with `npx --yes vercel@59.10.0 link`, pull production settings with `npx --yes vercel@59.10.0 pull --yes --environment=production`, then run `npm run release:build`.

Automatic production deployments on pushes to `main` are handled by the Vercel GitHub App (`vercel[bot]`).

Manual CLI production deployments run through the **Deploy production to Vercel** GitHub Actions workflow (`deploy-production.yml`, triggered via `workflow_dispatch`). Before running it, configure the repository's `Production` environment (Settings > Environments > Production) with `VERCEL_TOKEN`, `VERCEL_ORG_ID`, and `VERCEL_PROJECT_ID`; no credentials belong in the repository. The workflow validates all three secrets before checkout and `npm ci`, builds with Vercel, uploads the prebuilt artifact as a single `--archive=tgz` tarball, and runs `verify:deployment` plus `verify:production` against the production alias.

Separately, when the **Publish Plugin Directory v2 catalog** workflow (`publish-plugin-directory-v2.yml`) commits and pushes a new signed generation to `main` as `github-actions[bot]`, it optionally triggers a Vercel Deploy Hook if `VERCEL_DEPLOY_HOOK_URL` (`https://api.vercel.com/v1/integrations/deploy/...`) is configured in the `catalog-signing` environment (or repository secrets) as a fallback when the Vercel GitHub App does not deploy bot pushes.
