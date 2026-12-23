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

- Brand tests, unit tests, directory validation, lint, and typecheck (`release:check` includes `test:brand`):
  ```bash
  npm run test:brand
  npm run release:check
  ```
- Production Next.js build:
  ```bash
  npm run build
  ```

## Commit Attribution

- Do not add AI coding agent `Co-authored-by` trailers (such as Claude, Copilot, Cursor, Codex, Gemini, Aider, Devin, DeepSeek, GLM, OpenHands, or Sisyphus) to commit messages.
- Human `Co-authored-by` trailers and commits from accepted workspace bots (`google-labs-stitch[bot]`, `github-actions[bot]`, `turboism-plugin-directory[bot]`, `turboism[bot]`, and `turboism-agent`) are allowed.
- Install the local `commit-msg` hook via `pre-commit` to enforce this policy before commits are created:
  ```bash
  pre-commit install --hook-type commit-msg
  ```
- Run or test the hook directly:
  ```bash
  pre-commit run --hook-stage commit-msg --commit-msg-filename .git/COMMIT_EDITMSG
  node scripts/check-commit-msg.mjs .git/COMMIT_EDITMSG
  node scripts/check-commit-msg.mjs --strip .git/COMMIT_EDITMSG
  ```
  Set `TURBOISM_STRIP_COAUTHOR=1` to automatically strip matching AI co-author trailers in the `commit-msg` hook instead of rejecting the commit.
