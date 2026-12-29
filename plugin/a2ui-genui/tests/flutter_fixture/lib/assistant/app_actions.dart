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

import 'package:a2ui_core/a2ui_core.dart';

import '../tasks.dart';

void Function(A2uiRendererAction) appActions(TaskStore store) => (action) {
  if (action.name == 'pin') {
    final Object? titles = action.context['titles'];
    if (titles is! List ||
        titles.isEmpty ||
        !titles.every((t) => store.tasks.any((task) => task.title == t))) {
      throw ArgumentError('No selected tasks: $titles');
    }
    store.pins.value += titles.length;
  }
  if (action.name != 'addTask') return;
  final Object? title = action.context['title'];
  if (title is! String || title.trim().isEmpty) {
    throw ArgumentError('No task title.');
  }
  store.tasks.add(Task(title.trim()));
};
