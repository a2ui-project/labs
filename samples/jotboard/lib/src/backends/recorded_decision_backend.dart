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

import '../contracts/decision_backend.dart';
import '../models/decision_models.dart';

/// Deterministic local [DecisionBackend] for unit/widget tests and desktop runs.
///
/// Scores all 21 questions from the compact serialized notebook summary signals,
/// matching ML Kit GenAI Decisions calibrated probability contracts.
final class RecordedDecisionBackend implements DecisionBackend {
  const RecordedDecisionBackend({this.simulatedLatencyMs = 68});

  final int simulatedLatencyMs;

  @override
  String get backendName => 'RecordedDecisionBackend (Local Sim)';

  @override
  Future<DecisionBatchResult> evaluateBatch({
    required String context,
    required List<DecisionQuestion> questions,
    List<String> imagePaths = const [],
    Duration timeout = const Duration(seconds: 3),
  }) async {
    final counts = _parseCounts(context);
    final hasBudget =
        (counts['expenses'] ?? 0) > 0 || context.contains('budget:');
    final overBudget = context.contains('over=true');
    final nearBudget = context.contains('near=true');
    final hasEvents = (counts['events'] ?? 0) > 0;
    final hasOverlaps = context.contains('overlaps:');
    final hasOptions = (counts['options'] ?? 0) > 0;
    final hasTasks = (counts['tasks'] ?? 0) > 0;
    final hasAssignments = (counts['assignments'] ?? 0) > 0;
    final hasRisks = (counts['risks'] ?? 0) > 0;
    final hasDanger = context.contains('[danger]');
    final tasksHaveOwners = context.contains('tasks_have_owners: true');
    final hasPhotos = (counts['photos'] ?? 0) > 0 || imagePaths.isNotEmpty;

    final archetype = _pickArchetype(
      hasBudget: hasBudget,
      hasEvents: hasEvents,
      hasOptions: hasOptions,
      hasAssignments: hasAssignments,
      hasTasks: hasTasks,
    );

    final answers = <String, DecisionAnswer>{};
    for (final q in questions) {
      answers[q.id] = switch (q) {
        ChoiceQuestion() => _answerChoice(
          q,
          archetype: archetype,
          overBudget: overBudget,
          nearBudget: nearBudget,
          hasOverlaps: hasOverlaps,
          tasksHaveOwners: tasksHaveOwners,
          hasDanger: hasDanger,
          hasBudget: hasBudget,
          hasAssignments: hasAssignments,
          hasPhotos: hasPhotos,
          totalItems:
              (counts['tasks'] ?? 0) +
              (counts['assignments'] ?? 0) +
              (counts['events'] ?? 0),
        ),
        BooleanQuestion() => _answerBool(
          q,
          hasRisks: hasRisks,
          hasBudget: hasBudget,
          hasEvents: hasEvents,
          hasOptions: hasOptions,
          hasAssignments: hasAssignments,
          hasTasks: hasTasks,
        ),
        ScoreQuestion() => _answerScore(
          q,
          hasRisks: hasRisks,
          hasDanger: hasDanger,
          overBudget: overBudget,
          hasBudget: hasBudget,
          hasEvents: hasEvents,
          hasOverlaps: hasOverlaps,
          hasOptions: hasOptions,
          hasAssignments: hasAssignments,
          hasTasks: hasTasks,
        ),
      };
    }

    return DecisionBatchResult(
      answers: answers,
      latencyMs: simulatedLatencyMs,
      modelId: 'recorded-system1-v1',
    );
  }

  static Map<String, int> _parseCounts(String context) {
    final result = <String, int>{};
    final matches = RegExp(r'(\w+)=(\d+)').allMatches(context);
    for (final m in matches) {
      result[m.group(1)!] = int.tryParse(m.group(2)!) ?? 0;
    }
    return result;
  }

  static String _pickArchetype({
    required bool hasBudget,
    required bool hasEvents,
    required bool hasOptions,
    required bool hasAssignments,
    required bool hasTasks,
  }) {
    if (hasEvents) return 'timeline';
    if (hasAssignments) return 'checklist';
    if (hasBudget && hasOptions) return 'dashboard';
    if (hasOptions) return 'comparison';
    if (hasTasks) return 'checklist';
    return 'briefing';
  }

  static ChoiceAnswer _answerChoice(
    ChoiceQuestion q, {
    required String archetype,
    required bool overBudget,
    required bool nearBudget,
    required bool hasOverlaps,
    required bool tasksHaveOwners,
    required bool hasDanger,
    required bool hasBudget,
    required bool hasAssignments,
    required bool hasPhotos,
    required int totalItems,
  }) {
    final selected = switch (q.id) {
      'archetype' => archetype,
      'list_density' => totalItems >= 6 ? 'compact' : 'cards',
      'budget_mode' => (overBudget || nearBudget) ? 'over_alert' : 'progress',
      'timeline_mode' => hasOverlaps ? 'conflict_grouped' : 'chronological',
      'checklist_grouping' => tasksHaveOwners ? 'by_owner' : 'flat',
      'primary_action' =>
        hasBudget
            ? 'add_expense'
            : (hasAssignments ? 'add_item' : 'open_capture'),
      'banner_tone' => hasDanger ? 'danger' : 'warning',
      'photo_evidence_strip' => hasPhotos ? 'show' : 'hide',
      _ => q.options.first,
    };
    return ChoiceAnswer(
      q.id,
      selectedLabel: selected,
      probabilities: {
        for (final opt in q.options)
          opt: opt == selected ? 0.88 : (0.12 / (q.options.length - 1)),
      },
    );
  }

  static BooleanAnswer _answerBool(
    BooleanQuestion q, {
    required bool hasRisks,
    required bool hasBudget,
    required bool hasEvents,
    required bool hasOptions,
    required bool hasAssignments,
    required bool hasTasks,
  }) {
    final p = switch (q.id) {
      'show_risk_banner' => hasRisks ? 0.93 : 0.08,
      'show_budget_bar' => hasBudget ? 0.91 : 0.07,
      'show_timeline' => hasEvents ? 0.92 : 0.06,
      'show_comparison_table' => hasOptions ? 0.89 : 0.09,
      'show_assignment_grid' => hasAssignments ? 0.92 : 0.05,
      'show_checklist' => hasTasks ? 0.87 : 0.10,
      'show_notes_digest' =>
        (!hasBudget && !hasEvents && !hasOptions && !hasAssignments)
            ? 0.85
            : 0.28,
      _ => 0.10,
    };
    return BooleanAnswer(q.id, value: p >= q.threshold, probabilityTrue: p);
  }

  static ScoreAnswer _answerScore(
    ScoreQuestion q, {
    required bool hasRisks,
    required bool hasDanger,
    required bool overBudget,
    required bool hasBudget,
    required bool hasEvents,
    required bool hasOverlaps,
    required bool hasOptions,
    required bool hasAssignments,
    required bool hasTasks,
  }) {
    final levelIndex = switch (q.id) {
      'salience_risk_banner' => hasDanger ? 4 : (hasRisks ? 4 : 0),
      'salience_budget_bar' => overBudget ? 4 : (hasBudget ? 3 : 0),
      'salience_timeline' => hasOverlaps ? 4 : (hasEvents ? 3 : 0),
      'salience_comparison_table' => hasOptions ? 2 : 0,
      'salience_assignment_grid' => hasAssignments ? 3 : 0,
      'salience_checklist' => hasTasks ? 1 : 0,
      _ => 0,
    };
    final level = q.levels[levelIndex.clamp(0, q.levels.length - 1)];
    final score = (levelIndex + 1).toDouble();
    return ScoreAnswer(
      q.id,
      score: score,
      mostLikelyLevel: level,
      probabilities: {
        for (var i = 0; i < q.levels.length; i++)
          q.levels[i]: i == levelIndex ? 0.84 : 0.04,
      },
    );
  }
}
