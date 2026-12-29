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
import 'package:a2ui_flutter/a2ui_flutter.dart';
import 'package:material_ui/material_ui.dart';

import '../../contracts/jotboard_catalog_schema.dart';

/// Builds the custom `AssignmentGrid` A2UI molecule displaying person-to-item
/// coverage with dietary chips and interactive completion toggles.
Widget buildAssignmentGrid(
  BuildContext context,
  ComponentNode<ComponentImplementation> node,
  ComponentProps props,
  ChildWidgetBuilder buildChild,
) {
  final theme = Theme.of(context);
  final scheme = theme.colorScheme;
  final title = props.string('title') ?? 'Assignments';
  final compact = props.string('density') == 'compact';
  final items = props.list('items').whereType<Map<String, Object?>>().toList();
  final surface = A2uiSurface.maybeOf(context);

  return Card(
    margin: const EdgeInsets.only(bottom: 12),
    child: Padding(
      padding: EdgeInsets.all(compact ? 12 : 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(Icons.group_outlined, color: scheme.primary),
              const SizedBox(width: 8),
              Text(title, style: theme.textTheme.titleMedium),
            ],
          ),
          SizedBox(height: compact ? 4 : 8),
          for (final item in items)
            _buildAssignmentTile(
              theme,
              scheme,
              surface,
              node,
              item,
              compact: compact,
            ),
        ],
      ),
    ),
  );
}

Widget _buildAssignmentTile(
  ThemeData theme,
  ColorScheme scheme,
  SurfaceModel<ComponentImplementation>? surface,
  ComponentNode<ComponentImplementation> node,
  Map<String, Object?> item, {
  required bool compact,
}) {
  final id = '${item['id'] ?? ''}';
  final person = '${item['person'] ?? ''}';
  final dish = '${item['item'] ?? ''}';
  final done = item['done'] == true;
  final tags = (item['dietaryTags'] as List<Object?>? ?? const [])
      .map((e) => '$e')
      .toList();

  return CheckboxListTile(
    contentPadding: EdgeInsets.zero,
    dense: true,
    visualDensity: compact ? VisualDensity.compact : VisualDensity.standard,
    value: done,
    onChanged: (next) {
      if (next == null || surface == null) return;
      surface.dispatchAction({
        'name': JotBoardActions.toggleAssignment,
        'context': {'assignmentId': id, 'done': next},
      }, node.instanceId);
    },
    title: Text(
      '$person · $dish',
      style: theme.textTheme.bodyMedium?.copyWith(
        decoration: done ? TextDecoration.lineThrough : null,
      ),
    ),
    subtitle: tags.isEmpty
        ? null
        : Padding(
            padding: const EdgeInsets.only(top: 4),
            child: Wrap(
              spacing: 6,
              children: [
                for (final tag in tags)
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 8,
                      vertical: 2,
                    ),
                    decoration: BoxDecoration(
                      color: scheme.secondaryContainer,
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Text(
                      tag,
                      style: theme.textTheme.labelSmall?.copyWith(
                        color: scheme.onSecondaryContainer,
                      ),
                    ),
                  ),
              ],
            ),
          ),
  );
}
