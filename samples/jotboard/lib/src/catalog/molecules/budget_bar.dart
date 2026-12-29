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

/// Builds the custom `BudgetBar` A2UI molecule showing spend vs budget cap,
/// over-budget danger styling, itemized chips, and an optional add-expense CTA.
Widget buildBudgetBar(
  BuildContext context,
  ComponentNode<ComponentImplementation> node,
  ComponentProps props,
  ChildWidgetBuilder buildChild,
) {
  final theme = Theme.of(context);
  final scheme = theme.colorScheme;
  final title = props.string('title') ?? 'Budget';
  final spent = props.number('spent') ?? 0.0;
  final cap = props.number('cap') ?? 0.0;
  final mode = props.string('mode') ?? 'progress';
  final items = props.list('items').whereType<Map<String, Object?>>().toList();
  final onAddExpense = props.action('action');

  final ratio = cap > 0 ? (spent / cap).clamp(0.0, 1.0) : 0.0;
  final isOver = cap > 0 && spent > cap;
  final isAlert = isOver || mode == 'over_alert';
  final barColor = isOver
      ? scheme.error
      : (isAlert ? Colors.orange.shade700 : scheme.primary);

  return Card(
    margin: const EdgeInsets.only(bottom: 12),
    child: Padding(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(Icons.account_balance_wallet_outlined, color: barColor),
              const SizedBox(width: 8),
              Expanded(child: Text(title, style: theme.textTheme.titleMedium)),
              if (onAddExpense != null)
                TextButton.icon(
                  onPressed: onAddExpense,
                  icon: const Icon(Icons.add, size: 18),
                  label: const Text('Add receipt'),
                ),
            ],
          ),
          const SizedBox(height: 8),
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text(
                '\$${spent.toStringAsFixed(0)} spent',
                style: theme.textTheme.titleLarge?.copyWith(
                  color: barColor,
                  fontWeight: FontWeight.bold,
                ),
              ),
              Text(
                cap > 0 ? 'Cap \$${cap.toStringAsFixed(0)}' : 'No cap set',
                style: theme.textTheme.bodyMedium?.copyWith(
                  color: scheme.onSurfaceVariant,
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          ClipRRect(
            borderRadius: BorderRadius.circular(6),
            child: LinearProgressIndicator(
              value: ratio,
              minHeight: 10,
              color: barColor,
              backgroundColor: scheme.surfaceContainerHighest,
            ),
          ),
          if (items.isNotEmpty) ...[
            const SizedBox(height: 12),
            Wrap(
              spacing: 8,
              runSpacing: 6,
              children: [
                for (final item in items)
                  Chip(
                    visualDensity: VisualDensity.compact,
                    label: Text(
                      '${item['label'] ?? ''} · \$${((item['cost'] as num?)?.toDouble() ?? 0).toStringAsFixed(0)}',
                    ),
                  ),
              ],
            ),
          ],
        ],
      ),
    ),
  );
}
