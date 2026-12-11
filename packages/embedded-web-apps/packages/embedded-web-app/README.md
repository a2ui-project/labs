# `@a2ui-labs/embedded-web-app`

Runtime-agnostic Lit web component, app document builder, runtime loader, and catalog factory for running embedded web applications inside an A2UI surface.

This package builds on `@a2ui/sandbox` and [`@a2ui-labs/app-bridge`](../app-bridge/README.md) and has no UI framework runtime dependency of its own. Most hosts register the ready-to-use `embeddedWebAppCatalog` (with built-in catalog ID `EMBEDDED_WEB_APP_CATALOG_ID` and component `EmbeddedWebApp`). Hosts that need custom catalog options can call `createEmbeddedWebAppCatalog` while reusing the same host element and bridge.

## Usage

### Default catalog

Register `embeddedWebAppCatalog` directly with a `MessageProcessor`. By default it loads the runtime from `/a2ui-sandbox/embedded-web-app/v1/` and the sandbox proxy from `/a2ui-sandbox/`:

```ts
import {configureEmbeddedWebApp, embeddedWebAppCatalog} from '@a2ui-labs/embedded-web-app';
import {MessageProcessor, basicCatalog} from '@a2ui/web_core/v1_0';

// Optional: customize runtime/sandbox URLs, inlining, theme variables, or fonts.
// By default, relative runtimeBaseUrl assets are inlined as data: URLs so opaque-origin frames
// work without CORS headers or cookies; set inlineDataUrls: false only when runtime assets are
// served publicly with `Access-Control-Allow-Origin: *`.
configureEmbeddedWebApp({
  themeVariables: ['--brand-accent'],
});

const processor = new MessageProcessor([basicCatalog, embeddedWebAppCatalog]);
```

### Customizing a runtime catalog

`catalogId` defaults to `EMBEDDED_WEB_APP_CATALOG_ID` and can be overridden when hosting multiple independent runtimes. Note that `runtimeBaseUrl` here is a fallback: setting `runtimeBaseUrl` or `manifest` globally in `configureEmbeddedWebApp` overrides all catalogs, so leave those global fields unset when hosting multiple runtimes.

```ts
import {createEmbeddedWebAppCatalog} from '@a2ui-labs/embedded-web-app';

export const customAppCatalog = createEmbeddedWebAppCatalog({
  catalogId: 'https://example.com/custom_app/v1/catalog.json',
  componentName: 'CustomApp',
  runtimeBaseUrl: '/a2ui-sandbox/custom-app/v1/',
  sourceDescription: 'Single-file source module that default-exports the app entry point.',
});
```

## Exports

1. Document builder: `APP_CONFIG_ELEMENT_ID`, `buildAppDocument`, `jsonForScript`, `AppDocumentContent`.
2. Runtime configuration and loading: `DEFAULT_RUNTIME_BASE_URL`, `configureEmbeddedWebApp`, `getEmbeddedWebAppConfig`, `resetEmbeddedWebAppConfig`, `resolveRuntimeBaseUrl`, `loadRuntime`, `inlineRuntimeAsDataUrls`, `EmbeddedWebAppConfig`, `EmbeddedWebAppRuntimeManifest`, `InlineRuntimeOptions`, `LoadedRuntime`, `LoadRuntimeOptions`, `ResolveRuntimeBaseUrlOptions`.
3. Host web component: `A2uiEmbeddedWebApp`, `EmbeddedWebAppElement`, `EmbeddedWebAppApi`, `createEmbeddedWebAppComponent`, `EMBEDDED_WEB_APP_INNER_SANDBOX`, `DEFAULT_EMBEDDED_WEB_APP_HEIGHT`, `DEFAULT_EMBEDDED_WEB_APP_TITLE`, `EMBEDDED_WEB_APP_BRIDGE_EVENT`, `EMBEDDED_WEB_APP_ERROR_EVENT`, `EMBEDDED_WEB_APP_RENDERED_EVENT`, `EmbeddedWebAppComponentOptions`, `EmbeddedWebAppProps`, `EmbeddedWebAppRenderedDetail`.
4. Catalogs: `EMBEDDED_WEB_APP_CATALOG_ID`, `createEmbeddedWebAppCatalog`, `embeddedWebAppCatalog`, `EmbeddedWebAppCatalogOptions`.

## Testing

Run from `packages/embedded-web-apps/`:

```bash
yarn build
yarn workspace @a2ui-labs/embedded-web-app run test
yarn workspace @a2ui-labs/embedded-web-app run lint
```
