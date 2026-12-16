---
feature_name: craft_building_blocks
module_blueprints:
  - craft_engine
dependencies: []
date_added: 2026-12-02
---

# **Building Blocks Feature Blueprint**

This document specifies the core building blocks: the primitives that templates draw with. Templates compose them into components; an agent never sees them (see the module blueprint). There are nineteen: seven for layout (`Row`, `Column`, `Stack`, `Box`, `ScrollView`, `Grid`, `LazyList`), four for content (`Text`, `Image`, `Icon`, `Divider`) and eight controls (`Button`, `TextInput`, `Checkbox`, `Switch`, `Radio`, `Slider`, `Select`, `DatePicker`).

A template must look and behave the same on every host, so this document pins down what a block does with each argument: the value formats, the defaults, how big a block is and where it puts its children, in logical pixels, what each control fires, and what assistive technology is told. It does not pin down pixels a framework draws (colors of a control's states, ink effects, focus rings, fonts): those are the host's.

Theme references are not defined yet (`craft_runtime`), so every default here is a constant. Colors that are not arguments (a control's colors, a divider's default color) are the host's.

**Start** and **end** follow the host's reading direction: start is the left and end the right in a left-to-right host, and the other way around in a right-to-left one. Every horizontal placement in this document is stated in them.

---

## **Requirements**

### **1. Blocks and metadata**

- A host that provides the building blocks MUST provide them as primitives of one library (registered under `core`, so templates call them by their bare names), with exactly the names and arguments of this table.
- Each block's metadata (`craft_template_registry`, requirement 1) MUST be the map `{"args": {...}}`, with `"text": [...]` for a block that has text arguments (below), whose `args` maps each of its arguments to its **kind**, as in the table: `widget`, `widgets` and `handler` for the widget and handler arguments, `string`, `number` and `boolean` for the arguments meant for that type (a `text` argument, requirement 2, is `string` although it also shows numbers and booleans), `value` for the others, and `builder` for a widget builder. These are the metadata kinds of `craft_a2ui_integration` (requirement 2), so a template that passes its own argument to a block's argument gets that argument's kind in its component's schema; `builder` and `value` give `value` there.
- A block's **text arguments** are the arguments whose strings it shows or announces as text, which its metadata MUST list under `text`, in this order, so that the text an expansion gives the blocks is bounded (`craft_limits`, requirement 11): `Text`: `text`; `Image`: `label`; `Icon`: `label`; `Button`: `label`; `TextInput`: `value`, `label`, `placeholder`; `Checkbox`: `label`; `Switch`: `label`; `Radio`: `label`; `Slider`: `label`; `Select`: `label`, `options`, `placeholder`; `DatePicker`: `label`. The other blocks have none, and their metadata has no `text`.
- A block MUST ignore the arguments it does not list, and the runtime does not check them (`craft_runtime`, requirement 3).

| Block        | Arguments (kind)                                                                                                                                                                                                                                                                                                         |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Row`        | `children` (widgets), `gap` (number), `mainAxisAlignment` (string), `crossAxisAlignment` (string), `width` (value), `height` (value)                                                                                                                                                                                     |
| `Column`     | `children` (widgets), `gap` (number), `mainAxisAlignment` (string), `crossAxisAlignment` (string), `width` (value), `height` (value)                                                                                                                                                                                     |
| `Stack`      | `children` (widgets), `alignment` (string), `width` (value), `height` (value)                                                                                                                                                                                                                                            |
| `Box`        | `child` (widget), `width` (value), `height` (value), `minWidth` (number), `maxWidth` (number), `minHeight` (number), `maxHeight` (number), `padding` (value), `margin` (value), `color` (string), `cornerRadius` (number), `border` (value), `alignment` (string), `clip` (boolean), `flex` (number), `opacity` (number) |
| `ScrollView` | `child` (widget), `direction` (string)                                                                                                                                                                                                                                                                                   |
| `Grid`       | `children` (widgets), `minColumnWidth` (number), `gap` (number), `runGap` (number)                                                                                                                                                                                                                                       |
| `LazyList`   | `items` (value), `builder` (builder), `direction` (string), `gap` (number), `width` (value), `height` (value)                                                                                                                                                                                                            |
| `Text`       | `text` (string), `variant` (string), `weight` (string), `color` (string), `align` (string), `maxLines` (number), `level` (number)                                                                                                                                                                                        |
| `Image`      | `url` (string), `label` (string), `fit` (string), `width` (value), `height` (number), `aspectRatio` (number)                                                                                                                                                                                                             |
| `Icon`       | `name` (string), `label` (string), `size` (number), `color` (string)                                                                                                                                                                                                                                                     |
| `Divider`    | `axis` (string), `thickness` (number), `color` (string)                                                                                                                                                                                                                                                                  |
| `Button`     | `child` (widget), `onPressed` (handler), `variant` (string), `label` (string)                                                                                                                                                                                                                                            |
| `TextInput`  | `value` (string), `onChanged` (handler), `label` (string), `placeholder` (string), `type` (string), `maxLength` (number), `invalid` (boolean)                                                                                                                                                                            |
| `Checkbox`   | `value` (boolean), `onChanged` (handler), `label` (string)                                                                                                                                                                                                                                                               |
| `Switch`     | `value` (boolean), `onChanged` (handler), `label` (string)                                                                                                                                                                                                                                                               |
| `Radio`      | `value` (boolean), `onChanged` (handler), `label` (string)                                                                                                                                                                                                                                                               |
| `Slider`     | `value` (number), `onChanged` (handler), `label` (string), `min` (number), `max` (number), `steps` (number)                                                                                                                                                                                                              |
| `Select`     | `value` (string), `onChanged` (handler), `label` (string), `options` (value), `placeholder` (string)                                                                                                                                                                                                                     |
| `DatePicker` | `value` (string), `onChanged` (handler), `label` (string), `min` (string), `max` (string)                                                                                                                                                                                                                                |

### **2. Value formats**

An argument whose value does not have its format (also an absent one) MUST take its default, as if the call did not pass it. The formats:

| Format    | Values                                                                                                                                         |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| length    | a number, finite and at least 0, in logical pixels                                                                                             |
| size      | a length (**fixed**), the string `"fill"` (**fill**) or the string `"hug"` (**hug**)                                                           |
| insets    | a length for all four sides; a list `[vertical, horizontal]` of two lengths; or a list `[top, end, bottom, start]` of four lengths             |
| color     | a string `#RRGGBB` (opaque) or `#AARRGGBB` of hexadecimal digits in either case                                                                |
| alignment | `topStart`, `topCenter`, `topEnd`, `centerStart`, `center`, `centerEnd`, `bottomStart`, `bottomCenter` or `bottomEnd`                          |
| date      | a string `YYYY-MM-DD` of a date that exists (`2026-02-30` does not)                                                                            |
| count     | an integer of at least 1                                                                                                                       |
| name      | one of the names listed for the argument, exactly (names are case-sensitive)                                                                   |
| text      | anything; a string shows as it is, a number as `concat` shows it (`craft_functions`), a boolean as `true` or `false`, anything else as nothing |

- A **widget** argument takes a widget; `widgets` takes a list of which every element that is a widget is a child, in order, and other elements are skipped. A **handler** argument takes a handler; firing it is as `craft_runtime`, requirement 9 says, with the **event arguments** this document gives for it.

### **3. Sizing**

Every block has a size in each axis, in logical pixels, given by its parent's **constraints**: a minimum and a maximum (possibly none) for each axis.

- **hug**: the block takes the size of its content, within the constraints.
- **fill**: the block takes the maximum of the constraints. Where there is no maximum (inside a `ScrollView` or a `LazyList` along their axis, along a `Row`'s width, a `Column`'s height), it MUST take the block's **natural size** for that axis when this document gives one, and otherwise hug.
- **fixed**: the block's content MUST get exactly that size, whatever the constraints (except a growing `Box`'s main size, requirement 4): a `Column` that stretches does not stretch it, and a parent smaller than it leaves it overflowing (drawn beyond the parent, not clipped, and not responding to taps there). Its parent places it as a block of that size or, when the constraints don't allow that size, as a block of the nearest size they allow, with the content at that block's top start.
- `minWidth`, `maxWidth`, `minHeight` and `maxHeight` (where a block has them) MUST clamp the result of the above, including a stretch and a fixed size; when a minimum exceeds its maximum, the minimum wins.
- A block MUST place its content at its top start unless an `alignment` says otherwise.

### **4. Row and Column**

A `Row` places its `children` side by side from the start edge to the end edge, a `Column` from top to bottom. Their **main axis** is that direction, the other their **cross axis**.

- `width` and `height` MUST size them (requirement 3). By default a `Row` hugs both axes, and a `Column` fills its width (so, where the width has no maximum, it hugs) and hugs its height. Along the main axis, hug is the sum of the children's sizes and the gaps; across, the largest child.
- `gap` (a length, default 0) MUST be the space between neighboring children.
- Children other than the shrinking and growing children below MUST be laid out at their own size along the main axis, with no maximum along it, and are not shrunk to fit (a child larger than the space overflows). Across, a child gets the cross maximum of the `Row` or `Column`.
- `mainAxisAlignment` MUST distribute the space left along the main axis (the size minus the children and gaps): `start` (default) puts it after the children, `end` before them, `center` half on each side, `spaceBetween` between the children (none at the ends), `spaceAround` half a share at each end and a share between children, `spaceEvenly` equal shares at both ends and between children.
- `crossAxisAlignment` MUST place each child across: `start` (default), `center`, `end`, or `stretch`. With `stretch`, every child whose cross size is hug MUST take the cross size of the `Row` or `Column`, and a child with a fixed cross size keeps it, at the start. When the cross size of a stretching `Row` or `Column` is hug, or fill where there is no maximum, it MUST be the largest natural cross size among its children (as measured with no cross maximum).
- When the main axis has a maximum `M`, the flex children share the space left `F` (`M` minus the other children and the gaps, at least 0):
  - Every child of a `Row` **shrinks** except a growing `Box` and a child whose width is fixed: a block with a fixed `width` (requirement 3), an `Icon`, a vertical `Divider`, and a `Checkbox`, `Switch` or `Radio` without `label`. So a `Text`, a hug or filled `Box`, `Row`, `Column` or `Stack`, a labelled toggle and every other control shrink. A child's **natural width** is its width with no maximum. When the natural widths of the shrinking children add up to `S ≤ F`, each MUST take its natural width as its maximum; otherwise each MUST get `F × w / S` as its maximum, `w` being its natural width, except that a `Box` with `minWidth` gets no less than that (plus its margin): such a `Box` keeps its minimum and the others share the rest again in the same proportions. A shrinking child lays out within its maximum (a `Text` wraps, a filled block takes it). In a `Column`, children don't shrink.
  - A `Box` with `flex` (requirement 5) **grows**: what the shrinking children leave MUST be divided among the growing children in proportion to their `flex`, each taking its share along the main axis, clamped by its `minWidth`/`maxWidth` (`minHeight`/`maxHeight` in a `Column`, margins included) as CSS clamps flexible lengths: a child whose share violates a clamp takes the clamp, and the space left after it is shared again among the others (when shares violate minimums more than maximums, those at their minimum are settled first, otherwise those at their maximum). A `Row` or `Column` with a growing child MUST take `M`, and space that clamps leave unused goes to `mainAxisAlignment`. A growing `Box` MUST take its share even when it has a fixed `width` (`height` in a `Column`): the share replaces the fixed size, as CSS's `flex` overrides `width`; where the main axis has no maximum, it keeps its fixed size.
  - Where the main axis has no maximum, every child MUST be laid out at its own size.

### **5. Stack, Box, ScrollView and Grid**

`Stack`:

- MUST layer its `children` in one box, each later child above the earlier ones, each placed at `alignment` (default `topStart`). Each child gets the `Stack`'s own maximum in each axis.
- `width` and `height` MUST size it (requirement 3), hug by default: as large as its largest child in each axis, and 0 by 0 without children.

`Box` is the one container. From the inside out:

- The `child`, laid out with no minimum (a `Box` that is stretched does not stretch its child), placed at `alignment` (default `topStart`) when the `Box` is larger than it.
- `padding` (insets) MUST be inside the `Box`'s size, and so MUST a `border`: the content sits `padding` plus the border width in from each edge (the border-box model).
- `width` and `height` (sizes, hug by default) and the clamps size the `Box` (requirement 3); hug is the child plus padding and border, or just those without a child.
- `color` (a color) MUST fill the `Box`; `border`, either a length (its width) or a map `{width: length, color: color}`, MUST stroke its edge, in the given color or, without one, the host's outline color; a border of width 0 is none. `cornerRadius` (a length, default 0) MUST round the corners of the fill and the border. Without `color` and `border` a `Box` paints nothing.
- `clip: true` (a boolean, default false) MUST clip the `Box`'s fill, border and child to its size, with the corners rounded by `cornerRadius`; otherwise a child larger than the `Box` is drawn beyond it.
- `opacity` (a number, clamped to 0 to 1) MUST draw the `Box` and its child with that opacity.
- `margin` (insets) MUST be outside the size: the `Box` takes that much more space in its parent, and its size is the size without the margin.
- `flex` (a count) makes the `Box` a flex child of a `Row` or `Column` parent (requirement 4); anywhere else it MUST be ignored.

`ScrollView`:

- MUST scroll its `child` along `direction`: `vertical` (default) or `horizontal`. The child MUST get no maximum along that direction and the `ScrollView`'s constraints across it.
- Its size along the direction MUST be the child's, up to the maximum; when the child is longer, the user scrolls it.

`Grid`:

- MUST lay out its `children` in rows of equal columns, in reading order: each row from the start edge, rows from top to bottom. `minColumnWidth` is a length greater than 0 (default 200; 0 takes the default). With a maximum width `W`, the number of columns MUST be `n = floor((W + gap) / (minColumnWidth + gap))`, at least 1 and at most the number of children; each column MUST be `(W - (n - 1) × gap) / n` wide, `gap` (a length, default 0) apart.
- Each child MUST get exactly the column width (so a hug child is as wide as its column and a fixed one keeps its width, at the column's start); rows MUST be as tall as their tallest child, `runGap` (a length, default 0) apart, with each child at the top of its row.
- The `Grid` MUST be `W` wide. Without a maximum width it MUST have one column, as wide as its widest child.

### **6. LazyList**

A `LazyList` shows a scrolling list of `items` (a list; anything else is an empty list), each as the output of its `builder` (a widget builder, `craft_runtime` requirement 11), building only the items in view.

- Each item MUST be the builder's argument; a template reads it with parts (`(item) => Text(text: item.title)`). An element that is no value is passed as absent.
- Each item's **key** MUST be its `id` entry when every item is a map whose `id` is a string or an integer and no two of those are equal, and its index otherwise. The output of item `i` MUST be expanded for that key (`craft_runtime`, requirement 11), so the state of a template in an item follows its id when items move, and the item's widgets are kept with it.
- When some item has a string or integer `id` but the ids can't be used as keys (another item has none, or two ids are equal), the list MUST report that to the host as an error of the template, besides keying by index.
- The list MUST build the outputs of the items that are in view, and MAY build a few beyond its edges in advance; it MUST NOT build the others. Without a `builder` it shows nothing.
- Each item MUST take at least 1 logical pixel along the scroll direction (an output of height 0 in a vertical list is 1 tall), so that the items in view are at most the list's length in pixels, however small their outputs. The outputs it builds in one frame share a budget (`craft_limits`, requirement 8): an output beyond it shows what it showed before (nothing at first, which takes the 1 pixel) until a later frame builds it.
- `direction` (`vertical`, the default, or `horizontal`, from the start edge) MUST be the scroll direction, and `gap` (a length, default 0) the space between items.
- `width` and `height` (sizes) default to fill, and `hug` MUST behave as fill, since the list does not build all its items to measure them. The natural size of each axis is 200.

### **7. Text, Image, Icon and Divider**

`Text`:

- MUST show `text` (a text, requirement 2) in the `variant` style: `display`, `title`, `body` (default), `label` or `caption`, given here at the platform's default text size:

| `variant` | font size | line height | weight |
| --------- | --------- | ----------- | ------ |
| `display` | 36        | 44          | 400    |
| `title`   | 20        | 28          | 600    |
| `body`    | 16        | 24          | 400    |
| `label`   | 14        | 20          | 500    |
| `caption` | 12        | 16          | 400    |

- Every line MUST be exactly the line height tall, with no letter spacing; the font family is the host's. When the user sets a larger or smaller text size on the platform, the font sizes and line heights MUST scale with it. `weight` (`regular` 400, `medium` 500, `semibold` 600, `bold` 700) MUST replace the variant's weight, and `color` (a color) MUST color it; without it, text takes the color of its surroundings (as a `Button`'s content does).
- A `Text` MUST be hug: one line as wide as its text, up to its maximum width (in a `Row`, its share, requirement 4), where it wraps between words onto further lines and takes the whole maximum width. A word longer than a line MUST break between characters (grapheme clusters), so a `Text` with no width left shows one character on each line, up to the bound below. `maxLines` (a count) MUST stop it after that many lines, ending the last with an ellipsis when text is cut.
- So that laying out a text takes time in proportion to its length whatever its width (`craft_limits`, requirement 11), a text of `n` UTF-16 code units with `b` line breaks (U+000A to U+000D, U+0085, U+2028 and U+2029, each code unit counting once) MUST show at most `b + 8 + ⌈n ÷ 4⌉` lines (or `maxLines`, when fewer), ending the last with an ellipsis when text is cut; and a run of more than 64 code units without white space MUST be breakable after each 64 code units of it, at the next grapheme cluster boundary (or, inside one grapheme cluster longer than 64 code units, such as a chain of joined emoji, at the next code point boundary), as if it had a break opportunity there (the Flutter blocks insert a zero-width space, and announce the text as given). White space here is U+0009 to U+000D, U+0020, U+0085, U+1680, U+2000 to U+2006, U+2008 to U+200B, U+2028, U+2029, U+205F and U+3000 (not the no-break spaces U+00A0, U+2007 and U+202F), and a grapheme cluster is white space only when all of its code units are. The bound cuts only a text whose lines hold fewer than 4 code units on average, which no box wide enough to read in does. The visible labels of the controls (requirement 8) and the options and placeholder of a `Select` lay out their text the same way.
- `align` (`start` (default), `center` or `end`) MUST align the lines within the `Text`'s width.

`Image`:

- MUST show the picture at `url` (a string), fitted to its box by `fit`: `contain`, `cover` (default), `fill`, `none` or `scaleDown` (as CSS `object-fit`, `scaleDown` being `scale-down`).
- Its box MUST NOT depend on the picture: `width` (a size, default fill; natural size 200) and `height` (a length) give it; without `height`, the height is the width divided by `aspectRatio` (a number greater than 0, default 1).
- While it has no picture (still loading, an empty or missing `url`, or a failed load), the box MUST be filled with the placeholder color `#1F000000`.

`Icon`:

- MUST draw the glyph `name` in a square of `size` (a length, default 24), colored `color` (a color), or by default with the color of its surroundings. The names are those of the A2UI basic catalog's `Icon` component (v1.0): `accountCircle`, `add`, `arrowBack`, `arrowForward`, `attachFile`, `calendarToday`, `call`, `camera`, `check`, `close`, `delete`, `download`, `edit`, `event`, `error`, `fastForward`, `favorite`, `favoriteOff`, `folder`, `help`, `home`, `info`, `locationOn`, `lock`, `lockOpen`, `mail`, `menu`, `moreVert`, `moreHoriz`, `notificationsOff`, `notifications`, `pause`, `payment`, `person`, `phone`, `photo`, `play`, `print`, `refresh`, `rewind`, `search`, `send`, `settings`, `share`, `shoppingCart`, `skipNext`, `skipPrevious`, `star`, `starHalf`, `starOff`, `stop`, `upload`, `visibility`, `visibilityOff`, `volumeDown`, `volumeMute`, `volumeOff`, `volumeUp`, `warning`.
- Any other name MUST leave the square empty: no stand-in glyph.

`Divider`:

- MUST draw a line of `thickness` (a length, default 1) in `color` (a color; default the host's divider color) along `axis`: `horizontal` (default) or `vertical`.
- Along its axis it MUST fill, with a natural size of 0; across it is `thickness`. So a horizontal divider spans its parent's width, and a vertical one spans a `Row` that stretches.

### **8. Controls**

A control fires its handler as this section says; when the handler is not runnable (`craft_runtime`, requirement 8: absent, or a value that fires nothing), the control MUST be **disabled**: it shows itself disabled, takes no input and fires nothing. The event arguments are merged into the event's own (`craft_runtime`, requirement 9) and can be read with `event.value` (`craft_runtime`, requirement 14), so `onChanged: set state.on = event.value` keeps a toggle's state in the template, and an A2UI setter receives the new value (`craft_a2ui_integration`).

| Block                               | Size (width × height)                                                                                                                        |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `Button`                            | hug its child plus padding 8 above and below and 16 at the start and the end, at least 40 × 40                                               |
| `TextInput`, `Select`, `DatePicker` | fill (natural size 200) × at least 40: exactly 40 at the default text size, taller when the text is scaled up; with `label`, below the label |
| `Slider`                            | fill (natural size 200) × 40                                                                                                                 |
| `Checkbox`, `Radio`                 | 40 × 40, the control centered; with `label`, followed by the label                                                                           |
| `Switch`                            | 52 × 40, the control centered; with `label`, followed by the label                                                                           |

- `Button` MUST show its `child` and fire `onPressed` with no event arguments when pressed. `variant` gives its emphasis, highest first: `filled` (default; a filled surface), `tonal` (a less prominent fill), `outlined` (an outline, no fill) and `text` (neither); the colors are the host's.
- `TextInput` MUST show `value` (a text) in the `body` style, with `placeholder` (a string) while it is empty, and fire `onChanged` with `{value: t}` after each edit, `t` being the whole new text (a string). `type` asks the platform for a keyboard: `text` (default), `email`, `number`, `phone`, `url` or `password`, which also hides the text. With `maxLength` (a count), it MUST NOT accept more characters than that. Whether or not it has `maxLength`, it MUST NOT accept a text longer than the host's `maxTextLength` in UTF-16 code units (`craft_limits`, requirement 11): an edit beyond it is cut at the limit, without splitting a surrogate pair, so no edit gives a `value` that the expansion rejects. `invalid: true` MUST show it invalid. When `value` changes, it MUST show the new value; otherwise it keeps the text being edited, also when the template is expanded again and when its `label` comes or goes.
- `Checkbox` and `Switch` MUST show `value` (a boolean; anything else is false) and fire `onChanged` with `{value: v}` when toggled, `v` being the opposite of `value`.
- `Radio` MUST show itself selected when `value` is true, and, when tapped while not selected, fire `onChanged` with `{value: true}`; tapped while selected it fires nothing. Grouping radios is up to the template.
- With `label` (a string), `Checkbox`, `Switch` and `Radio` MUST show the label after the control, at its end side, in the `body` style (in the host's disabled color when disabled), vertically centered, wrapping within the space left; tapping the label MUST do what tapping the control does.
- `Slider` MUST show `value` (a number, default `min`, clamped to `min`..`max`) on a track from `min` (a number, default 0) to `max` (a number, default 1), and fire `onChanged` with `{value: v}` for each change while the user moves it. With `steps` (a count) it MUST stop only at the `steps + 1` values `min + k × (max - min) / steps` for `k` from 0 to `steps`, computed in that order (so `min: 0, max: 1, steps: 10` gives exactly 0.3), and `v` MUST be an integer when `min` and `max` (after their defaults) are integers and `steps` divides `max - min`; otherwise `v` is a number. A slider whose `max` is not greater than `min` MUST be disabled, whatever its `value`.
- With `label` (a string), `TextInput`, `Select` and `DatePicker` MUST show the label above the field, at its start side, in the `label` style (in the host's disabled color when disabled), wrapping within the field's width, 4 above the field. The block is as tall as the label, the gap and the field together, also in a parent too short for it (as an unlabelled field keeps its height of at least 40). Tapping the label MUST give the field the keyboard focus, without opening a menu or picker; when the field is disabled it does nothing.
- `Select` MUST offer its `options`, a list whose elements are options when they are a string `s` (the value `s`, shown as `s`) or a map whose `value` is a string `v` (the value `v`, shown as the map's `label` when that is a string, otherwise as `v`); other elements are ignored. Each value is offered once, at its first position, with the text of its first element. It MUST show the text of the option whose value is `value`, and when there is none, nothing selected and its `placeholder` (a string). Picking an option MUST fire `onChanged` with `{value: v}`, `v` being the option's value.
- `DatePicker` MUST show `value` (a date) in the host locale's short date format, or nothing when it is no date. Activating it (by a tap, or from the keyboard when it has the focus) MUST open the platform's date picker, offering the dates from `min` to `max` (dates; defaults 1900-01-01 and 2100-12-31), starting at `value` or today, moved into that range; picking a date MUST fire `onChanged` with `{value: d}`, `d` being that date as `YYYY-MM-DD`, unless the `DatePicker` is gone by then. When `max` is before `min` it MUST be disabled.
- Every enabled control MUST be reachable with the keyboard's focus traversal, in reading order.

### **9. Accessibility**

What a block MUST tell assistive technology:

| Block                    | Semantics                                                                                                   |
| ------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `Text`                   | its text; with `level` (an integer from 1 to 6), a heading of that level                                    |
| `Image`, `Icon`          | with `label` (a string), an image (for `Image`) named `label`; without it, nothing (decorative)             |
| `Divider`                | nothing                                                                                                     |
| `Button`                 | a button, enabled or disabled, that can be activated, named `label` when given and otherwise by its content |
| `TextInput`              | a text field, enabled or disabled, with its text, named `label`; invalid when `invalid` is true             |
| `Checkbox`               | a checkbox, checked or not, enabled or disabled, named `label`                                              |
| `Switch`                 | a toggle, on or off, enabled or disabled, named `label`                                                     |
| `Radio`                  | a member of a group of mutually exclusive choices, selected or not, enabled or disabled, named `label`      |
| `Slider`                 | a slider, enabled or disabled, named `label`, whose value is its value shown as a text (requirement 2)      |
| `Select`                 | the text of its selected option, enabled or disabled, named `label`                                         |
| `DatePicker`             | a button, enabled or disabled, that can be activated, named `label`, whose value is the date shown          |
| `ScrollView`, `LazyList` | a scrollable container                                                                                      |

A field's visible label (requirement 8) only names the field: it is not announced as a text of its own.

---

## **Detailed Description of Changes**

```craft
import core;

widget FlightCard = Box(width: "fill", padding: 16, color: "#FFFFFFFF", cornerRadius: 12, border: 1, clip: true, child: Column(gap: 8, crossAxisAlignment: "stretch", children: [
  Row(gap: 8, children: [
    Icon(name: "send", label: "Flight"),
    Text(text: args.flight, variant: "title", level: 3),
    Box(flex: 1),
    Text(text: args.price, weight: "bold"),
  ]),
  Text(text: concat(a: args.from, b: concat(a: " → ", b: args.to)), variant: "caption"),
  Divider(),
  Row(gap: 8, mainAxisAlignment: "end", children: [
    Button(variant: "text", child: Text(text: "Details"), onPressed: args.onDetails),
    Button(child: Text(text: "Book"), onPressed: args.onBook),
  ]),
]));
```

The card is a `Box` (padding, color, border, rounded and clipped corners) that fills the width it is given, around a `Column`, which fills the card by default and stretches its children to its width. In the first row the title and the price keep their widths and the empty growing `Box` between them pushes the price to the end; when the row is too narrow, the texts shrink and wrap instead. The same holds for any content in a row, such as a column of texts next to an icon. `onBook` is a handler kind (requirement 1), so the card's A2UI schema has an `Action` property `onBook`; without one, the button is disabled.

The layout model is chosen so that each block behaves the same in Flutter and in CSS: hug is CSS `fit-content`, fill `100%` of a definite size (a `Column` is a block-level box), fixed sizes don't shrink (`flex-shrink: 0`), padding and borders are inside the size (`box-sizing: border-box`), start and end are CSS's logical directions, a `Grid` is `repeat(auto-fit, minmax(min(N, 100%), 1fr))`, and the natural sizes keep blocks without content visible inside a scroll axis. `crossAxisAlignment` defaults to `start`, not CSS's `stretch`, so that a child keeps its own width unless the template asks. A shrinking child of a `Row` is CSS's default flex item, `flex: 0 1 auto`, with `min-width: 0` (or its `minWidth`) and, for text, `overflow-wrap: anywhere`; a fixed one is `flex: none`; a growing `Box` is `flex: n 1 0` with its clamps, which CSS's algorithm for flexible lengths applies as requirement 4 says. Flutter's own defaults differ in places (a `Column` centers its children across, a `Flex` gives each flexible child an equal share of the space left whatever its width, an unbounded text field fails), so a Flutter implementation configures its widgets to these rules, and lays out a `Row` and a `Column` itself, instead of passing its defaults through.

A form field draws its own label, which also names it for assistive technology, and a `Select` can show labels for values:

```craft
import core;

widget ModeField = Select(
  label: "Mode",
  value: args.mode,
  options: [{label: "Standard", value: "STANDARD"}, {label: "Locked", value: "LOCKED"}],
  onChanged: args.setMode,
);
```

The field shows "Mode" above it and "Standard" or "Locked" in it, while the data model holds `STANDARD` or `LOCKED`.

The blocks build on the engine's runtime, registry and A2UI integration, but a host implements them in a codebase of its own, next to the engine's; so the feature lists no dependencies, and the Links name the features it refers to.

Compared with the prototype:

- The prototype read theme roles everywhere (`color: "card"`, spacing steps such as `padding: "md"`, shadows, type roles from tokens, a control's colors per role and per disabled state, toggle geometry from tokens). Theme references are not defined yet, so these are left out, and the defaults are constants: the prototype's default theme for the text styles, its control geometry for the sizes.
- The prototype's alignments and insets were physical (`topLeft`, `[top, right, bottom, left]`); here they follow the reading direction.
- Left out until they are specified: `Row(wrap:)`, baseline alignment, `Box` shadows, elevation, animation, `aspectRatio` and `ink`, `Image` variants, `Text` Markdown and stable sizes, `Button` icons, tones, toggles and tooltips, `TextInput` adornments, `Checkbox` tristate, and accent colors of controls.
- `LazyList` and `Box(clip:)` are new.

---

## **Links**

- Primitive metadata and introspection: [craft_template_registry](craft_template_registry.blueprint.md).
- Handlers, firing, event arguments, runnable values and widget builders: [craft_runtime](craft_runtime.blueprint.md).
- Argument kinds and component schemas: [craft_a2ui_integration](craft_a2ui_integration.blueprint.md).
- `concat` and values: [craft_functions](craft_functions.blueprint.md).
- The A2UI basic catalog: <https://github.com/a2ui-project/a2ui/tree/main/catalogs/basic>.
- CSS Grid `auto-fit`: <https://developer.mozilla.org/en-US/docs/Web/CSS/repeat>.
- Module blueprint: [craft_engine](../modules/craft_engine.blueprint.md).

---

## **Test Cases & Conformance**

The building blocks need a UI framework, so there are no shared YAML cases: each requirement is tagged `F-CRAFT-BLOCKS-<n>` in `conformance/features.yaml` as uncovered by YAML, and the Flutter implementation's widget tests (`packages/a2ui_craft_building_blocks/test/`) cover them, with sizes and positions asserted in logical pixels and no golden images, in a left-to-right and a right-to-left host. An implementation for another framework MUST pass the same checks:

- **Blocks and metadata**: the library's names, and each block's metadata, equal to the table and the text arguments of requirement 1 (the test reads both from this document); the schema derived for a template that passes its own arguments to blocks of each kind; the icon names equal to the list of requirement 7.
- **Value formats**: every format with values in and out of it, unknown names, and absent values taking the defaults.
- **Sizing**: hug (also spelled `"hug"`), fill with and without a maximum, a fixed size not stretched and overflowing a narrower parent at its start, clamps with the minimum winning for hug, fill and fixed sizes, placement at the top start.
- **Row and Column**: gaps, every main and cross alignment, the defaults of both, stretch with a hug, a filled and a fixed cross size, flex shares in a `Row` and a `Column`, a `Row` with a flex child taking the maximum, flex ignored without a maximum and outside a `Row` or `Column`, texts in a `Row` that fit next to a growing `Box`, that shrink in proportion and wrap, alone and with fixed children, a word longer than its share and no space left; an icon next to a `Column` of texts, a padded `Box` around a text, a `Row` in a `Row`, labelled and unlabelled toggles and a `Box` minimum in a `Row`; growing `Box`es with a maximum, a minimum above the share, clamps that free space for the others and a fixed size replaced by the share (kept without a maximum); a shrinking `Box` whose minimum includes its margin; a vertical `Divider` keeping its width; dry layout and intrinsic sizes equal to layout; a stretching `Row` with a wrapped text; texts in a `Column` too short for them; both reading directions.
- **Stack, Box, ScrollView and Grid**: layering order and alignment, a sized and an empty `Stack`; padding with one, two and four sides, borders with and without a color, margin, decoration, clipping with and without corners, opacity, every alignment; a `ScrollView` shorter and longer than its parent in both directions; a `Grid`'s column count, track widths, rows, gaps, a fixed child, fewer children than columns, a zero minimum column width, no maximum width and intrinsic sizes; both reading directions.
- **LazyList**: a thousand items of which only those in view are built (counted as builder outputs), before and after scrolling; 20,000 items of height 0 (and of width 0 in a horizontal list) taking 1 pixel each, so that only about 850 are built; a thousand items of height 0 whose outputs take 64,000 steps each, of which each frame builds one, within half a second; items of height 0 whose texts would fill more than `maxTextUnits`, of which the view shows what fits, and the items waiting for room built once others scroll away; items in view beyond a frame's budget built in later frames, keeping what they showed when the data changes; an ordinary list that builds every item in view in its first frame; firing a handler in an item; state following ids when items move, and indexes without ids; the key rule and the reports of unusable ids; direction (both reading directions), gap and natural sizes; a hug width and height that fill instead; no items and no builder.
- **Text, Image, Icon and Divider**: every variant's size and line height, scaled text, weights, colors, alignment, wrapping and `maxLines`, numbers and booleans; long runs made breakable after each 64 code units (white space, no-break spaces, combining marks and grapheme clusters) and the bound on lines, for texts, labels and options in boxes 1 pixel wide, timed; image boxes from width, height and aspect ratio, natural width, the url and fit, the placeholder while loading and after a failure; icon glyphs, sizes and colors, unknown names; dividers in both axes, colors, a vertical divider in a stretching `Row` and without a maximum.
- **Controls**: each control's size, fields at a scaled text size; each event and its arguments (both directions of a toggle, a radio tapped when selected, slider values with and without integer steps and exact step values, an option picked, a date picked with `min` and `max`, by tap and by keyboard); disabled without a runnable handler, also for a slider without a range (also one whose `min` is above its `max`, or above the default `max`) and a date picker whose `max` is before `min`; a date picked after the date picker is gone fires nothing; placeholders, keyboards, `maxLength`, invalid fields, values that are no option or no date, repeated options, options with labels (a value shown as its label, a value that is only a label, repeated values, a string after a labelled option of the same value, elements that are no option); visible toggle labels that toggle when tapped; a field's text cut at `maxTextLength`; visible field labels above each field, in the label style, wrapping, at the start side in both reading directions, at a scaled text size and in a parent too short for them, giving the focus when tapped and nothing when disabled, a label that comes or goes keeping the text being edited and the focus; keyboard focus order.
- **Accessibility**: the semantics of each row of requirement 9.
- **Integration**: a flight card and a settings form rendered through the A2UI template catalog on a real surface, with data bindings, two-way bound controls writing to the data model and actions dispatched to the agent.

---

## **Implementation Steps**

1. Decode the value formats.
2. Implement the sizing rules once (hug, fill with natural sizes, fixed, clamps, the start edge) and the shrinking and growing shares, so every block shares them.
3. Implement the blocks, each as a function of its arguments, and their metadata.
4. Register them as the `core` primitive library.
5. Run the widget tests in both reading directions.
