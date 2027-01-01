# Plugin Directory Project Rules

This repository owns the independently deployed plugin directory, canonically mounted at `turboism.dev/plugins`; `plugin.turboism.dev` is a legacy redirect and gateway origin.

- Keep this site independent from `www/`, `docs/`, and `learn/` at runtime; the apex site proxies `/plugins/*` to this deployment.
- This is a curated Plugin Directory, not a marketplace, registry, package host, or self-service publishing system.
- The initial directory may be empty. Never fill it with planned, experimental, unavailable, or unverified placeholder entries.
- Entry data must remain structured, Git-reviewed, and controlled by the Turboism team.
- Directory copy must distinguish Official from Reviewed third-party, and never imply security certification or ongoing compatibility support.
- Interface text must be English/Chinese; authoritative content for future entries remains English-first.
- Match the approved Violet V4 theme via `brand/`: #6A5ACD primary, #EEE8AA highlight and #FCFBF7 paper. Preserve semantic state colors, filtering and directory actions. Do not add landing-page animations behind content.
- Before changing Next.js routing or APIs, read the matching document in `node_modules/next/dist/docs/`.
- When starting a preview server, also expose it via a public tunnel and share that URL.

## Local Verification

Run these checks locally before pushing so agent runs match `.github/workflows/ci.yml`:

- Workflow pinning audit (checks `.github/workflows/` for `*-latest` runners, non-SHA tags, and blocked Node 20 action SHAs):
  ```bash
  python3 scripts/check-workflows.py
  ```
- Formatting, lint, typecheck, brand tests, unit tests, directory validation, permission & Python AST & publish-contract checks, and full release check (`release:check` runs all 9 tasks concurrently: `test`, `test:brand`, `validate:directory`, `check:permissions`, `check:ast-parity`, `check:publish-contract`, `lint`, `typecheck`, and `format:check`):
  ```bash
  npm run format:check
  npm run lint
  npm run typecheck
  npm run release:check
  ```
- Permission vocabulary, Python AST rule/parity, and publish-contract scripts (default offline CI mode checks local alignment/schema/corpus; pass `-- --upstream /path/to/Turboism` for cross-repo comparison or dual-end Python CLI parity, and use `sync:*` to write updates from upstream):
  ```bash
  npm run check:permissions       # offline alignment of permission-ids.txt, taxonomy.mjs, and titles.mjs
  npm run sync:permissions        # sync permission vocabulary from upstream Turboism (-- --upstream <path>)
  npm run check:ast-rules         # validate python-ast-rules.json schema (or compare against upstream)
  npm run sync:ast-rules          # sync python-ast-rules.json from upstream Turboism (-- --upstream <path>)
  npm run check:ast-parity        # verify JS Python AST scanner against parity corpus (or dual-end with -- --upstream <path>)
  npm run check:publish-contract  # validate publish-contract.json schema (or compare against upstream)
  npm run sync:publish-contract   # sync publish-contract.json from upstream Turboism (-- --upstream <path>)
  ```
- Submission security gate and dual-runtime audit policy reference: [`docs/submission-security-gate.md`](docs/submission-security-gate.md).
- Auto-format files with Prettier:
  ```bash
  npm run format
  ```
- Production Next.js build:
  ```bash
  npm run build
  ```

## Commit Attribution and Git Hooks

- Do not use AI coding agent identities (`aider`, `amp`, `claude`, `cline`, `codex`, `copilot`, `cursor`, `deepseek`, `devin`, `gemini`, `glm`, `kiro`, `mistral`, `openhands`, `sisyphus`, `vibe`, `windsurf`) or AI vendor email domains (`aider.chat`, `all-hands.dev`, `ampcode.com`, `anthropic.com`, `cline.bot`, `codeium.com`, `cognition.ai`, `cursor.com`, `deepseek.com`, `mistral.ai`, `openai.com`, `zhipuai.cn`) in Git author/committer identities or `Co-authored-by` trailers.
- Human identities, human `Co-authored-by` trailers, and accepted workspace bots (`google-labs-stitch[bot]`, `github-actions[bot]`, `turboism-plugin-directory[bot]`, `turboism[bot]`, and `turboism-agent`) remain permitted.
- `npm install` automatically configures `core.hooksPath` to `.githooks` via the `prepare` script in local Git checkouts. The versioned `.githooks/pre-commit` hook runs Prettier and ESLint checks, `.githooks/commit-msg` enforces this attribution policy at commit time, and `.githooks/pre-push` scans all outgoing commits before push. To activate them manually, run:
  ```bash
  git config core.hooksPath .githooks
  ```
- Note: setting `core.hooksPath` overrides `.git/hooks/`.
