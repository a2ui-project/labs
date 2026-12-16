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

import '../models/decision_models.dart';
import '../models/notebook_models.dart';

/// Shared 21-question ML Kit Decisions batch backed 1:1 by [NotebookSummary].
abstract final class DecisionQuestionBank {
  static const List<String> salienceLevels = [
    '1_minimal',
    '2_low',
    '3_medium',
    '4_high',
    '5_top',
  ];

  static const List<DecisionQuestion> questions = [
    // Tier 1: Archetype (1 ChoiceQuestion)
    ChoiceQuestion(
      'archetype',
      'Which primary dashboard archetype best fits this notebook?',
      ['dashboard', 'comparison', 'timeline', 'checklist', 'briefing'],
    ),

    // Tier 2: Block Gates (7 BooleanQuestions)
    BooleanQuestion(
      'show_risk_banner',
      'Are there urgent risks, over-budget alerts, schedule overlaps, or unmet constraints?',
      threshold: 0.75,
    ),
    BooleanQuestion(
      'show_budget_bar',
      'Does this notebook track expenses or a spending cap?',
      threshold: 0.50,
    ),
    BooleanQuestion(
      'show_timeline',
      'Does this notebook contain dated or timed schedule events?',
      threshold: 0.50,
    ),
    BooleanQuestion(
      'show_comparison_table',
      'Does this notebook compare multiple quotes, hotels, trails, or options?',
      threshold: 0.50,
    ),
    BooleanQuestion(
      'show_assignment_grid',
      'Does this notebook track person-to-item assignments or dish coverage?',
      threshold: 0.50,
    ),
    BooleanQuestion(
      'show_checklist',
      'Does this notebook contain actionable tasks or packing items?',
      threshold: 0.50,
    ),
    BooleanQuestion(
      'show_notes_digest',
      'Should recent raw note snippets be surfaced below structured blocks?',
      threshold: 0.75,
    ),

    // Tier 3: Anatomy & Controls (7 ChoiceQuestions)
    ChoiceQuestion(
      'list_density',
      'What item density fits the number of items?',
      ['compact', 'cards'],
    ),
    ChoiceQuestion(
      'budget_mode',
      'How should the budget bar emphasize spend vs cap?',
      ['progress', 'over_alert'],
    ),
    ChoiceQuestion(
      'timeline_mode',
      'How should schedule events be organized?',
      ['chronological', 'conflict_grouped'],
    ),
    ChoiceQuestion(
      'checklist_grouping',
      'How should checklist items be grouped?',
      ['flat', 'by_owner'],
    ),
    ChoiceQuestion(
      'primary_action',
      'Which quick-capture action is most helpful on this dashboard?',
      ['add_expense', 'add_item', 'open_capture', 'none'],
    ),
    ChoiceQuestion(
      'banner_tone',
      'What alert tone matches the highest-severity risk?',
      ['warning', 'danger', 'info'],
    ),
    ChoiceQuestion(
      'photo_evidence_strip',
      'Should captured photo thumbnails be highlighted?',
      ['show', 'hide'],
    ),

    // Tier 4: Salience Scores (6 ScoreQuestions for the 6 primary content blocks)
    ScoreQuestion(
      'salience_risk_banner',
      'How salient is the risk/conflict banner for this notebook?',
      salienceLevels,
    ),
    ScoreQuestion(
      'salience_budget_bar',
      'How salient is budget tracking for this notebook?',
      salienceLevels,
    ),
    ScoreQuestion(
      'salience_timeline',
      'How salient is the schedule timeline for this notebook?',
      salienceLevels,
    ),
    ScoreQuestion(
      'salience_comparison_table',
      'How salient is option comparison for this notebook?',
      salienceLevels,
    ),
    ScoreQuestion(
      'salience_assignment_grid',
      'How salient is person-to-item assignment coverage for this notebook?',
      salienceLevels,
    ),
    ScoreQuestion(
      'salience_checklist',
      'How salient is the task/packing checklist for this notebook?',
      salienceLevels,
    ),
  ];

  /// Expected blocks per archetype (use 0.50 threshold; others require 0.75).
  static const Map<String, Set<DashboardBlock>> expectedBlocksByArchetype = {
    'dashboard': {DashboardBlock.budgetBar, DashboardBlock.checklist},
    'comparison': {DashboardBlock.comparisonTable, DashboardBlock.budgetBar},
    'timeline': {DashboardBlock.timeline, DashboardBlock.comparisonTable},
    'checklist': {DashboardBlock.checklist, DashboardBlock.assignmentGrid},
    'briefing': {DashboardBlock.riskBanner, DashboardBlock.notesDigest},
  };

  /// Serializes [summary] into a compact structured context (<400 tokens).
  static String serializeContext(NotebookSummary summary) {
    final buf = StringBuffer()
      ..writeln('notebook: ${summary.notebookTitle}')
      ..writeln(
        'counts: notes=${summary.noteCount} indexed=${summary.indexedNoteCount} '
        'expenses=${summary.expenses.length} events=${summary.events.length} '
        'options=${summary.options.length} tasks=${summary.tasks.length} '
        'assignments=${summary.assignments.length} risks=${summary.risks.length} '
        'photos=${summary.photoPaths.length}',
      );
    if (summary.budgetCap != null || summary.expenses.isNotEmpty) {
      buf.writeln(
        'budget: spent=${summary.totalSpent.toStringAsFixed(2)} '
        'cap=${summary.budgetCap?.toStringAsFixed(2) ?? 'none'} '
        'over=${summary.isOverBudget} near=${summary.isNearBudget}',
      );
      if (summary.expenses.isNotEmpty) {
        final items = summary.expenses
            .take(6)
            .map((e) => '${e.label} (\$${e.cost.toStringAsFixed(2)})')
            .join(', ');
        buf.writeln('Expenses: $items');
      }
    }
    if (summary.events.isNotEmpty) {
      final eventLines = summary.events
          .take(6)
          .map((e) {
            final start = e.start.toIso8601String().substring(0, 16);
            final end = e.end.toIso8601String().substring(11, 16);
            final loc = e.location != null ? ' @ ${e.location}' : '';
            return '${e.title} ($start-$end$loc)';
          })
          .join('; ');
      buf.writeln('Schedule events: $eventLines');
    }
    if (summary.overlappingEventTitles.isNotEmpty) {
      buf.writeln(
        'overlaps: ${summary.overlappingEventTitles.take(4).join('; ')}',
      );
    }
    if (summary.options.isNotEmpty) {
      final optionLines = summary.options
          .take(4)
          .map((o) {
            final attrs = o.attributes.entries
                .take(3)
                .map((e) => '${e.key}: ${e.value}')
                .join(', ');
            return attrs.isEmpty ? o.name : '${o.name} ($attrs)';
          })
          .join(' vs ');
      buf.writeln('Comparison options: $optionLines');
    }
    if (summary.assignments.isNotEmpty) {
      final assignLines = summary.assignments
          .take(6)
          .map((a) {
            final tags = a.dietaryTags.isEmpty
                ? ''
                : ' [${a.dietaryTags.join(', ')}]';
            return '${a.person} bringing ${a.item}$tags';
          })
          .join('; ');
      buf.writeln('Assignments: $assignLines');
    }
    if (summary.tasks.isNotEmpty) {
      final taskLines = summary.tasks
          .take(6)
          .map((t) => t.owner != null ? '${t.label} (${t.owner})' : t.label)
          .join('; ');
      buf.writeln('Tasks: $taskLines');
    }
    if (summary.risks.isNotEmpty) {
      final topRisk = summary.risks.first;
      buf.writeln('top_risk: [${topRisk.severity.name}] ${topRisk.title}');
    }
    if (summary.tasks.any((t) => t.owner != null && t.owner!.isNotEmpty)) {
      buf.writeln('tasks_have_owners: true');
    }
    return buf.toString().trim();
  }
}
