# `@a2ui-labs/app-bridge`

Framework-agnostic host and client implementations of the [embedded web app bridge protocol](../../docs/bridge_protocol.md).

## Entry points

1. `@a2ui-labs/app-bridge` and `@a2ui-labs/app-bridge/host`: host-side `AppBridge`, `AppFrameHost`, allowlist checks, theme token extraction, and rate-limited `AgentErrorReporter`. Depends on `@a2ui-labs/sandbox` and `@a2ui/web_core`, with no UI framework dependency.
2. `@a2ui-labs/app-bridge/client`: inner-frame `BridgeClient`, optimistic `DataStore`, `a2ui:bindings` linker, theme application, font face loader, content height observer, and diagnostics helpers. Ships with zero runtime dependencies so any browser runtime (React, Vue, Svelte, Lit, or plain JavaScript) can bundle it directly.

## Handshake

The protocol handshake uses the `app/initialize` JSON-RPC 2.0 method (`APP_INITIALIZE_METHOD`) with `protocolVersion: '1'` (`BRIDGE_PROTOCOL_VERSION`). See [the protocol specification](../../docs/bridge_protocol.md) for all methods, allowlist rules, limits, and error codes.
