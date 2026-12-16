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

import 'dart:io';

import 'package:a2ui_core/a2ui_core.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:jotboard/src/backends/recorded_decision_backend.dart';
import 'package:jotboard/src/compiler/a2ui_surface_compiler.dart';
import 'package:jotboard/src/compiler/surface_action_handler.dart';
import 'package:jotboard/src/contracts/jotboard_catalog_schema.dart';
import 'package:jotboard/src/data/local_notebook_repository.dart';
import 'package:jotboard/src/data/notebook_fact_reducer.dart';
import 'package:jotboard/src/fixtures/keynote_notebooks.dart';
import 'package:jotboard/src/models/notebook_models.dart';
import 'package:jotboard/src/planner/decision_layout_planner.dart';

void main() {
  const reducer = NotebookFactReducer();
  const compiler = A2uiSurfaceCompiler();

  group('A2uiSurfaceCompiler', () {
    test(
      'compiles valid A2UI v1.0 envelopes for all 4 keynote notebooks',
      () async {
        final planner = DecisionLayoutPlanner(
          backend: const RecordedDecisionBackend(),
        );
        final processor = MessageProcessor<ComponentApi>(
          catalogs: [buildJotBoardSchemaCatalog()],
          validationConfig: const ValidationConfig(allowOrphanComponents: true),
        );

        for (final notebook in KeynoteNotebooks.buildSeeds()) {
          final summary = reducer.reduce(notebook);
          final plan = await planner.plan(summary);
          final envelopes =
              processor.model.getSurface(A2uiSurfaceCompiler.surfaceId) == null
              ? compiler.compileInitial(plan, summary)
              : compiler.compileReplace(plan, summary);

          processor.processMessages(envelopes);

          final surface = processor.model.getSurface(
            A2uiSurfaceCompiler.surfaceId,
          );
          expect(surface, isNotNull);
          expect(surface!.componentsModel.get('root'), isNotNull);
        }
      },
    );

    test(
      'SurfaceActionHandler persists assignment toggles across reloads',
      () async {
        final tempDir = await Directory.systemTemp.createTemp(
          'jotboard_action_',
        );
        addTearDown(() => tempDir.delete(recursive: true));

        final repo = LocalNotebookRepository(
          directoryProvider: () async => tempDir,
          seedNotebooks: KeynoteNotebooks.buildSeeds(),
        );
        await repo.loadNotebooks();

        Notebook? mutated;
        NoteKind? captureKind;
        final handler = SurfaceActionHandler(
          repository: repo,
          onNotebookMutated: (n) => mutated = n,
          onOpenCapture: (k) => captureKind = k,
        );

        await handler.handleAction(
          notebookId: 'potluck',
          actionName: JotBoardActions.toggleAssignment,
          context: {'assignmentId': 'pot_a2', 'done': true},
        );
        expect(mutated, isNotNull);
        final updatedChris = mutated!.notes.first.facts.assignments.firstWhere(
          (a) => a.id == 'pot_a2',
        );
        expect(updatedChris.done, isTrue);

        await handler.handleAction(
          notebookId: 'deck_diy',
          actionName: JotBoardActions.addExpense,
          context: const {},
        );
        expect(captureKind, NoteKind.image);
      },
    );

    test(
      'emits cap 0.0 for uncapped expense notebooks and escapes task IDs',
      () async {
        final potluck = KeynoteNotebooks.buildSeeds().firstWhere(
          (n) => n.id == 'potluck',
        );
        final withSpecialTask = potluck.copyWith(
          notes: [
            ...potluck.notes,
            NoteEntry(
              id: 'special_task_note',
              kind: NoteKind.text,
              rawText: 'Special task',
              createdAt: DateTime.utc(2026, 5, 19),
              facts: const ExtractedFacts(
                tasks: [TaskFact(id: 'a/b~c', label: 'Escaped task')],
              ),
            ),
          ],
        );
        final summary = const NotebookFactReducer().reduce(withSpecialTask);
        final plan = await DecisionLayoutPlanner(
          backend: const RecordedDecisionBackend(),
        ).plan(summary);
        final envelopes = const A2uiSurfaceCompiler().compileInitial(
          plan,
          summary,
        );
        final comps =
            (envelopes[1]['updateComponents']!
                    as Map<String, Object?>)['components']!
                as List<Object?>;
        final budget = comps.whereType<Map<String, Object?>>().firstWhere(
          (c) => c['component'] == 'BudgetBar',
        );
        expect(budget['cap'], 0.0);

        final escapedCheckBox = comps
            .whereType<Map<String, Object?>>()
            .firstWhere(
              (c) =>
                  c['component'] == 'CheckBox' && c['label'] == 'Escaped task',
            );
        expect(escapedCheckBox['value'], {'@path': '/tasks/a~1b~0c'});
      },
    );
  });
}
