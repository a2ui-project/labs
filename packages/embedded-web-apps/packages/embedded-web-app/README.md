# `@a2ui-labs/embedded-web-app`

Runtime-agnostic Lit web component, app document builder, runtime loader, and catalog factory for running embedded web applications inside an A2UI surface.

This package builds on [`@a2ui-labs/sandbox`](../sandbox/README.md) and [`@a2ui-labs/app-bridge`](../app-bridge/README.md) and has no UI framework runtime dependency of its own. Any framework or plain JavaScript runtime can bind its own catalog identifier, component name, runtime directory URL, and `source` schema description through `createEmbeddedWebAppCatalog` while reusing the same host element and bridge.

## Usage

### Default catalog

Register `embeddedWebAppCatalog` with a `MessageProcessor` and configure where the host serves the runtime and sandbox proxy:

```ts
import {configureEmbeddedWebApp, embeddedWebAppCatalog} from '@a2ui-labs/embedded-web-app';
import {MessageProcessor, basicCatalog} from '@a2ui/web_core/v1_0';

configureEmbeddedWebApp({
  runtimeBaseUrl: '/a2ui-sandbox/my-runtime/v1/',
  sandbox: {baseUrl: '/a2ui-sandbox/'},
});

const processor = new MessageProcessor([basicCatalog, embeddedWebAppCatalog]);
```

### Binding a custom runtime catalog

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
yarn workspace @a2ui-labs/embedded-web-app run build
yarn workspace @a2ui-labs/embedded-web-app run test
yarn workspace @a2ui-labs/embedded-web-app run lint
```
