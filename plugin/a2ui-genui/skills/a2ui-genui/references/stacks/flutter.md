# Flutter stack

Sources: `https://a2ui.org/guides/defining-a-catalog.md` and
`https://a2ui.org/guides/client-integration.md` (Flutter tab),
`https://a2ui.org/guides/agent-integration.md` (Dart samples, no Flutter
tab). The installed READMEs of `a2ui_flutter`, `a2ui_agent` and
`dartantic_ai`. The example app inside the installed `a2ui_flutter` package,
`example/` (see Session). If your fetch tool cannot quote the code of a
guide, read the installed READMEs: they hold the API of the installed
versions.

## Detect

The app root is the folder whose `pubspec.yaml` depends on the Flutter SDK.
If the folder where the user asked is such a folder, it is the app root: do
not search. Else, in a pub workspace, the app root is a member package (its
`pubspec.yaml` has `resolution: workspace`), not the workspace root. Find
each tracked `pubspec.yaml` of the repository that depends on the Flutter
SDK. If there is more than one, ask the user which app to convert.

The check passes when the `pubspec.yaml` of the app root depends on the
Flutter SDK and `flutter --version` prints a version.

In a pub workspace, the lock file is `pubspec.lock` of the workspace root.
It lists a new direct dependency of the app as `transitive`: read its
version, not its kind. The lock file can be ignored by git. It is still on
disk after the install.

## Install

Packages: `a2ui_flutter`, `a2ui_core`, `a2ui_agent`, `json_schema_builder`
and `dartantic_ai`.

Read `pubspec.yaml` and the lock file first. Add all the missing packages
with one `flutter pub add` in the app root. If the user named no version of
`a2ui_flutter`, add it as `'a2ui_flutter:^0.6.0'`. Version 0.7.0 and newer
build the basic components with `package:material_ui`, and this file is for
0.6. Give a version that the user named in the form `<package>:<version>`.
Write each version of the lock file in `sdk_versions` of the blueprint.

Add `url_launcher` only if the app does not have it and a surface must open
links. In a pub workspace, `flutter pub add` resolves the whole workspace
again, and the workspace lock file can change for other members too.

Install traps:

- Use pub.dev versions only. Do not copy the upstream example's `path`
  dependencies.
- `json_schema_builder` must be a direct dependency, because a catalog
  imports its `Schema`. Without it, `flutter analyze` reports
  `depend_on_referenced_packages`.
- `a2ui_flutter` depends on `video_player`, so `flutter pub add` can change
  the generated plugin registrants of the platform folders. Keep that change.
- Do not change `environment` in the app's `pubspec.yaml`. A higher `sdk`
  raises the app's language version, and its generated code can then fail.

Build check, for steps 2 and 3: `flutter analyze` in the app root reports no
warning and no error. An info, such as a style lint, does not fail the check.

## Catalog

Read the section "Defining Custom Components" in the installed
`a2ui_flutter` README. Put each app component in one `CatalogImplementation`
with its own `id` and `protocolVersion: A2uiProtocolVersion.v1_0`. Each
component is a `ComponentImplementation` that wraps an existing app widget.
The guide writes `Catalog<ComponentImplementation, FunctionImplementation>`:
`CatalogImplementation` is the `a2ui_flutter` name for that type.

Declare a property that can show data as the installed README does, such as
`CommonSchemasV1.dynamicString`.

## Session

The installed `a2ui_flutter` package holds an example app that is both agent
and renderer, at the installed version. Find the package folder:

```bash
grep -A1 '"name": "a2ui_flutter"' .dart_tool/package_config.json
```

In a pub workspace, `.dart_tool/` is in the workspace root. Read
`example/lib/chat_session.dart`, `example/lib/llm_client.dart`,
`example/lib/chat_app.dart`, `example/test/fake_client.dart` and
`example/test/recorded_turn_test.dart` in that folder.

Write the session in one new folder of the app, where the app keeps the
files of a feature. Start from `chat_session.dart` and `llm_client.dart` of
the example, and keep their license header. Keep the code of the example
that already does an item below. The session is a `Listenable`, and its
generation core does these things:

1. Catalogs. Give the basic catalog and the app's catalogs to one
   `A2uiGenerator` (one `CatalogConfig` for each, each id in
   `A2uiRendererCapabilities.forCatalogIds`). Give the same objects, in the
   same order, to the one `MessageProcessor`, with `unifiedOutbound: true`.
   `basicCatalog(openUrl: ...)` takes the app's `launchUrl` if the app opens
   links.
2. System prompt, in the order of `references/model-client.md`: the
   instructions, the turn rules, then `promptSnippet`. The instructions are a
   parameter. Write a text with a `$/path` as a raw string (`r'''...'''`).
3. Format and stream. Use A2UI Express, the default format of the agent SDK,
   not the Direct JSON of the example. Read each reply with a new
   `StreamedAnswer(requestProcessor, renderer: processor)`. It applies each
   message to the `MessageProcessor`, and keeps `parts` in order: show their
   text, surfaces and errors. The processor also sends a rejected block to
   `onError` of its surface: report it once.
4. Targets. Give each target a turn history and a busy state: the
   conversation, and each standing target, such as `sidebar` or `home`. A
   generation starts from one user turn: the typed text, or the request
   that the host builds from the brief of the placement file.
5. Surface ids. For a standing target, give each generation a new id,
   `<target>-<n>`, and fill it into the `surface("<surface id>")` line of
   the brief. `ExpressFormatFactory` has no option for a surface id.
6. The swap. Collect the surfaces of a standing answer from
   `processor.model.onSurfaceCreated`, and show none while it streams. When
   the answer is complete and its context key is current, show its surface,
   then delete the old one with `processor.model.deleteSurface(id)`. Delete
   the surfaces of a cut-off answer, or of an answer for an old key, and drop
   its unsent error turns. The old surface stays. A standing answer that ends
   with `answer.isInBlock` is cut off: show the error state, and send no
   error turn. The key `none` removes the surface and drops a pending answer.
7. Wrong id. If the answer created a surface under another id, remove it,
   never show it, and send one error turn that repeats the instruction.
8. Host data. `surface.dataModel.set(path, value)` writes a host value, with
   a JSON pointer path such as `/context/count`. Keep the values of each
   target, and write them all again into the new surface at the swap.
9. History. A new generation clears the turn history of its target. Start
   a generation through a call that takes the target, the context key and
   a function from surface id to request. The call does nothing when the
   key is the same.
10. Actions and errors go back as the next user turn of the target that
    shows the surface, with the messages of the SDK: map each surface id
    to its target, also during a standing turn. After 2 error turns in
    a row, send no more. A standing target then shows its error state.
    Retry starts a new generation.
11. Queue. One queue runs one turn at a time for all targets.
12. The write handler, a parameter of the core. For each `ActionMessage` of
    the `outboundListener`, call it with the action before its turn. Do not
    subscribe to `processor.model.onAction` in a widget.
13. A reply timeout. Put `.timeout(replyTimeout)` on each `moveNext()` of the
    chunk iterator, with a default of 5 minutes. Cancel the iterator after a
    failure.

The read tools and the write handler take the app's data, so that a test
gives them its own data. Construct the session once, above every container.

## Model client

`llm_client.dart` of the example holds the `LlmClient` interface and the
`GeminiClient` class, on `dartantic_ai`. Keep both. The model name is the
`modelName` setting of its constructor, with the default `gemini-3.6-flash`
in 0.6.0. If the user names a model, pass it where the app builds the
client. Use the same name in the ping. The example of 0.6.0 has the retry
rule of `references/model-client.md`. Keep it.

The `dartantic_ai` README has no tools section. The tool API is
`Tool(name:, description:, inputSchema:, onCall:)` in `lib/src/tool.dart` of
`dartantic_interface`, which `dartantic_ai` exports.

- Tools: add a `List<dartantic.Tool> tools = const []` parameter to the
  `GeminiClient` constructor, and pass it as `tools:` to
  `Agent.forProvider`. `sendStream` runs the tool calls, so the session sees
  only text. Write each read tool as `Tool<Map<String, dynamic>>`, whose
  `onCall` calls the app's data function.
- Timeout: `dartantic_ai` 3.4.2 has no request timeout. Map each result of
  `sendStream` to its `output`, keep the outputs that are not empty, then
  put `.timeout(const Duration(seconds: 90))` on that stream. Do not put it
  on `sendStream` itself (see Traps).

## Mount

Read `https://a2ui.org/guides/client-integration.md` (Flutter tab, steps 3
and 5) and the "Render a surface" section of the `a2ui_flutter` README.

For each placement:

- Show a surface as `A2uiSurface(key: ObjectKey(surface), surface: surface)`
  in a `ListenableBuilder` on the session.
- Mount it under the app's `MaterialApp`, inside a `Material`, such as a
  `Scaffold` body. The basic components are Material widgets and use the
  host `Theme`, so you need no theme mapping.
- The container: the widget that holds the surface and its state widgets.
  A test finds it by a label, and finds each widget of the surface in it.
- The busy signal: a progress indicator in the container while its target
  has a turn in the queue. A test finds it in the container.
- The context key: a string that the widget of the container builds, such
  as `list:many`. With no selection, it is exactly `none`. The widget gives
  it with each start.
- After a write, the app's screen that shows that data must show the new
  state. Reload it from its repository or view model when it shows again.

`inline`: the container is the conversation list.

- Show each surface entry as an `A2uiSurface`, and each text, sent and
  error entry as a `Text` that shows only its text.
- A test finds the text field and the send control of the conversation.
  The send control is off while the session is busy or there is no key.

`sidebar`: the container is the app's side panel or details pane of the
screen, beside the list. Do not use a `Scaffold.endDrawer` or a modal sheet:
their barrier blocks taps on the list behind them, so the panel cannot follow
the selection. On a narrow layout, it is a persistent sheet that opens with
`showBottomSheet` of the `Scaffold`.

- The widget in the container starts the generation, and listens to the
  selection. On a change, it writes the data under `/context`, with a list
  of the values that the app keeps unique for each selected record, then
  starts with the new key. The key `none` makes no request: clear the
  target, and show a `Text` that says what to select.

`home`: the container is a region at the top of the first screen's body.
While the target has no surface, it shows the app's normal content. The
widget writes the date to `/today`, and the fields that the actions need into
the region's roots, before it starts the generation. The context key is the
date. Read the clock again, and start with that key, when a route that was
pushed from the screen pops, and when the app resumes.

For `sidebar` and `home`: start the first generation after the first frame.
A start notifies the listeners, and a build must not notify them. When the
target has an error, show its text and one `TextButton` that calls retry.
The old content stays. The widget also listens to the key, so that the
first generation starts when the user saves a key.

## Key

Add the key entry to the app's settings screen or drawer, not to a
conversation. Keep the key in the app's secure key store, such as
`flutter_secure_storage`, so that the user enters it one time. If the app has
no secure store, add `flutter_secure_storage`. Read the key once when the app
starts, into the state of the widget that owns the session. The model client
reads it for each request. A test gives the key to that widget, and reads no
store. Never put the key in a `--dart-define`: its value is compiled into the
build.

Check, with the key in `GEMINI_API_KEY`, after each recording and before your
last message:

```bash
test -n "$GEMINI_API_KEY" && ! git grep --untracked --no-exclude-standard -l -F -f <(printenv GEMINI_API_KEY) -- .
```

It searches each file under the app root, also the files that git ignores,
such as `build/`. It exits 0 when no file holds the key, and prints only the
names of the files that do.

## Flow test

- Runner: `flutter_test` widget tests, with no device. Run 3 in a row, and
  stop at the first failure.
- One flow, and the core test:
  `flutter test --timeout 60s test/<flow>_test.dart`. Put it in the flow's
  `test_command`. Without the timeout, a hung test holds it for 10 minutes.
- Replay: copy `FakeClient` and `errorsOf` from
  `example/test/fake_client.dart` into `test/fake_client.dart`, and change
  the imports. `FakeClient` replays reply N for call N of `generate`, and
  keeps the system prompt and the turns of each call. The test gives it to
  the session, and pumps the screen of the flow's container.
- A test can hold a reply until it completes a `Future`. While a reply is
  held, the busy signal shows.
- Fixture: `{"request": "...", "replies": [["chunk", ...], ...]}`, with
  Express replies. `request` is the typed text, or the exact host-built turn.
  An error turn uses a reply. A replay does not run a read tool. For a second
  generation, the test writes a reply with the new surface id:
  `FakeClient([...recording.replies, reply])`.
- `example/test/recorded_turn_test.dart` shows cases 1 and 2 of the core
  test. To read the system prompt, print `systemPrompt` from a scratch test
  with no replies, then delete the test.
- A `context` trigger: pump the screen, then do the trigger's steps.
- The clock: the test fixes the date that the app's widget reads, so that
  the request is the same in each run.
- The wait: after a step that starts a turn, `pump()` once, then assert
  that the container shows no busy signal. While a reply is held, pump a
  fixed duration, not `pumpAndSettle`: it runs fake time on to the reply
  timeout.
- A resume: step the lifecycle through `inactive`, `hidden`, `paused`,
  `hidden`, `inactive`, `resumed`. A jump from `resumed` to `paused` fails
  an assertion.
- "No second request": assert the number of calls that the fake client
  kept. Assert the first turn of a standing request against the app's own
  request builder.
- Read tools: call a tool with `tool.call(args)` inside `tester.runAsync`,
  on the app's data built as the app's own tests build it. Call it before
  you pump a surface that loads network images.
- A write: assert its effect in the data, and that each press gives one
  write, also where a second write leaves the same data. Each test starts
  from new data.
- No image of a flow test loads from the network.
- A basic `Button` is a `FilledButton` for the variant `primary`, a
  `TextButton` for `borderless`, and an `OutlinedButton` for the others.
- `testWidgets` fails on each exception that Flutter reports, the console
  check of `references/flows.md`. Do not call `tester.takeException()`.
- A widget outside the 800×600 test window gets no tap. The test brings it
  into view before it taps it. `tester.view.physicalSize` and
  `devicePixelRatio` set a wider window, and `tester.view.reset` resets it.
- A basic `DateTimeInput` opens a date picker. Tap
  `find.widgetWithText(InputDecorator, '<label>')`, tap
  `find.byIcon(Icons.edit_outlined)`, `enterText` the date in the format of
  the picker's locale, such as `06/01/2027` for `en_US`, and tap
  `find.text('OK')`. A date-only input writes `2027-06-01`.

Record: write one record test for each flow, and keep it after the
recording. It pumps the same screen as the flow test, with the app's real
`GeminiClient` and read tools behind a recorder, and writes the fixture.
Pump only that screen, so that no other target makes a request.

1. The recorder implements `LlmClient`, wraps another `LlmClient`, and
   passes its chunks through. It keeps the first turn's text as `request`
   and the chunks of each call as one reply. If a call failed, it gives no
   fixture.
2. Read the key with `Platform.environment['A2UI_RECORD_KEY']`, and give the
   test `skip: key.isEmpty` and a timeout of 10 minutes.
3. Set `HttpOverrides.global = null`: `flutter_test` answers every HTTP
   request with 400. Set
   `WidgetController.hitTestWarningShouldBeFatal = true`, so that a missed
   tap fails the attempt.

   In real time, a platform channel with no mock gets the answer that there
   is no plugin. A call that the app does not await then fails the test,
   for example in `google_fonts`. Before the pump, set
   `tester.binding.defaultBinaryMessenger.allMessagesHandler` to a handler
   that calls the mock handler of the channel if it has one, or else returns
   `Completer<ByteData?>().future`. In `addTearDown`, set it to `null`.

4. The model runs in real time and the widget test in fake time. After each
   step that starts a turn, wait while the session is busy. Stop at the
   first error of any target, so that no error turn uses a request:

   ```dart
   do {
     await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 100)));
     await tester.pump(const Duration(milliseconds: 100));
   } while (session.busy && session.errors.isEmpty);
   ```

   After each wait: if `session.errors` is not empty, print the reply text
   of each call. Then `expect(session.errors, isEmpty)`.

5. Before the test ends, let the idle timers of the HTTP client end, so
   that no timer is pending. Then write the recorder's fixture to
   `test/fixtures/<flow>.json`.

Run `A2UI_RECORD_KEY="$GEMINI_API_KEY" flutter test <record test file>`.

Use no image mock of the app's tests in the record test: it can also answer
the model's requests. No image loads in the record test, also through a
cache package such as `cached_network_image`.

Then run the key check of Key.

## Traps

Each trap was seen with `a2ui_flutter` 0.6.0, `a2ui_agent` 0.6.0 and
`dartantic_ai` 3.4.2. A newer version can remove it. Before you work around
a trap, find it with its check in the installed version. If the check does
not find it, leave the work-around out.

| Trap                                                                                                                                                                                                                                                                                                     | Check that finds it                                                                                                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A block without a `surface(...)` line goes to the surface `default_surface`. A second such block in the session is rejected: `INTEGRITY_ERROR on "": Surface default_surface already exists.` This stack gives the answer no id of its own: one error turn goes to the model, and the old surface stays. | Test case 1 of `references/placements/inline.md`: the second answer gives that error turn, and the corrected reply shows the surface.                                                                              |
| `surface("its-id")` with a new `root` on a surface that exists is also rejected as `INTEGRITY_ERROR`. `surface("its-id", update=true)` updates it.                                                                                                                                                       | Case 2 of the core test: its second reply uses `update=true`.                                                                                                                                                      |
| An update block that references a variable of an earlier block without assigning it again is rejected: `UNKNOWN_ERROR on "": Variable 'title' is not assigned in surface 's'.`                                                                                                                           | A recording whose update block writes `root = Card(Column([title, done]))` without `title = ...` gives that error entry.                                                                                           |
| An update block with `root = <variable>` is rejected: `UNKNOWN_ERROR on "": 'root' must be assigned a component.` The old root stays.                                                                                                                                                                    | That error entry after an action.                                                                                                                                                                                  |
| An Express data path segment holds only letters, digits and `_`. `$/sel/a-b` gives `PARSE_ERROR ... token recognition error at: '-b'`.                                                                                                                                                                   | An error entry with `token recognition error`.                                                                                                                                                                     |
| The prompt marks a property of the action type `(action)`, such as `onOpen? (action)`, and rule 14 of the prompt makes each such parameter required. The model adds a placeholder event.                                                                                                                 | Read the signature of each app component in `systemPrompt`. See `references/catalog.md`.                                                                                                                           |
| A `TextField` with the variant `number` writes its text, such as `"12.5"`, to the data model and the action context.                                                                                                                                                                                     | Convert the value in the write handler.                                                                                                                                                                            |
| `.timeout` on `Agent.sendStream` does not bound the time to the first text: results with no text start it again.                                                                                                                                                                                         | A request that sends only results with no text for minutes. Filter first, then put the timeout (Model client).                                                                                                     |
| In a widget test, a data function that reads an asset with `rootBundle` never ends in fake time. An example is the write handler after a tap. The test hangs until its timeout.                                                                                                                          | Read the data once in `runAsync` before the pump. In the test data, give the tools and the handler a repository that keeps that result.                                                                            |
| A rejected block has `surfaceId: ""` in its error turn, and Express creates no part of it. With `openStream`, as in the example, text in the same chunk as the block is lost, and the rest of the reply is not read. `StreamedAnswer` reads on.                                                          | Case 4 of the core test: text before and after shows, and no surface.                                                                                                                                              |
| A wrong argument type does not always give `VALIDATION_FAILED` with a `path`. A positional argument can give `UNKNOWN_ERROR` with no path, and a number for a `DynamicStringList` passes.                                                                                                                | In a hand-written recording, assert the error text that the session shows, from a run, not one you expect.                                                                                                         |
| A recording with too few replies fails with `The turn failed: RangeError`, because each error turn uses a reply.                                                                                                                                                                                         | `session.errors` and the number of calls that the fake client kept.                                                                                                                                                |
| Chunks split words, so `grep` on a recording can miss text.                                                                                                                                                                                                                                              | `jq -j '.replies[0][]' test/fixtures/<flow>.json` prints reply 0 joined.                                                                                                                                           |
| `dartantic_ai` 3.4.2 has no request timeout. A held request leaves the session busy.                                                                                                                                                                                                                     | The timeout of Model client ends it after 90 s with no text. The session ends a reply that sends no chunk for `replyTimeout` as `The request failed: TimeoutException after 0:05:00.000000: Future not completed`. |
| `Stream.timeout` read with a `StreamIterator` in a widget test never delivers the done event, so the turn never ends.                                                                                                                                                                                    | Put the timeout on each `moveNext()` (Session, item 13).                                                                                                                                                           |
