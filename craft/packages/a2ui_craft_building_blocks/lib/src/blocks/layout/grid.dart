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

// `Grid` (see the `craft_building_blocks` blueprint, requirement 5).

import 'package:flutter/widgets.dart';

import '../../block_args.dart';
import '../../layout.dart';
import '../../values.dart';

/// Builds `Grid`.
Widget buildGrid(BuildContext context, BlockArgs args) => GridLayout(
  minColumnWidth: decodePositiveLength(args['minColumnWidth']) ?? 200,
  gap: decodeLength(args['gap']) ?? 0,
  runGap: decodeLength(args['runGap']) ?? 0,
  children: args.children('children'),
);
