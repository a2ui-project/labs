# Embedded web apps for A2UI

This workspace contains the libraries for running agent-generated web applications inside an A2UI surface through a double-iframe sandbox and a JSON-RPC 2.0 `postMessage` bridge.

## Packages

1. [`@a2ui-labs/sandbox`](packages/sandbox/README.md): double-iframe sandbox proxy, proxy pages (`sandbox.html`, `sandbox-url.html`), and host-side frame helpers. This is a temporary copy tracked by [a2ui-project/a2ui#4478](https://github.com/a2ui-project/a2ui/issues/4478) until a published `@a2ui/sandbox` package is available on npm.
2. [`@a2ui-labs/app-bridge`](packages/app-bridge/README.md): framework-agnostic host (`@a2ui-labs/app-bridge` and `@a2ui-labs/app-bridge/host`) and inner-frame client (`@a2ui-labs/app-bridge/client`) implementations of the [embedded web app bridge protocol](docs/bridge_protocol.md).
3. [`@a2ui-labs/embedded-web-app`](packages/embedded-web-app/README.md): runtime-agnostic Lit host element (`<a2ui-embedded-web-app>`), app document builder, runtime loader/inliner, and `createEmbeddedWebAppCatalog` factory.

Additional packages in this suite (`react-app-runtime`, `react-app-agent`, and `demo`) are planned on top of these packages (tracked by [a2ui-project/a2ui#4477](https://github.com/a2ui-project/a2ui/issues/4477)).

## Development

Run all commands from `packages/embedded-web-apps/`:

```bash
yarn install --immutable
yarn build
yarn test
yarn lint
yarn format:check
```
