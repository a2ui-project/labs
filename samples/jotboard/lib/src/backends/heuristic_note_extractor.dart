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

import '../contracts/note_extractor.dart';
import '../models/notebook_models.dart';

/// Deterministic local [NoteExtractor] for desktop runs, tests, and bundled
/// keynote sample photos before the Pixel 10 ML Kit `@Generable` bridge runs.
final class HeuristicNoteExtractor implements NoteExtractor {
  const HeuristicNoteExtractor();

  @override
  String get extractorName => 'HeuristicNoteExtractor (Local)';

  @override
  Future<ExtractedFacts> extractText(String text) async {
    final lower = text.toLowerCase();
    final amounts = <AmountFact>[];
    final constraints = <ConstraintFact>[];
    final tasks = <TaskFact>[];

    final capMatch = RegExp(
      r'(?:under|cap|budget(?:\s+of)?|max)\s*\$(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)',
      caseSensitive: false,
    ).firstMatch(text);
    if (capMatch != null) {
      amounts.add(
        AmountFact(
          label: 'Budget cap',
          cost: double.parse(capMatch.group(1)!.replaceAll(',', '')),
          isBudgetCap: true,
        ),
      );
    }
    final spendMatches = RegExp(
      r'\$(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)',
    ).allMatches(text);
    var spendIndex = 0;
    for (final m in spendMatches) {
      if (capMatch != null &&
          m.start >= capMatch.start &&
          m.end <= capMatch.end) {
        continue;
      }
      spendIndex++;
      final base = _shortLabel(text, fallback: 'Expense');
      amounts.add(
        AmountFact(
          label: spendIndex == 1 ? base : '$base (#$spendIndex)',
          cost: double.parse(m.group(1)!.replaceAll(',', '')),
          category: 'Note',
        ),
      );
    }

    if (lower.contains('gluten-free') || lower.contains('gluten free')) {
      constraints.add(
        const ConstraintFact(
          label: 'Gluten-free option required',
          severity: ConstraintSeverity.warning,
          requiredTag: 'gluten-free',
        ),
      );
    }
    if (lower.contains('vegan')) {
      constraints.add(
        const ConstraintFact(
          label: 'Vegan option required',
          severity: ConstraintSeverity.warning,
          requiredTag: 'vegan',
        ),
      );
    }
    if (lower.contains('rain') || lower.contains('storm')) {
      constraints.add(
        const ConstraintFact(
          label: 'Rain forecast: pack waterproof gear',
          severity: ConstraintSeverity.warning,
        ),
      );
    }
    if (lower.startsWith('todo:') ||
        lower.contains('need to ') ||
        lower.contains('remember to ') ||
        lower.contains('buy ')) {
      tasks.add(
        TaskFact(
          id: 'task_${text.hashCode.abs()}',
          label: _shortLabel(text, fallback: 'Follow up'),
        ),
      );
    }

    return ExtractedFacts(
      amounts: amounts,
      constraints: constraints,
      tasks: tasks,
    );
  }

  @override
  Future<ExtractedFacts> extractImage(String imagePath) async {
    final lower = imagePath.toLowerCase();
    if (lower.contains('hardware_receipt')) {
      return const ExtractedFacts(
        title: 'Hardware Store Receipt',
        amounts: [
          AmountFact(
            label: 'Deck screws & joist hangers (Hardware Co.)',
            cost: 214.50,
            category: 'Hardware',
          ),
          AmountFact(
            label: 'Cedar deck stain (2 gal)',
            cost: 128.30,
            category: 'Finish',
          ),
        ],
      );
    }
    if (lower.contains('conference_schedule')) {
      return ExtractedFacts(
        title: 'Conference Day 2 Schedule',
        events: [
          EventFact(
            title: 'On-Device GenAI Workshop',
            start: DateTime.utc(2026, 5, 20, 10, 30),
            end: DateTime.utc(2026, 5, 20, 11, 30),
            location: 'Stage B',
          ),
          EventFact(
            title: 'A2UI Protocol Deep Dive',
            start: DateTime.utc(2026, 5, 20, 14, 0),
            end: DateTime.utc(2026, 5, 20, 15, 0),
            location: 'Room 204',
          ),
        ],
      );
    }
    return const ExtractedFacts(
      tasks: [
        TaskFact(id: 'img_review', label: 'Review captured photo details'),
      ],
    );
  }

  static String _shortLabel(String text, {required String fallback}) {
    final cleaned = text.trim();
    if (cleaned.isEmpty) return fallback;
    return cleaned.length <= 44 ? cleaned : '${cleaned.substring(0, 41)}...';
  }
}

/// Scripted local [SpeechCaptureService] used on desktop or in widget tests.
final class ScriptedSpeechCaptureService implements SpeechCaptureService {
  const ScriptedSpeechCaptureService({this.defaultTranscript});

  final String? defaultTranscript;

  @override
  bool get isSupported => false;

  @override
  Future<String?> startListening() async => defaultTranscript;

  @override
  Future<void> stopListening() async {}
}
