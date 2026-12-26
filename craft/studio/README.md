# Craft Studio

Tools for writing [Craft](../README.md) templates with the coding agent you
already use (Claude Code, Gemini CLI, Codex, ...). The agent edits the
template files in your workspace; Craft Studio lets it, and you, see and
verify the result:

- the **`craft-studio` CLI**: `check` reports structured diagnostics, and
  `render` writes a PNG of every sample state at each size in light and dark
  mode, rendered by Flutter with the core building blocks;
- a **local preview page** (`craft-studio preview`) with all of those
  renders, which renders again and reloads whenever a file changes;
- **skills** for coding agents ([`skills/`](skills/README.md)): the template
  language and the check, render and look loop;
- the **checker** as a Dart library (`package:craft_studio/craft_check.dart`),
  which runs on the Dart VM without Flutter.

> **Early prototype.** Commands, diagnostics, the project format and the
> output will change. It follows the Craft developer preview: Flutter only
> (see [`docs/status.md`](../docs/status.md)).

## Projects

A Craft Studio project is a directory with:

- one or more template libraries, `<name>.craft`: each file is the library
  `<name>`, which the other files import as `import <name>;`;
- `tests.json`: named sample states, each one instance of an exported
  component with its properties as the agent would send them.

```json
{
  "on-time": {
    "component": "FlightCard",
    "airline": "United",
    "status": "onTime",
    "from": {"code": "SFO", "city": "San Francisco"},
    "onChange": {"event": {"name": "changeFlight"}}
  },
  "details-open": {
    "component": "FlightCard",
    "airline": {"@path": "/flight/airline"},
    "$data": {"flight": {"airline": "United"}},
    "$state": {"expanded": true}
  }
}
```

A property is a literal, a binding (`{"@path": ...}`, read from the state's
`$data`), an action (`{"event": {...}}`), or component ids for `Child` and
`ChildList` properties, whose components go in `$components`. `$state` sets
the root template's local state, so that a preview can show it expanded or
toggled; `$library` picks the library when two export the component.

There is no schema file: the engine derives each component's schema from
its template, and `craft-studio schema` prints it.

## Install

Craft Studio runs from a checkout of this repository and needs the Flutter
SDK (3.47 or newer), which renders the PNGs:

```sh
cd <labs>/craft/studio
flutter pub get
alias craft-studio="dart run $PWD/bin/craft_studio.dart"
craft-studio --help
```

For instant start-up, compile it, and tell it where the package is (the
renders run `flutter test` in it):

```sh
dart compile exe bin/craft_studio.dart -o ~/.local/bin/craft-studio
export CRAFT_STUDIO_HOME=<labs>/craft/studio
```

## With a coding agent

1. Give the agent the skills, for example for Claude Code in your project:
   `mkdir -p .claude/skills && cp -r <labs>/craft/studio/skills/craft-* .claude/skills/`.
   For other agents, copy them to where they load skills or rules, or point
   your `AGENTS.md` at the two `SKILL.md` files.
2. Ask for a UI: _"Create a Craft project in `ui/leave_card`: a leave
   request card with the employee, the dates, the status, approve and reject
   buttons, and a toggle for the history."_ With the skills, the agent runs
   `craft-studio init`, edits the files, and runs
   `craft-studio check <dir> --render <dir>/.craft-studio/render --json`
   until it is clean, looking at the PNGs.
3. Watch it happen: `craft-studio preview <dir>` and open the URL it
   prints.

## Commands

| Command                                                                                              | What it does                                                                                                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `init <dir> [--force]`                                                                               | Writes a starter project: a library, `tests.json` and a `.gitignore` for render output.                                                                                                                                                           |
| `check <dir> [--json] [--strict]`                                                                    | Checks the files, every library and every sample state, and expands each state at three widths. Exit 0 means no errors (`--strict`: no warnings either). A directory without libraries is a `missing-file` error, so `--json` always prints JSON. |
| `check <dir> --render <out> [filters]`                                                               | The same, plus the renders of `render` and what they find, in one call.                                                                                                                                                                           |
| `render <dir> [--out <out>] [--json] [-v] [filters]`                                                 | Renders each cell (state × size × mode) to `<out>/<state>__<size>__<mode>.png` and writes `<out>/index.json` with every cell's size and every diagnostic. Default `<out>`: `<dir>/.craft-studio/render`.                                          |
| `watch <dir> [--render <out>\|none] [filters]`                                                       | Checks and renders again on every change of a project file, printing one JSON line per version.                                                                                                                                                   |
| `preview <dir> [--port 8130] [--json] [--remote [--host <address>] [--allow-host <name>]] [filters]` | Serves a live page of every cell on `http://127.0.0.1:<port>/` (or the next free port) that renders again and reloads when a project file changes. `--json` prints `{"url", "localUrl", "port"}` once serving.                                    |
| `schema <dir>`                                                                                       | Prints each component's A2UI catalog schema, as the engine derives it: what the agent sees.                                                                                                                                                       |

File names use the state's slug, with `-2`, `-3`, ... added when states share one.
Filters: `--states a,b` (names or their slugs), `--sizes compact,medium,expanded`
or widths such as `--sizes 412`, `--modes light,dark`, `--scale 2` (pixels
per logical pixel). Exit codes: 0 ok, 1 errors found, 64 usage, 69
unavailable (no Flutter SDK).

**Viewing the preview from another machine**: `craft-studio preview <dir>
--remote` serves on all interfaces and prints
`http://<this-host>:<port>/?token=<token>`. Every request needs the token:
the first visit sets it as an HttpOnly cookie and redirects to `/`, which
drops it from the address bar; add `--allow-host <name>`
when browsers reach this machine by another name. Or keep the default and
forward the port with `ssh -L <port>:localhost:<port> <host>`. Don't put a
proxy of your own in front of the preview.

`check --json` prints:

```json
{
  "ok": false,
  "errorCount": 1,
  "warningCount": 0,
  "diagnostics": [
    {
      "severity": "error",
      "code": "unknown-widget",
      "message": "\"Txt\" is neither a widget nor a function here: ...",
      "file": "card.craft",
      "line": 7,
      "column": 3,
      "hint": "Did you mean \"Text\"?"
    }
  ]
}
```

A diagnostic about one sample state has its `state`; one found in a render,
its `cell`. With `--render`, the output is `index.json`: the same fields,
plus `project`, `out`, `rendered` and `cells` (`id`, `state`, `size`,
`width`, `mode`, `file`, `height`).

## Diagnostics

| Code                      | Severity       | Meaning                                                                                               |
| ------------------------- | -------------- | ----------------------------------------------------------------------------------------------------- |
| `missing-file`            | error, warning | No `.craft` file (error) or no `tests.json` (warning).                                                |
| `invalid-json`            | error          | `tests.json` is not JSON.                                                                             |
| `invalid-tests`           | error          | A sample state is not an object with a `component`, or a `$` key has the wrong type.                  |
| `invalid-library-name`    | error          | A file name that is no library name.                                                                  |
| `parse-error`             | error          | The library doesn't parse; the `hint` suggests a fix.                                                 |
| `limit-exceeded`          | error          | The library, or a sample state's `$state`, is beyond the engine's limits.                             |
| `unknown-import`          | error          | An import of a library the project doesn't have.                                                      |
| `unknown-widget`          | error          | A call that names neither a widget nor a function.                                                    |
| `unknown-arg`             | error, warning | An argument a building block or a function doesn't take (error), or a template never reads (warning). |
| `invalid-value`           | error          | A literal outside its argument's format or range: a name, a length, a count, insets, a color, a date. |
| `wrong-kind`              | error          | A value where a building block takes a widget, a list of widgets, a handler or a builder.             |
| `unknown-icon`            | error          | An icon name that `Icon` doesn't have.                                                                |
| `undeclared-state`        | error, warning | A setter (error) or a read (warning) of state the template doesn't declare.                           |
| `theme-reference`         | error          | A `theme.` reference, which has no value yet.                                                         |
| `data-reference`          | warning        | A `data.` reference, absent in A2UI components.                                                       |
| `unknown-media`           | error          | A `media.` property that doesn't exist.                                                               |
| `unused-widget`           | warning        | A private widget that nothing uses.                                                                   |
| `unknown-component`       | error          | A sample state of a component that no library (or not the state's `$library`) declares.               |
| `component-not-exported`  | error          | A sample state of a private widget.                                                                   |
| `component-unavailable`   | error          | A component whose library's requirements aren't met.                                                  |
| `ambiguous-component`     | error          | More than one library exports the component; add `$library`.                                          |
| `unknown-prop`            | warning        | A property the template never reads.                                                                  |
| `prop-type`               | warning        | A property whose value doesn't fit its kind in the derived schema.                                    |
| `state-override`          | error          | `$state` sets a key the template's state doesn't have.                                                |
| `render-error`            | error          | Expanding or rendering a sample state failed.                                                         |
| `geometry-overflow`       | error          | Flutter reports a layout overflow.                                                                    |
| `geometry-outside-frame`  | warning        | Part of the component lies past the edge of the frame.                                                |
| `geometry-text-truncated` | warning        | A text is cut off at its `maxLines`.                                                                  |

## How it works

- **The checker** (`lib/src/check/`) parses each library with the engine,
  registers it in a `TemplateRegistry` with the building blocks' metadata
  (`building_blocks.g.dart`, generated from `a2ui_craft_building_blocks` by
  `test/vocabulary_test.dart`), walks every declaration, checks each sample
  state against the interface the engine derives (`templateInterfaces`),
  and expands each state with `CraftRuntime` at the compact, medium and
  expanded widths. No Flutter, so it takes milliseconds.
- **Renders** (`lib/src/render/`) run in a `flutter test` process
  (`tool/render_worker.dart`) that the CLI starts once per command and
  feeds jobs through files. Each cell is an A2UI surface with a
  `templateCatalog` of the component's library, in a `MaterialApp` with the
  light or dark theme, measured after layout and written as a PNG. Fonts
  are Roboto and Material Icons from the Flutter SDK.
- **The preview** (`lib/src/preview/`) is a `dart:io` server that answers
  only GET and HEAD requests addressed to `127.0.0.1:<port>` or
  `localhost:<port>` (which keeps out other machines and DNS rebinding), with a strict Content-Security-Policy. It
  renders the project with one worker, again on each change, and tells the
  page over server-sent events. The page is plain HTML, CSS and JavaScript
  with no build step.

## Status

Compared with the prototype it comes from, this version:

- runs on this repository's engine and building blocks, and renders with
  Flutter only. The prototype's web renderer, its side-by-side web and
  Flutter comparison and its interactive live mode are not part of it;
- leaves out the prototype's host themes and token-based lints (theme
  references aren't defined yet), and its toggle-stability lints;
- has no AI review of the renders.

## Development

```sh
flutter pub get
flutter test
dart analyze --fatal-infos
```

The tests run the CLI as a user does, render with Flutter, and render the
[example app](../examples/flutter_app/)'s flight card end to end. After a
change to the building blocks' arguments or icons, regenerate the
checker's copy with `UPDATE_VOCABULARY=1 flutter test test/vocabulary_test.dart`.
