# The Craft language

This is a reference for template authors: what you can write in a `.craft`
file in this preview, with an example for each construct. Each section links
to the blueprint that specifies it exactly; when this page and a blueprint
disagree, the blueprint is right. [getting-started.md](getting-started.md)
shows how an app loads the files.

Craft started as a fork of [Remote Flutter Widgets](https://pub.dev/packages/rfw)
(RFW) and keeps its syntax; it adds qualified names, `export`, `absent`,
`call`, `...if`, `let`, `event.<parts>`, media references and a standard
library, and replaces RFW's name lookup and runtime.

Every example on this page is checked by the example app's tests: it parses,
registers with the core building blocks and renders without errors.

## Libraries

A file is a **library**: imports, then declarations. The app registers each
library under a name, such as `travel`.

```craft
import core;
import ui;

// Private: only this library can use it.
widget Price = Text(text: concat(a: "$", b: args.amount), weight: "bold");

// Exported: a component the agent can use, and a widget other libraries can
// import.
export widget Offer = ui::Card(child: Row(gap: 8, children: [
  Text(text: args.title),
  Price(amount: args.price),
]));
```

- `import core;` brings in the building blocks (`Row`, `Text`, `Button`,
  ...) under their bare names. The standard functions (`concat`, `add`, ...)
  need no import.
- Names from any other import are **qualified**: `ui::Card`, never a bare
  `Card`. So a new widget in an imported library can't change what your
  template means. A bare name means the library's own declaration, else
  core's.
- `export` makes a declaration visible to libraries that import this one,
  and makes it a component of the library's catalog. The others are private.
- Imports aren't transitive: import every library you use.
- A declaration never refers to itself: `widget Button = Button(...)` wraps
  core's `Button`, and the library's other declarations get the wrapper.
  Templates can't call themselves, directly or through others.

Comments are `// ...` and `/* ... */`. Line breaks may be LF, CR LF or CR.

Blueprints: [libraries and names](../blueprints/features/craft_libraries_and_names.blueprint.md),
[text format](../blueprints/features/craft_text_format.blueprint.md).

## Declarations

`widget Name = <root>;` declares a template. The root is a widget call, a
`switch` that gives one, or a `let` (below). A template may have **initial
state**, a map between its name and `=`:

```craft
import core;

widget Hello = Text(text: "Hello");

widget Counter { count: 0, open: false } = Button(
  child: Text(text: concat(a: "Clicked ", b: state.count)),
  onPressed: set state.count = add(a: state.count, b: 1),
);
```

A template reads what it is given through references:

| Reference         | Reads                                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------------------------ |
| `args.name.parts` | the arguments of the call; for a component, the agent's properties                                     |
| `state.key.parts` | this template's local state                                                                            |
| `data.parts`      | the runtime's data; absent for A2UI components, which see only their properties                        |
| `media.property`  | the surface the template renders on ([Media](#media))                                                  |
| `event.parts`     | the arguments of the event that fires a handler, only inside a handler ([Handlers](#handlers))         |
| `item.parts`      | the item of an enclosing `...for item in ...`, or the argument of an enclosing builder `(item) => ...` |

A part is a name (a key of a map), a string (`args."first name"`) or an
integer (an index of a list): `args.flights.0.from.code`. Reading something
that isn't there gives `absent`, never an error.

Blueprint: [runtime](../blueprints/features/craft_runtime.blueprint.md),
requirements 4, 5 and 10.

## Values

| Value   | Example                              | Result                               |
| ------- | ------------------------------------ | ------------------------------------ |
| integer | `-3`                                 | `-3`                                 |
|         | `0xFF`                               | `255`                                |
| double  | `1.5`                                | `1.5`                                |
|         | `2e3`                                | `2000.0`                             |
| string  | `"caf\u00E9"`                        | `'café'`                             |
| boolean | `true`                               | `true`                               |
| list    | `[1, "two", [3]]`                    | `[1, "two", [3]]`                    |
| map     | `{label: "Gold", "price (USD)": 12}` | `{label: "Gold", "price (USD)": 12}` |
| absent  | `absent`                             | `absent`                             |

Strings take double or single quotes and backslash escapes such as `\n`,
`\"` and `\u00E9`.

Integers and doubles stay distinct (`2` is not `2.0`), but compare equal by
value. **Absent** stands for a missing value: an argument that wasn't passed,
a key that a map doesn't have, a function that has no answer
(`toInt(value: "ten")`). A building block treats an absent argument as not
given, so `color: absent` takes the default color, and a control whose
handler is absent is disabled. `null` isn't a value: a map entry written
`key: null` is dropped.

Blueprint: [functions](../blueprints/features/craft_functions.blueprint.md),
requirement 1.

## Widget calls

`Name(arg: value, ...)` calls a building block or a template. A template's
arguments are evaluated only when it reads them, in the scope of the call.
Building blocks ignore arguments they don't take, and a template sees an
argument it isn't given as absent: a misspelled argument is not an error, so
test your templates (see the example's `templates_test.dart`).

A **widget builder**, `(item) => Widget(...)`, is a widget made later for a
value: `LazyList` builds one for each item in view. Read the builder's
argument with parts (`item.title`); a bare `item` doesn't parse:

```craft rejected
import core;

widget Names = LazyList(items: args.names, builder: (name) => Text(text: name));
```

```craft
import core;

widget Inbox = LazyList(height: 320, items: args.mails, builder: (mail) => Column(children: [
  Text(text: mail.subject, weight: "semibold"),
  Text(text: mail.from, variant: "caption"),
]));
```

The building blocks, their arguments, value formats, sizes and events are in
the [building blocks blueprint](../blueprints/features/craft_building_blocks.blueprint.md).
Two things to know: sizes are logical pixels, `"fill"` or `"hug"`; and a
field's `label` (`TextInput`, `Select`, `DatePicker`) is shown above it and
names it for assistive technology. `Select` options are strings or
`{label, value}` pairs: the user sees the label, the template gets the value.

## switch

`switch input { key: value, ..., default: value }` picks the value of the
first key equal to the input (with the equality of `equals`), else the
`default`, else absent. Only the chosen value is evaluated.

```craft
import core;

widget StatusPill = Box(
  padding: [2, 8],
  cornerRadius: 12,
  color: switch args.status { "onTime": "#FF137333", "delayed": "#FFB06000", default: "#FF5F6368" },
  child: Text(text: switch args.status { "onTime": "On time", "delayed": "Delayed", default: "Unknown" }, color: "#FFFFFFFF"),
);

widget Message = switch args.error {
  absent: Text(text: "All good"),
  default: Text(text: args.error, color: "#FFB3261E"),
};
```

There is no `if` expression: write `switch cond { true: a, default: b }`.

Blueprint: [runtime](../blueprints/features/craft_runtime.blueprint.md),
requirement 7.

## Lists: `...for` and `...if`

Inside a list, `...for item in list: element` adds one element per item, and
`...if condition: element` adds the element only when the condition is
`true`. They nest, which filters a list:

```craft
import core;

widget Itinerary = Column(gap: 4, children: [
  Text(text: args.title, variant: "title"),
  ...for leg in args.legs: Text(text: concat(a: leg.from, b: concat(a: " to ", b: leg.to))),
  ...if isSet(value: args.note): Text(text: args.note, variant: "caption"),
  ...for seat in args.seats: ...if seat.free: Text(text: seat.number),
]);
```

There is no `else`: add a second `...if` with the opposite condition. A
`...for` over something that isn't a list adds nothing. These work in every
list, not only lists of widgets: `[...for o in owners: trim(value: o)]` is a
list of strings.

Blueprints: [language extensions](../blueprints/features/craft_language_extensions.blueprint.md),
requirements 3 and 7; [runtime](../blueprints/features/craft_runtime.blueprint.md),
requirement 6.

## let

A declaration's body may start with `let name = value, ... in <root>`. Each
use of a name stands for its value, so a rule written once can be used
several times:

```craft
import core;

widget Seats = let
  count = toInt(value: args.count),
  valid = orElse(value: and(a: greaterThanOrEqual(a: count, b: 1), b: lessThanOrEqual(a: count, b: 9)), otherwise: false),
  hint = Text(text: "1 to 9 seats", variant: "caption")
in Column(children: [
  TextInput(label: "Seats", value: args.count, invalid: not(value: valid), onChanged: args.setCount),
  ...if not(value: valid): hint,
]);
```

- `let` comes only at the start of a declaration's body, once.
- A value sees the names before it, and nothing from inside the body: in
  `let n = item.name in ...`, `item` is not the loop variable of a `...for`
  in the body (it reads as host metadata, `item.name`, which is absent).
- A name may stand for a widget, a value or a handler.

Blueprint: [language extensions](../blueprints/features/craft_language_extensions.blueprint.md),
requirement 4.

## Handlers

A building block's handler argument (`onPressed`, `onChanged`) takes a
handler. A handler that isn't there (`absent`) disables the control.

| Handler                   | When it fires                                                                                                              |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `set state.key = value`   | sets the template's state at `key` (and parts after it) to `value`                                                         |
| `event "name" { ... }`    | sends a template event with those arguments, merged with the event's arguments, which win; on A2UI, an action named `name` |
| `args.onSave`             | runs a handler the caller passed: on A2UI, the agent's action or a two-way setter                                          |
| `call handler { ... }`    | fires `handler` with the event's arguments merged with those, which win                                                    |
| `[handler, handler, ...]` | fires each, in order                                                                                                       |

```craft
import core;

widget Rating { stars: 0 } = Row(children: [
  ...for n in [1, 2, 3, 4, 5]: Button(
    variant: "text",
    child: Icon(name: switch greaterThanOrEqual(a: state.stars, b: n) { true: "star", default: "starOff" }),
    onPressed: [set state.stars = n, event "rated" { stars: n }],
  ),
]);

widget Search { query: "" } = Column(children: [
  TextInput(label: "Search", value: state.query, onChanged: set state.query = event.value),
  Button(
    child: Text(text: "Search"),
    onPressed: switch state.query { "": absent, default: call args.onSearch { query: state.query } },
  ),
]);
```

- **When values are computed.** A handler's values are computed when the
  template renders, so they see the state and arguments of that render. A
  handler whose payload reads `event` (a setter's value, or the arguments of
  `event` or `call`) is computed when it fires instead: `event` reads the
  event's arguments, `state` the state as it was when the firing began (so
  setters fired together don't see each other's changes), and arguments,
  `data` and `media` are those of the render. `set state.query = event.value`
  keeps what a field types.
- **Event arguments.** Each control says what it fires with: a
  `TextInput`'s `onChanged` fires with `{value: text}`, a `Checkbox` with
  `{value: checked}`, a `Select` with `{value: option}`; a `Button` fires
  with none. Read them with `event.value`.
- **A2UI two-way binding.** When the agent binds a component's property `p`
  to its data model, A2UI passes a setter `setP` (`value` gives `setValue`).
  Firing it writes the event's `value` to the bound path:
  `onChanged: args.setValue` writes what the user picked, and
  `call args.setTier { value: "" }` writes `""`.
- **Several writes from one change.** A list fires in order, and `call`
  can compute a value from the event:

  ```craft
  import core;

  widget ModeField = Select(
    label: "Mode",
    value: args.mode,
    options: [{label: "Standard", value: "STANDARD"}, {label: "Locked", value: "LOCKED"}],
    onChanged: [
      args.setMode,
      call args.setTier { value: switch event.value { "LOCKED": "", default: absent } },
    ],
  );
  ```

  Picking `Locked` writes `LOCKED` as the mode and clears the tier; picking another mode
  leaves the tier alone, since a setter fired with an absent `value` writes
  nothing.

Blueprints: [runtime](../blueprints/features/craft_runtime.blueprint.md),
requirements 8, 9 and 14; [A2UI integration](../blueprints/features/craft_a2ui_integration.blueprint.md),
requirements 5 and 6.

## Local state

- State belongs to the template that declares it. A template without initial
  state has no state: its `state.x` reads absent and its setters fail. To let
  a child change your state, pass it a setter as an argument.
- A setter can only replace a key that the state already has (or an index
  inside a list); declare every key in the initial state.
- State follows the template's **position** in the tree, not its data. When
  an item is inserted before it in a `...for`, the template moves to the next
  position and starts again from its initial state, while the template that
  now has its old position gets its state. A template that leaves the tree
  and comes back starts again too.
  `LazyList` keys items by their `id`, so state in a `LazyList` item follows
  the item.
- State survives new arguments from the agent, and resets when the library is
  registered again.
- Agent-visible values belong in the data model, through two-way bound
  properties; state is for what only the template cares about, such as
  whether details are expanded.

Blueprint: [runtime](../blueprints/features/craft_runtime.blueprint.md),
requirement 10.

## Functions

Functions are called with named arguments, like widgets: `add(a: 1, b: 2)`.
A function given an argument of the wrong kind, or an absent one it needs,
gives absent rather than failing. The host may add functions under qualified
names (`fmt::price`), callable from libraries that import `fmt`.

| Function                                                           | Example                                                            | Result                |
| ------------------------------------------------------------------ | ------------------------------------------------------------------ | --------------------- |
| `add`, `subtract`, `multiply`                                      | `add(a: 2, b: 3)`                                                  | `5`                   |
|                                                                    | `multiply(a: 2, b: 1.5)`                                           | `3.0`                 |
| `divide` (always a double)                                         | `divide(a: 7, b: 2)`                                               | `3.5`                 |
|                                                                    | `divide(a: 1, b: 0)`                                               | `absent`              |
| `mod` (never negative)                                             | `mod(a: -7, b: 3)`                                                 | `2`                   |
| `min`, `max`, `abs`                                                | `max(a: 2, b: 7)`                                                  | `7`                   |
| `round` (halves away from zero), `floor`, `ceil`                   | `round(value: 2.5)`                                                | `3`                   |
| `greaterThan`, `lessThan`, `greaterThanOrEqual`, `lessThanOrEqual` | `lessThan(a: 1, b: 2)`                                             | `true`                |
|                                                                    | `lessThan(a: absent, b: 2)`                                        | `absent`              |
| `equals`, `notEquals` (never absent)                               | `equals(a: 1, b: 1.0)`                                             | `true`                |
|                                                                    | `equals(a: "5", b: 5)`                                             | `false`               |
| `and`, `or`, `not`                                                 | `and(a: true, b: false)`                                           | `false`               |
|                                                                    | `or(a: true, b: absent)`                                           | `absent`              |
| `concat` (shows numbers and booleans; absent shows nothing)        | `concat(a: "Gate ", b: 12)`                                        | `"Gate 12"`           |
|                                                                    | `concat(a: 12.0, b: absent)`                                       | `"12"`                |
| `trim`                                                             | `trim(value: "  a b ")`                                            | `"a b"`               |
| `length` (of a string or a list)                                   | `length(value: [1, 2, 3])`                                         | `3`                   |
| `split`                                                            | `split(value: "a,b,,c", separator: ",")`                           | `["a", "b", "", "c"]` |
| `join`                                                             | `join(list: ["a", 1, true], separator: "-")`                       | `"a-1-true"`          |
| `replace` (literal)                                                | `replace(value: "a.b.c", search: ".", replacement: "/")`           | `"a/b/c"`             |
| `regex` (whether the pattern matches somewhere)                    | `regex(value: "user:ana@example.com", pattern: "^user:[^@]+@")`    | `true`                |
| `regexFind` (the first match)                                      | `regexFind(value: "Flight UA 523", pattern: "[0-9]+")`             | `"523"`               |
| `regexCapture` (the groups of the first match)                     | `regexCapture(value: "UA 523", pattern: "([A-Z]+) ([0-9]+)")`      | `["UA", "523"]`       |
| `regexReplace`                                                     | `regexReplace(value: "a  b   c", pattern: " +", replacement: " ")` | `"a b c"`             |
| `toInt` (a whole decimal number, else absent)                      | `toInt(value: "42")`                                               | `42`                  |
|                                                                    | `toInt(value: "4.2")`                                              | `absent`              |
| `toNumber`                                                         | `toNumber(value: "4.2")`                                           | `4.2`                 |
| `dateToDays` (days since 1970-01-01 of a `YYYY-MM-DD` date)        | `dateToDays(value: "1970-01-02")`                                  | `1`                   |
|                                                                    | `dateToDays(value: "2026-02-30")`                                  | `absent`              |
| `daysToDate`                                                       | `daysToDate(value: 20454)`                                         | `"2026-01-01"`        |
| `daysBetween`                                                      | `daysBetween(from: "2026-12-07", to: "2026-12-18")`                | `11`                  |
| `contains`                                                         | `contains(list: ["GOLD", "SILVER"], value: "GOLD")`                | `true`                |
| `listWith` (adds a value that isn't there yet)                     | `listWith(list: ["a"], value: "b")`                                | `["a", "b"]`          |
| `listWithout`                                                      | `listWithout(list: ["a", "b", "a"], value: "a")`                   | `["b"]`               |
| `isSet`                                                            | `isSet(value: "")`                                                 | `true`                |
| `orElse`                                                           | `orElse(value: absent, otherwise: "-")`                            | `"-"`                 |
| `atLeast` (compares size classes)                                  | `atLeast(a: media.width, b: "medium")` on a phone                  | `false`               |

A regex pattern is a subset of JavaScript's (with the `u` flag) that runs in
linear time: no backreferences or lookarounds. A pattern outside it is an
error, not absent.

The engine also offers introspection functions, for templates that adapt to
the host: `hasWidget(name: "maps::Map")`, `hasWidgetArg`, `hasFunction`,
`hasFunctionArg`, `hasArg`, `meta`, `runtimeVersion()` and `appVersion()`
([template registry](../blueprints/features/craft_template_registry.blueprint.md),
requirements 3 to 6).

**The absent trap.** A comparison or a logic function with an absent
operand gives absent, and `switch absent { true: ..., default: ... }` takes
the default. So a check like `switch greaterThan(a: toInt(value: args.count), b: 0) { false: "Enter a number", default: absent }`
says nothing when the field holds `"ten"`. Decide what absent means with
`orElse`, as the `Seats` example above does.

Blueprints: [functions](../blueprints/features/craft_functions.blueprint.md)
(every function, exactly), [media](../blueprints/features/craft_media_context.blueprint.md),
requirement 4.

## Media

`media.width` is the width class of the surface the template renders on:
`compact` (below 600 logical pixels), `medium` (to 840), `expanded` (to
1200), `large` (to 1600) or `extraLarge`. `media.height` is `compact`
(below 480), `medium` (to 900) or `expanded`; `media.orientation` is
`portrait` or `landscape`; `media.platform` is `android`, `ios`, `web`,
`macos`, `windows`, `linux` or `fuchsia`; `media.reducedMotion` is a boolean.
Compare classes with `atLeast`:

```craft
import core;

widget Endpoints = switch atLeast(a: media.width, b: "medium") {
  true: Row(gap: 16, children: [Text(text: args.from), Text(text: args.to)]),
  default: Column(children: [Text(text: args.from), Text(text: args.to)]),
};
```

A2UI components measure the space they get, so a card in a narrow pane is
`compact` on a tablet too. Without a media context (a host that gives none)
every `media` reference is absent, so write a `default`.

Blueprint: [media context](../blueprints/features/craft_media_context.blueprint.md).

## Components and the agent

Each exported template of a catalog's library is a component, with a JSON
schema derived from how the template uses its arguments: an argument passed
to a `Text`'s `text` is a `DynamicString`, one placed as a child a `Child`,
one used as a handler an `Action`, and one read with parts or passed only to
functions a `DynamicValue`. A template that reads `args.isValid` or
`args.validationErrors` takes A2UI `@checks`, and receives their results in
those two arguments.

Blueprint: [A2UI integration](../blueprints/features/craft_a2ui_integration.blueprint.md).

## Limits

The engine bounds every library and every render, so an untrusted template
can't hang or crash the app. Within the default budget a render can still
be slow in the worst case (about a second for `trim`, `concat` or comparisons
of long strings in a loop). A library may have at most 1,000 declarations and
nest 100 levels deep; a string is at most 64 KiB; one render may take at
most 100,000 evaluation steps and make 100,000 nodes. These are the
defaults; a host can change them. A render that runs out shows one error
placeholder for the whole component.

Blueprint: [limits](../blueprints/features/craft_limits.blueprint.md).

## Theme and reserved words

`theme.<parts>` parses but has no meaning yet: evaluating it is an error, so
the template renders an error placeholder. Use literal colors, or a host
function.

```craft placeholder
import core;

widget Title = Text(text: args.title, color: theme.color.primary);
```

These words have a fixed meaning; avoid them as the names of loop
variables, builder arguments, `let` bindings or libraries: `absent`, `args`,
`call`, `data`, `event`, `false`, `media`, `set`, `state`, `theme`, `true`,
and the keywords `default`, `for`, `import`, `in`, `null`, `switch` and
`widget`.
