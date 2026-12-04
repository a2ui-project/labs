# Margin (`@a2ui-labs/margin-demo`)

A pure-browser single-page application demonstrating A2UI embedded web apps (`EmbeddedWebApp`) integrating published `@a2ui/sandbox` with the four workspace library packages:

- `@a2ui/sandbox` (double-iframe proxy pages served at `/a2ui-sandbox/`)
- `@a2ui-labs/app-bridge` (JSON-RPC 2.0 `postMessage` bridge host & client)
- `@a2ui-labs/embedded-web-app` (`embeddedWebAppCatalog` & `<a2ui-embedded-web-app>` host element)
- `@a2ui-labs/react-app-runtime` (React 19 + Sucrase + VegaChart runtime served at `/a2ui-sandbox/embedded-web-app/v1/`)
- `@a2ui-labs/react-app-agent` (`reactAppPrompt` & `ReactAppTransformer`)

## Modes

- **Recorded demo (default, zero API key or sign-in):** Replays bundled `gemini-3.5-flash` responses for the three interactive starter use cases (Loan explorer, Itinerary planner, Sales explorer) through the real `ExpressFormat` streaming compiler, `ReactAppTransformer`, `MessageProcessor`, `RendererToAgentMessageProcessor`, double-iframe sandbox, and React embedded web app runtime.
- **Live Gemini (BYOK, no sign-in):** Click the **API Key** pill in the header (which also declares the active model, default `gemini-4-hydrogen`) to paste a Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey). The modal dynamically queries `models.list` for the models available to your key and region, stores the key only in your browser's `localStorage` (`margin.geminiApiKey`), and streams directly to the Gemini API via `@google/genai`. Optional use of the Gemini API is subject to the [Gemini API Additional Terms of Service](https://ai.google.dev/gemini-api/terms).

## Running

From `packages/embedded-web-apps/`:

```bash
yarn install --immutable
yarn build
yarn workspace @a2ui-labs/margin-demo run dev
```

## Testing

```bash
# Fast unit tests (Vitest)
yarn workspace @a2ui-labs/margin-demo run test

# Full Chromium end-to-end tests (Playwright against the production build)
yarn workspace @a2ui-labs/margin-demo run test:e2e
```

## Hosting the production build

`yarn workspace @a2ui-labs/margin-demo run build` writes a self-contained static bundle to `dist/`, including the double-iframe sandbox proxy (`dist/a2ui-sandbox/`) and the React guest runtime (`dist/a2ui-sandbox/embedded-web-app/v1/`). Because the demo loads runtime ES modules directly (`inlineDataUrls: false` in `src/a2ui/catalogs.ts`) for fast caching and short error stack traces, serve `/a2ui-sandbox/embedded-web-app/v1/*` with `Access-Control-Allow-Origin: *` and `Cross-Origin-Resource-Policy: cross-origin` (configured automatically by `yarn dev` and `yarn preview`).
