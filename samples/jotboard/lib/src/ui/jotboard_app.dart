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

import 'package:material_ui/material_ui.dart';

import '../backends/heuristic_note_extractor.dart';
import '../backends/recorded_decision_backend.dart';
import '../contracts/decision_backend.dart';
import '../contracts/note_extractor.dart';
import '../data/local_notebook_repository.dart';
import '../fixtures/keynote_notebooks.dart';
import 'notebook_shell.dart';

/// Root Material 3 Flutter application for the JotBoard Pixel 10 demo.
class JotBoardApp extends StatelessWidget {
  const JotBoardApp({
    super.key,
    this.repository,
    this.decisionBackend = const RecordedDecisionBackend(),
    this.noteExtractor = const HeuristicNoteExtractor(),
    this.speechService = const ScriptedSpeechCaptureService(),
    this.deviceSignalsProvider,
  });

  final LocalNotebookRepository? repository;
  final DecisionBackend decisionBackend;
  final NoteExtractor noteExtractor;
  final SpeechCaptureService speechService;
  final Future<DeviceSignals> Function()? deviceSignalsProvider;

  @override
  Widget build(BuildContext context) {
    final repo =
        repository ??
        LocalNotebookRepository(seedNotebooks: KeynoteNotebooks.buildSeeds());

    return MaterialApp(
      title: 'JotBoard',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        useMaterial3: true,
        colorScheme: ColorScheme.fromSeed(
          seedColor: const Color(0xFF1A73E8),
          brightness: Brightness.light,
        ),
      ),
      darkTheme: ThemeData(
        useMaterial3: true,
        colorScheme: ColorScheme.fromSeed(
          seedColor: const Color(0xFF8AB4F8),
          brightness: Brightness.dark,
        ),
      ),
      home: NotebookShell(
        repository: repo,
        decisionBackend: decisionBackend,
        noteExtractor: noteExtractor,
        speechService: speechService,
        deviceSignalsProvider: deviceSignalsProvider,
      ),
    );
  }
}
