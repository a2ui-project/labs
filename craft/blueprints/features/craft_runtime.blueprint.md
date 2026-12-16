---
feature_name: craft_runtime
module_blueprints:
  - craft_engine
dependencies:
  - craft_text_format
  - craft_libraries_and_names
  - craft_language_extensions
  - craft_functions
  - craft_template_registry
date_added: 2026-11-20
---

# **Runtime Feature Blueprint**

This document specifies the runtime: how an engine expands a template, with its arguments, data and local state, into a tree of primitive calls, and what happens when a handler in that tree is fired. It defines the nodes that `craft_functions` leaves to the runtime: widget calls, loops (so also `...if`), switches, widget builders, event handlers, state setters, handler applications (`call`), and loop, builder argument and event argument references.

The runtime knows no UI framework. Its output is the **expansion**: a tree of resolved primitive calls with their argument values, in which handlers are plain descriptions of what firing them does. A framework adapter renders the expansion with its own widgets and fires the handlers it finds in it. So every requirement here is checked on the expansion and on the events that firing gives, without rendering anything.

Expanding a template never fails with an exception: every failure becomes an error node in the tree, and is reported. Only the limits of the `craft_limits` feature on a whole expansion (its steps, its nodes and the host's input) stop it, and then the expansion is a single error node.

---

## **Requirements**

### **1. Expansion**

A **runtime** expands one root, given:

- a template registry (`craft_template_registry`), with its libraries and functions;
- the **root**: a library `L` and a widget name `N`;
- the root's **arguments**: a map of values (`craft_functions`, requirement 1), which may also hold host handlers (requirement 8) and host widgets (requirement 3);
- the **data**: a value; absent when the host gives none.

Requirements:

- In arguments and data, null (no value) MUST be the absent value, also inside lists and maps. Arguments or data that are not values (host handlers and host widgets apart, which only arguments may hold) MUST be rejected as a host error (values beyond the engine's limits are no host error; see `craft_limits`).
- The root MUST be classified as `craft_functions` (requirement 3) classifies a call named `N` written in `L` outside any declaration. When it is a widget call, the expansion MUST be the expansion of that widget at the root position, with the host's arguments as its arguments (requirements 3 and 4). Otherwise the root MUST be an error node `notAWidget`.
- An expansion MUST give the root node, the stateful instances it expanded (requirement 10), and its errors (requirement 12).

### **2. Expansion tree**

The canonical JSON form of an expansion has these nodes:

| Node                | Canonical form                                                                             |
| ------------------- | ------------------------------------------------------------------------------------------ |
| Primitive call      | `{"$": "widget", "name": "lib::Name", "args": {...}}`                                      |
| Error placeholder   | `{"$": "error", "kind": K}`                                                                |
| Widget builder      | `{"$": "builder"}`                                                                         |
| Event handler       | `{"$": "event", "name": E, "args": {...}}`                                                 |
| State setter        | `{"$": "setState", "state": {"at": P, "widget": "lib::Name"}, "parts": [...], "value": V}` |
| Handler application | `{"$": "call", "handler": H, "args": {...}}`                                               |
| Host handler        | `{"$": "hostHandler", "id": I}`                                                            |
| Host widget         | `{"$": "hostWidget", "id": I}`                                                             |

- In an event handler, a setter or a handler application whose payload is left for firing (requirement 14), the payload's place (`args` or `value`) holds `{"$": "fireTime"}`.

- Every other value MUST be in the canonical form of `craft_text_format` (an integer `{"$": "int", "value": 1}`, the absent value `{"$": "missing"}`), lists and maps holding any of these nodes.
- The **path** of a node or value is the list of argument names, map keys and list indexes that leads to it from the root node: the root has the path `[]`, the argument `a` of a primitive at path `P` has the path `P` followed by `"a"`, and so on. In the canonical form, parts and paths are written as plain strings and integers.
- **Document order** is the order of a depth-first walk from the root that visits a primitive's arguments in the order the call writes them, list elements by index and map entries in the order they are written (for host values, in the order the host gives them). Errors and stateful instances are listed in document order; an instance comes before the instances inside its expansion.
- The canonical form of an expansion is `{"root": node, "states": [{"at": P, "widget": "lib::Name", "value": state}], "errors": [{"at": P, "kind": K}]}`. Conformance cases may also check an error's template and line (requirement 12) where they give them.

### **3. Primitive calls**

- A call that `craft_functions` classifies as a widget call of a primitive `lib::Name` MUST expand to a widget node with that name. Its arguments MUST be the call's arguments evaluated in the scope of the call, in the order the call writes them, and then placed at their paths: every widget call in them, at any depth of lists and maps, is expanded at its own path, and every widget builder becomes a builder node at its path.
- The runtime MUST NOT check a primitive's arguments: what a primitive accepts is up to its host.
- A **host widget** is a widget that the host passes in the root's arguments, with an identifier; what it shows is up to the host. Wherever a widget call would be expanded at a path (in a primitive's arguments, as a template's root, as a builder's output), a host widget MUST give a host widget node with its identifier at that path, once per placement. Everywhere else this document says "widget", a host widget counts as one: it is no value (so it fails with `invalidValue` where a value is required), and reading a part of it gives absent.

### **4. Template calls**

- A widget call of a template declaration `D` MUST expand to the expansion of `D`'s root at the same path; the template leaves no node of its own.
- `D`'s root MUST be evaluated in `D`'s library, with `D` as the declaration being bound (so a call named `D` inside `D` does not resolve to `D`, `craft_libraries_and_names` requirement 3), with the call's arguments as args, and with the state of requirement 10. When the root gives neither a widget call nor a host widget (a switch with no matching case, `absent()`, a handler application), the template's position MUST be an error node `notAWidget`.
- An argument of the call MUST be evaluated in the scope of the call (its library, its declaration being bound, its args, loop variables, builder arguments and state) and only when the template reads it: an argument the template never reads is never evaluated. A widget call in an argument is expanded at each path where the template places it, once per placement. An argument the call does not pass is absent.

### **5. References and values**

- `args.a.p...` MUST read the argument `a` (requirement 4), then the parts after it; `data.p...` the data; `state.p...` the state of requirement 10; a loop reference the item of its loop; a builder argument reference the argument its builder was expanded with; `event.p...` the event arguments of requirement 14. Parts read as in `craft_functions` (requirement 1): absent for a missing key, an index outside the list, or a part of the wrong kind, also when the value read is a widget, a builder or a handler.
- Literals, lists, maps, `absent`, symbol references and function calls MUST evaluate as `craft_functions` and `craft_template_registry` specify.
- A function argument MUST be a value: an argument that holds a widget, a builder or a handler MUST fail with `invalidValue`.
- This feature does not define theme and media references: `craft_media_context` defines the media references (with the runtime's media context, its requirement 5), and no feature defines theme references yet. An engine that does not evaluate a reference of either kind MUST fail with `notEvaluated`.

### **6. Lists and loops**

- In a list, a loop MUST give one element for each item of its input list, in order, the output being evaluated with the loop variable set to the item. An output that is itself a list stays one element. An input that is not a list (absent, a map, a string, a number) MUST give no element.
- A loop whose output is a loop (`craft_language_extensions`, requirement 7) MUST give, for each item of its input in order, the elements that the inner loop gives with the outer loop variable set to the item, at any depth of nesting. So `...for x in L: ...if C: E` gives `E` for each item of `L` for which `C` is `true`, and `...for r in L: ...for c in r.cells: E` gives one `E` per cell of every row, in one list.
- A null item in host data is the absent value (requirement 1), so it gives an element whose loop variable is absent.
- `...if C: E` therefore gives `E` once when `C` is `true`, and nothing when `C` is anything else (`craft_language_extensions`, requirement 3).
- A loop that is neither a list element nor the output of such a loop, a loop reference without its loop and a builder argument reference without its builder, which the text format never produces, MUST fail with `invalidValue`.

### **7. Switches**

- A switch MUST evaluate its input, then its keys in order (`default` apart), and give the evaluated value of the first case whose key equals the input under the equality of `equals` (`craft_functions`, requirement 9; so `1` matches `1.0`). With no matching key it MUST give the value of `default`, or absent when there is none. Before comparing the input with a key, it counts ⌊U ÷ 16⌋ steps, U being the work units of comparing them (`craft_functions`, requirements 6 and 9).
- Keys after the matching one and the values of cases that are not selected MUST NOT be evaluated, so failures in them are no failures.
- The input and every key evaluated MUST be values: a widget, builder or handler there MUST fail with `invalidValue`.

### **8. Handlers**

Handlers evaluate to handler nodes, resolved when they are expanded:

- `event E {M}` MUST give an event node with `M` evaluated, or left for firing (requirement 14).
- `set state.p... = V` MUST give a setter node naming the stateful instance of requirement 10 (its path and template), the parts, and `V` evaluated, or left for firing. Without a stateful instance it MUST fail with `noState`, whether or not `V` is left for firing.
- `call H {M}` MUST give a handler application node with `H` evaluated and `M` evaluated or left for firing (a missing `handler` is absent, missing `arguments` the empty map). A call named `call` with an argument other than `handler` and `arguments` MUST fail with `invalidArgument`, and one whose arguments are not a map with `invalidValue`.
- The values of `M`, of an event's arguments and of `V` MUST be values; `H` may hold values and handlers. A widget or builder in any of them, or a handler in the first three, MUST fail with `invalidValue`.
- A **host handler** is a handler that the host passes in the root's arguments, with an identifier; it is a value of the expansion like any other and gives a host handler node.
- A value is **runnable** when it is an event, a setter or a host handler, a handler application whose handler is runnable, or a list with a runnable element. An engine MUST tell whether a value is runnable; an adapter typically disables a control whose handler is not.

### **9. Firing**

The host fires a value of an expansion, with **event arguments**: a map of values that the primitive supplies (such as `{value: true}` from a checkbox).

- Firing an event MUST emit to the host the event's name with its arguments merged with the event arguments, which win.
- Firing a handler application `H {M}` MUST fire `H` with the event arguments merged with `M`, which wins.
- Firing a host handler MUST emit to the host the handler's identifier with the event arguments.
- Firing a list MUST fire each element in order with the same event arguments. Firing anything else MUST do nothing.
- Firing a setter MUST set the state of its instance at its parts to its value (for a value left for firing, the value it evaluates to, requirement 14): each part MUST name existing state (a key that the map has, an index inside the list), and the last part's entry is replaced with a copy of the value. When the instance is no longer kept (requirement 10) or the parts do not name existing state, the setter MUST fail with `unknownState`; when the value is absent, with `absentValue`. A failed setter changes nothing, and the rest of the firing goes on.
- A setter whose value was computed at expansion sets that value, so setters fired together do not see each other's changes, and firing a setter of an earlier expansion again sets the same value again. A value left for firing reads the state as it was when the firing began (requirement 14), so setters fired together do not see each other's changes either.
- Firing MUST give the emitted events in order, the failures of setters and of payloads (requirement 14) in order, and whether some state was set. Expansions made before MUST NOT change.

### **10. Local state**

- A template declaration with initial state that is expanded at a path `P` MUST have an **instance** identified by `P` and the template's name, even when its root then fails. The first time, its state MUST be a copy of the declaration's initial state; afterwards the instance keeps its state.
- When the library declaring the template is registered again (even with the same source), the instance MUST start again from the initial state. The runtime MUST drop the instance as soon as the host says that the registrations changed (requirement 13), not at the next expansion, so that a handler of an earlier expansion that sets its state fails with `unknownState` instead of setting state that the next expansion would throw away.
- `state` references MUST read the instance of the template whose body holds them: in a template's root, and in the builders written in it, the template's own instance when it has initial state; in an argument of a call, which is evaluated in the scope of the call, the instance of the template whose body writes the call. A template without initial state has no instance: its `state` references MUST read absent and its setters MUST fail with `noState` (requirement 8), wherever it is expanded, also inside a stateful template. A template gives another one access to its state only through arguments (such as a setter, or `state.p` as a value).
- After each expansion of the root, the runtime MUST keep the instances expanded in it and those whose path starts with the path of one of its builder nodes (until the host says that the builder no longer has their key, requirement 11), and MUST drop every other instance, so a template that leaves the expansion starts from its initial state when it comes back.
- Updates of the arguments and the data, and registrations other than that of the template's library, MUST keep the state.

Because an instance is identified by its path and template:

- A stateful template that comes to another path (an element inserted before it, another wrapper around it) starts from its initial state.
- An instance in a builder's output is kept as long as the root's expansion has a builder node at that builder's path, whether or not the host expands the output for that key again, until the host says that the builder no longer has that key (requirement 11).
- A template that places another call of itself at its own path (a root that passes an argument through, with `W(child: W())`) shares one instance with that call.

### **11. Widget builders**

- A widget builder `(x) => W` MUST evaluate to a builder node, which captures the scope where it is written.
- The host MUST be able to expand the output of a builder node at path `P` for a key `K` (a string or an integer that the host chooses, such as an item's index) and an argument value: `W` is evaluated in the captured scope with `x` set to the argument, and expanded at the path `P` followed by `K`. That expansion gives its root node, the stateful instances and the errors in it, like the expansion of the root; when `W` gives neither a widget call nor a host widget, its root MUST be an error node `notAWidget`.
- The host MUST be able to say that a builder node at path `P` has only the outputs of some keys (for a list, the keys of its items, also those it does not show). The runtime MUST then drop every instance whose path starts with `P` followed by another key, as if it had left the expansion (requirement 10): a handler of such an output that sets its state fails with `unknownState`, and an output expanded again for that key starts from its initial state. Without this, the runtime cannot tell an item removed from one scrolled out of view, and would keep the state of every key a long-lived list ever had.

### **12. Errors**

| Kind                                                   | Cause                                                                                                        |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `unknownFunction`, `invalidArgument`, `functionFailed` | an evaluation error of `craft_functions`                                                                     |
| `notEvaluated`                                         | a node that no feature implemented by the engine evaluates (requirement 5)                                   |
| `notAWidget`                                           | the root, a template's root or a builder's output gives no widget                                            |
| `recursiveWidget`                                      | a template is called inside its own expansion                                                                |
| `invalidValue`                                         | a widget, builder or handler where a value is required, or a node the text format never produces where it is |
| `noState`                                              | a setter in a template without initial state                                                                 |
| `depthExceeded`, `stringTooLong`                       | a node evaluated too deep, or a value beyond the limits (`craft_limits`)                                     |

- A failure while evaluating a primitive's arguments MUST make that primitive's position an error node; a failure while evaluating a template's root, or a root that gives no widget, the template's position; for a builder's output, the output's position. The kind MUST be that of the first failure in evaluation order (arguments in the order the call writes them, then as `craft_functions`, requirement 6, orders them). Nodes elsewhere are not affected: an unknown call inside a primitive's arguments fails that primitive, and its parent and siblings expand as usual.
- A widget call of a template `D` MUST be an error node `recursiveWidget` when `D`'s root is already being expanded in the scope of the call (the chain of template roots that led to the call, not counting templates that only received it as an argument). A builder output continues the chain of the scope where the builder is written. Since a declaration's own name never resolves to it, a template cannot call itself, not even in a builder (`widget Tree = List(item: (i) => Tree())` fails with `unknownFunction` when the output is expanded); through other templates it is `recursiveWidget`.
- An expansion MUST report one error for each error node, with its kind and path, in document order.
- The **failing node** of an error is the node of a library whose evaluation failed: for `recursiveWidget`, the template call; for `notAWidget`, the template's root or the builder's output that gives no widget; for every other kind, the innermost node being evaluated when the failure happened (the function call whose argument is no value or whose function failed, the call that names neither a widget nor a function, the switch whose input or key is no value, the event handler or setter whose value is no value, the node evaluated too deep). A template argument is evaluated in the scope of the call, so a failure in it has its failing node in the declaration that wrote the call, not in the template that read it.
- Each error report MUST give the **template** of the failure: the library and name of the declaration whose body holds the failing node (a builder's output belongs to the declaration that writes the builder). It MUST give none when there is no failing node: the root names no widget (requirement 1), or the expansion is stopped as a whole (`craft_limits`).
- When the engine has the source positions of the library holding the failing node (they come from the text format; the binary format carries none), the report MUST give the **position** (line and column, `craft_text_format` requirement 6) of the failing node. Lists, maps and literals carry no position: for them the position is that of the innermost node around the failing node, among those being evaluated in the same declaration's body, that has one, or none. A primitive call counts as being evaluated while its arguments are.
- An engine SHOULD attach a message for authors that says what failed and where it is written: for example the function and argument for a function argument that is no value, and that a declaration cannot call itself for a call of its own name. Messages are not part of conformance.

### **13. Updates**

- A host MUST be able to replace the root's arguments and the data. The next expansion MUST use the new values and the current registrations of the registry.
- A runtime MUST notify the host when an expansion may have changed: after a change of the arguments or the data, after a firing that set state, and when the host says that the registrations changed (`craft_media_context` adds a change of the media context). A host learns of changes of the registrations from the registry's notifications (`craft_template_registry`, requirement 10).

### **14. Event arguments**

A handler's **payload** is a setter's value `V`, an event handler's arguments `M` (`event E {M}`) and a handler application's arguments `M` (`call H {M}`; not `H`).

- A payload that holds an event argument reference (`craft_text_format`, requirement 7) at any depth MUST be **left for firing**: it is not evaluated at expansion, its node has `{"$": "fireTime"}` in its place (requirement 2), and it is evaluated each time the handler fires. Whether a payload is left for firing depends only on how it is written: a reference in a switch case that is never selected counts. Every other payload MUST be evaluated at expansion (requirement 8).
- When the expansion gives a node with a payload left for firing, it MUST read the template arguments that the payload references (`args.a...` the argument `a`, `args` alone every argument), evaluating those not read before as requirement 4 says. A failure to evaluate one MUST NOT fail the expansion; it fails each firing whose payload reads that argument.
- Firing MUST evaluate the payload in the scope where it is written, at the depth at which the expansion would have evaluated it (`craft_limits`, requirement 7), with:
  - `event.p...` reading the **event arguments** that the handler is fired with: for a handler applied by `call`, the event arguments merged with the call's arguments (requirement 9);
  - `state.p...` reading the state of its instance (requirement 10) as it was when the firing began, also for a handler of an earlier expansion, so that firing such a handler again before the next expansion sees what earlier firings set;
  - template arguments, the data, the media context, loop variables and builder arguments as they were at the expansion that gave the node.
- The evaluated payload MUST follow the rules of requirement 8 (every value a value, `call`'s arguments a map) and is then used as requirement 9 says: an event's arguments merged under the event arguments, a call's over them, a setter's value set.
- When evaluating a payload fails, its handler MUST fail with a firing error of the kind that the expansion would have reported (`unknownFunction`, `invalidArgument`, `functionFailed`, `notEvaluated`, `invalidValue`, `noState`, `depthExceeded` or `stringTooLong`): a setter changes nothing, an event handler emits nothing and a handler application fires nothing; the rest of the firing goes on. A payload that runs out of the firing's steps instead stops the whole firing with `stepsExceeded` (`craft_limits`, requirement 9). A setter whose instance is no longer kept MUST fail with `unknownState` before its value is evaluated, and one whose evaluated value is absent with `absentValue`.
- An event argument reference evaluated outside a payload left for firing, which the text format never produces, MUST fail with `invalidValue`.

### **15. Incremental expansion**

An engine may expand the root again by reusing parts of its previous expansion instead of evaluating every node again. Reuse changes what an expansion costs, never what it gives:

- Every expansion of the root MUST be what an expansion that evaluates every node anew gives at that point, whatever updates came before (arguments, data, media context, firings that set state, registrations, outputs of builders): the same canonical form; errors with the same kinds, paths, templates, positions and messages; the same stateful instances listed, kept and dropped (requirement 10); handlers that fire the same way, payloads left for firing included (requirement 14); builder nodes whose outputs expand the same; and the same steps and nodes counted (`craft_limits`, requirement 8).
- The limits MUST apply to the whole expansion: an expansion counts the steps and nodes of the parts it reuses as if it had evaluated them again, and stops exactly when, and with the same error kind as, an expansion of every node would (`craft_limits`, requirement 8). An expansion cannot grow past the limits by updates that each change little.
- Deciding what to reuse MUST be bounded too, because it compares what parts of the previous expansion read with what they would read now: an engine MUST compare at most `maxSteps` nodes of values (a list or map being one node plus its elements, a string one node plus one per 16 code units), recorded reads and observations per expansion of the root, and once that is spent it expands the remaining parts again (whose steps the expansion's budget bounds). So a value that is shared at many places, or read by many parts, costs no more to compare than the expansion's own budget, also when the host gives equal data again as new objects or a firing sets equal state.
- An engine that reuses MUST let an adapter tell which nodes of an expansion are unchanged since the previous expansion of the root: a node reported unchanged stands for the same subtree as before (the same canonical form and handlers that fire the same way), so that the adapter can keep what it rendered for it.
- An engine SHOULD reuse the expansion of the root, and of each template call at a position (its path and depth), when nothing it depends on changed: the call as written and the declarations whose bodies lead to it (requirement 12); the values of the arguments of the call that it read, read again in the same order, so that each argument is still evaluated once, at the depth of its first read (`craft_limits`, requirement 7); the parts of the data, state and media context that it read, payloads left for firing included; the registry's answers it used (classifications of names, functions, symbol values; the introspection functions of `craft_template_registry` answer from all registrations); and the stateful instances in it still being kept. It SHOULD expand again a template call whose subtree holds a builder node, whose closure keeps the scope for expansions to come, or which reads an argument holding a widget or a builder.

---

## **Detailed Description of Changes**

```craft
import core;

widget Toggle = Button(onPressed: call args.onToggle { label: args.label }, child: Text(text: args.label));

widget Panel { open: false } = Column(children: [
  Toggle(label: data.title, onToggle: [set state.open = switch state.open { true: false, default: true }, args.onOpen]),
  ...if state.open: Text(text: data.body),
]);
```

Expanded as `Panel` with data `{title: "Help", body: "..."}` and the host handler `opened` as `onOpen`, the tree is a `core::Column` whose first child is a `core::Button` with `onPressed: {$: call, handler: [{$: setState, state: {at: [], widget: "main::Panel"}, parts: [open], value: true}, {$: hostHandler, id: opened}], args: {label: "Help"}}`. Firing it with `{}` sets `open` and emits `{hostHandler: opened, args: {label: "Help"}}`; the next expansion has the `Text` too. A new `data.title` changes the label and keeps `open`.

A template keeps what a field types in its own state, and adds up steps that arrive before the next expansion:

```craft
import core;

widget Search { q: "", n: 0 } = Column(children: [
  TextInput(value: state.q, onChanged: set state.q = event.value),
  Stepper(onStep: set state.n = add(a: state.n, b: event.step)),
  Button(onPressed: call args.onSearch { query: state.q }),
]);
```

The setters' values read `event`, so the expansion holds them as `{$: setState, ..., value: {$: fireTime}}`. Firing `onChanged` with `{value: "ab"}` sets `q` to `"ab"`. Firing `onStep` three times with `{step: 1}` before the next expansion (taps faster than frames) gives `n = 3`, because each firing reads `state.n` when it fires. The `call`'s arguments read no event, so they are computed at expansion, from the state at that expansion.

Firings between two expansions therefore see each other's changes only through values left for firing. Two checkboxes whose setters are computed at expansion from one state, `set state.selected = listWith(list: state.selected, value: "a")` and the same with `"b"`, tapped before the next expansion, each set a list computed from the state of the last expansion, so the second replaces the first's change: one tap is lost. A template that must combine such firings writes the value so that it reads `event`, `set state.selected = switch event.value { true: listWith(list: state.selected, value: "a"), default: listWithout(list: state.selected, value: "a") }`, which leaves it for firing, so that each firing reads the state the earlier ones set. Evaluating every setter's value when it fires would avoid the trap, but would change what an expansion holds and when its steps are counted for every setter.

A keystroke into one field of a form of many such templates changes the state of the form's template. Expanding the root again evaluates the form's body, but each `Field(value: state.fN, onChanged: set state.fN = event.value)` other than the one typed into reads the same argument values as before, so an engine that reuses keeps those subtrees (requirement 15), and an adapter rebuilds only the field typed into. The result, steps and nodes included, is that of expanding every node.

Compared with RFW 2.0.0's runtime:

- The runtime produces a framework-independent tree; the adapter builds widgets from it. RFW resolves arguments lazily as each widget builds, with subscriptions to the data; this runtime expands the root again after each change, reusing the template instances whose inputs did not change (requirement 15), and an adapter keeps what it rendered for the nodes it reuses.
- RFW lets a host pass widgets in arguments as local widget builders; here a host widget is an identifier that the expansion carries to the adapter.
- Handler values are resolved when expanded, as in RFW, except payloads that read the event, for which RFW has no syntax (an RFW handler sees event arguments only as arguments merged into an event). Handler lists keep host handlers, and a setter with an absent value is skipped and reported rather than stored.
- In RFW, `state` in a widget without state reads and sets the state of the nearest stateful widget it is built in. Here a template without initial state has no state, so adding state to a wrapper never changes what a template inside it reads or sets; state crosses templates only through arguments.
- Switch keys compare with the equality of `craft_functions` rather than Dart's equality, and state is identified by path and template rather than by the host framework's element tree. Keys that keep the state of reordered items are not part of this feature.
- Template state is kept across data updates and reset when the template's library is registered again.
- An unresolved widget, an unknown function or a failed function gives an error node and an error report instead of an exception. The report names the template whose body holds the failing node and, when the library was parsed with source positions, the line and column of that node, so an author finds the cause even when the error node is far from it (a widget argument fails inside the template that places it).

---

## **Links**

- Canonical JSON form of values and libraries: [craft_text_format](craft_text_format.blueprint.md).
- Name resolution: [craft_libraries_and_names](craft_libraries_and_names.blueprint.md).
- `absent`, `call`, `...if`: [craft_language_extensions](craft_language_extensions.blueprint.md).
- Values, call classification, functions and evaluation errors: [functions](craft_functions.blueprint.md).
- Registry and symbol references: [craft_template_registry](craft_template_registry.blueprint.md).
- Module blueprint: [craft_engine](../modules/craft_engine.blueprint.md).

---

## **Test Cases & Conformance**

The shared cases are in `conformance/craft/craft_runtime.yaml`. Each case is tagged with `F-CRAFT-RT-<n>`, `n` being the requirement it tests (`conformance/features.yaml`). Each case registers template and primitive libraries by source, expands a root with arguments and data, and checks the canonical form of the expansion; then it runs steps on the same runtime (firing the value at a path, replacing the data or the arguments, registering libraries again, expanding a builder's output, asking whether a value is runnable) and checks the events, firing errors and expansion after each. The YAML header documents the format. An engine MUST pass every case:

- **Expansion**: a template root with arguments and data; a primitive root, qualified; the root resolved as a call (an own declaration shadowing core's); a function name, an unknown name and a private declaration of another library as the root.
- **Expansion tree**: values of every kind in arguments, absent kept; paths through argument names, map keys and list indexes, seen in errors and states.
- **Primitive calls**: widget calls at any depth of lists and maps; a primitive of another library; host widgets placed in arguments, in lists, twice, through a template, as a template's root and as a builder's output; host widgets where values are required and read with parts.
- **Template calls**: no node of its own; a missing argument; an unread argument is not evaluated, with a control; arguments in the scope of the call (loop variable, state); a widget argument placed twice; parts of an argument, of a widget and of a handler; a root call that is `absent()` or a handler application; templates of an imported library.
- **References and values**: data parts; absent data; symbol references; function calls; widgets, handlers and builders as function arguments, with a control.
- **Lists and loops**: elements around a loop and a list output; nested loops; inputs that are not lists; a null item; `...if` on true, false, absent and a number; `...if` inside a loop; `...if` as a loop's element filtering its items; `...for` as a loop's element flattening rows of cells; `...for` as the element of `...if`, on true and false.
- **Switches**: first matching key, default, no match, `1` and `1.0`, lists, default written first; unselected values and later keys not evaluated; a root switch, including a case that gives no widget and no case; a widget as input and as a key.
- **Handlers**: event arguments and a setter's value resolved at expansion; a call with and without a handler; a handler list with a host handler; widgets, builders and handlers where values are required, with controls; a call named `call` with an extra argument or arguments that are not a map; a setter without a stateful instance; runnable values.
- **Firing**: event arguments merged; a call's arguments merged over the event arguments and into an event's; a list in order with host handlers; setters fired together; nested parts, missing keys, indexes out of range, a part through a non-container and an absent value; a setter whose instance is gone; firing values that are not handlers.
- **Local state**: a counter; separate instances; a stateless template reading absent and failing to set inside a stateful one, and the stateful one passing its state and a setter of it through arguments (the control); a stateful wrapper not changing whose state a setter passed down sets, and a setter in a stateless list failing with `noState` under a stateless and a stateful wrapper alike; two instances at one path; a template passing a call of itself through sharing its instance; a failed template's instance; state across data, argument and registry updates and reset on reload; state dropped and started again; state by position.
- **Widget builders**: outputs for two keys, reading the argument and the captured scope; an output that is not a widget; state in an output, kept, fired and dropped with the builder, and dropped for the keys the builder no longer has while the others keep it.
- **Errors**: errors of each `craft_functions` kind at the innermost primitive, with the parent and siblings intact; an unknown widget failing its parent; the first error in argument order; errors in a template's root and in an argument read; recursion through templates, a self-call and a template passed to itself; a self-call and recursion through templates in a builder's output; the template and line of failures in a template's root, in an argument written by the caller, in a builder, of a builder output that gives no widget, of a self-call, of recursion, of a root that is no widget, and of a list nested too deep (which has no position, the primitive call around it giving the line); no template for a root that names no widget.
- **Updates**: data and argument updates; a registry change.
- **Incremental expansion**: after a data update (an item changed, then one removed), a firing that sets state, an argument update (an argument changed, then one removed), a media change and a registration of another library, every node is what a full expansion gives; a handler passed to a template reads the loop variable of the new expansion; a widget argument placed at another position after an update has its errors there; rows that an update leaves unchanged still count toward `maxSteps`, which the third row exceeds.
- **Event arguments**: a text field storing what is typed in local state, with the setter runnable; firings of a handler of an earlier expansion adding up, with a setter computed at expansion as the control; two setters computed at expansion from one state replacing each other's change, and adding up when written to read `event`; setters fired together reading the state as the firing began; `call` and event arguments reading the event, with their merges; a setter applied through `call` reading the applied arguments; arguments and data as at the expansion; an argument read at expansion although nothing else reads it (a caller's state changed before the firing); an argument that fails failing only the firings that read it; a setter value failing when fired (`functionFailed`, `invalidValue`, `unknownFunction`, `absentValue`) with the rest of the firing going on; failed `call` and event arguments firing nothing; a setter of a dropped instance failing with `unknownState` before evaluating.

The engine's unit tests additionally cover what the YAML cannot express: theme references; loops outside lists, loop and builder argument references without their loop or builder, and a setter without parts (built with the library model); a loop as a loop's output built with the library model; no position for a library parsed without positions or decoded from the binary format, nor for a failure in such a library that calls a template of a library with positions; columns counted in code points; the messages for a self-call, a function argument that is no value, an event argument and a switch input that are no value, and the template and position in the text of a report; host input that is not a value, host handlers and host widgets in data, builder keys; keys a builder no longer has, for a long-lived list of unique ids, for a builder in a dropped output and for a builder in an output after the root is expanded again; the same library object registered again, and the registry's generation of a library name; an instance dropped when the host says that the registrations changed, before the next expansion, so that an earlier handler sets nothing; notifications; and expansions that keep what they read after a firing; an event argument reference outside a payload, also read through an argument (built with the library model); a payload left for firing evaluated only when fired, with a notification, and the message of a payload that fails. For incremental expansion: an equivalence test runs random updates (data, arguments, firings, also of earlier expansions, media, registrations of a library again, of the same library object (also without telling the runtime before it expands), of other sources, of primitives, host functions and the app version, and builder outputs, firing what they hold) on every case of the runtime, media context and limits suites and on random templates under random limits, and checks after each that an engine that reuses gives what one that does not gives, steps and nodes included; and unit tests check which template instances an update reuses (a list row, a form field, templates that do not read a changed argument, the media context or a registration, a template whose argument evaluates to the same value), which it expands again (holding a builder, taking a widget, of a library registered again as the same object), the corner cases where reuse must give way (an argument placed first where it was placed second, a payload passed to another template reading a changed argument, changed data, a changed loop variable, media context or replaced instance, a stateful instance of a library registered again before the host refreshes, map keys in a new order, a widget argument placed at another position, recursion through other templates, a call node shared by two declarations), and that the first limit exceeded around the totals of a tree is that of a full expansion.

---

## **Implementation Steps**

1. Define the expansion nodes, handler nodes and their canonical form.
2. Implement the evaluation of every node in a scope (library, declaration, arguments evaluated on first read, loop variables, builder arguments, the declaring template's instance) and the placement of widget calls at their paths, with error nodes at the innermost widget.
3. Implement stateful instances keyed by path and template, and firing, evaluating payloads that read the event when they fire.
4. Implement builder expansion, updates and notifications.
5. Run the conformance cases.
6. Record what each template instance depends on and reuse its subtree while that is unchanged (requirement 15); check it against expanding every node with random updates.
