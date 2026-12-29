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

import 'package:flutter_test/flutter_test.dart';
import 'package:jotboard/src/backends/recorded_decision_backend.dart';
import 'package:jotboard/src/contracts/decision_backend.dart';
import 'package:jotboard/src/data/notebook_fact_reducer.dart';
import 'package:jotboard/src/fixtures/keynote_notebooks.dart';
import 'package:jotboard/src/models/decision_models.dart';
import 'package:jotboard/src/planner/decision_layout_planner.dart';

final class _FailingDecisionBackend implements DecisionBackend {
  @override
  String get backendName => 'FailingBackend';

  @override
  Future<DecisionBatchResult> evaluateBatch({
    required String context,
    required List<DecisionQuestion> questions,
    Duration timeout = const Duration(seconds: 3),
  }) async {
    throw const DecisionBackendException(
      'AICore unavailable',
      code: 'unavailable',
    );
  }
}

final class _LowProbabilityDecisionBackend implements DecisionBackend {
  @override
  String get backendName => 'LowProbBackend';

  @override
  Future<DecisionBatchResult> evaluateBatch({
    required String context,
    required List<DecisionQuestion> questions,
    Duration timeout = const Duration(seconds: 15),
  }) async {
    return const DecisionBatchResult(
      answers: {
        'archetype': ChoiceAnswer(
          'archetype',
          selectedLabel: 'briefing',
          probabilities: {'briefing': 0.8},
        ),
        'show_timeline': BooleanAnswer(
          'show_timeline',
          value: false,
          probabilityTrue: 0.42,
        ),
        'show_comparison_table': BooleanAnswer(
          'show_comparison_table',
          value: false,
          probabilityTrue: 0.38,
        ),
        'show_notes_digest': BooleanAnswer(
          'show_notes_digest',
          value: false,
          probabilityTrue: 0.20,
        ),
      },
      latencyMs: 50,
      modelId: 'test-low-prob',
    );
  }
}

final class _CustomDecisionBackend implements DecisionBackend {
  _CustomDecisionBackend(this.answers);

  final Map<String, DecisionAnswer> answers;
  int calls = 0;

  @override
  String get backendName => 'CustomBackend';

  @override
  Future<DecisionBatchResult> evaluateBatch({
    required String context,
    required List<DecisionQuestion> questions,
    Duration timeout = const Duration(seconds: 15),
  }) async {
    calls++;
    return DecisionBatchResult(
      answers: answers,
      latencyMs: 30,
      modelId: 'test-custom',
    );
  }
}

void main() {
  const reducer = NotebookFactReducer();

  group('DecisionLayoutPlanner', () {
    test(
      'produces distinct block sets across the 4 keynote notebooks',
      () async {
        final planner = DecisionLayoutPlanner(
          backend: const RecordedDecisionBackend(),
        );
        final seeds = KeynoteNotebooks.buildSeeds();
        final plans = <String, LayoutPlan>{};

        for (final notebook in seeds) {
          final summary = reducer.reduce(notebook);
          plans[notebook.id] = await planner.plan(summary);
        }

        expect(plans['deck_diy']!.orderedBlocks, [
          DashboardBlock.budgetBar,
          DashboardBlock.comparisonTable,
          DashboardBlock.checklist,
        ]);
        expect(
          plans['conf_trip']!.orderedBlocks,
          containsAll([
            DashboardBlock.timeline,
            DashboardBlock.comparisonTable,
          ]),
        );
        expect(
          plans['potluck']!.orderedBlocks,
          containsAll([
            DashboardBlock.assignmentGrid,
            DashboardBlock.checklist,
          ]),
        );
        expect(
          plans['camping']!.orderedBlocks,
          containsAll([
            DashboardBlock.riskBanner,
            DashboardBlock.comparisonTable,
            DashboardBlock.checklist,
          ]),
        );
      },
    );

    test('caches plans by (notebookId, factHash)', () async {
      final planner = DecisionLayoutPlanner(
        backend: const RecordedDecisionBackend(simulatedLatencyMs: 75),
      );
      final summary = reducer.reduce(KeynoteNotebooks.buildSeeds().first);

      final first = await planner.plan(summary);
      final second = await planner.plan(summary);

      expect(first.trace.cacheHit, isFalse);
      expect(first.trace.latencyMs, 75);
      expect(second.trace.cacheHit, isTrue);
      expect(second.trace.latencyMs, 0);
    });

    test(
      'propagates DecisionBackendException without silent fallback',
      () async {
        final planner = DecisionLayoutPlanner(
          backend: _FailingDecisionBackend(),
        );
        final summary = reducer.reduce(KeynoteNotebooks.buildSeeds().first);

        await expectLater(
          () => planner.plan(summary),
          throwsA(isA<DecisionBackendException>()),
        );
      },
    );

    test(
      'never returns an empty block list for a non-empty notebook',
      () async {
        final planner = DecisionLayoutPlanner(
          backend: _LowProbabilityDecisionBackend(),
        );
        final confTrip = KeynoteNotebooks.buildSeeds().firstWhere(
          (n) => n.id == 'conf_trip',
        );
        final summary = reducer.reduce(confTrip);

        final plan = await planner.plan(summary);
        expect(
          plan.orderedBlocks,
          containsAll([
            DashboardBlock.timeline,
            DashboardBlock.comparisonTable,
          ]),
        );
      },
    );

    test(
      'prunes unbacked blocks and sorts active blocks by descending salience',
      () async {
        final backend = _CustomDecisionBackend(const {
          'archetype': ChoiceAnswer(
            'archetype',
            selectedLabel: 'dashboard',
            probabilities: {'dashboard': 0.9},
          ),
          'show_risk_banner': BooleanAnswer(
            'show_risk_banner',
            value: true,
            probabilityTrue: 0.95,
          ),
          'show_budget_bar': BooleanAnswer(
            'show_budget_bar',
            value: true,
            probabilityTrue: 0.90,
          ),
          'show_comparison_table': BooleanAnswer(
            'show_comparison_table',
            value: true,
            probabilityTrue: 0.90,
          ),
          'show_checklist': BooleanAnswer(
            'show_checklist',
            value: true,
            probabilityTrue: 0.90,
          ),
          'salience_budget_bar': ScoreAnswer(
            'salience_budget_bar',
            score: 2.0,
            mostLikelyLevel: '2_low',
            probabilities: {'2_low': 0.8},
          ),
          'salience_comparison_table': ScoreAnswer(
            'salience_comparison_table',
            score: 5.0,
            mostLikelyLevel: '5_top',
            probabilities: {'5_top': 0.9},
          ),
          'salience_checklist': ScoreAnswer(
            'salience_checklist',
            score: 4.0,
            mostLikelyLevel: '4_high',
            probabilities: {'4_high': 0.8},
          ),
        });
        final planner = DecisionLayoutPlanner(backend: backend);
        final deck = KeynoteNotebooks.buildSeeds().firstWhere(
          (n) => n.id == 'deck_diy',
        );
        final plan = await planner.plan(reducer.reduce(deck));

        // Risk banner has p=0.95 but deck_diy has no risks -> must be pruned.
        expect(plan.orderedBlocks, isNot(contains(DashboardBlock.riskBanner)));
        // Remaining blocks sorted by descending salience: 5.0, 4.0, 2.0.
        expect(plan.orderedBlocks, [
          DashboardBlock.comparisonTable,
          DashboardBlock.checklist,
          DashboardBlock.budgetBar,
        ]);
      },
    );
  });
}
