# W5CDN RadioPlanner — Agent Guidelines

## Git Branch & Pull Request Workflow

- Never commit directly to `main`.
- For every change, create a temporary topic branch from `main` (e.g., `fix/<slug>`, `feat/<slug>`, `docs/<slug>`).
- Use [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`, `security:`) so Husky `commit-msg` hooks and changelog generation succeed.
- Use the **GitHub CLI (`gh`)** for all GitHub operations (creating, updating, labeling, checking, and merging PRs and releases).
- Push the temporary branch to `origin` and open a Pull Request targeting `main` via `gh pr create` with a detailed Markdown PR summary following `.github/PULL_REQUEST_TEMPLATE.md`.
- Wait for all required CI checks (`Required PR Merge Gate`, `CodeQL`, and `Contributor License Agreement Check`) to pass before merging.
- After merging the PR into `main`, delete the temporary branch (remotely and locally) and fast-forward local `main`.

## Local Verification Notes

- Run `npm run typecheck` and `npm test` (or `npm run test:cov`) before pushing.
- When running `npm run smoke` from a shell that inherits `ELECTRON_RUN_AS_NODE=1`, unset `ELECTRON_RUN_AS_NODE` first (e.g., `Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue; npm run smoke` in PowerShell) so Electron boots normally.
