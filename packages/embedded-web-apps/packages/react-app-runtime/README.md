# @a2ui-labs/react-app-runtime

React 19 guest runtime for A2UI `EmbeddedWebApp` frames: React 19, the `a2ui` module the app imports (backed by `@a2ui-labs/app-bridge/client`), Sucrase to transpile the app's TSX in the browser, `VegaChart` (`vega-embed`, loaded on first use), the theme sent by the host, and the `a2ui-lite.css` styles of the primitives. The protocol it speaks is in [`docs/bridge_protocol.md`](../../docs/bridge_protocol.md).

## The `a2ui` module

[`src/a2ui.d.ts`](src/a2ui.d.ts) is the API the model writes against, and it goes into the agent prompt as is: `useData`, `getData`, `setData`, `subscribe`, `callFunction`, `useFunction`, `dispatchAction`, `theme`, `useTheme`, `VegaChart`, and the primitives `Card`, `Button`, `Text`, `Slider`, and `Stack`. `src/runtime/a2ui_module.test.tsx` checks that the implementation matches it.

## Build output

`yarn build` writes `dist/node/`, `dist/runtime/source_scan.*`, and `dist/v1/`:

1. One content-hashed ES module per import map entry: `react`, `react/jsx-runtime`, `react-dom`, `react-dom/client`, `a2ui`, and `a2ui-runtime` (the entry whose `start()` runs the app). They come from one esbuild build with code splitting, so the app, the `a2ui` module, and the runtime share one React and one `@a2ui-labs/app-bridge/client` instance.
2. Shared chunks under `chunks/`, including `@a2ui-labs/app-bridge/client`, Sucrase (loaded only when the app has no `compiled` code), and `vega-embed` (loaded on the first chart).
3. `a2ui-lite-<hash>.css`.
4. `manifest.json`: the import map, the entry, the stylesheet, the modules to preload, and the chunk list. The host reads it to build the app document.

The hashed files can be cached forever. `manifest.json` is revalidated.

## Package exports

- `@a2ui-labs/react-app-runtime`: Node helpers (`REACT_APP_RUNTIME_DIR`, `createReactAppRuntimeHandler`, `readRuntimeManifest`, `isHashedFileName`, `runtimeHeaders`).
- `@a2ui-labs/react-app-runtime/a2ui.d.ts`: ambient module declaration for the `a2ui` module.
- `@a2ui-labs/react-app-runtime/manifest.json`: built runtime manifest (`dist/v1/manifest.json`).
- `@a2ui-labs/react-app-runtime/catalog.json`: `EmbeddedWebApp` catalog schema (`catalog/v1/catalog.json`).
- `@a2ui-labs/react-app-runtime/catalog/examples/*`: example surfaces (`lap_timer.json`, `loan_explorer.json`).
- `@a2ui-labs/react-app-runtime/reserved_words.json`: reserved identifiers excluded from `a2ui:bindings`.
- `@a2ui-labs/react-app-runtime/source-scan`: static data-path scanner (`findDataPaths`).

## Scripts

`build`, `test` (type check and vitest in jsdom/node), `lint`, `lint:fix`, `format`, `format:check`.
