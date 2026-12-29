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

import 'package:flutter_test/flutter_test.dart';
import 'package:jotboard/src/backends/heuristic_note_extractor.dart';
import 'package:jotboard/src/data/local_notebook_repository.dart';
import 'package:jotboard/src/data/notebook_fact_reducer.dart';
import 'package:jotboard/src/fixtures/keynote_notebooks.dart';
import 'package:jotboard/src/models/notebook_models.dart';

void main() {
  const reducer = NotebookFactReducer();

  group('NotebookFactReducer', () {
    test(
      'sums expenses, applies last-write-wins budget cap, and flags over-budget',
      () {
        final notebook = Notebook(
          id: 'deck',
          title: 'Deck DIY',
          subtitle: '',
          iconName: 'home',
          notes: [
            NoteEntry(
              id: 'n1',
              kind: NoteKind.text,
              rawText: 'Initial cap 4000, lumber 2500',
              createdAt: DateTime.utc(2026, 12, 1, 10),
              facts: const ExtractedFacts(
                amounts: [
                  AmountFact(label: 'Budget', cost: 4000, isBudgetCap: true),
                  AmountFact(label: 'Lumber', cost: 2500),
                ],
              ),
            ),
            NoteEntry(
              id: 'n2',
              kind: NoteKind.image,
              rawText: 'Hardware receipt',
              imagePath: 'assets/samples/hardware_receipt.png',
              createdAt: DateTime.utc(2026, 12, 2, 10),
              facts: const ExtractedFacts(
                amounts: [
                  AmountFact(label: 'Budget', cost: 2800, isBudgetCap: true),
                  AmountFact(label: 'Deck screws', cost: 342.80),
                ],
              ),
            ),
          ],
        );

        final summary = reducer.reduce(notebook);
        expect(summary.budgetCap, 2800);
        expect(summary.totalSpent, closeTo(2842.80, 0.01));
        expect(summary.isOverBudget, isTrue);
        expect(
          summary.risks.any((r) => r.severity == ConstraintSeverity.danger),
          isTrue,
        );
        expect(summary.photoPaths, ['assets/samples/hardware_receipt.png']);
      },
    );

    test('detects overlapping event windows and unmet dietary constraints', () {
      final notebook = Notebook(
        id: 'conf',
        title: 'Conference',
        subtitle: '',
        iconName: 'event',
        notes: [
          NoteEntry(
            id: 'n1',
            kind: NoteKind.text,
            rawText: 'Sessions',
            createdAt: DateTime.utc(2026, 12, 1, 9),
            facts: ExtractedFacts(
              events: [
                EventFact(
                  title: 'Flutter Keynote',
                  start: DateTime.utc(2026, 12, 10, 10, 0),
                  end: DateTime.utc(2026, 12, 10, 11, 0),
                ),
                EventFact(
                  title: 'On-Device AI Deep Dive',
                  start: DateTime.utc(2026, 12, 10, 10, 30),
                  end: DateTime.utc(2026, 12, 10, 11, 30),
                ),
              ],
              assignments: const [
                AssignmentFact(
                  id: 'a1',
                  person: 'Maya',
                  item: 'Pasta',
                  dietaryTags: ['vegetarian'],
                ),
              ],
              constraints: const [
                ConstraintFact(
                  label: 'Sam is gluten-free',
                  severity: ConstraintSeverity.warning,
                  requiredTag: 'gluten-free',
                ),
              ],
            ),
          ),
        ],
      );

      final summary = reducer.reduce(notebook);
      expect(
        summary.overlappingEventTitles,
        containsAll(['Flutter Keynote', 'On-Device AI Deep Dive']),
      );
      expect(
        summary.risks.any((r) => r.title.contains('Schedule overlap')),
        isTrue,
      );
      expect(
        summary.risks.any((r) => r.title.contains('Sam is gluten-free')),
        isTrue,
      );
    });

    test(
      'produces deterministic factHash and ignores failed notes in facts',
      () {
        final base = Notebook(
          id: 'empty',
          title: 'Empty',
          subtitle: '',
          iconName: 'folder',
          notes: [
            NoteEntry(
              id: 'n1',
              kind: NoteKind.text,
              rawText: 'Failed note',
              createdAt: DateTime.utc(2026, 12, 1),
              extractionStatus: ExtractionStatus.failed,
            ),
          ],
        );

        final s1 = reducer.reduce(base);
        final s2 = reducer.reduce(base);
        expect(s1.factHash, s2.factHash);
        expect(s1.failedNoteCount, 1);
        expect(s1.indexedNoteCount, 0);
        expect(s1.hasAnyFacts, isFalse);
      },
    );

    test('deduplicates identical constraints across multiple notes', () {
      final notebook = Notebook(
        id: 'potluck',
        title: 'Potluck',
        subtitle: '',
        iconName: 'event',
        notes: [
          NoteEntry(
            id: 'n1',
            kind: NoteKind.text,
            rawText: 'Sam is gluten-free',
            createdAt: DateTime.utc(2026, 12, 1),
            facts: const ExtractedFacts(
              constraints: [
                ConstraintFact(
                  label: 'Gluten-free option required',
                  severity: ConstraintSeverity.warning,
                  requiredTag: 'gluten-free',
                ),
              ],
            ),
          ),
          NoteEntry(
            id: 'n2',
            kind: NoteKind.voice,
            rawText: 'Remember gluten-free option',
            createdAt: DateTime.utc(2026, 12, 2),
            facts: const ExtractedFacts(
              constraints: [
                ConstraintFact(
                  label: '  gluten-free option required ',
                  severity: ConstraintSeverity.warning,
                  requiredTag: 'gluten-free',
                ),
              ],
            ),
          ),
        ],
      );

      final summary = reducer.reduce(notebook);
      expect(summary.risks, hasLength(1));
    });
  });

  group('LocalNotebookRepository', () {
    test('persists notes and assignment/task toggles atomically', () async {
      final tempDir = await Directory.systemTemp.createTemp('jotboard_test_');
      addTearDown(() => tempDir.delete(recursive: true));

      final seed = Notebook(
        id: 'potluck',
        title: 'Potluck',
        subtitle: '',
        iconName: 'event',
        notes: [
          NoteEntry(
            id: 'n1',
            kind: NoteKind.text,
            rawText: 'Seed note',
            createdAt: DateTime.utc(2026, 12, 1),
            facts: const ExtractedFacts(
              tasks: [TaskFact(id: 't1', label: 'Buy ice')],
              assignments: [
                AssignmentFact(id: 'a1', person: 'Maya', item: 'Salad'),
              ],
            ),
          ),
        ],
      );

      final repo = LocalNotebookRepository(
        directoryProvider: () async => tempDir,
        seedNotebooks: [seed],
      );

      await repo.loadNotebooks();
      await repo.updateTaskStatus('potluck', 't1', true);
      await repo.updateAssignmentStatus('potluck', 'a1', true);

      final reloaded = LocalNotebookRepository(
        directoryProvider: () async => tempDir,
      );
      final notebooks = await reloaded.loadNotebooks();
      expect(notebooks.single.notes.single.facts.tasks.single.done, isTrue);
      expect(
        notebooks.single.notes.single.facts.assignments.single.done,
        isTrue,
      );
    });

    test(
      'recovers to seedNotebooks when persisted JSON is corrupted',
      () async {
        final tempDir = await Directory.systemTemp.createTemp(
          'jotboard_corrupt_',
        );
        addTearDown(() => tempDir.delete(recursive: true));

        final corruptFile = File('${tempDir.path}/jotboard_notebooks.json');
        await corruptFile.writeAsString('{not valid json');

        const seed = Notebook(
          id: 'seed_1',
          title: 'Recovered Seed',
          subtitle: '',
          iconName: 'folder',
          notes: [],
        );
        final repo = LocalNotebookRepository(
          directoryProvider: () async => tempDir,
          seedNotebooks: [seed],
        );

        final notebooks = await repo.loadNotebooks();
        expect(notebooks, hasLength(1));
        expect(notebooks.single.title, 'Recovered Seed');
      },
    );

    test(
      'concurrent task and assignment toggles preserve both writes',
      () async {
        final dir = await Directory.systemTemp.createTemp('jotboard_race_');
        addTearDown(() => dir.delete(recursive: true));
        final repo = LocalNotebookRepository(
          directoryProvider: () async => dir,
          seedNotebooks: KeynoteNotebooks.buildSeeds(),
        );
        await repo.loadNotebooks();
        await Future.wait([
          repo.updateTaskStatus('potluck', 'pot_t1', true),
          repo.updateAssignmentStatus('potluck', 'pot_a2', true),
        ]);
        final reloaded = await LocalNotebookRepository(
          directoryProvider: () async => dir,
        ).loadNotebooks();
        final potluck = reloaded.firstWhere((n) => n.id == 'potluck');
        expect(
          potluck.notes
              .expand((n) => n.facts.tasks)
              .firstWhere((t) => t.id == 'pot_t1')
              .done,
          isTrue,
        );
        expect(
          potluck.notes
              .expand((n) => n.facts.assignments)
              .firstWhere((a) => a.id == 'pot_a2')
              .done,
          isTrue,
        );
      },
    );

    test('preserves multi-item assignments per person in reducer', () {
      final nb = Notebook(
        id: 'camp',
        title: 'Camp',
        subtitle: '',
        iconName: 'folder',
        notes: [
          NoteEntry(
            id: 'n1',
            kind: NoteKind.text,
            rawText: 'Sam brings tent and stove',
            createdAt: DateTime.utc(2026, 5, 1),
            facts: const ExtractedFacts(
              assignments: [
                AssignmentFact(id: 'a1', person: 'Sam', item: 'Tent'),
                AssignmentFact(id: 'a2', person: 'Sam', item: 'Stove'),
              ],
            ),
          ),
        ],
      );
      final summary = const NotebookFactReducer().reduce(nb);
      expect(summary.assignments, hasLength(2));
    });

    test(
      'HeuristicNoteExtractor parses comma-formatted cap and expenses',
      () async {
        const extractor = HeuristicNoteExtractor();
        final facts = await extractor.extractText(
          r'Keeping total deck budget under $4,000. Ordered cedar boards for $2,450.',
        );
        expect(facts.amounts, hasLength(2));
        expect(facts.amounts.first.isBudgetCap, isTrue);
        expect(facts.amounts.first.cost, 4000.0);
        expect(facts.amounts.last.isBudgetCap, isFalse);
        expect(facts.amounts.last.cost, 2450.0);
      },
    );
  });
}
