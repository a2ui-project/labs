---
name: craft-studio
description: Drives the `craft-studio` CLI to build and verify Craft templates for A2UI - scaffold a project, check it, render every sample state at each size in light and dark mode to PNGs, look at them and iterate. Use whenever you create or change a Craft project (`.craft` libraries and `tests.json`).
---

# Building Craft templates with craft-studio

You edit the project's files; `craft-studio` tells you what is wrong and
shows you what you built. The **craft-template-author** skill has the
language and the building blocks.

## Setup (once)

`craft-studio --help` should work. If it doesn't, see the README in
`craft/studio/` of the labs checkout (it needs the Flutter SDK, which
renders the PNGs).

## The project

A directory with one or more `.craft` template libraries (`card.craft` is
the library `card`; libraries import each other by these names) and
`tests.json`, the named sample states:

```json
{
  "typical": {
    "component": "TaskCard",
    "title": "Book flights",
    "onDone": {"event": {"name": "done"}}
  },
  "notes-open": {
    "component": "TaskCard",
    "title": "A long title that wraps onto a second line",
    "notes": "...",
    "$state": {"open": true}
  }
}
```

Every key besides `component` and the `$` keys is a property, as the agent
would send it: a literal, `{"@path": "/user/name"}` (read from `$data`), an
action `{"event": {"name": "..."}}`, or component ids for child properties
(the components go in `$components`). `$state` sets the root template's
local state for that state only, to show an expanded or toggled look.
`$library` names the library when two export the same component.

## The loop

1. **Scaffold** (new projects): `craft-studio init <dir>` writes a working
   library, `tests.json` and a `.gitignore` for render output.
2. **Edit** the files for the request. Give `tests.json` 2 to 4 states:
   typical, long text, minimal (optional properties left out), and one per
   status or mode. Name states without spaces (`long-text`): the name starts
   the PNG file names.
3. **Check and render in one call**:
   `craft-studio check <dir> --render <dir>/.craft-studio/render --json`
   - Exit 0 means no errors. The JSON has `ok`, `errorCount`,
     `warningCount`, `diagnostics` (`severity`, `code`, `message`, `file`,
     `line`, `column`, `state`, `cell`, `hint`) and `cells` (`id`, `file`,
     `width`, `height`).
   - Fix every error (the `hint` usually says how) and every warning that
     applies. `render-error` comes from expanding or rendering a state;
     `geometry-*` from measuring the rendered layout (outside the frame,
     text cut off).
   - Narrow it while iterating: `--states typical --sizes compact --modes
light` (sizes: `compact`, `medium`, `expanded` or a width such as
     `412`).
   - Without PNGs, in about a second: `craft-studio check <dir> --json`.
4. **Look** at the PNGs (`<state>__<size>__<mode>.png`): at least compact
   light and dark for every state, and expanded when the layout changes with
   width. Text readable in both modes, nothing cut off or overflowing,
   alignment as intended, controls where the user expects them.
5. **Iterate** from step 2 until the check is clean and the renders look
   right. For many edits, run `craft-studio watch <dir>` in the background:
   it checks and renders again on every save and prints one JSON line per
   version.
6. **Show the human**: start `craft-studio preview <dir> --json` once, in
   the background; it prints `{"url", "localUrl", "port"}` when serving
   (default `http://127.0.0.1:8130/`) and reloads on every save. When their
   browser is on another machine, use `--remote` and give them the full URL
   with its `?token=`, or have them forward the port with `ssh -L`. Never
   write a proxy or port forwarder of your own. Stop it with Ctrl-C (or by
   ending the process you started; leave previews you didn't start alone).
7. **Know what the agent sees**: `craft-studio schema <dir>` prints each
   component's A2UI schema, which the engine derives from how the template
   uses its arguments.

## Rules of thumb

- Don't claim a template works without a clean check and a look at the
  renders.
- Renders and the preview are static: buttons don't respond. Show other local states with
  `$state`.
- The files are the source of truth: don't commit render output
  (`.craft-studio/` is ignored by the `.gitignore` that `init` writes).
- Exit codes: 0 ok, 1 errors found, 64 usage, 69 unavailable (no Flutter
  SDK).
