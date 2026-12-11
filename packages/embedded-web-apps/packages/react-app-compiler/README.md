# `@a2ui-labs/react-app-compiler`

Server-side React TSX compiler and in-process LLM repair loop for A2UI `EmbeddedWebApp` components.

## Features

- **Sucrase transpilation (`transpile`)**: strips TypeScript and compiles JSX with the exact options of `@a2ui-labs/react-app-runtime`, so the output populates a component's `compiled` field and lets the sandboxed frame skip in-browser transpilation.
- **Warm TypeScript type-checking (`ReactAppCompiler` / `createReactAppCompiler`)**: runs a long-lived TypeScript language service against `@a2ui-labs/react-app-runtime`'s `a2ui.d.ts`, `@types/react`, and per-request `a2ui:bindings` declarations. Strict except for `noImplicitAny`, with `NodeJS.Timeout` / `NodeJS.Timer` compatibility declarations, and sandboxed to allowlisted type library directories. Implements `ReactAppCompilerLike` from `@a2ui-labs/react-app-agent`. Call `compiler.dispose()` when shutting down to release the language service.
- **In-process LLM repair loop (`repairReactApp`, `compileAndRepair`, `repairSystemInstruction`, `repairPrompt`)**: sends failing TSX sources and structural/compiler diagnostics back to a model callback (`GenerateFn`), re-runs structural checks and compilation in-process, and swaps in candidates only when they pass all checks or strictly reduce problems without losing transpiled JS.

## Usage

```ts
import {ReactAppTransformer, reactAppBindings} from '@a2ui-labs/react-app-agent';
import {ReactAppCompiler, compileAndRepair} from '@a2ui-labs/react-app-compiler';

const compiler = new ReactAppCompiler();
const bindings = reactAppBindings(catalogs);
const transformer = new ReactAppTransformer({compile: compiler, bindings});

// Compile and validate outbound messages:
const transportMessages = transformer.transformToTransport(messages);

// Or compile and repair failing apps with a model callback
// (`transformer`, when provided, must be configured with `compile`):
const {messages: repaired, repairs} = await compileAndRepair(messages, {
  transformer,
  compiler,
  generate: async (prompt, systemInstruction) => callModel({prompt, systemInstruction}),
});

compiler.dispose();
```

## Development

From `packages/embedded-web-apps/`:

```bash
yarn workspace @a2ui-labs/react-app-compiler run build
yarn workspace @a2ui-labs/react-app-compiler run test
yarn workspace @a2ui-labs/react-app-compiler run lint
yarn workspace @a2ui-labs/react-app-compiler run format:check
```
