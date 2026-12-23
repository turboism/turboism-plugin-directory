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
- Brand tests, unit tests, directory validation, lint, and typecheck (`release:check` includes `test:brand`):
  ```bash
  npm run test:brand
  npm run release:check
  ```
- Production Next.js build:
  ```bash
  npm run build
  ```

## Commit Attribution and Git Hooks

- Do not add AI coding agent `Co-authored-by` trailers (such as Claude, Copilot, Codex, Cursor, Devin, DeepSeek, Gemini, Aider, GLM, OpenHands, or Sisyphus) to commit messages.
- Human `Co-authored-by` trailers and accepted workspace bots (`google-labs-stitch[bot]`, `github-actions[bot]`, `turboism-plugin-directory[bot]`, `turboism[bot]`, and `turboism-agent`) remain permitted.
- `npm install` automatically configures `core.hooksPath` to `.githooks` via the `prepare` script in local Git checkouts. To activate the versioned `.githooks/commit-msg` hook manually, run:
  ```bash
  git config core.hooksPath .githooks
  ```
- Note: setting `core.hooksPath` overrides `.git/hooks/`.