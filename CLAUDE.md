# Working on Crimson Editor

- With every update, tell Caden which features are available and the overall progress percentage, and update PROGRESS.md (section table, overall percentage, and a release log entry).
- Releases work like Crimson Vault: bump "version" in package.json and push to main; the workflow builds and publishes to GitHub Releases and installed copies auto update.
- Run `npm run typecheck` and `npm test` before pushing; `npm run e2e` drives the real app under xvfb.
- Writing for Caden: concise and direct, no dashes.
