# `@a2ui-labs/react-app-agent`

Agent-side SDK for the A2UI `ReactApp` component. All bundled assets (`catalog.json`, worked examples, and `a2ui.d.ts`) are imported as static modules, so this package itself has zero filesystem or Node.js built-in dependencies.

## Browser bundling

`reactAppCatalog`, `reactAppExamples`, `reactAppSourceFacts`, `checkReactApp`, `reactAppBindings`, and `ReactAppTransformer` rely only on `@a2ui/web_core` and `@a2ui-labs/app-bridge` and bundle directly for browsers.

`reactAppPrompt` additionally imports `ExpressDecompiler` from `@a2ui/agent` (`^0.2.1`). While `ExpressDecompiler` never touches the filesystem, `@a2ui/agent@0.2.1`'s root barrel also exports Node-only utilities (`FileSystemCatalogProvider`, `Skill`) that reference `fs` and `path`. When bundling `reactAppPrompt` for a browser (for example with Vite or esbuild), configure your bundler to externalize or stub `fs` and `path`.

## Features

- **Catalog & examples**: `REACT_APP_CATALOG_ID`, `reactAppCatalog()`, and `reactAppExamples()` bundled as in-memory assets.
- **Static analysis & checks**: `reactAppSourceFacts()` and `checkReactApp()` inspect TSX sources for imports, default exports, blocked browser APIs, misplaced React hooks, unknown functions, and allowlist coverage without requiring a TypeScript toolchain.
- **Typed bindings**: `reactAppBindings()` generates `declare module 'a2ui:bindings'` TypeScript declarations from catalog and agent function schemas.
- **Prompt fragment**: `reactAppPrompt()` builds the Markdown prompt rules, bundled `a2ui.d.ts` typings, callable function reference, optional `a2ui:bindings` declarations, and a worked A2UI Express example.
- **Outbound transformer**: `ReactAppTransformer` adds the ReactApp catalog, strips model-supplied `compiled` payloads, fills in missing literal allowlists (`dataPaths`, `functions`, `actions`), runs structural checks, and optionally invokes a pluggable compiler.

## Development

From `packages/embedded-web-apps/`:

```bash
yarn workspace @a2ui-labs/react-app-agent run build
yarn workspace @a2ui-labs/react-app-agent run test
yarn workspace @a2ui-labs/react-app-agent run lint
yarn workspace @a2ui-labs/react-app-agent run format:check
```
