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

import '../contracts/jotboard_catalog_schema.dart';
import '../models/decision_models.dart';
import '../models/notebook_models.dart';

/// Compiles a [LayoutPlan] and [NotebookSummary] into A2UI v1.0 JSON envelopes.
final class A2uiSurfaceCompiler {
  const A2uiSurfaceCompiler();

  static const String surfaceId = 'jotboard_smart_surface';

  /// Emits `createSurface`, `updateComponents`, and `updateDataModel` envelopes.
  List<Map<String, Object?>> compileInitial(
    LayoutPlan plan,
    NotebookSummary summary,
  ) {
    final built = _buildTree(plan, summary);
    return [
      {
        'version': '1.0',
        'createSurface': {
          'surfaceId': surfaceId,
          'catalogId': jotBoardCatalogId,
        },
      },
      {
        'version': '1.0',
        'updateComponents': {
          'surfaceId': surfaceId,
          'components': built.components,
        },
      },
      {
        'version': '1.0',
        'updateDataModel': {
          'surfaceId': surfaceId,
          'path': '/',
          'value': built.dataModel,
        },
      },
    ];
  }

  /// Emits `updateComponents` and `updateDataModel` for in-place live mutation.
  List<Map<String, Object?>> compileUpdate(
    LayoutPlan plan,
    NotebookSummary summary,
  ) {
    final built = _buildTree(plan, summary);
    return [
      {
        'version': '1.0',
        'updateComponents': {
          'surfaceId': surfaceId,
          'components': built.components,
        },
      },
      {
        'version': '1.0',
        'updateDataModel': {
          'surfaceId': surfaceId,
          'path': '/',
          'value': built.dataModel,
        },
      },
    ];
  }

  /// Emits `deleteSurface` followed by fresh initial envelopes on notebook switch.
  List<Map<String, Object?>> compileReplace(
    LayoutPlan plan,
    NotebookSummary summary,
  ) => [
    {
      'version': '1.0',
      'deleteSurface': {'surfaceId': surfaceId},
    },
    ...compileInitial(plan, summary),
  ];

  ({List<Map<String, Object?>> components, Map<String, Object?> dataModel})
  _buildTree(LayoutPlan plan, NotebookSummary summary) {
    final components = <Map<String, Object?>>[];
    final rootChildren = <String>[];
    final dataModel = <String, Object?>{};

    for (final block in plan.orderedBlocks) {
      switch (block) {
        case DashboardBlock.riskBanner:
          final top = summary.risks.first;
          components.add({
            'id': 'block_risk_banner',
            'component': 'RiskBanner',
            'title': top.title,
            'detail': top.detail,
            'tone': top.severity == ConstraintSeverity.danger
                ? 'danger'
                : plan.bannerTone,
          });
          rootChildren.add('block_risk_banner');

        case DashboardBlock.budgetBar:
          final cap = summary.budgetCap ?? summary.totalSpent;
          components.add({
            'id': 'block_budget_bar',
            'component': 'BudgetBar',
            'title': 'Budget & Spend',
            'spent': summary.totalSpent,
            'cap': cap,
            'mode': summary.isOverBudget ? 'over_alert' : plan.budgetMode,
            'items': summary.expenses
                .map(
                  (e) => {
                    'label': e.label,
                    'cost': e.cost,
                    if (e.category != null) 'category': e.category,
                  },
                )
                .toList(),
            'action': {
              'event': {'name': JotBoardActions.addExpense, 'context': {}},
            },
          });
          rootChildren.add('block_budget_bar');

        case DashboardBlock.timeline:
          components.add({
            'id': 'block_timeline',
            'component': 'Timeline',
            'title': 'Schedule',
            'mode': summary.overlappingEventTitles.isNotEmpty
                ? 'conflict_grouped'
                : plan.timelineMode,
            'events': summary.events
                .map(
                  (e) => {
                    'title': e.title,
                    'timeRange': _formatTimeRange(e.start, e.end),
                    if (e.location != null) 'location': e.location,
                    'hasConflict': summary.overlappingEventTitles.contains(
                      e.title,
                    ),
                  },
                )
                .toList(),
          });
          rootChildren.add('block_timeline');

        case DashboardBlock.comparisonTable:
          final columns = <String>{};
          for (final opt in summary.options) {
            columns.addAll(opt.attributes.keys);
          }
          final colList = columns.toList();
          components.add({
            'id': 'block_comparison_table',
            'component': 'ComparisonTable',
            'title': 'Options & Tradeoffs',
            'columns': colList,
            'rows': summary.options
                .map(
                  (opt) => {
                    'name': opt.name,
                    'values': colList
                        .map((c) => opt.attributes[c] ?? '-')
                        .toList(),
                    if (opt.badge != null) 'badge': opt.badge,
                    if (opt.badgeTone != null) 'badgeTone': opt.badgeTone,
                  },
                )
                .toList(),
          });
          rootChildren.add('block_comparison_table');

        case DashboardBlock.assignmentGrid:
          components.add({
            'id': 'block_assignment_grid',
            'component': 'AssignmentGrid',
            'title': 'Who Is Bringing What',
            'density': plan.listDensity,
            'items': summary.assignments
                .map(
                  (a) => {
                    'id': a.id,
                    'person': a.person,
                    'item': a.item,
                    'done': a.done,
                    'dietaryTags': a.dietaryTags,
                  },
                )
                .toList(),
            'action': {
              'event': {
                'name': JotBoardActions.toggleAssignment,
                'context': {},
              },
            },
          });
          rootChildren.add('block_assignment_grid');

        case DashboardBlock.checklist:
          final taskIds = <String>[];
          final taskData = <String, Object?>{};
          components.add({
            'id': 'checklist_heading',
            'component': 'Text',
            'text': '**Action Checklist**',
            'variant': 'body',
          });
          taskIds.add('checklist_heading');

          for (var i = 0; i < summary.tasks.length; i++) {
            final task = summary.tasks[i];
            final compId = 'task_row_$i';
            final label =
                task.owner != null && plan.checklistGrouping == 'by_owner'
                ? '${task.owner}: ${task.label}'
                : task.label;
            taskData[task.id] = task.done;
            components.add({
              'id': compId,
              'component': 'CheckBox',
              'label': label,
              'value': {'@path': '/tasks/${task.id}'},
            });
            taskIds.add(compId);
          }
          dataModel['tasks'] = taskData;
          components.add({
            'id': 'checklist_col',
            'component': 'Column',
            'children': taskIds,
          });
          components.add({
            'id': 'block_checklist',
            'component': 'Card',
            'child': 'checklist_col',
          });
          rootChildren.add('block_checklist');

        case DashboardBlock.notesDigest:
          final snippetIds = <String>[];
          components.add({
            'id': 'digest_heading',
            'component': 'Text',
            'text': '**Recent Notes**',
            'variant': 'body',
          });
          snippetIds.add('digest_heading');
          for (var i = 0; i < summary.recentSnippets.length; i++) {
            final id = 'digest_item_$i';
            components.add({
              'id': id,
              'component': 'Text',
              'text': summary.recentSnippets[i],
              'variant': 'caption',
            });
            snippetIds.add(id);
          }
          components.add({
            'id': 'digest_col',
            'component': 'Column',
            'children': snippetIds,
          });
          components.add({
            'id': 'block_notes_digest',
            'component': 'Card',
            'child': 'digest_col',
          });
          rootChildren.add('block_notes_digest');
      }
    }

    components.add({
      'id': 'root',
      'component': 'Column',
      'children': rootChildren,
    });

    return (components: components, dataModel: dataModel);
  }

  static String _formatTimeRange(DateTime start, DateTime end) {
    String fmt(DateTime dt) {
      final h = dt.hour.toString().padLeft(2, '0');
      final m = dt.minute.toString().padLeft(2, '0');
      return '$h:$m';
    }

    return '${fmt(start)} - ${fmt(end)}';
  }
}
