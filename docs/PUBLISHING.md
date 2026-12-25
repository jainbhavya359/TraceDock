# npm Publishing Checklist (Optional)

TraceDock packages are already structured for publishing as scoped npm packages (`@tracedock/core`, `@tracedock/node`, `@tracedock/nextjs`, `@tracedock/browser`).

## Before First Publish

1. **Verify npm scope availability:**
   - Check `https://www.npmjs.com/org/tracedock` (or create your own scope/org and update package names in `packages/*/package.json` + cross-references).
2. **Audit `package.json` metadata** in each package:
   - Add `"license": "MIT"` (or your chosen license), `"repository"`, `"homepage"`, and `"bugs"`.
   - Confirm `"files": ["dist", "README.md"]` so tests/source scratch files aren't packed.
   - Add `"peerDependencies"` (optional) for `next` and `mongoose` in `@tracedock/nextjs`.
3. **Verify clean build, types, lint, tests, and browser size budget:**
   ```powershell
   npm.cmd run check
   npm.cmd pack --dry-run --workspace=@tracedock/core
   npm.cmd pack --dry-run --workspace=@tracedock/node
   npm.cmd pack --dry-run --workspace=@tracedock/nextjs
   npm.cmd pack --dry-run --workspace=@tracedock/browser
   ```
   Confirm `@tracedock/browser/dist/index.js` remains `< 5 KB` gzipped (currently **`2.5 KB`**).
4. **Add per-package `README.md`** summarizing install + minimal usage snippet.

## Publishing Order (Dependency Bottom-Up)

1. `@tracedock/core` (zero deps)
2. `@tracedock/node` (depends on `core`)
3. `@tracedock/nextjs` (depends on `core`, `node`)
4. `@tracedock/browser` (standalone zero deps)

```powershell
# Authenticate once
npm.cmd login

# Publish public scoped packages
npm.cmd publish --access public --workspace=@tracedock/core
npm.cmd publish --access public --workspace=@tracedock/node
npm.cmd publish --access public --workspace=@tracedock/nextjs
npm.cmd publish --access public --workspace=@tracedock/browser
```

> Tip: In CI (GitHub Actions), add `--provenance` with `id-token: write` permissions to attach signed SLSA build provenance to every npm release.
