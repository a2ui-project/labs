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

import 'dart:convert';

import 'package:crypto/crypto.dart';

import '../models/notebook_models.dart';

/// Pure-Dart reducer merging per-note [ExtractedFacts] into a [NotebookSummary].
final class NotebookFactReducer {
  const NotebookFactReducer();

  NotebookSummary reduce(Notebook notebook) {
    final sortedNotes = List<NoteEntry>.of(notebook.notes)
      ..sort((a, b) => a.createdAt.compareTo(b.createdAt));

    final expensesByKey = <String, AmountFact>{};
    double? latestBudgetCap;
    final eventsByKey = <String, EventFact>{};
    final optionsByKey = <String, OptionFact>{};
    final tasksByKey = <String, TaskFact>{};
    final assignmentsByKey = <String, AssignmentFact>{};
    final constraintsByKey = <String, ConstraintFact>{};
    final photoPaths = <String>[];
    final recentSnippets = <String>[];

    var indexedCount = 0;
    var failedCount = 0;

    for (final note in sortedNotes) {
      if (note.imagePath != null && note.imagePath!.isNotEmpty) {
        photoPaths.add(note.imagePath!);
      }
      if (note.rawText.trim().isNotEmpty) {
        recentSnippets.add(note.rawText.trim());
      }
      if (note.extractionStatus == ExtractionStatus.failed) {
        failedCount++;
        continue;
      }
      if (note.extractionStatus != ExtractionStatus.indexed) {
        continue;
      }
      indexedCount++;
      final f = note.facts;
      for (final amount in f.amounts) {
        if (amount.isBudgetCap) {
          latestBudgetCap = amount.cost;
        } else {
          expensesByKey[_norm(amount.label)] = amount;
        }
      }
      for (final event in f.events) {
        eventsByKey['${_norm(event.title)}@${event.start.toUtc()}'] = event;
      }
      for (final option in f.options) {
        optionsByKey[_norm(option.name)] = option;
      }
      for (final task in f.tasks) {
        tasksByKey[task.id.isNotEmpty ? task.id : _norm(task.label)] = task;
      }
      for (final assignment in f.assignments) {
        final key = assignment.id.isNotEmpty
            ? assignment.id
            : '${_norm(assignment.person)}:${_norm(assignment.item)}';
        assignmentsByKey[key] = assignment;
      }
      for (final constraint in f.constraints) {
        constraintsByKey[_norm(constraint.label)] = constraint;
      }
    }

    final expenses = expensesByKey.values.toList();
    final totalSpent = expenses.fold<double>(0.0, (sum, e) => sum + e.cost);
    final events = eventsByKey.values.toList()
      ..sort((a, b) => a.start.compareTo(b.start));
    final overlappingTitles = _detectOverlaps(events);
    final assignments = assignmentsByKey.values.toList();
    final constraints = constraintsByKey.values.toList();
    final risks = _synthesizeRisks(
      totalSpent: totalSpent,
      budgetCap: latestBudgetCap,
      overlappingTitles: overlappingTitles,
      assignments: assignments,
      constraints: constraints,
    );

    final topSnippets = recentSnippets.reversed.take(4).toList();
    final hashPayload = jsonEncode({
      'id': notebook.id,
      'expenses': expenses.map((e) => e.toJson()).toList(),
      'cap': latestBudgetCap,
      'events': events.map((e) => e.toJson()).toList(),
      'options': optionsByKey.values.map((e) => e.toJson()).toList(),
      'tasks': tasksByKey.values.map((e) => e.toJson()).toList(),
      'assignments': assignments.map((e) => e.toJson()).toList(),
      'constraints': constraints.map((e) => e.toJson()).toList(),
      'photos': photoPaths,
      'snippets': topSnippets,
    });
    final factHash = sha256.convert(utf8.encode(hashPayload)).toString();

    return NotebookSummary(
      notebookId: notebook.id,
      notebookTitle: notebook.title,
      factHash: factHash,
      noteCount: sortedNotes.length,
      indexedNoteCount: indexedCount,
      failedNoteCount: failedCount,
      expenses: expenses,
      totalSpent: totalSpent,
      budgetCap: latestBudgetCap,
      events: events,
      overlappingEventTitles: overlappingTitles,
      options: optionsByKey.values.toList(),
      tasks: tasksByKey.values.toList(),
      assignments: assignments,
      risks: risks,
      photoPaths: photoPaths,
      recentSnippets: topSnippets,
    );
  }

  static Set<String> _detectOverlaps(List<EventFact> sortedEvents) {
    final overlaps = <String>{};
    for (var i = 0; i < sortedEvents.length; i++) {
      for (var j = i + 1; j < sortedEvents.length; j++) {
        final a = sortedEvents[i];
        final b = sortedEvents[j];
        if (a.start.isBefore(b.end) && b.start.isBefore(a.end)) {
          overlaps.add(a.title);
          overlaps.add(b.title);
        }
      }
    }
    return overlaps;
  }

  static List<RiskAlert> _synthesizeRisks({
    required double totalSpent,
    required double? budgetCap,
    required Set<String> overlappingTitles,
    required List<AssignmentFact> assignments,
    required List<ConstraintFact> constraints,
  }) {
    final alerts = <RiskAlert>[];
    if (budgetCap != null && totalSpent > budgetCap) {
      final over = (totalSpent - budgetCap).toStringAsFixed(0);
      alerts.add(
        RiskAlert(
          title: 'Over budget by \$$over',
          detail:
              'Spent \$${totalSpent.toStringAsFixed(0)} against \$${budgetCap.toStringAsFixed(0)} cap.',
          severity: ConstraintSeverity.danger,
        ),
      );
    } else if (budgetCap != null &&
        budgetCap > 0 &&
        (totalSpent / budgetCap) >= 0.85) {
      final pct = ((totalSpent / budgetCap) * 100).round();
      alerts.add(
        RiskAlert(
          title: 'Budget at $pct% of cap',
          detail:
              '\$${(budgetCap - totalSpent).toStringAsFixed(0)} remaining under \$${budgetCap.toStringAsFixed(0)} cap.',
          severity: ConstraintSeverity.warning,
        ),
      );
    }

    if (overlappingTitles.isNotEmpty) {
      alerts.add(
        RiskAlert(
          title: 'Schedule overlap detected',
          detail: 'Conflicting sessions: ${overlappingTitles.join(', ')}.',
          severity: ConstraintSeverity.warning,
        ),
      );
    }

    final availableTags = assignments
        .expand((a) => a.dietaryTags)
        .map(_norm)
        .toSet();
    for (final constraint in constraints) {
      final tag = constraint.requiredTag;
      if (tag != null && tag.isNotEmpty) {
        if (!availableTags.contains(_norm(tag))) {
          alerts.add(
            RiskAlert(
              title: 'Unmet constraint: ${constraint.label}',
              detail: 'No assigned item currently matches "$tag".',
              severity: constraint.severity,
            ),
          );
        }
      } else {
        alerts.add(
          RiskAlert(
            title: constraint.label,
            detail: 'Active constraint from notebook notes.',
            severity: constraint.severity,
          ),
        );
      }
    }
    return alerts;
  }

  static String _norm(String value) => value.trim().toLowerCase();
}
