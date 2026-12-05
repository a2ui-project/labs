// Copyright 2024 Google LLC
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     https://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

// The cases that cannot pass compiled to JavaScript (dart2js), where every
// number is a double and a whole one is also an integer (see "Numbers on the
// web" in the codebase blueprint): they tell integers from doubles or need
// integers beyond 2^53.

/// The cases skipped on JavaScript, as `<suite>#<case name>`.
const Set<String> jsSkippedCases = <String>{
  'craft/craft_text_format.yaml#every_rfw_node_kind',
  'craft/craft_text_format.yaml#media_reference_in_switch',
  'craft/craft_text_format.yaml#integers_and_doubles_stay_distinct',
  'craft/craft_binary_format.yaml#doubles',
  'craft/craft_binary_format.yaml#integer_and_inexact_double_are_distinct_cases',
  'craft/craft_binary_format.yaml#distinct_large_integers',
  'craft/craft_functions.yaml#whole_list_and_map_references',
  'craft/craft_functions.yaml#references_read_infinite_doubles',
  'craft/craft_functions.yaml#a_double_operand_gives_a_double',
  'craft/craft_functions.yaml#integer_overflow_is_absent',
  'craft/craft_functions.yaml#integers_and_doubles_compare_exactly',
  'craft/craft_functions.yaml#divide_always_gives_a_double',
  'craft/craft_functions.yaml#mod_is_never_negative',
  'craft/craft_functions.yaml#mod_addition_is_rounded',
  'craft/craft_functions.yaml#mod_by_an_infinite_double',
  'craft/craft_functions.yaml#min_and_max',
  'craft/craft_functions.yaml#concat_number_formatting',
  'craft/craft_functions.yaml#or_else',
  'craft/craft_functions.yaml#to_number_whole_doubles',
  'craft/craft_functions.yaml#to_number_negative_zero',
};

const bool _jsNumbers = identical(1, 1.0);

/// Why [suiteCase] is skipped on this platform, or null.
String? jsSkip(String suiteCase) =>
    _jsNumbers && jsSkippedCases.contains(suiteCase)
    ? 'JavaScript numbers do not tell integers from doubles'
    : null;
