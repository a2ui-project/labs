# A2UI Decision Playground Client (Lit)

Standalone Lit web client and split-screen pipeline inspector for the [Decision Playground Agent](../agent/README.md).

## Running Locally

1. Start the Decision Playground agent on port `10010`:

   ```bash
   cd samples/decision-playground/agent
   ./run.sh mock
   ```

2. Start the Lit client:

   ```bash
   cd samples/decision-playground/client
   yarn install
   yarn dev
   ```

   Open `http://localhost:<port>/` using the port Vite prints. No `?app=` query parameter is required.

## Testing

```bash
yarn test
```

One test checks the client's messages against the A2UI v1.0 schema in the `third_party/a2ui` submodule. Fetch it first with `git submodule update --init --remote` from the repository root.
