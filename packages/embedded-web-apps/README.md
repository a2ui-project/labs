# Embedded web apps for A2UI

This workspace contains the libraries and browser demo for running agent-generated web applications inside an A2UI surface through a double-iframe sandbox and a JSON-RPC 2.0 `postMessage` bridge.

## Packages

1. [`@a2ui-labs/app-bridge`](packages/app-bridge/README.md): framework-agnostic host (`@a2ui-labs/app-bridge` and `@a2ui-labs/app-bridge/host`) and inner-frame client (`@a2ui-labs/app-bridge/client`) implementations of the [embedded web app bridge protocol](docs/bridge_protocol.md), built on published `@a2ui/sandbox` and `@a2ui/web_core`.
2. [`@a2ui-labs/embedded-web-app`](packages/embedded-web-app/README.md): runtime-agnostic Lit host element (`<a2ui-embedded-web-app>`), app document builder, runtime loader/inliner, default `embeddedWebAppCatalog` (`EMBEDDED_WEB_APP_CATALOG_ID`), and `createEmbeddedWebAppCatalog` factory.
3. [`@a2ui-labs/react-app-runtime`](packages/react-app-runtime/README.md): React 19, `a2ui` bridge module, in-browser TSX transpilation, primitives, and `VegaChart` built into content-hashed ES modules with an import map.
4. [`@a2ui-labs/react-app-agent`](packages/react-app-agent/README.md): agent-side React TSX catalog, static checks, typed bindings, system prompt fragment, and outbound `ReactAppTransformer` targeting `EmbeddedWebApp`.
5. [`@a2ui-labs/margin-demo`](demo/README.md): pure-browser BYOK + Recorded demo SPA integrating published `@a2ui/sandbox` with the embedded web app packages end to end.

## Development

```bash
cd packages/embedded-web-apps
yarn install
yarn build
yarn test
yarn lint
yarn format:check
```

To launch the Margin demo or run its Playwright end-to-end integration tests:

```bash
yarn workspace @a2ui-labs/margin-demo run dev
yarn workspace @a2ui-labs/margin-demo run test:e2e
```
