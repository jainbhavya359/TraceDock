# npm Publishing Checklist

All four TraceDock SDK packages are pre-configured for public scoped npm publishing:

- `@tracedock-dev/core` (zero deps)
- `@tracedock-dev/node` (depends on `@tracedock-dev/core`, Node `>= 22.0.0`)
- `@tracedock-dev/nextjs` (depends on `@tracedock-dev/core` & `@tracedock-dev/node`, optional peers `next >= 14`, `mongoose >= 7`, Node `>= 22.0.0`)
- `@tracedock-dev/browser` (standalone zero deps, `~2.7 KB` gzipped)

Each package already includes `"license": "MIT"`, `"repository"`, `"homepage"`, `"bugs"`, `"keywords"`, `"publishConfig": { "access": "public" }`, `"files": ["dist", "README.md"]`, and a per-package `README.md`.

## Before First Publish

1. **Confirm your npm scope:**
   - Ensure you own the `@tracedock` org on `https://www.npmjs.com` (or replace `@tracedock-dev/` across `packages/*/package.json` and imports with your own scope).
2. **Run full verification & inspect tarball contents:**
   ```powershell
   npm.cmd run check
   npm.cmd run pack:sdks
   ```
   Confirm:
   - Only `dist/*`, `package.json`, and `README.md` are included in each tarball (no tests or source files).
   - `@tracedock-dev/browser/dist/index.js` stays under `5 KB` gzipped (currently `2.74 KB`).
   - `packages/node/dist/index.{js,cjs}` contains no static `import`/`require` of `node:http` (only `proc.getBuiltinModule("node:http")`).

## Option A — Publish Locally (Bottom-Up Order)

```powershell
# Authenticate once
npm.cmd login

# Publish core -> node -> nextjs -> browser
npm.cmd run publish:sdks
```
*(In Git Bash / macOS / Linux, use `npm` instead of `npm.cmd`.)*

## Option B — Publish via GitHub Actions (Recommended)

[`.github/workflows/publish-sdks.yml`](../.github/workflows/publish-sdks.yml) runs `npm ci`, `npm run check`, and publishes all 4 packages bottom-up with SLSA `--provenance`.

1. Create an npm **Automation** token at `npmjs.com` → Access Tokens.
2. Add it as a GitHub repo secret named **`NPM_TOKEN`**.
3. Bump `"version"` in `packages/{core,node,nextjs,browser}/package.json` (plus the matching `"@tracedock-dev/core"` / `"@tracedock-dev/node"` dependency versions in `node` and `nextjs`).
4. Push a matching tag:
   ```bash
   git tag v0.1.0
   git push origin v0.1.0
   ```
   *(Or trigger the workflow manually from GitHub → Actions → **Publish TraceDock SDKs**.)*

## Local Pre-Publish Testing with `.tgz` Tarballs

When testing in another project (like `solicio-next`) via `vendor/*.tgz` before publishing:
```powershell
# From TraceDock root (PowerShell)
npm.cmd run build --workspaces --if-present
npm.cmd pack --workspace=@tracedock-dev/core --pack-destination "D:\path\to\app\vendor"
npm.cmd pack --workspace=@tracedock-dev/node --pack-destination "D:\path\to\app\vendor"
npm.cmd pack --workspace=@tracedock-dev/nextjs --pack-destination "D:\path\to\app\vendor"
npm.cmd pack --workspace=@tracedock-dev/browser --pack-destination "D:\path\to\app\vendor"
```
> **Important:** Overwriting a `.tgz` with the same version (`0.1.0`) leaves the old `sha512` integrity hash in the target app's `package-lock.json`, causing `npm install` to unpack stale cached files. Bump the version **or** update the `integrity` hashes in `package-lock.json`, delete `node_modules/@tracedock-dev`, reinstall, and clear `.next`.
