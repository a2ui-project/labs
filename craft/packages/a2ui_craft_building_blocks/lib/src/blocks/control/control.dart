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

// What the controls share (see the `craft_building_blocks` blueprint,
// requirements 8 and 9). Each control is disabled when its handler would do
// nothing.

import 'package:material_ui/material_ui.dart';

/// The minimum height of a field (TextInput, Select, DatePicker), the
/// height of a Slider and the minimum size of a Button.
const double controlHeight = 40;

/// [child] on a transparent [Material] when it has no Material ancestor,
/// which Material's controls need.
Widget onMaterial(BuildContext context, Widget child) =>
    Material.maybeOf(context) == null
    ? Material(type: MaterialType.transparency, child: child)
    : child;

/// [child] announced with [label] as its name, merged into one node.
Widget named(String? label, Widget child) => label == null
    ? child
    : MergeSemantics(
        child: Semantics(label: label, child: child),
      );
