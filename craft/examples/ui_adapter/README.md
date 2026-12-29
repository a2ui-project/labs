# The `ui` adapter (exploration)

Templates can use a thin adapter library, `ui`, or the core primitives
directly, and can mix both in one template. `ui` offers five components
(Card, TextField, Button, Text, Column/Row) with the interface of the
Expressive Open Source Catalog (EOSC) draft. Each export is one line that
forwards to an implementation; which implementation `ui` points at is a
registration, so changing it doesn't touch the templates.

| File                  | What it is                                                           |
| --------------------- | -------------------------------------------------------------------- |
| `eosc.craft`          | EOSC's Card, TextField and Button (plus Text, Column, Row) over core |
| `ui.craft`            | The adapter, pointing at `eosc`                                      |
| `ui_foundation.craft` | The adapter pointing at `foundation` instead                         |
| `login_card.craft`    | A sample that uses only `ui`                                         |
| `promo_strip.craft`   | A sample that uses only core primitives                              |
| `order_summary.craft` | A sample that mixes both                                             |

`foundation` has the interface of the Foundation Catalog v0.2 (public demo);
a host would register its native components under it.

Register the libraries in a `TemplateRegistry` under their file names, with
the adapter you want as `ui`:

```dart
registry
  ..setPrimitiveLibrary(coreLibrary, blocks)
  ..setTemplateLibrary(eosc, parseLibraryFile(eoscSource))
  ..setTemplateLibrary(ui, parseLibraryFile(uiSource)); // or uiFoundationSource
```

`a2ui_craft_renderer_flutter/test/ui_adapter_test.dart` renders the three
samples with `ui` pointing at each implementation. The ui-only sample changes
from core blocks to Material widgets, the core-only sample renders the same,
and in the mixed sample only the card and the button change. The agent sees
the same component schemas either way.

The core blocks in that test are a stand-in with the names and arguments of
the building blocks in progress (`Box`, `Row`, `Column`, `Text`, `Button`,
`TextInput`), and `foundation` is a stand-in for a host's Material
components.

## What's left out

EOSC props that the core blocks can't render yet are not in `eosc.craft`:
Card `action` and the elevated shadow; TextField icons, prefix and suffix
text and `readOnly`; Button `tone`, `size`, `selected`, `leadingIcon`,
`tooltip`, `color` and `radius`. EOSC's draft has no Text, Column or Row, so
those follow core's argument names.
