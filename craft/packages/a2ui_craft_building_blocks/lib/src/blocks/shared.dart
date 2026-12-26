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

// Values that blocks of more than one kind share.

import 'package:flutter/widgets.dart';

import '../values.dart';

/// The size of a [Fill] axis of a block without content (a list, a field)
/// where the parent sets no maximum.
const double fallbackExtent = 200;

/// The nine alignments of a child in a box; start and end follow the
/// reading direction.
const Map<String, AlignmentDirectional> alignments =
    <String, AlignmentDirectional>{
      'topStart': AlignmentDirectional.topStart,
      'topCenter': AlignmentDirectional.topCenter,
      'topEnd': AlignmentDirectional.topEnd,
      'centerStart': AlignmentDirectional.centerStart,
      'center': AlignmentDirectional.center,
      'centerEnd': AlignmentDirectional.centerEnd,
      'bottomStart': AlignmentDirectional.bottomStart,
      'bottomCenter': AlignmentDirectional.bottomCenter,
      'bottomEnd': AlignmentDirectional.bottomEnd,
    };

/// The scroll directions, by name.
const Map<String, Axis> axes = <String, Axis>{
  'horizontal': Axis.horizontal,
  'vertical': Axis.vertical,
};
