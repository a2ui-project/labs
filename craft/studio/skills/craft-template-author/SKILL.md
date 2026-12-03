---
name: craft-template-author
description: Writes Craft template libraries for A2UI - `.craft` files composed from the core building blocks, with sample states in `tests.json` - for cards, forms, lists and other components an agent shows. Use when asked to create or change a Craft template, or to fix `craft-studio check` diagnostics.
---

# Writing Craft templates

Craft templates are UI components written ahead of time in a small
declarative language. An agent uses each exported template as an A2UI
catalog component; the app renders it natively. Templates are data, not
code: they compose a fixed set of **building blocks**, keep local UI state,
call standard functions and fire handlers. Nothing else.

Verify everything with `craft-studio` (the **craft-studio** skill):
`craft-studio check <dir> --json` must report no errors. The full
references are the
[language guide](https://github.com/a2ui-project/labs/blob/main/craft/docs/language.md)
and the
[building blocks blueprint](https://github.com/a2ui-project/labs/blob/main/craft/blueprints/features/craft_building_blocks.blueprint.md);
this skill is the part you need most of the time.

## A first template

`craft-studio init` writes this library; start from it:

```craft
import core;

// A task card. The agent passes the task's fields and an action for "Done";
// whether the notes show is local state.
export widget TaskCard { open: false } = Box(
  width: "fill",
  padding: 16,
  cornerRadius: 12,
  border: {width: 1, color: "#FFDADCE0"},
  child: Column(gap: 8, crossAxisAlignment: "stretch", children: [
    Row(gap: 8, crossAxisAlignment: "center", children: [
      Icon(name: "check", label: "Task"),
      Box(flex: 1, child: Text(text: args.title, variant: "title")),
      Text(text: args.due, variant: "caption"),
    ]),
    ...if state.open: Text(text: orElse(value: args.notes, otherwise: "No notes")),
    Row(gap: 8, mainAxisAlignment: "end", children: [
      Button(
        variant: "text",
        child: Text(text: switch state.open { true: "Hide notes", default: "Show notes" }),
        onPressed: set state.open = not(value: state.open),
      ),
      Button(child: Text(text: "Done"), onPressed: args.onDone),
    ]),
  ]),
);
```

- `import core;` brings in the building blocks (`Row`, `Text`, ...) by bare
  name. Standard functions (`concat`, `not`, ...) need no import.
- `export widget` makes a component the agent can use; plain `widget` is a
  private helper of this library.
- `args.title` is a property the agent passes. `{ open: false }` is local
  state, changed only by `set state.open = ...` in a handler.
- `...if state.open: <element>` adds a list element only when the condition
  is `true`.

## Libraries and names

- A project's libraries are its `.craft` files: `ui.craft` is `ui`. A
  library imports others with `import ui;` and calls their **exported**
  widgets qualified: `ui::Card(...)`. Never a bare `Card`. Imports aren't
  transitive.
- A declaration has exactly one root: a widget call, a `switch` that gives
  one, or `let ... in <root>`. It ends with `;`.
- Templates can't call themselves. `widget Button = Button(...)` wraps
  core's `Button`.

## Values and references

- Literals: `12`, `1.5`, `"text"` (one line; `\n` escapes are fine),
  `true`, lists `[1, 2]`, maps `{label: "Gold", count: 2}`, `absent` (no
  value: an argument given `absent` takes its default; a handler that is
  `absent` disables its control).
- References: `args.x`, `state.x`, `media.width`, `event.value` (in a
  handler), and the variable of an enclosing `...for x in ...` or builder
  `(x) => ...`. Go deeper with dots: `args.flight.from.code`, `args.items.0`.
  A bare name such as `title` is read as a widget call and fails: write
  `args.title`. A missing value is `absent`, never an error.
- **No operators**: no `!`, `&&`, `==`, `+`, `?:`, no interpolation. Use
  functions: `not(value: x)`, `and(a:, b:)`, `equals(a:, b:)`,
  `add(a:, b:)`, `concat(a: "Gate ", b: args.gate)`.
- `theme.*` references have no value yet: use literal colors
  `"#RRGGBB"`/`"#AARRGGBB"`.

## Choosing: switch, ...if, ...for, let

```craft
import core;

widget Status = Text(
  text: switch args.status { "onTime": "On time", "delayed": "Delayed", default: "Unknown" },
  color: switch args.status { "delayed": "#FFE37400", default: "#FF1E8E3E" },
);

export widget Legs = Column(gap: 4, children: [
  Status(status: args.status),
  ...for leg in args.legs: Text(text: concat(a: leg.from, b: concat(a: " to ", b: leg.to))),
  ...if isSet(value: args.note): Text(text: args.note, variant: "caption"),
]);
```

- `switch value { key: result, ..., default: result }`: quote string keys.
  There is no `if` expression: `switch cond { true: a, default: b }`.
- `...for` and `...if` work only as elements of a list, and nest. There is
  no `else`: add a second `...if` with `not(...)`.
- `let a = ..., b = ... in <root>` names values at the start of a body.
- **The absent trap**: comparisons and logic give `absent` when an operand
  is absent, and `switch absent` takes the `default`. Decide what absent
  means with `orElse(value: ..., otherwise: false)`.

## Handlers and state

```craft
import core;

export widget Rating { stars: 0 } = Row(gap: 4, crossAxisAlignment: "center", children: [
  ...for n in [1, 2, 3, 4, 5]: Button(
    variant: "text",
    label: concat(a: n, b: " stars"),
    child: Icon(name: switch greaterThanOrEqual(a: state.stars, b: n) { true: "star", default: "starOff" }),
    onPressed: [set state.stars = n, call args.onRate { stars: n }],
  ),
  Text(text: concat(a: state.stars, b: " of 5"), variant: "caption"),
]);
```

- Handlers: `set state.k = value`, `event "name" { ... }`, a handler the
  agent passed (`args.onSave`), `call handler { extra: ... }`, and lists of
  them, fired in order.
- Controls fire with event arguments: `TextInput`, `Checkbox`, `Switch`,
  `Radio`, `Slider`, `Select` and `DatePicker` fire `onChanged` with
  `{value: ...}` (read `event.value`); `Button` fires with none.
- **State** belongs to the template that declares it, and a setter can only
  replace a key the initial state has: declare every key. To let a helper
  change your state, pass it a handler (`onToggle: set state.open = ...`).
- **Two-way binding**: when the agent binds property `p` to its data model,
  the template also gets `setP`; `onChanged: args.setValue` writes what the
  user typed. Keep agent-visible values in bound properties and use state
  only for what the template alone cares about (expanded, selected tab).

```craft
import core;

export widget Seats = let
  count = toInt(value: args.count),
  valid = orElse(value: and(a: greaterThanOrEqual(a: count, b: 1), b: lessThanOrEqual(a: count, b: 9)), otherwise: false)
in Column(gap: 4, crossAxisAlignment: "stretch", children: [
  Text(text: "Seats", variant: "label"),
  TextInput(label: "Seats", value: args.count, type: "number", invalid: not(value: valid), onChanged: args.setCount),
  ...if not(value: valid): Text(text: "1 to 9 seats", variant: "caption", color: "#FFB3261E"),
]);
```

## Building blocks

| Block        | Arguments                                                                                                                                                                    |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Row`        | `children`, `gap`, `mainAxisAlignment`, `crossAxisAlignment`, `width`, `height`                                                                                              |
| `Column`     | `children`, `gap`, `mainAxisAlignment`, `crossAxisAlignment`, `width`, `height`                                                                                              |
| `Stack`      | `children`, `alignment`, `width`, `height`                                                                                                                                   |
| `Box`        | `child`, `width`, `height`, `minWidth`, `maxWidth`, `minHeight`, `maxHeight`, `padding`, `margin`, `color`, `cornerRadius`, `border`, `alignment`, `clip`, `flex`, `opacity` |
| `ScrollView` | `child`, `direction`                                                                                                                                                         |
| `Grid`       | `children`, `minColumnWidth`, `gap`, `runGap`                                                                                                                                |
| `LazyList`   | `items`, `builder`, `direction`, `gap`, `width`, `height`                                                                                                                    |
| `Text`       | `text`, `variant`, `weight`, `color`, `align`, `maxLines`, `level`                                                                                                           |
| `Image`      | `url`, `label`, `fit`, `width`, `height`, `aspectRatio`                                                                                                                      |
| `Icon`       | `name`, `label`, `size`, `color`                                                                                                                                             |
| `Divider`    | `axis`, `thickness`, `color`                                                                                                                                                 |
| `Button`     | `child`, `onPressed`, `variant`, `label`                                                                                                                                     |
| `TextInput`  | `value`, `onChanged`, `label`, `placeholder`, `type`, `maxLength`, `invalid`                                                                                                 |
| `Checkbox`   | `value`, `onChanged`, `label`                                                                                                                                                |
| `Switch`     | `value`, `onChanged`, `label`                                                                                                                                                |
| `Radio`      | `value`, `onChanged`, `label`                                                                                                                                                |
| `Slider`     | `value`, `onChanged`, `label`, `min`, `max`, `steps`                                                                                                                         |
| `Select`     | `value`, `onChanged`, `label`, `options`, `placeholder`                                                                                                                      |
| `DatePicker` | `value`, `onChanged`, `label`, `min`, `max`                                                                                                                                  |

- **Sizes** (`width`, `height`) are logical pixels, `"fill"` or `"hug"`.
  A `Row` hugs by default; a `Column` fills its width. Inside a `Row` or a
  `Column`, `Box(flex: 1, child: ...)` takes the space left, and texts
  shrink and wrap instead of overflowing.
- `crossAxisAlignment` is `start` (default), `center`, `end` or `stretch`;
  `mainAxisAlignment` is `start`, `end`, `center`, `spaceBetween`,
  `spaceAround` or `spaceEvenly`. `alignment` (Box, Stack) is `topStart`,
  `center`, `bottomEnd` and the other six.
- `padding` and `margin` are a length, `[vertical, horizontal]` or
  `[top, end, bottom, start]`. `border` is `{width: 1, color: "#FFDADCE0"}`.
- `Text` `variant` is `display`, `title`, `body` (default), `label` or
  `caption`; `weight` is `regular`, `medium`, `semibold` or `bold`.
- `Button` `variant` is `filled` (default), `tonal`, `outlined` or `text`;
  its content is its `child`, and `label` names it for assistive technology.
- The `label` of `TextInput`, `Select` and `DatePicker` is for assistive
  technology only: show a `Text` above the field.
- `Icon` `name` is one of the names `craft-studio check` lists when you get
  one wrong (`check`, `close`, `star`, `arrowForward`, `send`, ...).
- `LazyList(items: args.mails, builder: (mail) => ...)` builds rows as they
  scroll into view; give it a `height` inside a scrolling surface.
- Colors are `"#RRGGBB"` or `"#AARRGGBB"`; without a color, blocks take the
  host's Material theme, so they follow light and dark mode.

## Responsive layouts

`media.width` is the width class of the space the component gets:
`compact` (under 600), `medium`, `expanded`, `large`, `extraLarge`.

```craft
import core;

export widget Endpoints = switch atLeast(a: media.width, b: "medium") {
  true: Row(gap: 16, children: [Text(text: args.from), Text(text: args.to)]),
  default: Column(gap: 4, children: [Text(text: args.from), Text(text: args.to)]),
};
```

## What the checker catches, and the fix

| Code                         | Usually means                                                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `parse-error`                | An operator, a bare name or a missing comma; read the `hint`.                                                      |
| `unknown-widget`             | A Flutter or HTML name (`Container`, `Expanded`), a typo, or a missing `import core;`.                             |
| `unknown-arg`                | An argument the block, function or template doesn't take; it would be ignored.                                     |
| `invalid-value`              | A literal outside its format (a variant, a length, a count, insets, a color); it would take the default.           |
| `wrong-kind`                 | A value where a block takes a widget, a list of widgets or a handler, such as `children: Text(...)` without `[ ]`. |
| `unknown-icon`               | An icon name `Icon` doesn't have.                                                                                  |
| `undeclared-state`           | `state.x` that the template doesn't declare.                                                                       |
| `unknown-prop` / `prop-type` | A sample state passes a property the template never reads, or of the wrong kind.                                   |
| `render-error`               | Expanding a state failed: a template whose root gives no widget, a bad regex.                                      |
| `geometry-*`                 | The render shows content past the frame, or text cut off.                                                          |
