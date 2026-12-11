# Embedded web app bridge protocol

Status: draft, version 1 (labs prototype).

This document is normative for the messages an embedded web app frame and its host exchange. The key words MUST, MUST NOT, SHOULD and MAY are used as in RFC 2119.

## 1. Parties and transport

1. The **host** is the A2UI component in the page that renders the embedded web app, backed by `@a2ui-labs/app-bridge` (host side). It owns a `ComponentContext`, so it can read and write the surface data model, invoke catalog functions (including agent functions) and dispatch actions.
2. The **app** is the embedded web application running in the inner frame of the double-iframe sandbox, on top of a framework runtime built on `@a2ui-labs/app-bridge/client`. App code never posts messages itself; the runtime's `a2ui` module does it for the app.
3. The **proxy** is the shared sandbox proxy page between them (`@a2ui/sandbox`). It loads the app document into an inner `<iframe sandbox="allow-scripts">` (no `allow-same-origin`, so the app has an opaque origin), then relays every other message unchanged in both directions. The proxy checks origins: it accepts host messages only from the embedding origin, and app messages only from its inner frame.
4. Every bridge message is a JSON-RPC 2.0 object sent with `postMessage`. The host posts to the proxy window with the proxy origin as the target. The app posts to `window.parent` with target `*`, since its own origin is opaque. The host MUST accept a message only when `event.source` is the proxy window and `event.origin` is the proxy origin. The app MUST accept a message only when `event.source` is `window.parent`.
5. Messages with a `jsonrpc` value other than `"2.0"`, or a `method` outside this document, MUST be ignored by the receiver, apart from requests with an unknown method (which get a `-32601` error) and `a2ui_sandbox_proxy_ready` on the host, which resets the active bridge session and records the host ready timestamp (section 2, section 11). Other proxy handshake messages (`ui/notifications/sandbox-proxy-ready`, `sandbox-init`) are ignored by the bridge.

## 2. Lifecycle

```mermaid
sequenceDiagram
  participant H as Host (AppBridge)
  participant P as Proxy frame
  participant A as App frame (runtime)
  H->>P: load sandbox.html
  P-->>H: sandbox-proxy-ready
  H->>P: sandbox-resource-ready {html, sandbox, csp}
  P->>A: srcdoc = app document
  A->>H: app/initialize (request)
  H-->>A: result {theme, containerSize, dataSnapshot}
  A->>A: compile/load source, render app
  A-)H: ui/rendered
  A->>H: data/set, function/call, action/dispatch ...
  H-)A: data/changed, theme/changed
```

1. The host builds the **app document**, a complete HTML document containing:
   1. an import map that maps the runtime's modules (section 9) to content-hashed files,
   2. the runtime stylesheet,
   3. a `<script type="application/json">` element holding the app payload (such as `source`, optional pre-compiled code, and `title`), with every `<` escaped as `\u003c`,
   4. an inline module script that imports the runtime entry and starts it.
2. The host sends the document as the `html` of the sandbox resource, with `sandbox: "allow-scripts"` and `csp.resourceDomains` set to the origin that serves the runtime. The proxy adds a CSP meta tag whose `script-src`, `style-src` and `font-src` allow that origin; `connect-src` and `frame-src` stay `'none'`.
3. A change to the app document causes the frame to reload and starts a new bridge session. Allowlist and layout property changes (`dataPaths`, `functions`, `actions`, `height`) apply to the running session. Pre-compiled output carries the same trust as raw source: both run inside the double-iframe sandbox under the same CSP and bridge allowlists, which form the security boundary.
4. Once loaded, the runtime MUST send `app/initialize` before any other request. The host MUST answer every other request that arrives before `app/initialize` with error `-32002`.
5. After the initialize response, the runtime starts loading the theme's `fontFaces`, compiles or imports the app module, waits for fonts (up to 2 seconds), mounts the app, and sends `ui/rendered` after the first commit has painted.
6. A session ends when the frame reloads or the host disconnects the bridge. The host MUST drop its subscriptions, and MUST NOT answer requests from a previous session.

## 3. Methods

All `params` and `result` values are JSON objects. Receivers MUST ignore unknown fields in `params` and `result` objects so additive fields stay backwards-compatible. Paths are JSON pointers: an absolute path (`/loan/rate`) addresses the surface data model, and a relative path (`rate`) resolves against the component's data context, as A2UI `@path` bindings do.

### 3.1. `app/initialize` (app to host, request)

Params:

| Field             | Type     | Meaning                                                                                                                               |
| ----------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `protocolVersion` | `"1"`    | Bridge protocol version the runtime speaks.                                                                                           |
| `runtimeVersion?` | string   | Optional version of the runtime package.                                                                                              |
| `paths?`          | string[] | Optional paths (default `[]`) the app will read during its first render. Runtimes can collect these statically before initialization. |

Result:

| Field             | Type                                 | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `protocolVersion` | `"1"`                                | Bridge protocol version the host speaks.                                                                                                                                                                                                                                                                                                                                                                                             |
| `theme`           | `{colorScheme, cssVars, fontFaces?}` | `colorScheme` is `"light"` or `"dark"`; `cssVars` maps each `--a2ui-*` custom property name to its computed value on the host element. `fontFaces` lists the faces of the theme fonts as `{family, src, weight?, style?}`, where `src` is a CSS `src` value such as `url(data:font/woff2;base64,...) format("woff2")`; the frame cannot see the page's `@font-face` rules, so without them a theme font falls back to a system font. |
| `containerSize`   | `{width, height}`                    | Size of the frame in CSS pixels.                                                                                                                                                                                                                                                                                                                                                                                                     |
| `dataSnapshot`    | `{[path]: value}`                    | Current value of every requested path the allowlist permits. A path with no value is omitted.                                                                                                                                                                                                                                                                                                                                        |
| `deniedPaths`     | string[]                             | Requested paths the host refused (outside `dataPaths` or containing a forbidden segment from section 8).                                                                                                                                                                                                                                                                                                                             |

The host MUST subscribe to every permitted requested path as if the app had sent `data/subscribe`, so changes made between the snapshot and the app's first render reach the app. The runtime MUST seed its store with `dataSnapshot` before the first render, so initial reads return real values on the first paint.

If the protocol versions differ, the host MUST answer with error `-32602`, and the runtime MUST display an error state.

### 3.2. `data/get` (app to host, request)

Params `{path}`. Result `{value}`; `value` is absent when the path holds nothing.

### 3.3. `data/set` (app to host, request)

Params `{path, value, seq?}`. `seq` is an optional non-negative integer echoed in the result (defaulting to `0` when omitted); runtimes typically increment it with every write across all paths to correlate acknowledgements. Result `{seq, value}`, where `value` is the value at `path` after the write (`value` is absent when the path holds nothing, such as after writing `null` on an A2UI v1.0 surface).

1. The host MUST apply writes in the order it receives them. `postMessage` preserves order, so this is the order the app sent them.
2. A write whose value equals the current value (by JSON structural equality) MUST succeed without touching the data model.
3. The host MUST NOT send a `data/changed` for the exact `path` written by `data/set` (echo suppression). Other subscribed paths whose value changes as a result (such as a subscribed parent or child path), and other subscribers of the path (native components, other embedded web apps), are notified as usual.
4. `value` MUST be present (omitting `value` returns `-32602`). `value` MAY be `null`; on A2UI v1.0 surfaces, writing `null` clears the entry in `DataModel`.

### 3.4. `data/subscribe` and `data/unsubscribe` (app to host, request)

Params `{path}`. `data/subscribe` results in `{value}`, the current value (absent when none), and from then on the host sends `data/changed` for the path. Subscribing to a path the session already subscribes to MUST NOT create a second host subscription. `data/unsubscribe` results in `{}` and stops the notifications.

### 3.5. `data/changed` (host to app, notification)

Params `{path, value}`; `value` is absent when the path no longer holds anything. Sent for each subscribed path whose value changes other than an exact-path echo of the app's own `data/set` (subscribed parent or child paths are still notified), at most once per data model notification. The host compares by JSON structural equality and MUST NOT send a value equal to the last one it sent for that path.

### 3.6. `function/call` (app to host, request)

Params `{name, args?}`; `args` is an optional object of named arguments (default `{}`). Result `{value}`.

1. The host invokes the function with the invoker of the first catalog that declares `name`: the component's own catalog, then the surface's default catalog, then every catalog available to the surface. A name no catalog declares goes to the default catalog's invoker (or the component catalog's, on a surface without a default). This differs from `ComponentContextFrameHost` in `@a2ui/sandbox`, which only checks the component's catalog and the default, and so fails on surfaces without a default catalog. On a v1.0 surface whose message processor has an outbound listener, a function the renderer does not implement locally (undeclared, or declared schema-only) is routed to the agent with a `callAgentFunction` RPC.
2. The host MUST await a promise result. A signal result is read once.
3. A function that throws, rejects or is refused (for example `allowedCallers: agentOnly`, invalid arguments) results in error `-32010` with the error message.
4. Runtimes SHOULD default to a 30-second timeout for this method (matching the default timeout of `callAgentFunction` in `@a2ui/web_core`), and callers MAY override it per call.

### 3.7. `action/dispatch` (app to host, request)

Params `{name, context?}`; `context` is an optional object (default `{}`). The host dispatches an A2UI `event` action of the component with that name and context, so action listeners see the embedded web app component as its source. Result `{}` once the dispatch resolves.

An action can tell the agent to book, buy or send something, so the host checks every request, in this order, before it dispatches:

1. `name` MUST be in the component's `actions` allowlist (section 4). Otherwise the host answers `-32017`.
2. The host page MUST have transient user activation (`navigator.userActivation.isActive`) when the request arrives. A click or key press in the app frame activates the host page too, since user activation propagates to ancestor frames across origins, and it stays active for a few seconds. A dispatch from an effect, a timer or a promise that resolves later than that has no activation, and gets `-32015`. A browser without the User Activation API has no activation either, so it refuses every action.
3. The host accepts at most 5 dispatches per second per frame, and answers `-32016` to the rest.

These checks apply only to the embedded app. Actions of native components do not go through the bridge, so they are unaffected.

### 3.8. `ui/rendered` (app to host, notification)

Params `{timings}`, where every timing is in milliseconds since the app document's time origin (`performance.timeOrigin` of the inner frame):

| Field          | Meaning                                                                  |
| -------------- | ------------------------------------------------------------------------ |
| `runtimeReady` | The runtime module started.                                              |
| `initialized`  | The initialize response arrived.                                         |
| `compiled`     | The source was compiled and imported (or pre-compiled code was loaded).  |
| `rendered`     | The first commit painted (measured after two animation frames).          |
| `transpileMs`  | Time spent compiling in the browser; `0` when pre-compiled code is used. |

The host records its own clock at the proxy's ready message and at `ui/rendered`, and reports the difference as the frame's time to first render.

### 3.9. `ui/resize` (app to host, notification)

Params `{height, width?}` in CSS pixels: the size the app's content needs. The host applies it within the limits of `FrameSizing` in `@a2ui/sandbox` (clamped and throttled). The runtime sends it when the document's scroll height changes, at most once per animation frame.

### 3.10. `ui/error` (app to host, notification)

Params `{phase, message, stack?, line?, column?, blockedUri?, directive?}`. `phase` is one of:

1. `compile`: in-browser compilation failed. `line` and `column` point into the app source.
2. `load`: importing the app module failed, or its entry export is missing or invalid.
3. `render`: a runtime error boundary caught an error while rendering.
4. `runtime`: an uncaught error or unhandled rejection in the app.
5. `bridge`: a bridge request failed (the runtime also rejects the caller's promise).
6. `csp`: the frame's content security policy blocked a request or a load, for example a `fetch` or a script from a CDN. `blockedUri` is what was blocked (a URL, `inline` or `eval`) and `directive` the directive that blocked it. The runtime reports each distinct violation once, and at most 5 per second.

The runtime SHOULD show an error card in the frame for `compile`, `load` and `render`. The host MUST log every accepted `ui/error` (within the rate limit of section 8) and SHOULD surface it to the page.

### 3.11. `ui/log` (app to host, notification)

Params `{level, args}`, with `level` one of `debug`, `info`, `warn`, `error` and `args` the logged values made JSON-safe. The runtime forwards `console` calls of the app. The host MAY log or display them.

### 3.12. `theme/changed` (host to app, notification)

Params `{colorScheme, cssVars, fontFaces?}`, same shape as `theme` in section 3.1. The host sends it when the page's color scheme changes, or when the page calls the host element's theme refresh method. The runtime sets the variables on `:root`, so CSS that uses `var(--a2ui-*)` updates without a re-render, notifies theme subscribers, and loads any new font faces.

## 4. Allowlists

1. `dataPaths` (component property): empty entries and entries made solely of two or more slashes (`"//"`, `"///"`, …) allow nothing. `"/"` allows any absolute path starting with `"/"`. Any other entry ending in `"/"` allows paths starting with that entry (`"/loan/"` allows `"/loan/rate"`, not `"/loan"`). Otherwise a path is allowed if it equals the entry or starts with the entry followed by `"/"` (`"/loan"` allows `"/loan"` and `"/loan/rate"`, not `"/loans"` or `"/"`). Relative paths are checked as written, before resolution.
2. `functions` (component property): a function is allowed if its name is in the list.
3. `actions` (component property): an action is allowed if its name is in the list.
4. An absent list allows nothing, the same as an empty one.
5. A refused path results in error `-32011`, a refused function in error `-32012` and a refused action in error `-32017`. The host reads the allowlists on every request (except `data/unsubscribe`, which only validates path syntax and forbidden segments so revoked paths can still unsubscribe), so a property update applies at once.
6. `AppBridge` reports every refusal, including the payload, gesture and rate limit refusals of sections 3.7 and 8, to the page as a `denied` bridge event with the reason, the method, the refused path or name and the error code.

## 5. Ordering and consistency

1. Requests are independent; the host MAY answer them out of order (a slow agent function does not hold back a `data/set`).
2. `DataStore` posts `data/set` and updates its cache synchronously before awaiting the reply (optimistic write), so subscribers update at once while re-entrant writes from listeners stay in `seq` order on the wire.
3. While a path has writes in flight, `DataStore` MUST ignore `data/changed` for it. When the last in-flight write for a path is acknowledged, the store sets the path to the `value` of that response. Since the host applies writes in arrival order, this value is the data model's state after the app's last write, including any change the host made in between.
4. If the last in-flight write for a path fails, the store re-reads the path with `data/get` (the data model may hold an earlier write or a host change) and reports `ui/error` with phase `bridge`.
5. A `data/get` or `data/subscribe` answer for a path that the app wrote after sending the request is dropped, so a slow read never undoes a newer write.

## 6. Timeouts

1. `BridgeClient` MUST fail a request whose response does not arrive in time with error `-32013` and forget its id: a late response is ignored.
2. Default timeouts: `BridgeClient` defaults to 10 seconds (`DEFAULT_REQUEST_TIMEOUT_MS`) for `app/initialize`, `data/*`, and `action/dispatch`, and 30 seconds (`DEFAULT_FUNCTION_CALL_TIMEOUT_MS`) for `function/call`. Callers MAY override `timeoutMs` per call.
3. The host has no timeouts of its own. `callAgentFunction` has its own timeout in `@a2ui/web_core`'s `MessageProcessor` (30 seconds by default), and a timeout there arrives as a `-32010` error.

## 7. Errors

Errors use the JSON-RPC `error` member: `{code, message, data?}`.

| Code     | Name                 | When                                                                                                               |
| -------- | -------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `-32600` | Invalid request      | The message is not a valid JSON-RPC request.                                                                       |
| `-32601` | Method not found     | Unknown method.                                                                                                    |
| `-32602` | Invalid params       | Missing or mistyped params, or a protocol version mismatch.                                                        |
| `-32603` | Internal error       | Unexpected host failure.                                                                                           |
| `-32001` | Payload rejected     | The message breaks the limits of section 8.                                                                        |
| `-32002` | Not initialized      | A request other than `app/initialize` arrived first.                                                               |
| `-32010` | Function failed      | The function threw, rejected or was refused by the invoker. `data.name` is the function name.                      |
| `-32011` | Path not allowed     | The path is outside `dataPaths`. `data.path` is the path.                                                          |
| `-32012` | Function not allowed | The function is outside `functions`. `data.name` is the function name.                                             |
| `-32013` | Timeout              | Client-side only: no response in time.                                                                             |
| `-32014` | Action failed        | The action dispatch rejected.                                                                                      |
| `-32015` | Action needs gesture | `action/dispatch` arrived without user activation in the host (section 3.7). `data.name`.                          |
| `-32016` | Too many requests    | `action/dispatch` rate limit (section 3.7) or `function/call` concurrency limit (section 8) exceeded. `data.name`. |
| `-32017` | Action not allowed   | The action is outside `actions`. `data.name` is the action name.                                                   |

`BridgeClient` turns an error response into a rejected promise with a `BridgeError` whose `message` is the error message and whose `code` property is the code.

### 7.1. Reporting app errors to the agent

The agent wrote the app, so it needs to learn when the app fails. For a `ui/error` with phase `compile`, `load`, `render`, `runtime` or `csp`, `AgentErrorReporter` builds an A2UI v1.0 renderer-to-agent `error` payload matching the generic branch of `specification/v1_0/json/renderer_to_agent.json`:

```json
{
  "version": "1.0",
  "error": {
    "code": "APP_ERROR",
    "message": "The embedded web app chart failed in phase render at line 12: Cannot read properties of undefined (reading 'map')",
    "surfaceId": "plan",
    "componentId": "chart",
    "phase": "render",
    "line": 12,
    "column": 5
  }
}
```

1. The host reports only the first such error of each app document: a crashed app tends to fail the same way again, and new app source makes a new document. `bridge` errors are never reported, because the app already got the error response.
2. The host reports at most 3 errors per minute per component, so a page that reloads apps quickly cannot flood the agent.
3. `message` holds at most 1000 characters. `line` and `column` are present when the runtime knows them.
4. The host passes the error body to `SurfaceModel.dispatchError`, the same error channel `@a2ui/web_core` uses for its own renderer errors, so it reaches `MessageProcessor.model.onError` and `SurfaceModel.onError`.

## 8. Limits

1. The host MUST check every message from the app with `validateMessagePayload` from `@a2ui/sandbox` (at most 64 KB serialized, at most 10 levels of nesting, and no `__proto__`, `constructor` or `prototype` keys) and MUST reject non-JSON structured-clone values (`ArrayBuffer`, `Blob`, `Map`, `Set`, `Date`, `RegExp`, typed arrays, `BigInt`, non-finite numbers such as `NaN` and `Infinity`, and functions). A request that fails gets error `-32001`; a notification that fails is dropped and logged.
2. Path segments MUST NOT be `__proto__`, `constructor` or `prototype` (after JSON pointer unescaping); the host answers `-32602` on `data/*` requests and lists such paths in `deniedPaths` on `app/initialize`.
3. A session MUST NOT hold more than 256 active subscribed paths (`data/subscribe` and `app/initialize`); exceeding this limit MUST fail with error `-32001`.
4. A session MUST NOT have more than 32 concurrent in-flight `function/call` requests (and hosts MAY additionally rate-limit them per frame); exceeding this limit MUST fail with error `-32016`.
5. Host-to-app messages have no size limit, since the host trusts its own data model.
6. `ui/resize` heights are clamped by `FrameSizing`; `ui/log` and `ui/error` are each independently rate limited to 50 messages per second per frame, and the host drops the rest.
7. Receivers MUST ignore unknown fields in `params` and `result` objects.

## 9. Modules available to the app

Each framework runtime supplies an import map for the app document. Any unmapped bare import fails to resolve and is reported as a `load` error. Two module specifiers are shared across runtimes:

1. `a2ui`: the runtime's app-facing bridge API and UI helpers, backed by `@a2ui-labs/app-bridge/client`.
2. `a2ui:bindings`: typed wrappers over `callFunction`, one per catalog function. The runtime generates the module dynamically using `linkBindings` from `@a2ui-labs/app-bridge/client` for the names the app imports or uses on a namespace or default import. Only ASCII identifiers that are not reserved words ([`reserved_words.json`](../packages/app-bridge/src/client/reserved_words.json)) are exported.

Framework-specific runtimes (such as a React runtime) add their own framework modules alongside `a2ui` and `a2ui:bindings`.

## 10. Versioning

Runtimes are served under a versioned directory whose files have content hashes in their names. The catalog version pins the runtime major version, so the agent prompt, type declarations and host agree. A breaking change to this protocol increments `protocolVersion` and the catalog version together.

## 11. Security considerations

1. **Page-wide user activation:** `navigator.userActivation.isActive` applies to the whole host page rather than to one embedded frame. A click or key press anywhere in the host page or in another frame temporarily activates `action/dispatch` for every embedded app on that page. Hosts MUST therefore treat the default-deny `actions` allowlist (section 4) and the per-frame rate limit (section 3.7) as the primary authorization boundary, and transient user activation as defense-in-depth against unattended background dispatches.
2. **Advisory proxy-ready and render telemetry:** Because the outer proxy forwards messages from the untrusted inner frame, an app can post a forged `a2ui_sandbox_proxy_ready` envelope or fabricated `ui/rendered` timings. Hosts MUST treat `ready` and `rendered` events as advisory observability telemetry and MUST NOT use them for security decisions. Resetting the bridge session on `a2ui_sandbox_proxy_ready` only tears down that frame's own subscriptions and pending requests, so spoofing it cannot escalate privileges.
3. **`function/call` resource and backend budget protection:** Unimplemented or schema-only catalog functions route to remote `callAgentFunction` RPCs with 30-second default timeouts, so unbounded calls from a buggy render loop or hostile frame can exhaust host resources or backend agent budgets. Hosts MUST enforce the default-deny `functions` allowlist (section 4) and the per-session in-flight concurrency cap (section 8), and MAY apply additional per-frame rate limits.
4. **Untrusted `ui/error` text forwarded to the agent:** `AgentErrorReporter` forwards inner-frame `ui/error` messages (section 7.1) into the renderer-to-agent error channel, where untrusted data rendered by the app or crafted error strings can reach an LLM. Agents and hosts MUST treat `APP_ERROR` `message` text as untrusted diagnostic data rather than instructions, relying on the 1000-character truncation, once-per-document cap, and 3-per-minute rate limit as defense-in-depth.
