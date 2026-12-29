# Stack: React (TypeScript)

Sources: `https://a2ui.org/guides/defining-a-catalog.md`,
`https://a2ui.org/guides/client-integration.md` and
`https://a2ui.org/guides/agent-integration.md` (React and TypeScript tabs). The
installed READMEs of `@a2ui/agent` ("Streaming", "An app that is both agent and
renderer"), `@a2ui/react` and `@google/genai`.

## Detect

Rule: the app root is the folder whose `package.json` has `react` in
`dependencies` or `devDependencies`. In a repository with workspaces, it is
a workspace package. Find each tracked `package.json` of the repository
that has `react`. If there is more than one, ask the user which app to
convert.

At the app root, print the versions of `react`, `react-dom`, `vite` and
`@playwright/test` in `package.json`, with `none` for a missing one. The
rule matches when `react` has a version.

The lock file in the app root, or in the workspace root above it, names the
package manager: `package-lock.json` npm, `yarn.lock` yarn, and
`pnpm-lock.yaml` pnpm. With another lock file, stop and report it. Use this
package manager for every command of this file. In a workspace, add
packages to the app's package only.

A repository can ship its own package manager that is not on `PATH`, such
as Yarn 2 and later. Then run that one in every command, also in
`test_command`.

Tell the user the versions, the app root and the package manager. If `vite`
is `none`, tell the user that the flow test of this file expects a Vite
build, and that you will adapt the build and preview commands.

## Install

Packages: `@a2ui/agent`, `@a2ui/web_core`, `@a2ui/react`, `zod` (major 3, see
T2) and `@google/genai`. As dev dependency: `@playwright/test`.

Read `package.json` and the lock file first. A repository can force one
version on all workspaces (yarn constraints, a root `resolutions`, a pnpm
catalog): do not change it. For the current version, add the package name
with no version, and `zod@3`. Use the package manager of Detect. Put the
packages in the block of `package.json` that holds the app's `react`. Write
each installed version, as the lock file has it, in `sdk_versions`.

Then run `npx playwright install chromium-headless-shell` once on each
machine, and in CI before the flow test. It downloads the browser that the
installed `@playwright/test` needs, and installs no package.

Use registry versions only. Do not use `--force`, `--legacy-peer-deps` or git
dependencies. `@a2ui/react` needs `react` and `react-dom` 17, 18 or 19. A monorepo
install can need several GB of disk: check the free space first.

Check: the package manager shows one installed `@a2ui/web_core`, and this
command in the app root prints a `3.x` version three times:

```bash
node -e "const v=f=>require(require.resolve('zod/package.json',{paths:[f]})).version;console.log('app:',v('.'),'| web_core:',v(require.resolve('@a2ui/web_core')),'| agent:',v(require.resolve('@a2ui/agent')))"
```

It shows the zod that the app's catalog and the SDKs resolve. A zod 4 that
another tool of the repository brings does not fail the check. If the SDKs
of the installed versions resolve zod 4, the app's catalog must use zod 4
too: the three versions must have the same major.

Build check, for steps 2 and 3: the full typecheck that the app's CI runs
and the build of the web bundle that the flow test serves both exit 0. A
typecheck script can check a file in a stricter mode than plain `tsc`. If a
fresh checkout needs another command before the build, such as a build of
another workspace, name that command in your last message.

## Catalog

Follow `https://a2ui.org/guides/defining-a-catalog.md`, the React tab. The
installed `node_modules/@a2ui/react/README.md` ("Defining Custom Components")
explains the binder props.

- Wrap each app component with `createComponentImplementation` from
  `@a2ui/react`, and a zod schema that uses the `Dynamic*Schema` types from
  `@a2ui/web_core/v1_0`.
- Put the wrappers in `new Catalog(id, '1.0', [...])` from
  `@a2ui/web_core/v1_0`.
- Export one list, `[basicCatalog, appCatalog]`. The session gives this one
  list to the agent SDK and to the renderer.

## Session

Write the session as one module in a new folder of the app. Write it from
the installed `node_modules/@a2ui/agent/README.md`: "Streaming" and "An app
that is both agent and renderer". The types are in
`node_modules/@a2ui/agent/src/index.d.ts` and in `@a2ui/web_core/v1_0`. The
session must do these things:

1. One renderer: one `MessageProcessor` from `@a2ui/web_core/v1_0` with the
   catalog list of Catalog. Give the same list to `A2uiGenerator` of
   `@a2ui/agent`.
2. System prompt: the order of "The system prompt" in
   `references/model-client.md`, with `promptSnippet` of the processor.
3. Stream: give each chunk of the reply to the SDK as it arrives.
   `StreamedAnswer` of `@a2ui/agent` reads one answer: it applies each
   message to the renderer, and keeps the text, the surfaces and the
   rejected blocks in the order that the model wrote them (T7). If the
   installed version does not export it, use `openStream` with
   `RendererState.of(renderer)` and `afterRejectedBlock: 'continue'`.
4. Targets: a generation runs for one target, the conversation or a standing
   target. One user turn starts it: the typed text, or the request that the
   host builds from the brief of the placement file. Each standing target has
   its own turn history, and a new generation starts it again.
5. Surface ids: give each generation of a standing target a new id, such as
   `sidebar-1`, then `sidebar-2`, and put it in the brief. Make the request
   processor with `new ExpressFormatFactory({surfaceId})` and that id. In the
   conversation, give each answer a new id, such as `reply-1` (T5).
6. Context key: start a generation of a standing target only when its key
   changes. A queued generation for an old key does not start. The key
   `none` makes no request, removes the surface and drops an open answer.
7. Standing slot: when an answer is complete, show its surface. Then remove
   the old surface with `renderer.model.deleteSurface(id)`, not with a
   message. Remove the surface of a cut-off answer, or of an answer for a
   context key that is no longer current. The old surface then stays. An
   answer is cut off when its stream fails, or when `isInBlock` of the
   `StreamedAnswer` is true at the end of the stream. Then show the error
   state, and send no error turn. Drop its unsent error turns.
8. Another id: if a standing answer creates a surface under another id,
   remove it. Send one error turn that repeats the instruction. Make it with
   `mapErrorToRendererMessage` from an `Error` whose text is
   `Draw into the surface "sidebar-1": start the block with surface("sidebar-1").`
   and the options `{version: '1.0', surfaceId}`.
9. Host data: write each host value with the `set(path, value)` method of
   `surface.dataModel`. The path is a JSON pointer with no `$`, such as
   `/today`. Keep the values of each target, and write them into each new
   surface again.
10. Actions and errors go back as the next user turn of the target that
    shows the surface: map each surface id to its target, also during a
    standing turn. Each rejected block and each renderer error is one
    error turn. The turn is JSON: `{"a2ui": {"messages": [...]}}`, with
    `"metadata": {"a2uiRendererDataModel": ...}` when
    `renderer.getRendererDataModel()` returns a value. The messages are the
    `ActionPayload` of the action callback and
    `mapErrorToRendererMessage(error, {version: '1.0'})`.
11. Error cap: send at most 2 error turns in a row for each target. A typed
    turn, an action or a new generation starts the count again. After the
    limit, a standing target shows its error state.
12. One queue: one turn of any target runs at a time. A target is busy from
    the moment a turn of it is queued until that turn ends.
13. Write handler: take the app's handler as an option, and call it as
    "Writes belong to the host" in `references/model-client.md` says. Do not
    subscribe to `renderer.model.onAction` in a component (T12).
14. Reply timeout: as "Timeout and retry" in `references/model-client.md`
    says (T14). A failed request shows as an error entry, or as the error
    state of a standing target.
15. Store: keep the conversation as a list of entries in order: user text,
    model text, surfaces, sent turns and errors. Keep one slot for each
    standing target: its surface, busy and error. Components read the store
    through a subscription.

## Model client

Write one class with one method, `generate(systemPrompt, turns)`, that
returns an async iterable of text chunks, with the Gemini SDK for JavaScript,
`@google/genai`. Read `https://a2ui.org/guides/agent-integration.md`
(TypeScript tab) and the installed `node_modules/@google/genai/README.md`:
"Streaming" and "Function Calling" under "Samples". The tool types
(`FunctionDeclaration`, `Part.functionCall`) are in
`node_modules/@google/genai/dist/genai.d.ts`. Map the turns to the `user` and
`model` roles. The model name is one exported constant of the model client,
with the default `gemini-3.6-flash`. If the user names a model, use that one,
also in the ping.

- Send the model's parts back unchanged with the tool results, so that the
  model gets its thought signatures.
- Keep the declaration of each read tool and the code that runs it in one
  place.
- Timeout: `new GoogleGenAI({apiKey, httpOptions: {timeout: 90_000}})`. This
  timeout also covers the read of the streamed body (T19).
- Read the key when a request starts, not when the module loads, so that a
  key that the user types later is used.
- The message of an `ApiError` is the raw response. Rethrow it as a short
  text for its `status`: a rejected key (401, 403), quota (429), or other.

## Mount

Follow `https://a2ui.org/guides/client-integration.md`, steps 3 and 4, React
tab. The placement files use three terms:

- Container: the element that holds the surface. It has a role and an
  accessible name, so that a test finds it by its role and name.
- Busy signal: while a generation runs, the container shows the app's own
  progress component, and has a busy state that a test can read. In the
  conversation, the send control is also off.
- Context key: a string that the host makes from the screen and the shape of
  the selection, such as `list:one`. With no selection, it is exactly
  `none`. The host gives it with the request.

In each placement:

- Call `injectBasicCatalogStyles()` from `@a2ui/web_core/v1_0` once.
- Map the host theme: set the `--a2ui-color-*` and `--a2ui-*` CSS variables on
  the container to the host's design tokens. The full list is in
  `node_modules/@a2ui/web_core/src/universal/basic_catalog/styles/default.js`.
- The styles set `color-scheme: light dark` on the page root. A host with
  no dark theme sets `color-scheme: light` on its root.
- Read the session with `useSyncExternalStore(session.subscribe, ...)`, and
  render a surface with `<A2uiSurface surface={surface} />` of `@a2ui/react`.
- T4: load the code that imports the SDKs with `import()`.
- After a write, the app's screen that shows that data must show the new
  state, for example through the app's own data hooks.
- Markdown is optional: see "Markdown in `Text`" in the `@a2ui/react`
  README. Put one `MarkdownComponentContext.Provider` above every
  `A2uiSurface`, or none.

`inline`: the container is the conversation, in the app's own panel, dialog
or drawer component.

- A test finds the entries of the conversation in order, and reads the kind
  of each entry (`user`, `model`, `surface`, `sent`, `error`) and the
  surface id of each surface entry.
- A test finds the textbox and the send button by their accessible names.
  The send button is off while the session is busy.

`sidebar`: the container is the app's side panel.

- When the panel shows, and on each change of the selection, write the host
  values under `/context` with the data write of the session: also the
  values that the app keeps unique for each selected record, as plain
  values. Then, if a Gemini key is stored, start a generation with the
  context key.
- With the key `none`, clear the slot and show static content that says
  what to select. While the slot has no surface, show the app's normal
  content.
- Error state: the error text, which assistive technology announces, and
  one retry control that starts a new generation.

`home`: the container is a region at the top of the first screen. When the
region shows, read the local date (not `toISOString()`), write it to
`/today` and the region's data to its roots, and start the generation with
the date as the context key. Read the date again each time the page shows
again, so that a new date starts a new generation.
Show the normal content and the error state as `sidebar` does.

## Key

Add the key entry to the app's settings screen or drawer, not to a
conversation. Keep the key in `localStorage`. Never put the key in an
environment variable that the bundler writes into the bundle. Find the app's
public prefix: `envPrefix` in the Vite config (default `VITE_`),
`REACT_APP_` for Create React App, `NEXT_PUBLIC_` for Next.js.

Never give the key field the stored key as its value. Keep the field empty,
and say in its placeholder if a key is stored. Give it a visible label and a
control that removes the key. A failed Playwright test writes the text of the
page, also the value of a password field, to `test-results/` (T15).

The record run of Flow test reads the key from the environment. Check, with
the key in `GEMINI_API_KEY`, after each recording and before your last
message:

```bash
test -n "$GEMINI_API_KEY" && ! git grep --untracked --no-exclude-standard -l -F -f <(printenv GEMINI_API_KEY) -- . ':!*node_modules/*'
```

It searches each file under the app root except `node_modules`, also ignored
files such as `test-results/`, and prints only the names of the files that
hold the key. If the build or the test runner writes to a folder outside the
app root, add that folder after the `.`.

## Flow test

Runner: Playwright Test in headless Chromium. Keep the app's own Playwright
config and tests as they are.

1. Config: the flow tests have a Playwright config and a test folder of
   their own. They run against the production build of the app, served with
   the response headers that the app needs, such as COOP and COEP. If the
   app's own Playwright config makes the data fixed, copy those `use`
   options (see `references/blueprint.md`).
2. Script: add one script to `package.json`. It runs the app's build command
   exactly as its build script runs it, with its mode and flags, then the
   flow tests with their config. The one-flow command is this script with
   the spec file as argument.
3. The app's typecheck and its unit test runner do not collect the flow
   specs: Playwright compiles the specs itself. Run both once to check.

Fixture format: `{"request": "<the turn>", "responses": [[<event>, ...], ...]}`.
`request` is the typed text, or the exact turn that the host builds, with the
surface id of the first generation, such as `sidebar-1`. `responses[N]` holds
the events of response N: the JSON of each `data:` line of its streamed body,
in order. A turn with a tool call has two responses: the tool call, then the
answer. An action turn and an error turn each have their own.

Replay: write one helper that answers the model requests of the page from
the fixture, and returns the list of request bodies:

1. The page has a placeholder key where the key entry keeps the key, so
   that the app makes its client.
2. It answers each request to the model host,
   `generativelanguage.googleapis.com`, and keeps the body of each request.
3. It answers request N with response N: status 200,
   `contentType: 'text/event-stream'`, the header
   `access-control-allow-origin: *`, and one `data: <event JSON>` line and an
   empty line for each event. With no response N, it answers status 400.
4. Another standing target of the page can send its request first. With a
   filter on the first turn, it answers that one with `OK.`, outside the list.

What a test reads from the requests, with `@google/genai` 3.9.0. Print one
request once if the installed version differs:

- The system prompt: `requests[0].systemInstruction.parts[0].text`.
- The turn that the model received: `parts[0].text` of the last entry of
  `contents` of that request. Assert that the first one equals the
  fixture's `request`. An action turn and an error turn are JSON.
- The result of a read tool: `parts[0].functionResponse` of the last entry
  of `contents` of the request after a tool call response.
- The count: after the flow, `requests.length` is the number of responses
  of the fixture. For "no second request", wait until the busy signal ends,
  then assert `expect(requests).toHaveLength(1)`. For a second generation, the
  test gives `replay` the recording, then a text event for the new surface id.

Start the flow by its trigger. For a `prompt` trigger, fill the textbox and
press the send button. For a `context` trigger, do the user's steps with the
app's own locators. If the request holds the date, the test fixes that date
before the page loads, so that the request is the same in each run (T21).
With T4, wait for the container before the first step.

Assert in each test that there are no page errors and no console errors
(`page.on('pageerror')`, and `page.on('console')` with the type `error`).
Read the fixture file in a way that works when the app's `package.json` has
no `"type": "module"`.

To print the system prompt, or a read tool's result for a hand-written
fixture, write a scratch spec that replays a short reply and prints the
request field. Delete it after the run.

Read tools: for a tool call response, the replay runs the app's real read
tool. Its result is the `functionResponse` of the next request. Use it in the
read tool check and the surface check of `references/flows.md`. Read the
app's screen with `locator.allTextContents()`, and format the tool's values
with the app's own formatter when the screen formats them.

A hand-written fixture has one event for each response. A text event is
`{"candidates": [{"content": {"role": "model", "parts": [{"text": "..."}]}}]}`.
A tool call event has `{"functionCall": {"name": "<tool>", "args": {}}}` in
place of the text part. Write the tool call response before the answer for
each read tool of the flow, so that the replay runs the tool.

Locators for basic components. Most basic components render as
`a2ui-basic-<name>`, but a `Card` renders as `a2ui-card`. An app component
renders as `a2ui-react-<name in lower case>`.

- A text field has the role `textbox` and the name of its label. With the
  variant `number`, the role is `spinbutton`.
- A text of a basic `Text` only:
  `surface.locator('a2ui-basic-text').getByText('<text>', {exact: true})`.
  An app component with the same text then does not match.
- A ChoicePicker renders one radio for each option, named by its label:
  `surface.getByRole('radio', {name: 'Food'}).check()`.

One flow: the one-flow command builds the app and runs only the spec of that
flow. Put it in the flow's `test_command` in the blueprint.

Record, as `references/flows.md` says:

1. Add `record(page)` to the helper module. On each `response` event of the
   page whose URL has the model host and whose request method is `POST`, it
   keeps the promise of `response.text()` for status 200. A response with
   another status is a failed attempt of the client, and has no place in a
   fixture. Its `fixture(request)` awaits the bodies, and returns the
   fixture: for each body, `JSON.parse` of each line that starts with
   `data:`, without that prefix. Another standing target can send its
   request first. As the filter of the replay does, keep only the responses
   whose request has `request` as first turn (`contents[0].parts[0].text`).
2. Write one record spec for each flow, and keep it after the recording.
   At the top level of the file, not in a `describe`: skip it
   unless `process.env.A2UI_RECORD_KEY` is set, so that the script never
   calls the model. Give it `test.setTimeout(600_000)` and
   `test.use({trace: 'off', screenshot: 'off', video: 'off'})`: a trace keeps
   the request headers, and with them the key. In `page.addInitScript`, put
   the key where the key entry keeps it.

   Do the steps of the flow, with the locators of the flow test. Then wait
   for the end of each turn. The busy signal is off before a turn starts,
   so first wait until the model host answers the turn's first request.
   Then wait until the busy signal ends or an error entry shows. An error
   entry ends the wait, so that no error turn uses a request. Give each
   wait the reply timeout of the session.

   After each wait, print the error entries or the error state, and assert
   that there is none. Only then write the fixture of the recorder to
   `<flow>.json` in the fixture folder. For a `context` trigger, make
   `request` with the app's own request function and the first surface id.

3. Run the one-flow command for the record spec, with the key in the
   environment only, for example
   `A2UI_RECORD_KEY="$GEMINI_API_KEY" <one-flow command>`.
4. Run the key check of Key.

## Traps

Each trap was seen with the version in its second column. A newer version can
remove it. Before you work around a trap, find it with its check in the
installed version. If the check does not find it, leave the work-around out.

| #   | Seen with                        | Trap                                                                                                                                                                                                                                                                                                                                                                             | Check that finds it                                                                                                                       |
| --- | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| T2  | `zod` 4, `@a2ui/web_core` 0.17.0 | An install of `zod` with no version gives zod 4, and the SDKs use zod 3.                                                                                                                                                                                                                                                                                                         | The zod command of Install prints two major versions.                                                                                     |
| T3  | `@a2ui/agent` 0.3.0              | It imports `fs` and `path`. Vite prints `Module "fs" has been externalized` and `"readFileSync" is not exported by "__vite-browser-external"`. The bundle works. Do not add polyfills.                                                                                                                                                                                           | `vite build` exits with 0, and the flow test has no page error.                                                                           |
| T4  | `@a2ui/*` 0.17.0                 | The SDKs add about 1.4 MB (330 kB gzip). Load the assistant with `import()`.                                                                                                                                                                                                                                                                                                     | `vite build` warns that a chunk is larger than 500 kB, and the chunk is the entry chunk.                                                  |
| T5  | `@a2ui/agent` 0.3.0              | The SDK names a surface `main` when the model writes no `surface(...)`. A second answer that does the same is rejected: `Surface main already exists.` Give each answer its own id with `new ExpressFormatFactory({surfaceId})`: in a standing slot, the id that the brief names. Then a second answer that names no surface shows under its own id, and no error turn goes out. | Test case 1 of `references/placements/inline.md`: two answers that name no surface.                                                       |
| T6  | `@a2ui/agent` 0.3.0              | The Express prompt snippet does not teach `surface("id", sendDataModel=true)` or `surface("id", update=true)`. A reply that writes a new `root` for an existing surface without `update=true` is rejected: `Surface <id> already exists.` The turn rules of `references/model-client.md` teach both.                                                                             | Print the system prompt. Case 2 of the core test. In a live run, an error entry with `already exists`.                                    |
| T7  | `@a2ui/agent` 0.3.0              | `RendererState.of(renderer)` applies messages while the stream reads a chunk, before the text of that chunk is shown. An entry added from `onSurfaceCreated` shows before the text that comes before it. `StreamedAnswer` keeps the order.                                                                                                                                       | Case 4 of the core test, in `inline` its Test case 2, checks the order.                                                                   |
| T10 | `@playwright/test`, each version | Each version needs its own browser revision. Another revision does not start.                                                                                                                                                                                                                                                                                                    | `playwright test` fails with `Executable doesn't exist`. Run `npx playwright install chromium-headless-shell` with the installed version. |
| T11 | `@a2ui/*` 0.17.0                 | `npm audit` on a fresh install of the three `@a2ui` packages reports 5 high vulnerabilities: `zod <4.6.6`, through `@a2ui/web_core`, with "No fix available". Do not run `npm audit fix --force`: it installs `@a2ui/react@0.8.0`. Tell the user about it.                                                                                                                       | `npm audit`                                                                                                                               |
| T12 | `@a2ui/web_core` 0.17.0          | `EventEmitter.emit` visits a listener that was added while it emits. A component that subscribes to `renderer.model.onAction` on each render runs the write twice for one press. Let the session call the write handler.                                                                                                                                                         | In the test of the flow that writes, assert the write's effect on the app's screen: one press, one write.                                 |
| T13 | `@a2ui/agent` 0.3.0              | It does not print a `.describe()` on the object schema of an app component, and prints an empty `## Positional Function Signatures` heading for the app catalog. A `.describe()` on a property prints.                                                                                                                                                                           | Print the system prompt. Put when to use each component in the app's instructions.                                                        |
| T14 | `@google/genai` 3.9.0            | A held request with no timeout keeps the session busy.                                                                                                                                                                                                                                                                                                                           | Give the session a client that never yields, and a short reply timeout: the turn ends as an error entry, and `busy` is false.             |
| T15 | `@playwright/test` 1.65.0        | A failed test writes `error-context.md` with a snapshot of the page to `test-results/`. The snapshot holds the value of each input, also of a password field. A failed locator assertion takes the snapshot at once, so a hook that runs later cannot clear it.                                                                                                                  | The key check of Key searches `test-results/`. Keep the key field empty (Key).                                                            |
| T16 | `@a2ui/agent` 0.3.0              | It drops `root = <variable>` in an update block (`surface("id", update=true)`). The old root stays, and there is no error entry. The turn rules ask for a component call.                                                                                                                                                                                                        | After an action, the surface still shows its old root, with its button, and no error entry shows.                                         |
| T17 | `@a2ui/agent` 0.3.0              | An Express data path segment holds only letters, digits and `_`. `$/sel/a-b` gives `Syntax error ... token recognition error at: '-b'`. The turn rules say so, and give the list pattern.                                                                                                                                                                                        | An error entry with `token recognition error`.                                                                                            |
| T18 | `@a2ui/agent` 0.3.0              | The prompt marks a property of the action type as `(static)`, also on the basic `Button`. Rule 14 of the prompt makes each parameter named `action` required.                                                                                                                                                                                                                    | Print the system prompt, and read the signature of each app component. See `references/catalog.md`.                                       |
| T19 | `@google/genai` 3.9.0            | `httpOptions.timeout` also covers the read of the streamed body. With 30 s, every attempt of a live action turn failed with `AbortError`.                                                                                                                                                                                                                                        | An error entry with `AbortError` after the timeout. Use 90 s.                                                                             |
| T20 | `@google/genai` 3.9.0            | A replay with fewer responses than requests answers `400`, and the client's retry rule then waits 5 s and 10 s. The test is slow, and ends with an error entry.                                                                                                                                                                                                                  | `requests.length` is larger than the number of responses. Each error turn needs its own response.                                         |
| T21 | `@playwright/test` 1.65.0        | `page.clock`, also `setFixedTime` alone, replaces the page timers and runs them one at a time. In an app that queues many timers, a write that awaits a timer can take longer than the test waits. In one app, a 300 ms timer fired 25 s late.                                                                                                                                   | A 300 ms `setTimeout` in `page.evaluate` takes seconds.                                                                                   |
