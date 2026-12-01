# `@a2ui-labs/sandbox`

Temporary package containing the A2UI double-iframe sandbox proxy and host-side frame helpers, including the inner-frame navigation-escape fix (`buildProxyFramePolicy` and `inner_frame_navigated`) and the 1px `FrameSizing` threshold fix.

> **Temporary copy**: This package is tracked by [a2ui-project/a2ui#4478](https://github.com/a2ui-project/a2ui/issues/4478) and will be replaced by the published `@a2ui/sandbox` (or `@a2ui/web_core/sandbox`) package once available on npm.

## Architecture

The outer frame loads the proxy page (`sandbox.html` for inline HTML or `sandbox-url.html` for external URLs) without a `sandbox` attribute so it can verify `document.referrer` and exchange `postMessage` frames by origin. The proxy creates an inner `<iframe>` whose `sandbox` flags omit `allow-same-origin` (running untrusted content in an opaque origin) and relays messages between the host and that inner frame.

Before loading inline HTML, the proxy injects a strict CSP `<meta>` tag into the inner document and adds a `frame-src` policy to its own page so the inner frame cannot navigate away to escape the injected CSP. Any second `load` event on the inner frame or `frame-src` policy violation causes the proxy to drop the frame, stop relaying in both directions, and report `inner_frame_navigated` to the host.

By default, the proxy is served from `/a2ui-sandbox/` on the host's origin. Production hosts should serve `dist/sandbox/` from a dedicated origin, configure `configureSandbox({baseUrl})`, and list the host origin in the proxy page's `a2ui-sandbox-host-origins` meta tag.

## Exports

1. `@a2ui-labs/sandbox`: framework-agnostic proxy helpers, handshake utilities, payload validation, data model sync, sizing, and `ComponentContextFrameHost`.
2. `@a2ui-labs/sandbox/lit`: `SandboxedFrameElement`, `SANDBOX_ERROR_EVENT`, `frameHeightFromProp`, and `frameTitleFromProps` (requires optional peer dependency `lit`).
3. `@a2ui-labs/sandbox/testing`: `FakeFrameHost` for unit tests.
4. `@a2ui-labs/sandbox/sandbox/*`: built proxy assets (`dist/sandbox/sandbox.html`, `dist/sandbox/sandbox-url.html`, `dist/sandbox/sandbox.js`).

## Testing

Unit tests run in Vitest (`jsdom` environment) via `yarn test`. Full browser CSP `frame-src` enforcement tests run in browser end-to-end suites and upstream in `a2ui-project/a2ui` (tracked by [a2ui-project/a2ui#4478](https://github.com/a2ui-project/a2ui/issues/4478)).
