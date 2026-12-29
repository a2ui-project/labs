---
feature_name: craft_functions
module_blueprints:
  - craft_engine
dependencies:
  - craft_text_format
  - craft_libraries_and_names
  - craft_language_extensions
date_added: 2026-11-20
---

# **Functions Feature Blueprint**

This document specifies functions: pure computations that a template calls in a value position with the call syntax of widgets (`add(a: 1, b: 2)`). The host registers them; the engine offers a fixed set of standard functions under bare names, and hosts add their own under qualified names. The `craft_template_registry` feature adds its eight introspection functions to these 40 standard functions, and `craft_media_context` adds `atLeast`. It also specifies the evaluator for the values that do not need a runtime: literals, lists, maps, the absent value, references to the args, data and state values the caller supplies, and function calls.

Templates are untrusted. No template can make evaluation crash or behave differently on different engines with the same limits: every value this feature defines evaluates to either a value or an evaluation error, including the errors of the `craft_limits` feature for nesting and string length.

---

## **Requirements**

### **1. Values**

A **value** is a boolean, an integer (64-bit signed), a double (IEEE 754 double precision, including infinities and NaN), a string, a list of values, a map from strings to values, or the **absent value**, which stands for no value. Absent is RFW's missing value: its canonical JSON form (see `craft_text_format`) is `{"$": "missing"}`.

- A boolean, integer, double or string in a library MUST evaluate to itself, and the missing value (which `craft_binary_format` decodes from an extension value) to absent.
- A list MUST evaluate to the list of its evaluated elements, and a map to the map of its keys to their evaluated values. Absent elements and absent map values MUST be kept, not dropped.
- `args.p1.p2...`, `data....` and `state....` MUST read the args, data or state value that the caller supplies, part by part: a string part reads that key of a map, an integer part that index of a list. The result MUST be absent when a part reads a key the map does not have, an index outside the list, or a value that is not a map (for a string part) or a list (for an integer part). A value the caller does not supply is absent.
- In supplied values, and in what a host function returns, null (no value) MUST be the absent value, also inside lists and maps.
- Supplied values are the host's input: if a reference reads, or reads through, something that is not a value (or a map with keys that are not strings), the engine MUST report it to the host as a host error, distinct from the evaluation errors. Parts of supplied values that no reference reads are not checked.
- This feature does not define the value of any other node of a library: widget calls, loops (so also `...if`), switches, widget builders, event handlers, state setters, handler applications (`call`), and loop, builder argument, event argument, theme, media and symbol references. The `craft_runtime` feature defines them, `craft_media_context` the media references and `craft_template_registry` the symbol references; no feature defines theme references yet. An evaluator that does not evaluate such a node (as one that implements only this feature) MUST fail with `notEvaluated` rather than return a value.

### **2. Absent and call**

- A call named `absent` with no arguments (written `absent` or `absent()`, see `craft_language_extensions`) MUST evaluate to absent. It is a literal, not a function: it MUST NOT be looked up as a widget or a function, even when a library declares a widget named `absent`.
- No standard function is named `absent` or `call`, so neither is in the list of visible functions (`craft_libraries_and_names`, requirement 11), and a call named `core::absent` or `core::call` (which the text format rejects, but another source of libraries may hold) MUST fail with `unknownFunction`.
- A call named `absent` with arguments (which the text format allows only as a declaration's root) MUST fail with `invalidArgument`.
- A call named `call` (also `call()` as a root, whether or not it has arguments) MUST be classified as a handler application, never as a widget or function call. This feature does not define its value; the `craft_runtime` feature does.

### **3. Function or widget**

A call named `N` in library `L`, inside the declaration `D` being bound, is classified in this order:

- If `N` resolves to a widget from `L` excluding `D` (`craft_libraries_and_names`), the call MUST be a widget call. A library's own declaration, a core primitive and a primitive of an imported library thus take precedence over a function of the same name. This feature does not define the value of a widget call; the `craft_runtime` feature does.
- Otherwise, whatever the reason resolution failed, if `N` maps to a registered function key from `L` (`craft_libraries_and_names`, requirement 11), the call MUST call that function. So a standard function is called as `add` or `core::add` from any library, and a host function `fmt::price` only by that name from `fmt` or a library that imports `fmt`.
- Otherwise the call is unknown, and evaluating it MUST fail with `unknownFunction`.
- An engine MUST be able to classify a call without evaluating it, as the absent value, a handler application, a widget call (with the widget its name resolves to), a function call (with the function's key) or unknown.

### **4. Arguments**

A function has named **parameters**, each of one kind: `number` (an integer, or a double that is not NaN), `string`, `boolean`, `list` or `any` (every value).

- A call that passes an argument whose name is not a parameter MUST fail with `invalidArgument`. This is checked after classifying the call and before evaluating any argument.
- Then every argument MUST be evaluated, in the order of the call's arguments in the library (for the text format, as written), even one the result does not depend on.
- A parameter that the call does not pass MUST be absent, exactly as if the call passed `absent`.
- If an argument is present and not of its parameter's kind, the call MUST evaluate to absent without running the function. Otherwise the function runs with every parameter's value, absent ones included.
- A function receives copies: what it does to its arguments MUST NOT change supplied values.

### **5. Host functions**

The host registers each host function under a key `lib::name`. Like a standard function, a host function is pure and deterministic: its result depends only on its arguments. That is a contract of the host, which the engine cannot check.

- A key MUST be rejected at registration (a host error) unless it has a qualifier, the qualifier is not `core`, and every part of the qualifier and the name is an identifier that may appear in a qualified name (`craft_libraries_and_names`, requirement 1). So a host cannot add or replace a standard function, and every host function can be written in a template.
- A host function that returns no value MUST give absent. One that returns something that is not a value (at the top or nested) MUST fail with `functionFailed`.
- A host function that throws (fails in any way) MUST fail with `functionFailed`; the failure MUST NOT escape the evaluation.
- The message of either failure SHOULD name the function only: the host function's exception, and the type of what it returned, are the host's, and errors reach template authors.

### **6. Errors**

The evaluation errors are `unknownFunction`, `invalidArgument` (also for a regex pattern that is not in the dialect, requirement 16), `functionFailed`, `notEvaluated` and `stepsExceeded`, and the `craft_limits` errors `depthExceeded` and `stringTooLong`.

- The functions of requirements 9, 11, 12, 14, 16 and 17 count steps for their work, and checking the result of any call counts steps for the strings it reads (**Checking results**, below). In one evaluation of this feature's evaluator, the steps they count MUST be added up, and the call that brings the total above `maxSteps` (`craft_limits`) MUST fail with `stepsExceeded`. This evaluator counts no other steps; in an expansion or a firing, they are part of its budget instead (`craft_limits`, requirements 8 and 9).
- **Work units.** Such a function counts **work units**, which its requirement's **Cost** defines, and a call MUST count ⌊U ÷ 16⌋ steps in all, U being its units: a call's own evaluation pays for its first 15 units. It MUST count units before the work they stand for; a call that counts them as it goes MUST count each step as soon as its units reach the next multiple of 16, so fewer than 16 units of its work are ever uncounted, and it runs out of steps before the work that its budget does not cover. The units of one call add up; those of different calls do not.
- **Checking results.** Checking a call's result against `maxStringBytes` (`craft_limits`, requirement 6) MUST NOT read a string of at most a third of `maxStringBytes` code units, which fits whatever its characters, nor one of more than `maxStringBytes` code units, which does not; it MUST count ⌊U ÷ 16⌋ steps for each other string of the result, U being its code units, before reading it. These steps are the call's, for every function, host functions included, so that a function that gives back long strings it was given (`orElse`, `listWith`) cannot make each step read 64 KB.

- An error anywhere in a value MUST be the result of the whole evaluation. An error is not a value: `isSet` and `orElse` never see it.
- When a value contains several errors, the engine MUST report the first one met when evaluating list elements, map values and call arguments in their order, a call's classification and argument-name check (requirements 2–4) coming before its arguments.
- An engine SHOULD attach a message for authors; messages are not part of conformance.

### **7. Numbers**

These rules hold for every standard function on numbers.

- `add`, `subtract`, `multiply` and `mod` on two integers MUST give an integer. When one operand is a double, the integer MUST be converted to the nearest double and the operation done in IEEE 754 double precision, rounding to nearest. (`divide` always converts; `min`, `max` and `abs` return a value of their argument's kind.)
- An integer result outside the 64-bit signed range MUST be absent, and so MUST a double result that is infinite or NaN. Infinite arguments are numbers.
- Numbers MUST be compared by their exact mathematical values, also an integer with a double (2⁵³+1 is greater than the double 2⁵³); zero and negative zero are equal.

### **8. Arithmetic**

Parameters `a` and `b` (or `value`), all `number`. If an argument is absent, or present and not a number, the result is absent.

| Function                       | Result                                                                                                                                                                                                                                                                                     |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `add(a, b)`                    | a + b                                                                                                                                                                                                                                                                                      |
| `subtract(a, b)`               | a − b                                                                                                                                                                                                                                                                                      |
| `multiply(a, b)`               | a × b                                                                                                                                                                                                                                                                                      |
| `divide(a, b)`                 | a ÷ b, both converted to doubles: always a double. Absent when b is zero.                                                                                                                                                                                                                  |
| `mod(a, b)`                    | r = a − b × trunc(a ÷ b), computed exactly, plus \|b\| when r is negative, so r is never negative. For doubles that addition is rounded to nearest, so the result can equal \|b\| (`mod(a: -1e-30, b: 1)` is 1.0). Absent when b is zero. An integer for two integers, otherwise a double. |
| `min(a, b)` / `max(a, b)`      | a if a ≤ b (for `max`, a ≥ b), otherwise b: one of the arguments, unchanged.                                                                                                                                                                                                               |
| `abs(value)`                   | \|value\|, of the same kind as value.                                                                                                                                                                                                                                                      |
| `round(value)`                 | The nearest integer, halves away from zero.                                                                                                                                                                                                                                                |
| `floor(value)` / `ceil(value)` | The nearest integer toward negative / positive infinity.                                                                                                                                                                                                                                   |

- `round`, `floor` and `ceil` MUST give an integer, return an integer argument unchanged, and give absent when the rounded double is outside the 64-bit signed range (or infinite).
- Requirement 7 applies to every function in the table: `min` and `max` of two infinite values are absent, and so is `abs` of −2⁶³.

### **9. Comparison and equality**

- `greaterThan(a, b)`, `lessThan(a, b)`, `greaterThanOrEqual(a, b)` and `lessThanOrEqual(a, b)` (parameters `number`) MUST give the boolean a > b, a < b, a ≥ b, a ≤ b, and absent if an argument is absent or not a number.
- `equals(a, b)` (parameters `any`) MUST give a boolean, never absent, under this equality: two numbers are equal when their values are (requirement 7; NaN equals nothing, not even NaN); two strings when they have the same UTF-16 code units; two booleans when they are the same; two lists when they have the same length and equal elements in order; two maps when they have the same keys and equal values for each key, in any order; absent equals only absent. Values of different kinds are never equal (`5` is not `"5"`).
- `notEquals(a, b)` MUST give the negation of `equals(a, b)`.
- **Cost.** The **units of comparing** two values are: for two strings, the UTF-16 code units of the shorter; for two lists, the sum of the units of comparing the elements at each index both have; for two maps, for each key both have, its UTF-16 code units plus the units of comparing its two values; for anything else, 0. They do not depend on where the comparison stops. `equals` and `notEquals` count the units of comparing a and b before comparing them (requirement 6).

### **10. Logic**

- `and(a, b)`, `or(a, b)` and `not(value)` (parameters `boolean`) MUST give the boolean a ∧ b, a ∨ b, ¬value, and absent if an argument is absent or not a boolean, even when the other argument would decide the result.

### **11. Strings**

- `concat(a, b)` (parameters `any`) MUST give a string: the display string of a followed by that of b. The display string of a string is itself; of an integer, its decimal digits (with `-` when negative); of a double, ECMAScript's `Number.prototype.toString` (the shortest digits that read back as the same double, exponent form at or above 1e21 and below 1e-6; `Infinity`, `-Infinity`, `NaN`), except that negative zero is `0`; of a boolean, `true` or `false`; of anything else (absent, a list, a map), the empty string.
- `trim(value)` (parameter `string`) MUST remove from both ends of value every character among U+0009–U+000D, U+0020, U+0085, U+00A0, U+1680, U+2000–U+200A, U+2028, U+2029, U+202F, U+205F, U+3000 and U+FEFF.
- `length(value)` (parameter `any`) MUST give, as an integer, the number of UTF-16 code units of value when it is a string and the number of elements when it is a list (absent elements included).
- `trim` MUST give absent if value is absent or not a string, and `length` if value is neither a string nor a list (so also if it is absent).
- **Cost.** `concat` counts as units the UTF-16 code units of its result, and `trim` those of its value, before building its result (requirement 6), so a string shorter than 16 units costs nothing more.

### **12. Lists**

Parameters `list` (`list`) and `value` (`any`). An absent list MUST be the empty list; a present list that is not a list makes the result absent (requirement 4). Elements compare with the equality of `equals`, and an absent value is never in a list, even a list with absent elements.

- `contains(list, value)` MUST give whether an element of list equals value (false when value is absent).
- `listWith(list, value)` MUST give list with value added at the end, unless value is absent or already in the list; then it gives list unchanged.
- `listWithout(list, value)` MUST give list without every element equal to value; when value is absent, list unchanged.
- The input list MUST NOT change; each function gives a new list.
- **Cost.** When value is present, each function counts, before comparing, the units of comparing value with every element of list (requirement 9), also the elements after one that equals it (requirement 6).

### **13. Optional values**

- `isSet(value)` (parameter `any`) MUST give false when value is absent and true otherwise (also for `""`, `false`, `0` and `[]`).
- `orElse(value, otherwise)` (parameters `any`) MUST give value when it is not absent, otherwise `otherwise` (absent when both are).

### **14. Splitting, joining and replacing**

Parameters `value`, `separator`, `search` and `replacement` are `string`; `list` is `list`. Each function MUST give absent when an argument is absent. A **code point** of a string is a surrogate pair or any other single UTF-16 code unit (so a lone surrogate is a code point of its own).

- `split(value, separator)` MUST give the list of the parts of value between the occurrences of separator, found from left to right without overlapping (each search continues after the previous occurrence): `split(value: "a,b,,c", separator: ",")` is `["a", "b", "", "c"]`, and splitting `""` gives `[""]`. An empty separator MUST give the list of value's code points (`[]` for `""`).
- `join(list, separator)` MUST give the display strings (requirement 11, as `concat` shows a value) of the elements of list, separated by separator: `""` for an empty list; an absent, list or map element shows as `""`.
- `replace(value, search, replacement)` MUST give value with every occurrence of search, found as `split` finds them, replaced by replacement. An empty search MUST insert replacement before every code point of value and at its end.
- **Cost.** These functions, and `toInt`, `toNumber` (requirement 17) and `regexReplace` (requirement 16), count **work units**: when they start, the UTF-16 code units of their string arguments (for `join`, of separator; for the regex functions, see requirement 16 instead); then the code units of each part of their result as it is produced (each part of `split`'s list; each piece that `join`, `replace` and `regexReplace` append: a separator, an element's display string, a part of value, a replacement); and, for `toNumber` of a decimal that is not an integer decimal within the 64-bit range, one unit per digit of the power of ten that scales its significant digits (written with leading and trailing zeros dropped and at most 800 significant digits, the rest standing as one more), counted before it is scaled, so that `"1e-323"` costs 6 + 323 units. A call counts them as they grow (requirement 6), so it runs out of steps (`stepsExceeded`, or the budget of `craft_limits`) as soon as its units reach a step beyond the budget.
- `join`, `replace` and `regexReplace` build their result from left to right. After counting each piece's units, they MUST fail with `stringTooLong` as soon as the result built so far is longer than `maxStringBytes` in UTF-8 (`craft_limits`), even if the function would fail later for another reason.
- The time of `split` and `replace` MUST be linear in the lengths of their arguments and result (the search is not the naive quadratic one), and so proportional to their units.

### **15. Regex dialect**

A **pattern** is a string read as a sequence of code points (requirement 14). The dialect is a subset of ECMAScript's `Pattern` syntax with the `u` flag and no other flag: every pattern it accepts is a valid ECMAScript pattern with that flag. It leaves out what needs backtracking, so that a search takes time linear in the value (requirement 16).

- **Syntax.** A pattern is one or more alternatives separated by `|`; an alternative is a sequence of zero or more terms; a term is an assertion, or an atom followed by an optional quantifier.
  - Assertions: `^`, `$`, `\b` and `\B`.
  - Atoms: a literal (any code point other than `^ $ \ . * + ? ( ) [ ] { } |`); `.`; an escape; a class; a capturing group `( … )`; a non-capturing group `(?: … )`.
  - Escapes: `\d \D \w \W \s \S`; `\t \n \v \f \r`; `\0` when no decimal digit follows; `\x` with two hexadecimal digits; `\u` with four; `\u{…}` with one or more, up to U+10FFFF; and `\` before one of `^ $ \ . * + ? ( ) [ ] { } | /`, which stands for that character.
  - A class is `[`, an optional `^`, class atoms, and `]`. A class atom is a code point other than `\` and `]`, an escape above, or `\-` (`\b` and `\B` are not allowed in a class). Read from left to right, a class atom, `-` and another class atom (not `]`) form a range; both must stand for one code point (not `\d` and the like), the first not above the second. Any other `-` is a member. `[]` matches nothing and `[^]` any code point.
  - Quantifiers: `*`, `+`, `?`, `{n}`, `{n,}` and `{n,m}` with decimal n ≤ m, each optionally followed by `?`, which makes it lazy.
- A pattern MUST be rejected when it is not in this syntax, notably: a backreference (`\1`, `\k<name>`), a lookahead or lookbehind, a named group, inline flags, `\p{…}`, `\c`, any other escape, a surrogate code point written as a literal or an escape, an unescaped `)`, `]`, `{` or `}` that the syntax does not place, a quantifier that does not follow an atom (at the start, after `|`, after an assertion or after another quantifier), and an `{` that does not form a quantifier.
- A pattern MUST also be rejected when an atom that can match the empty string is quantified (`(a*)*`, `(a|)+`, `(?:)?`, `(\b)*`, `(a?){2}`): ECMAScript gives such repetitions special rules that a linear-time matcher does not reproduce.
- The **size** of a pattern is computed over its syntax: a literal, `.`, an escape, a class and an assertion are 1; a sequence is the sum of its terms (0 when empty); alternatives are their sum plus one per `|`; a group is its content plus 1; a quantified atom is the atom's size times its quantifier's upper bound (n + 1 for `{n,}`, `*` and `+` being `{0,}` and `{1,}`, `?` being `{0,1}`; 1 when the bound is 0) plus 1. A pattern MUST be rejected when it is longer than 256 code points or its size is above 1,000, also when its size is beyond 64-bit integers (`(?:(?:(?:a{55109}){55109}){55109}){55109}`, about 9.2 × 10¹⁸). These checks MUST NOT do work beyond the limits: a pattern of more than 512 UTF-16 code units is rejected without reading its code points, and the size is checked before the pattern is compiled.
- **Matching** MUST give what ECMAScript's regular expressions give with the `u` flag (and no other) for the same pattern, value and start position:
  - matching is on code points, case-sensitive: `.` matches any code point except U+000A, U+000D, U+2028 and U+2029; `\d` matches `0`–`9`, `\w` `A`–`Z`, `a`–`z`, `0`–`9` and `_`, `\s` U+0009–U+000D, U+0020, U+00A0, U+1680, U+2000–U+200A, U+2028, U+2029, U+202F, U+205F, U+3000 and U+FEFF; `\D`, `\W`, `\S` and `[^…]` match every other code point, lone surrogates included;
  - `^` matches only at the start of the value and `$` only at its end; `\b` matches where exactly one of the code points before and after the position is matched by `\w`, and `\B` elsewhere;
  - a **search** from a position p finds the match that starts at the first position at or after p where a match starts, the one that backtracking in priority order finds (alternatives from left to right, a greedy quantifier preferring more iterations, a lazy one fewer); assertions also see the code points before p;
  - each capturing group, numbered by its `(` from 1 from the left, holds the part of the value it matched last, or no part when it did not take part in the match; at the start of every iteration of a quantified atom, the groups inside it are cleared.
- A match always starts and ends between code points: it never starts or ends between the two units of a surrogate pair. (Some ECMAScript engines report empty matches there; the ECMAScript specification does not.)

### **16. Regex functions**

Parameters `value`, `pattern` and `replacement` are `string`.

- When pattern is present and not in the dialect (requirement 15), the call MUST fail with `invalidArgument`, even when another argument is absent (an argument of the wrong kind still makes the call absent without running it, requirement 4). Otherwise, when an argument is absent, the call MUST give absent.
- `regex(value, pattern)` MUST give whether the search from the start of value finds a match.
- `regexFind(value, pattern)` MUST give the part of value that the search from its start matches, and absent when there is no match.
- `regexCapture(value, pattern)` MUST give absent when the search from the start of value finds no match, and otherwise a list with one element per capturing group, in order: the part of value it holds, or absent when it holds none. With no capturing group, the list is empty.
- `regexReplace(value, pattern, replacement)` MUST give value with each match of its searches replaced by replacement, taken literally (`$` has no special meaning). The first search starts at the start of value; after a match from s to e, the next starts at e when e > s, and at the code point after e when the match is empty. The searches stop at the first that finds no match, or when the next start would be past the end of value. So `regexReplace(value: "abc", pattern: "b*", replacement: "-")` is `"-a--c-"`, as ECMAScript's `"abc".replace(/b*/gu, "-")`.
- **Cost.** Compiling a pattern costs its size plus one units, plus, for each character class, the ranges its atoms list beyond the first (a character or a range lists one, a class escape the ranges of its set: `\d` one, `\w` four, `\s` and the complements as many as their sets have), counted as soon as the pattern is found to be in the dialect and before it is compiled, whether or not another argument is absent. A search that starts at UTF-16 offset p in a value of n UTF-16 code units costs (size + 1) × (n − p + 1) units, where size is the pattern's (requirement 15); in `regexCapture`, multiplied by one more than the number of capturing groups. `regexReplace` also counts the pieces of its result (requirement 14). A call counts each search's units before the search (requirement 6), so it runs out of steps before the search that exceeds the budget.
- A search MUST take time at most proportional to its units. Searching for every match (`regexReplace`) may take one search per match.

### **17. Numbers from strings**

Parameter `value` is `string`; when it is absent, the result MUST be absent. A **decimal** is a string that is exactly: an optional `+` or `-`; then ASCII digits, optionally followed by `.` and zero or more digits, or `.` followed by one or more digits; then optionally `e` or `E`, an optional sign and one or more digits. Nothing else is allowed: no whitespace (use `trim`), no `_` or `,` separators, no hexadecimal, `Infinity` or `NaN`. An **integer decimal** has no `.` and no exponent.

- `toInt(value)` MUST give the integer of value when value is an integer decimal whose value is within the 64-bit signed range (leading zeros and a `+` allowed, `-0` being 0), and absent otherwise (also for `1.0` and `1e3`).
- `toNumber(value)` MUST give, when value is an integer decimal within the 64-bit signed range, its integer; when value is another decimal, the double nearest to its exact value (ties to even; negative zero when value starts with `-` and that double is zero, as for `-0.0` and `-1e-400`), and absent when that double would be infinite (`1e309`); and absent when value is not a decimal. An integer decimal outside the range gives the nearest double.
- Rounding MUST be exact for decimals of any length: `toNumber(value: "2.4703282292062328e-324")` is the smallest positive double, and `"2.4703282292062327e-324"` gives 0.0.

### **18. Dates**

A **date** is a string `YYYY-MM-DD`: exactly ten characters, four ASCII digits for the year (0000 to 9999), `-`, two for the month (01 to 12), `-`, and two for a day that exists in that month of the proleptic Gregorian calendar (a year is a leap year when divisible by 4 and not by 100, or by 400; 0000 is one). Nothing else is a date: no time, time zone, whitespace, or other separator. A **day number** counts days from 1970-01-01, which is day 0 (1969-12-31 is −1).

- `dateToDays(value)` (parameter `string`) MUST give the day number of value when it is a date, and absent otherwise (`2026-02-29`, `2026-2-1`).
- `daysToDate(value)` (parameter `number`) MUST give the date of day number value when value is a whole number (an integer, or a double without a fractional part) from −719528 (0000-01-01) to 2932896 (9999-12-31), and absent otherwise.
- `daysBetween(from, to)` (parameters `string`) MUST give the day number of to minus that of from, and absent when either is not a date. Dates compare by their day numbers: `lessThan(a: dateToDays(value: start), b: dateToDays(value: end))`.

---

## **Detailed Description of Changes**

```craft
import core;
import fmt;

widget Price { count: 1 } = Text(
  text: concat(
    a: orElse(value: args.label, otherwise: "Total: "),
    b: fmt::price(amount: multiply(a: data.unitPrice, b: state.count)),
  ),
  enabled: and(a: isSet(value: data.unitPrice), b: greaterThan(a: state.count, b: 0)),
);
```

- `Text` resolves to core's primitive, so it is a widget call and the evaluator leaves it to the runtime. `concat`, `orElse`, `multiply`, `and`, `isSet` and `greaterThan` are standard functions; `fmt::price` is a host function, callable here because the library imports `fmt`.
- With `data.unitPrice` missing, `multiply` is absent, so `fmt::price` runs with `amount` absent and decides what to return; `isSet` is false and so is `and`. Nothing throws.
- A typo such as `orElse(value: args.label, default: "x")` fails with `invalidArgument` instead of silently dropping the default.

Requirements 14 to 18 add the functions that form templates needed most, which hosts otherwise registered themselves:

```craft
import core;

widget OwnersField = let
  owners = split(value: orElse(value: args.owners, otherwise: ""), separator: ","),
  bad = [...for o in owners: ...if not(value: regex(value: trim(value: o), pattern: "^(?:user:[^\\s@]+@[a-z.]+|mdb:[a-z0-9-]+)$")): o],
  count = toInt(value: trim(value: orElse(value: args.count, otherwise: ""))),
  nights = daysBetween(from: orElse(value: args.start, otherwise: ""), to: orElse(value: args.end, otherwise: ""))
in Column(children: [
  ...if greaterThan(a: length(value: bad), b: 0): Text(text: concat(a: "Not owners: ", b: join(list: bad, separator: ", "))),
  ...if not(value: orElse(value: greaterThan(a: count, b: 0), otherwise: false)): Text(text: "The count must be a positive integer."),
  Text(text: switch isSet(value: nights) { true: concat(a: nights, b: " nights"), default: "Dates must be YYYY-MM-DD." }),
]);
```

- `split` and `regex` check each owner, `bad` keeps those that fail, and `length` and `join` report them. A pattern that is not in the dialect fails the expansion with `invalidArgument` instead of silently passing.
- `toInt` gives absent for `"12 "` without `trim`, for `"1e3"` and for `"9223372036854775808"`; `daysBetween` gives absent unless both are calendar dates.

Design choices:

- **Regex dialect.** Platform regex engines (Dart's, ECMAScript's) backtrack, so a pattern such as `(a+)+$` takes exponential time on a value of 30 characters, and they differ in details (the Dart VM's engine finds the wrong leftmost match for `[\s\S]{1,3}?$` after a surrogate pair). The dialect is a subset of ECMAScript patterns that a Pike VM (a breadth-first simulation of the pattern's automaton, as in RE2) runs in time linear in the value and identically on every platform; it leaves out lookaround and backreferences, which need backtracking, and quantified atoms that can match the empty string, whose ECMAScript rules an automaton does not follow. Inside the dialect, results are ECMAScript's, including leftmost-first priority and capture groups cleared at each iteration, so patterns written for JavaScript keep their meaning.
- **Cost.** One step can hand a function a string of `maxStringBytes`, so a function whose work grows with its strings must count it, or a loop could keep an expansion busy for seconds within its budget. A search's work is proportional to the pattern's size times the value's length, and that of `split`, `join`, `replace`, `toInt` and `toNumber` to the lengths of their strings and results, so they count steps for it (one per 16 units, which costs about as much time as an ordinary step) and the expansion budget bounds the total, also over many calls. `concat` copies its strings and `trim` may scan all of its value, so they count steps for it too. Comparing strings is fast (a single pass), but still work in proportion to their length: `contains` of a 60 KB string in a list of 30,000 references to an equal one is 30,000 steps of arguments and 1.8 GB compared, so `equals` and the list functions count it as well. Every function rounds down (requirement 6): one rule for every engine, and the short strings of ordinary templates cost what they did. `length` takes the same time whatever the length, so it counts one step.
- **Absent.** These functions give absent for absent arguments and for text that is not a number or date, like the other standard functions. Comparing absent with a number gives absent, so a check needs `orElse` (`orElse(value: greaterThan(a: toInt(value: s), b: 0), otherwise: false)`); how comparisons treat absent is not changed here.
- **Names.** Where A2UI's catalogs define a function with the same purpose, the name and parameter names are the same: `regex(value, pattern)` (basic catalog: search semantics, no flags; it also allows lookahead, and its static safety check takes the place of linear-time matching), and `split(value, separator)`, `regexCapture(value, pattern)` and `regexReplace(value, pattern, replacement)` (MCP catalog). Differences: Craft's take only a string `value` (not a list of strings, use `...for`); `regexCapture` gives absent, not `""`, for a group that did not take part, and absent, not null, for no match; A2UI's `length(value, min, max)` is a check that gives a boolean, while Craft's `length` gives the length (of a string, and now of a list). `regexFind`, `join`, `replace`, `toInt`, `toNumber` and the date functions have no counterpart there.
- **Left out.** `uppercase`/`lowercase` need a case-mapping table that every engine must share exactly (Unicode's changes between versions, and platforms ship different ones); case-insensitive matching is left out for the same reason. Date arithmetic beyond days (months, time zones) and number formatting are left out too.

The prototype checked argument kinds only for literal arguments, and only in debug builds; this feature checks every argument's kind at every call, so that a function never sees a value of the wrong kind, and makes argument names part of the contract. Functions on media values (`atLeast`, see `craft_media_context`), introspection functions (`hasWidget`, `hasFunction`, `meta` and others, see `craft_template_registry`) and `uppercase`/`lowercase` are not part of this feature.

---

## **Links**

- Values and their canonical JSON form: [craft_text_format](craft_text_format.blueprint.md).
- Name resolution and function keys: [craft_libraries_and_names](craft_libraries_and_names.blueprint.md).
- `absent` and `call`: [craft_language_extensions](craft_language_extensions.blueprint.md).
- Module blueprint: [craft_engine](../modules/craft_engine.blueprint.md).

---

## **Test Cases & Conformance**

The shared cases are in `conformance/craft/craft_functions.yaml`. Each case is tagged with `F-CRAFT-FUNC-<n>`, `n` being the requirement it tests (`conformance/features.yaml`). Each case gives a library (usually one expression in a fixed wrapper), the supplied args, data and state as text format data files, and the expected value in canonical JSON form, the expected error kind, or, for a call, its classification (requirements 2 and 3). The YAML header documents the primitive libraries and the small fixed set of test host functions the runner registers. An engine MUST pass every case:

- **Values**: literals; lists and maps; absent elements kept; args, data and state references; whole lists and maps; a missing key, an index out of range and a part of the wrong kind; values not supplied; an infinite supplied double.
- **Absent and call**: `absent` and `absent()`; a declared widget named `absent` is ignored, in classification and evaluation; a root `absent()`, and `absent(x: 1)` rejected; a root `call()` is classified as a handler application.
- **Function or widget**: standard functions bare and as `core::`, with and without importing core, classified and evaluated; a host function from an importing library (classified and evaluated) and from its own library, and not from a library that does not import it, nor bare or as `core::`; unknown names, classified and evaluated; an own declaration, a core primitive and a host primitive are classified as widgets, with control cases classified and evaluated as functions; a widget name that fails to resolve falls back to the function.
- **Arguments**: each kind, a double as a number; missing and absent arguments; a wrong kind makes the call absent and does not run the function; unknown argument names; names checked before arguments are evaluated; every argument evaluated; nested calls.
- **Host functions**: no value, no value inside a result, a result that is not a value, a throwing function.
- **Errors**: an error fails the whole value; an error is not absent; the first error in list, map and argument order, with control cases; the function is resolved before its arguments.
- **Numbers**: integer results; double operands; IEEE rounding; integer overflow, with a control case at the range limits; infinite results; infinite arguments; exact integer-double comparison.
- **Arithmetic**: each function, division and `mod` by zero, `mod` signs, its rounded addition and by an infinite double, `min`/`max` on equal values, `round` of 0.49999999999999994 and −0.5, rounding out of range, absent and wrong-kind operands.
- **Comparison and equality**: the four comparisons and absent operands; `equals` on scalars (no coercion, code units, negative zero), lists and maps, and absent; `notEquals`. `craft_limits.yaml` checks the cost of comparing (`equality_counts_steps`).
- **Logic**: `and`, `or`, `not`, and absent or wrong-kind operands.
- **Strings**: `concat` of every kind and number formatting, including shortest-digit doubles; `trim` of every listed whitespace character, all together and each alone, and of U+001C, U+180E and U+200B, which it keeps; `length` in UTF-16 code units; absent and wrong-kind values. `craft_limits.yaml` checks the cost of `concat` and `trim` (`concat_and_trim_count_steps`).
- **Lists**: `contains`, `listWith` and `listWithout`, with absent lists and values, the input unchanged, and a non-list. `craft_limits.yaml` checks their cost (`equality_counts_steps`).
- **Optional values**: `isSet` and `orElse`.
- **Splitting, joining and replacing**: `split` on a separator (overlapping occurrences, empty parts and values) and into code points (surrogate pairs and lone surrogates); `join` with display strings of every kind; `replace` of every occurrence, literal replacements and an empty search; absent and wrong-kind arguments for each. `craft_limits.yaml` checks their cost (the units of arguments and of each part of the result, also for `toInt` and `toNumber`) and results as they are built: UTF-8 bytes across parts, and a result too long before a later search runs out of steps, with its control.
- **Regex dialect**: every accepted construct, and every rejected one with a control in the accepted list; `[]` and `[^]`; the pattern length (256 code points, also astral) and size (1,000, each rule of the size, and sizes beyond 64-bit integers) with controls; `.`, `\d`, `\w`, `\s` (each whitespace character) and their complements, lone surrogates included; case sensitivity and single-line anchors; ASCII word boundaries; leftmost-first priority, greedy and lazy; capture groups, backtracking into groups, and groups cleared at each iteration.
- **Regex functions**: `regex`, `regexFind`, `regexCapture` and `regexReplace` (literal replacements, empty matches, assertions before a later search's start, no match inside a surrogate pair); absent and wrong-kind arguments; an invalid pattern failing with an absent value. `craft_limits.yaml` checks the cost: compiling a pattern, also with an absent value, units per search, the groups of `regexCapture`, every search of `regexReplace` including the last, steps adding up in one evaluation, and steps in an expansion and a firing.
- **Numbers from strings**: `toInt` and `toNumber` of integer decimals (also at the 64-bit limits), doubles, whole doubles, negative zero (each way of rounding to zero, with positive controls), exact rounding of long decimals, ties to even (also at whole values, compared with `equals` so that they run on JavaScript), and every kind of rejected text.
- **Dates**: `dateToDays` across leap years and the year range, rejected strings (impossible days, widths, separators, signs, times, whitespace, non-ASCII digits), `daysToDate` of integers and whole doubles and out of range, `daysBetween`, and comparing dates.

The conformance harness compares doubles with their sign (`-0.0` is not `0.0`). The engine's unit tests additionally cover what the text format cannot express: host key registration, `absent` missing from the visible functions, calls named `core::absent` and `core::call`, `notEvaluated` for each node left to the runtime, NaN arguments, null, maps with untyped string keys and objects that are not values in supplied values, copies of arguments, the exact set of standard functions and the display of numbers. For requirements 14 to 18 they also cover: the regex matcher against the platform's ECMAScript engine on generated patterns and values (run where the platform's engine follows ECMAScript, which the Dart VM's does not for surrogate pairs), searches of patterns that backtracking engines take exponential time on, a 60 KB template that loops over `split` and `replace` and now runs out of steps within a fraction of a second, loops that `concat` and `trim` long strings, and that compare long strings with `equals`, `contains` and `listWithout`, at the default limits, which used to take seconds or to finish within the budget, patterns whose size overflows 64-bit integers (once compiled until memory ran out) and long patterns, rejected without reading them, linear-time `split` and `replace` on inputs a naive search is quadratic on, `toNumber` against a correctly rounding parser on generated decimals, every day of the date range in both directions, and running these functions outside an evaluation.

---

## **Implementation Steps**

1. Define functions (parameters with kinds and an implementation) and a registry of the standard functions and host functions, checking host keys.
2. Implement the standard functions under the number rules, and the regex dialect with a matcher whose time is linear in the value (a Pike VM).
3. Implement the evaluator: literals, lists, maps, `absent`, args, data and state references, call classification, argument checks, and errors.
4. Run the conformance cases.
