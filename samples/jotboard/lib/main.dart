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

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';

import 'src/backends/android_platform_bridge.dart';
import 'src/backends/heuristic_note_extractor.dart';
import 'src/backends/recorded_decision_backend.dart';
import 'src/contracts/decision_backend.dart';
import 'src/contracts/note_extractor.dart';
import 'src/ui/jotboard_app.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();

  final isAndroid = !kIsWeb && defaultTargetPlatform == TargetPlatform.android;
  final signals = isAndroid
      ? await fetchAndroidDeviceSignals()
      : DeviceSignals.offlineLocal;

  final DecisionBackend decisionBackend =
      signals.decisionApiStatus == 'AVAILABLE'
      ? const AndroidDecisionBackend()
      : const RecordedDecisionBackend();
  final NoteExtractor noteExtractor = signals.structuredOutputAvailable
      ? const AndroidNoteExtractor()
      : const HeuristicNoteExtractor();
  final SpeechCaptureService speechService = isAndroid
      ? const AndroidSpeechCaptureService()
      : const ScriptedSpeechCaptureService();

  runApp(
    JotBoardApp(
      decisionBackend: decisionBackend,
      noteExtractor: noteExtractor,
      speechService: speechService,
      deviceSignalsProvider: isAndroid ? fetchAndroidDeviceSignals : null,
    ),
  );
}
