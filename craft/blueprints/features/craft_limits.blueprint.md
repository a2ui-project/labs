---
feature_name: craft_limits
module_blueprints:
  - craft_engine
dependencies:
  - craft_text_format
  - craft_binary_format
  - craft_functions
  - craft_runtime
date_added: 2026-11-21
---

# **Limits Feature Blueprint**

This document specifies the limits under which an engine loads and expands templates. Templates are untrusted by default, so every stage runs under limits: the text parser and the binary decoder on the size, nesting, node count and strings of what they read; the registry on each library; the evaluator and the runtime on the nesting of evaluation, the values they are given and compute, the work and output of each expansion, and the work of each firing. Every limit has an engine default that a host can raise or lower.

Where a limit can be checked exactly when a library loads, it is checked there and the library is rejected. What depends on data (the cost of an expansion) is counted while expanding, and an expansion that runs out stops with one error node, a bounded placeholder, instead of a partial tree. No stage that reads a template or its input overflows the stack: each one stops at its depth limit first.

---

## **Requirements**

### **1. Limits**

An engine MUST have these six limits, each a positive integer, with these defaults:

| Limit             | Default   | What it bounds                                                            |
| ----------------- | --------- | ------------------------------------------------------------------------- |
| `maxSourceBytes`  | 1,048,576 | the size of a text source or data file (in UTF-8) or of a blob, in bytes  |
| `maxStringBytes`  | 65,536    | the length of a string value, in UTF-8 bytes                              |
| `maxDeclarations` | 1,000     | the declarations of a library                                             |
| `maxDepth`        | 100       | the nesting of a declaration, a data value, a value, and of evaluation    |
| `maxNodes`        | 100,000   | the nodes of a declaration, a data file or blob, an expansion and a state |
| `maxSteps`        | 100,000   | the evaluation steps of an expansion, and the steps of a firing           |

- A host MUST be able to set each limit to any positive integer, keeping the defaults of the others, except that an engine MUST reject, when the limits are set, a value it cannot honor without exhausting its own resources (such as a depth its stack cannot hold), and MUST document the largest value it accepts.
- The parser and the decoders MUST take a set of limits, and a registry MUST have one, which applies to the libraries registered in it and to every evaluation and expansion over it. Where the host gives none, the defaults apply.
- The **JSON form** of a set of limits, which a host publishes with what it supports so that tooling can warn authors before a template exceeds a target's limits, is an object with the six limits by name: `{"maxSourceBytes": 1048576, "maxStringBytes": 65536, "maxDeclarations": 1000, "maxDepth": 100, "maxNodes": 100000, "maxSteps": 100000}`. Reading a JSON form, an engine MUST give a limit that the object leaves out its default, and MUST reject an object with another key or with a value that is not a positive integer.

### **2. Library measures**

The **children** of a node of a library are: a list's elements (loop elements included); a map's values; a loop's input and output; a call's argument values (so the children of `call H {M}` are `H` and the map `M`); an event's argument values; a switch's input, its case keys (not `default`) and its case values; a setter's value; a builder's widget. Other nodes (literals, the absent value, references) have none. The arguments of a call and of an event are no node of their own, unlike the canonical form's `args` maps.

- A node's **depth** is 1 for a declaration's root and for its initial state (a map node), and one more than its parent's for a child. A declaration's **nodes** are the nodes of its root and of its initial state, the initial state and the root included.
- A **string value** is a string that is a node: names, map keys, event names, reference parts and import names are none.
- A library is **within the limits** when it has at most `maxDeclarations` declarations, each declaration has no node deeper than `maxDepth` and at most `maxNodes` nodes, and every string value is at most `maxStringBytes` long in UTF-8. A data value is within them when it has no node deeper than `maxDepth`, at most `maxNodes` nodes and no string longer than `maxStringBytes`.

### **3. Text sources**

- A source longer than `maxSourceBytes` in UTF-8 MUST be rejected before it is parsed, reporting the position of its first character beyond the limit.
- Parsing MUST reject a source whose library, or whose data value, is not within the limits (requirement 2). It counts the nodes it produces in source order, each at the position of the token that starts it, and checks the limits when a node starts, before the rest of the node is read; the rejection reports the position of the node that exceeds a limit: the first node too deep, the first node beyond `maxNodes` in its declaration, the string value too long, or the first token of the declaration beyond `maxDeclarations`.
- The nodes that `craft_language_extensions` adds count like written ones: `...for x in L: E` and `...if C: E` start, at `...`, a loop one level deeper than the list, and `...if` also starts there its switch, the key `true`, the list `[true]`, its element `true` and the list `[]`, so its deepest node is four levels below the list; `C` is three levels below it and `E` two. A `...for` or `...if` that is the element of another (`craft_language_extensions`, requirement 7) starts its loop one level deeper than the enclosing loop, as that loop's output.
- A `let` binding's value MUST be within `maxDepth`, `maxNodes` and `maxStringBytes` where it is written, as a value of its own whose root is 1 deep. Each use of a binding counts the binding's nodes again, and its depth below the use's place, at the use; a binding that is not used counts no node of its declaration.
- A null map value, which the text format drops, is no node.
- A rejection MUST name the limit and report the position, as the text format reports other rejections (`craft_text_format`, requirement 1).

### **4. Binary blobs**

- A blob longer than `maxSourceBytes` MUST fail before anything else is read, at the offset `maxSourceBytes`.
- A library blob whose declaration count exceeds `maxDeclarations` MUST fail at the offset of the count (after the count is checked against the blob's length, `craft_binary_format` requirement 10).
- Each tagged value the decoder reads, skipped extension values included, counts as a node one level deeper than the tagged value it is read in; a data blob's root value and a declaration's root are 1 deep. A declaration's initial state, when it has entries, is a map node 1 deep at the offset of its entry count. The marker of a switch's `default` case and the parts of references are no nodes. Nodes count per data value and per declaration. A node deeper than `maxDepth`, or beyond `maxNodes`, MUST fail at the offset of its tag, checked when the tag is read, before anything else about the value.
- A string value (a value with the string tag) longer than `maxStringBytes` MUST fail at the offset of its tag, after its length is checked against the blob's length. Map keys, names and reference parts are not string values.
- Each of these fails with the error kind `limitExceeded`, which MUST name the limit; like every decoding error, it reports the blob's version.

### **5. Registration**

- A registry MUST reject a template library that is not within its limits (requirement 2), naming the limit, and leave its registrations unchanged.
- So a library that the parser or a decoder produced under the same limits registers: their checks count every node of the library they produce, and the decoder also counts nodes that it drops.

### **6. Values**

The **depth** of a value is 1 for a boolean, a number, a string, the absent value, a host handler or a host widget, and one more than its deepest element for a list or a map (1 when empty).

- These values MUST be no deeper than `maxDepth` and MUST hold no string longer than `maxStringBytes`: the root's arguments (as a map; in the A2UI integration, the resolved values of a component's props), the data, the event arguments of a firing (as a map) and the argument of a builder's output, which the host gives the runtime; the value that a reference reads in the evaluator of `craft_functions` (only the value read, after its parts); and the result of every function call.
- A host value MUST be checked without converting or walking deeper than `maxDepth`, so that no value overflows a stage before it is checked.
- A function result beyond them MUST fail with the evaluation error `depthExceeded` or `stringTooLong`, as MUST a value read in the evaluator. Host input to the runtime beyond them stops the expansion (requirement 8) or the firing (requirement 9).
- The host's own registrations (the metadata of primitives, the app version, the media context) are not checked. Values built during an expansion (lists and maps, loops) are not checked either: their nesting is bounded by that of evaluation (requirement 7) plus that of the values they hold, so by twice `maxDepth`.

### **7. Evaluation depth**

- The evaluator of `craft_functions` MUST evaluate the value it is given at depth 1 and each child of a node at one more than the node, and MUST fail with `depthExceeded` when it would evaluate a node deeper than `maxDepth`.
- In an expansion, the root's position is 1 deep. A node evaluated at depth `d` evaluates the children it evaluates (`craft_runtime`, requirements 5 to 8) at `d + 1`; a loop element counts as a node, so the loop's input and outputs are two levels below the list. A reference that reads a template argument for the first time evaluates the argument's value as its child, however deep the call that passed it. A widget call placed at a position of depth `d` evaluates a primitive's arguments, or a template's root, at `d + 1`, and places them at positions of depth `d + 1`; a list or map placed at depth `d` places its elements at `d + 1`; the output of a builder node placed at depth `d` is evaluated and placed at `d + 1`.
- Evaluating a node deeper than `maxDepth` MUST fail with `depthExceeded`, which becomes an error node like every failure of the runtime (`craft_runtime`, requirement 12): at the primitive whose arguments, the template whose root, or the builder output that was being evaluated. Placing a value evaluates nothing and is not limited.

### **8. Expansion budget**

An expansion of the root, and each expansion of a builder's output, has its own budget:

- **Steps.** Each evaluation of a node is one step: every node evaluated, loop elements included, and a template argument's value each time it is evaluated (once, on its first read). Each value that must be a value (`craft_runtime`, requirements 5, 7 and 8) is one more step for each of its nodes, a list or map being one node plus the nodes of its elements and anything else one node: the arguments of a function call, a switch's input and each key evaluated, an event's arguments (as one map), a setter's value, and a `call`'s handler and arguments. The steps that a function counts for its work (`craft_functions`, requirements 14, 16 and 17) are steps too.
- **Nodes.** The nodes of an expansion are its widget, error, builder and host widget nodes, and each value placed in a primitive's arguments: one node, plus the nodes of the elements of a list or map. A handler is one node plus the nodes of the values it holds: an event's argument values, a setter's value, and a handler application's (`call`'s) argument values and the handler it applies, counted the same way (the argument maps themselves are no nodes), so that an expansion's nodes count everything that firing its handlers would run and every value it would give. A value placed at several positions counts at each, and so does a handler applied at several places.
- **Instances.** Creating a stateful instance is no step and no node: its initial state is part of its declaration, which is within the limits (requirement 2). An engine MUST NOT do work in proportion to the size of an initial state for each instance it creates; for example, the instances of a declaration share one copy of its initial state, which a setter never changes in place (requirement 9).
- When the steps exceed `maxSteps`, or the nodes `maxNodes`, the expansion MUST stop: it is one error node `stepsExceeded` or `nodesExceeded` at the position of the root (or of the builder's output), its errors are that node's error alone, it lists no stateful instance, and the runtime MUST NOT drop any instance because of it (the instances of `craft_runtime`, requirement 10, are kept or dropped after expansions that complete).
- An expansion of the root whose arguments or data, or an expansion of a builder's output whose argument, is beyond requirement 6 MUST stop the same way, with `depthExceeded` or `stringTooLong`, until the host replaces them; the arguments and data are no host error.
- These budgets apply to the whole expansion also when an engine reuses parts of the previous expansion of the root (`craft_runtime`, requirement 15): it counts a reused part's steps and nodes as if it evaluated it again, so it stops exactly where an expansion of every node stops, with the same error.
- An expansion MUST report the steps and nodes it counted (when it was stopped, those counted until it stopped), so that a host or a tool can tell how close a template comes to the limits.

### **9. Firing**

Firing evaluates nothing but the payloads left for firing (`craft_runtime`, requirement 14): everything else the value fires was built, and its values checked, by an expansion within its budget, whose nodes include everything the value fires (requirement 8). Firing also copies: each event and handler application merges argument maps, and each setter gives a new state. So each firing has its own budget of `maxSteps` steps, which the payloads it evaluates share with its copies:

- Each payload evaluated takes the steps of its evaluation, counted as in an expansion (requirement 8).
- Each value fired is one step: the value the host fires, and each value fired inside a list or by a handler application.
- An event is one more step for each entry of its own arguments (as evaluated, when they are a payload left for firing) and of the event arguments it is fired with; a host handler, for each entry of the event arguments; a handler application, for each entry of the event arguments and of its own arguments (as evaluated).
- A setter whose parts name existing state is one more step for each node of the value it replaces and of the value it sets (a list or map being one node plus the nodes of its elements), and for each entry of the state map and of each list or map that its parts go through before the last: it gives a new state that copies these and shares the rest, so it costs what it changes, not the size of the rest of the state. A setter whose parts name no existing state is no more step.
- When the steps exceed `maxSteps`, also while evaluating a payload, the firing MUST give no event and set no state, not even by the setters fired before, and MUST give exactly one firing error, `stepsExceeded`.
- A payload MUST be evaluated at the depth at which the expansion would have evaluated it, under `maxDepth` (requirement 7), and its function results under requirement 6; past either it fails with the firing error `depthExceeded` or `stringTooLong`, and the rest of the firing goes on.
- A firing whose event arguments are beyond requirement 6 MUST fire nothing and give one firing error, `depthExceeded` or `stringTooLong`.
- A setter whose state would have more than `maxNodes` nodes (the state map and, for each list or map in it, the nodes of its elements) MUST fail with the firing error `nodesExceeded`, changing nothing, so that state cannot grow without bound across firings; the rest of the firing goes on. Otherwise, a setter whose state would be deeper than `maxDepth` MUST fail with the firing error `depthExceeded` in the same way.
- A setter's steps come first: when they exceed `maxSteps`, the firing stops with `stepsExceeded` as above, whatever the state it would give. Since they do not count the rest of the state, a setter whose own steps fit fails alone with `nodesExceeded`, also at the default limits: three firings that each add a list of 37,000 numbers to a state, the third with an event after its setter, give that event and `nodesExceeded`.

### **10. Budgets of entry points**

Every operation that template content drives MUST charge its work to a budget of this feature, and MUST NOT do work or allocate memory beyond what that budget allows: walking or copying a value counts as work. The budgets of the entry points are:

| Entry point                                                  | Budget                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| decoding a blob                                              | the blob's bytes, at most `maxSourceBytes` (requirement 4): every length and count is checked against the bytes left before anything is allocated for it (`craft_binary_format`, requirement 10), so time and memory are in proportion to the blob, and `maxDepth`, `maxNodes`, `maxStringBytes` and `maxDeclarations` bound what it gives |
| parsing a source                                             | the source's bytes, at most `maxSourceBytes`, and the library measures (requirement 3)                                                                                                                                                                                                                                                     |
| registering a library, and deriving its catalog              | the library's source: the library measures (requirement 5), and time and memory in proportion to the library as written                                                                                                                                                                                                                    |
| expanding                                                    | the expansion's `maxSteps` and `maxNodes`, and `maxDepth` (requirements 7 and 8)                                                                                                                                                                                                                                                           |
| firing, and each event, handler application and host handler | the firing's `maxSteps` (requirement 9)                                                                                                                                                                                                                                                                                                    |
| a setter                                                     | the firing's `maxSteps` for its copies and the values it replaces and sets, and `maxNodes` and `maxDepth` for the state it gives (requirement 9)                                                                                                                                                                                           |
| the arguments of a function call, and its work               | the steps of the expansion or firing that evaluates it: one per node of each argument (requirement 8), and the steps that a function counts for its work (`craft_functions`, requirements 11 and 14 to 17)                                                                                                                                 |
| event arguments                                              | those that the host fires with: `maxDepth` and `maxStringBytes` (requirement 6), then one firing step per entry merged (requirement 9); those that a template writes: the expansion's steps, or the firing's for a payload left for firing                                                                                                 |

- A value that a library holds at several places, such as a `let` binding's value at each of its uses, counts at each place for the limits (requirements 2 and 3). An engine MUST NOT walk or copy it at each place outside an expansion's or a firing's steps: registering, copying and checking a library, deriving its catalog, and finding what a payload left for firing reads take time and memory in proportion to the library as written, so that a source of a few hundred kilobytes that stands for a hundred million nodes registers in tens of milliseconds.
- What is left out of the budgets is the host's own input (the arguments, data and event arguments it converts, in proportion to their size) and the encoders, which write what the host gives them.

---

## **Detailed Description of Changes**

```craft
import core;

widget Feed = Column(children: [
  ...for post in data.posts: Card(child: Text(text: post.title)),
]);
```

`Feed` registers whatever the limits, because its declaration is small. Expanded over data with a few posts, it takes a few steps per post. Expanded over data with a hundred thousand posts, it runs out of steps (the default budget is 100,000), and the expansion is one error node `stepsExceeded`, which the adapter renders as its error placeholder, and which the runtime reports in the expansion's errors. A source that nests ten thousand lists, or a 90 KB blob that does, is rejected at the node 101 deep instead of overflowing the stack.

The defaults are chosen so that real templates never meet them and an expansion that meets them is still quick:

- `maxSourceBytes` (1 MiB) and `maxDeclarations` (1,000) are far above a library of templates, whose components each become an entry of the catalog that an agent reads.
- `maxDepth` (100) holds about fifty levels of widgets in one tree (each primitive with its list of children is two levels, each template call one), and keeps every stage far from its stack's limit.
- `maxNodes` (100,000) bounds the work of loading a declaration and of rendering an expansion; `maxSteps` (100,000) bounds the work of an expansion, and of a firing: on a desktop, an expansion that runs out of steps takes a few tens of milliseconds once compiled. A step that hands a string to a function can cost more, up to the length of the string: the functions whose work grows with their strings count steps for it (`craft_functions`, requirements 11 and 14 to 17); the equality of long strings still counts one step, so a template that compares them in a loop can take about half a second.
- `maxStringBytes` (64 KiB) bounds what a function can build from a string: without it, a template that sets `state.s = concat(a: state.s, b: state.s)` doubles its state at each tap.

A firing counts its own steps because firing copies what an expansion shares. An application `call H {M}` whose `M` has 10,000 entries, wrapped around 16,384 events, is a few thousand nodes and steps to expand, yet merging `M` into each event's arguments would build 160 million map entries; and a template whose state map has 20,000 keys would copy that map for each of thousands of setters fired together. With its own `maxSteps`, a firing that would do either stops quickly with `stepsExceeded` and changes nothing, so no firing does more work than an expansion may. Setters cost what they copy and change, so a tap that sets a dozen fields of a large state costs a few dozen steps.

Some measures exist because of how values are shared. A `let` binding stands for its value at each use, so bindings that use each other twice could otherwise make a library of a billion nodes from a hundred bytes of source; the parser counts each use. A value read once can be placed many times (`[...for i in data.items: data.items]`), so placed values count at each place. Checked values count their nodes as steps, so passing a large list to a function in a loop costs its size at each call.

Errors are reported where each stage reports errors: the parser's and the decoder's rejections, the registry's rejection, the errors of an expansion, and the errors of a firing. The A2UI integration reports the errors of an expansion to the host, with the component's id (`craft_a2ui_integration`, requirement 7); it does not forward them to the agent.

Left out of this feature:

- Limits of building blocks (the length of a text, of a list, the number of images, the rate of events): they belong with the building blocks that a host provides.
- Estimating the cost of an expansion when a template loads: it depends on the data, so the load-time checks are those that are exact (requirements 2 to 5), and the cost is counted while expanding.
- Encoders write what the host gives them; they take no limits.
- Forwarding errors to the agent, and publishing the JSON form of the limits in a catalog: the host decides where they go.
- How the A2UI renderer itself (`a2ui_core`) parses and stores deep data-model JSON before a template sees it: that is upstream of the engine.

---

## **Links**

- Text format and the canonical form: [craft_text_format](craft_text_format.blueprint.md).
- Binary format and its errors: [craft_binary_format](craft_binary_format.blueprint.md).
- Values and evaluation errors: [functions](craft_functions.blueprint.md).
- Expansion, errors and firing: [runtime](craft_runtime.blueprint.md).
- Module blueprint (the Limits layer): [craft_engine](../modules/craft_engine.blueprint.md).

---

## **Test Cases & Conformance**

The shared cases are in `conformance/craft/craft_limits.yaml`; the YAML header documents the format. Each case is tagged with `F-CRAFT-LIMIT-<n>`, `n` being the requirement it tests (`conformance/features.yaml`). Every case sets small limits explicitly, and each case beyond a limit has a control within it, mostly exactly at the limit. An engine MUST pass every case:

- **Limits**: `default_limits`; `hosts_set_each_limit` (with rejected JSON forms).
- **Library measures**: `depth_of_each_node_kind`; `depth_of_loops`; `depth_of_nested_loops`; `nodes_of_a_declaration`; `string_values`; `declarations_of_a_library`.
- **Text sources**: `source_size`; `source_declarations`; `source_depth`; `source_depth_of_conditional_elements`; `source_depth_of_a_conditional_element_itself`; `source_depth_of_nested_elements`; `source_depth_of_call_arguments`; `source_let_bindings`; `source_let_nodes`; `source_nodes_of_a_data_file`; `source_strings`.
- **Binary blobs**: `blob_size`; `blob_depth`; `blob_nodes`; `blob_strings`; `blob_declarations`; `blob_initial_state`; `blob_nodes_per_declaration`; `blob_nodes_beyond`.
- **Registration**: `parsed_libraries_register` (the library measures cases also run through registration).
- **Values**: `values_read_are_checked`; `strings_read_are_checked`; `function_results_strings`; `function_results_depth`; `host_input_beyond_the_limits` and `a_builder_argument_beyond_the_limits` (requirement 8) and `event_arguments_beyond_the_limits` (requirement 9) cover host input.
- **Evaluation depth**: `evaluation_depth`; `depth_of_primitive_arguments` with its control; `depth_of_template_calls`; `arguments_are_evaluated_where_read` with its control; `placed_values_are_not_evaluated`; `depth_of_builder_outputs` with its control; `depth_of_loops_in_an_expansion` with its control; `depth_of_nested_loops_in_an_expansion` with its control; `a_failing_template_keeps_its_instance`.
- **Expansion budget**: `steps_of_an_expansion` with `steps_of_an_expansion_beyond`; `regex_steps_are_part_of_an_expansion`; `checked_values_are_steps`; `an_argument_is_evaluated_once` with `an_argument_is_evaluated_once_beyond`; `nodes_of_an_expansion`; `shared_values_count_at_each_place` with `shared_values_count_at_each_place_beyond`; `each_builder_output_has_its_own_budget`; `handler_applications_count_what_they_fire` with `handler_applications_count_what_they_fire_beyond`; `handlers_count_their_values` with `handlers_count_their_values_beyond`; `a_stopped_expansion_keeps_the_state`; `host_input_beyond_the_limits`; `a_builder_argument_beyond_the_limits`.
- **Functions** (`craft_functions`, requirements 6, 11, 14, 16 and 17, cased here because they need limits): `text_functions_count_steps`; `concat_and_trim_count_steps`; `regex_searches_count_steps_in_the_evaluator`; `compiling_a_pattern_counts_steps`; `regex_capture_counts_its_groups`; `regex_replace_counts_every_search`; `the_steps_of_one_evaluation_add_up`; `results_are_checked_as_they_are_built`; `a_result_too_long_fails_before_later_searches` with `a_search_beyond_the_budget_fails_before_the_result_grows`.
- **Firing**: `event_arguments_beyond_the_limits`; `setters_beyond_the_limits`; `setters_beyond_the_node_limit`; `setters_check_nodes_before_depth`; `steps_of_a_firing` with `steps_of_a_firing_beyond`; `the_payloads_of_a_firing_share_one_step_budget`; `regex_steps_are_part_of_a_firing`; `payloads_are_evaluated_as_deep_as_they_are_written` with its control.
- **Budgets of entry points**: `concat_and_trim_count_steps` and `steps_of_a_firing` (the cases of requirements 3 to 9 cover each budget). Timing is not expressible in the shared cases; the engine's fuzz tests check this requirement (below).

The engine's unit tests additionally cover, at the default limits, inputs that used to overflow the stack: a source and a data file nesting 10,000 lists, a 90 KB blob nesting 10,000 lists, a deeply nested expression and value in the evaluator, a deeply nested library built without the parser, a chain of 900 templates and deeply nested host data, a setter that nests the state deeper at each firing, a string that doubles at each firing, handler applications that double at each template, setters that would copy a large value, a large state or a wide state map thousands of times in one firing, events under an application with 10,000 arguments, setters on a large state that cost what they change, a state that shrinks and grows back to exactly `maxNodes`, a setter beyond `maxNodes` at the default limits that fails alone, 2,000 instances of a 90,000-node initial state, `let` bindings that would multiply a source exponentially, 1,000 declarations whose `let` bindings stand for 65 million nodes, which register, give their catalog and expand within half a second (requirement 10), and nested loops over host data. The A2UI integration's unit tests cover a resolved prop 100,000 deep and one exactly 100 deep as an entry of the arguments, which stop the expansion, with a control just within the limit. The unit tests also cover the steps and nodes an expansion reports, worked out by hand for a small tree and when a limit stops it, and that an engine that reuses counts and stops as one that does not (with `craft_runtime`, requirement 15), this engine's ceiling on `maxDepth`, UTF-8 lengths, the registry left unchanged by a rejected library, and a builder output that stops while evaluating a template argument, which a later output then reads.

The engine's fuzz tests (`test/fuzz/` of the Dart package) check requirements 4, 9 and 10, and the parser's and decoder's errors, with fixed seeds in presubmit and any number of iterations on demand: a model of firing written from this blueprint and `craft_runtime` (steps, errors, events and the state of every instance, with instances that share their initial state, nested state, and limits close to what each firing takes), compared with the engine after every firing; the decoders on mutated conformance blobs (flipped bits, truncation, larger lengths and counts, splices), which must decode or fail with a decoding error, quickly, and give no more than the blob holds; the parser on mutated conformance sources, which must parse or fail with a parse error, quickly; and random templates within the default limits, whose loading, expansions and firings must each complete quickly or stop with a limit error, with the steps and nodes an expansion reports within the limits unless one stopped it.

---

## **Implementation Steps**

1. Define the limits, their defaults and JSON form, and the library measures.
2. Count depth, nodes and string lengths in the parser, the decoders and the registry.
3. Check host values and function results.
4. Count the depth of evaluation in the evaluator and the runtime, and the steps and nodes of each expansion; stop an expansion that runs out, dropping no state.
5. Check event arguments and the state a setter gives, and count the steps of each firing; stop a firing that runs out, setting no state.
6. Walk and copy shared values once, and fuzz every entry point.
7. Run the conformance cases.
