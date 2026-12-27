# CI trigger policy

Each pull request runs one required trajectory test. A push to `main` builds
and deploys the app. If the build fails, fix it and push again.

| Workflow | Runs on | Does |
|---|---|---|
| `ci.yml` (job `build-test`) | every pull request and manual dispatch | Node 24 runs `node --test tests/trajectory.test.mjs` to decode the oscillation gallery trajectory without installing dependencies. |
| `deploy-cloudflare.yml` | push to `main`; manual dispatch | Builds, runs `wrangler deploy`, waits for `https://lupi.live/health` to report the commit, then checks that `/` and its `/assets/index-*.js` load. |
| `apple.yml` | manual dispatch | `swift test` in the Swift packages, then parse and type-check the app sources. |
| `mobile.yml` | manual dispatch | The frozen Expo app's TestFlight source check. |
| `chatgpt-widget.yml` | manual dispatch | `pnpm chatgpt:test`, `pnpm chatgpt:build`, the widget's inspection check in a sandboxed MCP host, `pnpm chatgpt:package --check`. |
| `deploy-render-backend.yml` | push to `main` touching `apps/render-backend/**`; otherwise manual dispatch | Rebuilds and deploys the Cloud Run render backend. |

Run additional checks locally as useful, including `pnpm build`, `pnpm test`,
`pnpm lint`, `pnpm test:ui` (release smoke) and `pnpm verify:viewer-smoke`.
Dependabot alerts in the repository's GitHub settings replace the old
dependency-audit gate.
