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

/// Builds the custom `ComparisonTable` A2UI molecule for multi-option tradeoffs.
Widget buildComparisonTable(
  BuildContext context,
  ComponentNode<ComponentImplementation> node,
  ComponentProps props,
  ChildWidgetBuilder buildChild,
) {
  final theme = Theme.of(context);
  final scheme = theme.colorScheme;
  final title = props.string('title') ?? 'Comparison';
  final columns = props.list('columns').map((e) => '$e').toList();
  final rows = props.list('rows').whereType<Map<String, Object?>>().toList();

  return Card(
    margin: const EdgeInsets.only(bottom: 12),
    child: Padding(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(Icons.compare_arrows, color: scheme.primary),
              const SizedBox(width: 8),
              Text(title, style: theme.textTheme.titleMedium),
            ],
          ),
          const SizedBox(height: 8),
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: DataTable(
              headingRowHeight: 36,
              dataRowMinHeight: 40,
              dataRowMaxHeight: 52,
              columnSpacing: 16,
              columns: [
                const DataColumn(label: Text('Option')),
                for (final col in columns) DataColumn(label: Text(col)),
                const DataColumn(label: Text('Signal')),
              ],
              rows: [
                for (final row in rows)
                  DataRow(
                    cells: [
                      DataCell(
                        Text(
                          '${row['name'] ?? ''}',
                          style: const TextStyle(fontWeight: FontWeight.w600),
                        ),
                      ),
                      for (var i = 0; i < columns.length; i++)
                        DataCell(
                          Text(
                            _cellValue(
                              row['values'] as List<Object?>? ?? const [],
                              i,
                            ),
                          ),
                        ),
                      DataCell(_buildBadge(theme, scheme, row)),
                    ],
                  ),
              ],
            ),
          ),
        ],
      ),
    ),
  );
}

String _cellValue(List<Object?> values, int index) =>
    index < values.length ? '${values[index]}' : '-';

Widget _buildBadge(
  ThemeData theme,
  ColorScheme scheme,
  Map<String, Object?> row,
) {
  final badge = row['badge'] as String?;
  if (badge == null || badge.isEmpty) return const SizedBox.shrink();
  final tone = row['badgeTone'] as String? ?? 'info';
  final (bg, fg) = switch (tone) {
    'success' => (scheme.primaryContainer, scheme.onPrimaryContainer),
    'warning' => (scheme.tertiaryContainer, scheme.onTertiaryContainer),
    'danger' => (scheme.errorContainer, scheme.onErrorContainer),
    _ => (scheme.secondaryContainer, scheme.onSecondaryContainer),
  };
  return Container(
    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
    decoration: BoxDecoration(
      color: bg,
      borderRadius: BorderRadius.circular(12),
    ),
    child: Text(badge, style: theme.textTheme.labelSmall?.copyWith(color: fg)),
  );
}
