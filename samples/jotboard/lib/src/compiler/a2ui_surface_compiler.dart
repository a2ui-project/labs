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
  ) => [
    {
      'version': '1.0',
      'createSurface': {'surfaceId': surfaceId, 'catalogId': jotBoardCatalogId},
    },
    ...compileUpdate(plan, summary),
  ];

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
      final blockId = switch (block) {
        DashboardBlock.riskBanner => _addRiskBanner(components, plan, summary),
        DashboardBlock.budgetBar => _addBudgetBar(components, plan, summary),
        DashboardBlock.timeline => _addTimeline(components, plan, summary),
        DashboardBlock.comparisonTable => _addComparisonTable(
          components,
          summary,
        ),
        DashboardBlock.assignmentGrid => _addAssignmentGrid(
          components,
          plan,
          summary,
        ),
        DashboardBlock.checklist => _addChecklist(
          components,
          dataModel,
          plan,
          summary,
        ),
        DashboardBlock.notesDigest => _addNotesDigest(components, summary),
      };
      rootChildren.add(blockId);
    }

    if (plan.showPhotoEvidence && summary.photoPaths.isNotEmpty) {
      rootChildren.add(_addPhotoEvidenceNote(components, summary));
    }

    components.add({
      'id': 'root',
      'component': 'Column',
      'children': rootChildren,
    });

    return (components: components, dataModel: dataModel);
  }

  String _addRiskBanner(
    List<Map<String, Object?>> components,
    LayoutPlan plan,
    NotebookSummary summary,
  ) {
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
    return 'block_risk_banner';
  }

  String _addBudgetBar(
    List<Map<String, Object?>> components,
    LayoutPlan plan,
    NotebookSummary summary,
  ) {
    final cap = summary.budgetCap ?? 0.0;
    final actionName = plan.primaryAction == 'none'
        ? null
        : (plan.primaryAction == 'add_item'
              ? JotBoardActions.addItem
              : JotBoardActions.addExpense);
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
      if (actionName != null)
        'action': {
          'event': {'name': actionName, 'context': {}},
        },
    });
    return 'block_budget_bar';
  }

  String _addTimeline(
    List<Map<String, Object?>> components,
    LayoutPlan plan,
    NotebookSummary summary,
  ) {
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
              'hasConflict': summary.overlappingEventTitles.contains(e.title),
            },
          )
          .toList(),
    });
    return 'block_timeline';
  }

  String _addComparisonTable(
    List<Map<String, Object?>> components,
    NotebookSummary summary,
  ) {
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
              'values': colList.map((c) => opt.attributes[c] ?? '-').toList(),
              if (opt.badge != null) 'badge': opt.badge,
              if (opt.badgeTone != null) 'badgeTone': opt.badgeTone,
            },
          )
          .toList(),
    });
    return 'block_comparison_table';
  }

  String _addAssignmentGrid(
    List<Map<String, Object?>> components,
    LayoutPlan plan,
    NotebookSummary summary,
  ) {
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
    });
    return 'block_assignment_grid';
  }

  String _addChecklist(
    List<Map<String, Object?>> components,
    Map<String, Object?> dataModel,
    LayoutPlan plan,
    NotebookSummary summary,
  ) {
    final taskIds = <String>['checklist_heading'];
    final taskData = <String, Object?>{};
    components.add({
      'id': 'checklist_heading',
      'component': 'Text',
      'text': '**Action Checklist**',
      'variant': 'body',
    });

    for (var i = 0; i < summary.tasks.length; i++) {
      final task = summary.tasks[i];
      final compId = 'task_row_$i';
      final label = task.owner != null && plan.checklistGrouping == 'by_owner'
          ? '${task.owner}: ${task.label}'
          : task.label;
      final taskKey = task.id.isNotEmpty ? task.id : 'task_$i';
      final escapedKey = taskKey.replaceAll('~', '~0').replaceAll('/', '~1');
      taskData[taskKey] = task.done;
      components.add({
        'id': compId,
        'component': 'CheckBox',
        'label': label,
        'value': {'@path': '/tasks/$escapedKey'},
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
    return 'block_checklist';
  }

  String _addNotesDigest(
    List<Map<String, Object?>> components,
    NotebookSummary summary,
  ) {
    final snippetIds = <String>['digest_heading'];
    components.add({
      'id': 'digest_heading',
      'component': 'Text',
      'text': '**Recent Notes**',
      'variant': 'body',
    });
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
    return 'block_notes_digest';
  }

  String _addPhotoEvidenceNote(
    List<Map<String, Object?>> components,
    NotebookSummary summary,
  ) {
    final count = summary.photoPaths.length;
    components.add({
      'id': 'photo_evidence_text',
      'component': 'Text',
      'text':
          '$count captured ${count == 1 ? 'photo' : 'photos'} attached in Notes',
      'variant': 'caption',
    });
    components.add({
      'id': 'block_photo_evidence',
      'component': 'Card',
      'child': 'photo_evidence_text',
    });
    return 'block_photo_evidence';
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
