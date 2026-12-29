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

import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:jotboard/src/backends/recorded_decision_backend.dart';
import 'package:jotboard/src/contracts/decision_backend.dart';
import 'package:jotboard/src/contracts/note_extractor.dart';
import 'package:jotboard/src/data/local_notebook_repository.dart';
import 'package:jotboard/src/fixtures/keynote_notebooks.dart';
import 'package:jotboard/src/models/decision_models.dart';
import 'package:jotboard/src/models/notebook_models.dart';
import 'package:jotboard/src/planner/decision_question_bank.dart';
import 'package:jotboard/src/ui/jotboard_app.dart';
import 'package:material_ui/material_ui.dart';

final class _ThrowingErrorExtractor implements NoteExtractor {
  @override
  String get extractorName => 'ThrowingErrorExtractor';

  @override
  Future<ExtractedFacts> extractText(String text) async {
    throw ArgumentError('Malformed structured payload');
  }

  @override
  Future<ExtractedFacts> extractImage(String imagePath) async {
    throw ArgumentError('Malformed image payload');
  }
}

final class _ErrorDecisionBackend implements DecisionBackend {
  @override
  String get backendName => 'ErrorBackend';

  @override
  Future<DecisionBatchResult> evaluateBatch({
    required String context,
    required List<DecisionQuestion> questions,
    Duration timeout = const Duration(seconds: 3),
  }) async {
    throw const DecisionBackendException('Model unavailable on device');
  }
}

final class _ControllableDecisionBackend implements DecisionBackend {
  final Map<String, Completer<DecisionBatchResult>> pendingByPrefix = {};

  @override
  String get backendName => 'ControllableBackend';

  @override
  Future<DecisionBatchResult> evaluateBatch({
    required String context,
    required List<DecisionQuestion> questions,
    Duration timeout = const Duration(seconds: 15),
  }) {
    for (final entry in pendingByPrefix.entries) {
      if (context.contains(entry.key)) {
        return entry.value.future;
      }
    }
    return const RecordedDecisionBackend().evaluateBatch(
      context: context,
      questions: questions,
      timeout: timeout,
    );
  }
}

void main() {
  testWidgets(
    'switches across 4 notebooks and mutates live on receipt capture',
    (tester) async {
      final repo = LocalNotebookRepository(
        inMemoryOnly: true,
        seedNotebooks: KeynoteNotebooks.buildSeeds(),
      );

      await tester.pumpWidget(JotBoardApp(repository: repo));
      await tester.pumpAndSettle();

      // Notebook 1: Backyard Deck DIY renders BudgetBar + ComparisonTable.
      expect(find.text('Budget & Spend'), findsOneWidget);
      expect(find.text('CedarCraft Framing'), findsOneWidget);

      // Live beat: capture bundled hardware receipt photo ($742.80).
      await tester.tap(find.text('Capture'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Photo'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Hardware Store Receipt (\$742.80)'));
      await tester.pumpAndSettle();

      // Total spend goes from $3340 to $4083, over the $4000 cap, which
      // adds the over-budget RiskBanner.
      expect(find.text('\$4083 spent'), findsOneWidget);
      expect(find.text('Over budget by \$83'), findsOneWidget);

      // Notebook 2: Conference Trip renders Timeline + hotel ComparisonTable.
      await tester.tap(find.text('Conference Trip'));
      await tester.pumpAndSettle();
      expect(find.text('Flutter & AI Keynote'), findsOneWidget);
      expect(find.text('Bayview Inn'), findsOneWidget);

      // Notebook 3: Saturday Potluck renders AssignmentGrid.
      await tester.tap(find.text('Saturday Potluck'));
      await tester.pumpAndSettle();
      expect(find.text('Who Is Bringing What'), findsOneWidget);
      expect(find.text('Chris · Sourdough Garlic Bread'), findsOneWidget);

      // Open System 1 Inspector drawer via latency pill.
      await tester.tap(find.textContaining('S1 ·'));
      await tester.pumpAndSettle();
      expect(find.text('System 1 Inspector'), findsOneWidget);
    },
  );

  testWidgets('shows explicit SmartViewError when DecisionBackend fails', (
    tester,
  ) async {
    final repo = LocalNotebookRepository(
      inMemoryOnly: true,
      seedNotebooks: KeynoteNotebooks.buildSeeds(),
    );

    await tester.pumpWidget(
      JotBoardApp(repository: repo, decisionBackend: _ErrorDecisionBackend()),
    );
    await tester.pumpAndSettle();

    expect(find.text('System 1 Decision Model Unavailable'), findsOneWidget);
    expect(find.text('Retry'), findsOneWidget);
  });

  testWidgets('shows empty-state prompt for an empty notebook', (tester) async {
    final repo = LocalNotebookRepository(
      inMemoryOnly: true,
      seedNotebooks: const [
        Notebook(
          id: 'blank',
          title: 'Blank Notebook',
          subtitle: '',
          iconName: 'folder',
          notes: [],
        ),
      ],
    );

    await tester.pumpWidget(JotBoardApp(repository: repo));
    await tester.pumpAndSettle();

    expect(find.text('No notes in Blank Notebook yet'), findsOneWidget);
    expect(find.text('Add note'), findsOneWidget);
  });

  testWidgets('marks note failed when extractor throws a non-Exception Error', (
    tester,
  ) async {
    final repo = LocalNotebookRepository(
      inMemoryOnly: true,
      seedNotebooks: KeynoteNotebooks.buildSeeds(),
    );

    await tester.pumpWidget(
      JotBoardApp(repository: repo, noteExtractor: _ThrowingErrorExtractor()),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('Capture'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), 'Test malformed note');
    await tester.tap(find.text('Save & Compose'));
    await tester.pumpAndSettle();

    await tester.tap(find.text('Notes'));
    await tester.pumpAndSettle();
    expect(find.text('Test malformed note'), findsOneWidget);
    expect(find.text('Retry'), findsOneWidget);

    // Clear the error SnackBar and scroll up past the FAB so the last note's
    // delete button is unobstructed in the 800x600 test viewport.
    ScaffoldMessenger.of(
      tester.element(find.byType(Scaffold)),
    ).clearSnackBars();
    await tester.pumpAndSettle();
    await tester.drag(find.byType(ListView).last, const Offset(0, -300));
    await tester.pumpAndSettle();

    // Deleting the note removes it and recomposes the dashboard cleanly.
    final deleteBtn = find.byTooltip('Delete note').last;
    await tester.tap(deleteBtn);
    await tester.pumpAndSettle();
    expect(find.text('Test malformed note'), findsNothing);
  });

  testWidgets('CheckBox toggle persists across notebook switches', (
    tester,
  ) async {
    final repo = LocalNotebookRepository(
      inMemoryOnly: true,
      seedNotebooks: KeynoteNotebooks.buildSeeds(),
    );
    await tester.pumpWidget(JotBoardApp(repository: repo));
    await tester.pumpAndSettle();

    final firstBox = find.byType(Checkbox).first;
    await tester.ensureVisible(firstBox);
    await tester.pumpAndSettle();
    await tester.tap(firstBox);
    await tester.pumpAndSettle();

    await tester.tap(find.text('Conference Trip'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Backyard Deck DIY'));
    await tester.pumpAndSettle();

    expect(tester.widget<Checkbox>(find.byType(Checkbox).first).value, isTrue);
  });

  testWidgets('stale overlapping _recompose does not overwrite active tab', (
    tester,
  ) async {
    final deckCompleter = Completer<DecisionBatchResult>();
    final backend = _ControllableDecisionBackend()
      ..pendingByPrefix['Backyard Deck DIY'] = deckCompleter;
    final repo = LocalNotebookRepository(
      inMemoryOnly: true,
      seedNotebooks: KeynoteNotebooks.buildSeeds(),
    );
    await tester.pumpWidget(
      JotBoardApp(repository: repo, decisionBackend: backend),
    );
    await tester.pump();
    await tester.pump();

    await tester.tap(find.text('Conference Trip'));
    await tester.pumpAndSettle();
    expect(find.text('Flutter & AI Keynote'), findsOneWidget);

    deckCompleter.complete(
      await const RecordedDecisionBackend().evaluateBatch(
        context:
            'notebook: Backyard Deck DIY\ncounts: notes=3 indexed=3 expenses=2',
        questions: DecisionQuestionBank.questions,
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Flutter & AI Keynote'), findsOneWidget);
    expect(find.text('Budget & Spend'), findsNothing);
  });
}
