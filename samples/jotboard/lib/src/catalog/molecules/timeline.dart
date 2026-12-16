// Copyright 2026 Google LLC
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

/// Builds the custom `Timeline` A2UI molecule displaying chronological events
/// with inline overlap-conflict badges.
Widget buildTimeline(
  BuildContext context,
  ComponentNode<ComponentImplementation> node,
  ComponentProps props,
  ChildWidgetBuilder buildChild,
) {
  final theme = Theme.of(context);
  final scheme = theme.colorScheme;
  final title = props.string('title') ?? 'Schedule';
  final mode = props.string('mode') ?? 'chronological';
  final events = props
      .list('events')
      .whereType<Map<String, Object?>>()
      .toList();

  return Card(
    margin: const EdgeInsets.only(bottom: 12),
    child: Padding(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(Icons.schedule, color: scheme.primary),
              const SizedBox(width: 8),
              Expanded(child: Text(title, style: theme.textTheme.titleMedium)),
              if (mode == 'conflict_grouped')
                Chip(
                  visualDensity: VisualDensity.compact,
                  backgroundColor: scheme.errorContainer,
                  label: Text(
                    'Conflicts',
                    style: TextStyle(color: scheme.onErrorContainer),
                  ),
                ),
            ],
          ),
          const SizedBox(height: 12),
          for (final ev in events) _buildEventRow(theme, scheme, ev),
        ],
      ),
    ),
  );
}

Widget _buildEventRow(
  ThemeData theme,
  ColorScheme scheme,
  Map<String, Object?> ev,
) {
  final hasConflict = ev['hasConflict'] == true;
  final location = ev['location'] as String?;
  return Padding(
    padding: const EdgeInsets.only(bottom: 10),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Container(
          width: 10,
          height: 10,
          margin: const EdgeInsets.only(top: 6, right: 12),
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            color: hasConflict ? scheme.error : scheme.primary,
          ),
        ),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      '${ev['title'] ?? ''}',
                      style: theme.textTheme.bodyLarge?.copyWith(
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                  if (hasConflict)
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 8,
                        vertical: 2,
                      ),
                      decoration: BoxDecoration(
                        color: scheme.errorContainer,
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Text(
                        'Overlap',
                        style: theme.textTheme.labelSmall?.copyWith(
                          color: scheme.onErrorContainer,
                        ),
                      ),
                    ),
                ],
              ),
              Text(
                location == null || location.isEmpty
                    ? '${ev['timeRange'] ?? ''}'
                    : '${ev['timeRange'] ?? ''} · $location',
                style: theme.textTheme.bodySmall?.copyWith(
                  color: scheme.onSurfaceVariant,
                ),
              ),
            ],
          ),
        ),
      ],
    ),
  );
}
