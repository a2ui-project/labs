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

import 'package:flutter/services.dart';

import '../contracts/decision_backend.dart';
import '../contracts/note_extractor.dart';
import '../models/decision_models.dart';
import '../models/notebook_models.dart';

/// Shared Flutter `MethodChannel` name for Pixel 10 on-device AI calls.
const String kOnDeviceAiChannelName = 'com.a2ui.jotboard/on_device_ai';

/// Queries live Android Airplane Mode and ML Kit GenAI feature availability.
Future<DeviceSignals> fetchAndroidDeviceSignals({
  MethodChannel channel = const MethodChannel(kOnDeviceAiChannelName),
  Duration timeout = const Duration(seconds: 5),
}) async {
  try {
    final raw = await channel
        .invokeMapMethod<String, Object?>('getDeviceSignals')
        .timeout(timeout);
    if (raw == null) return DeviceSignals.offlineLocal;
    return DeviceSignals(
      airplaneMode: raw['airplaneMode'] as bool? ?? false,
      isOffline: raw['isOffline'] as bool? ?? false,
      decisionApiStatus: raw['decisionApiStatus'] as String? ?? 'UNAVAILABLE',
      structuredOutputAvailable:
          raw['structuredOutputAvailable'] as bool? ?? false,
    );
  } on TimeoutException {
    return DeviceSignals.offlineLocal;
  } on MissingPluginException {
    return DeviceSignals.offlineLocal;
  } on PlatformException {
    return DeviceSignals.offlineLocal;
  }
}

/// Android [DecisionBackend] backed by `com.google.mlkit:genai-decision:1.0.0-alpha1`.
final class AndroidDecisionBackend implements DecisionBackend {
  const AndroidDecisionBackend({
    this.channel = const MethodChannel(kOnDeviceAiChannelName),
  });

  final MethodChannel channel;

  @override
  String get backendName => 'ML Kit GenAI Decisions (Pixel 10)';

  @override
  Future<DecisionBatchResult> evaluateBatch({
    required String context,
    required List<DecisionQuestion> questions,
    Duration timeout = const Duration(seconds: 15),
  }) async {
    try {
      final raw = await channel
          .invokeMapMethod<String, Object?>('evaluateDecisionBatch', {
            'context': context,
            'questions': questions.map((q) => q.toWireMap()).toList(),
          })
          .timeout(timeout);

      if (raw == null) {
        throw const DecisionBackendException(
          'Null response from Android ML Kit Decisions bridge',
          code: 'empty_response',
        );
      }

      final rawAnswers = raw['answers'] as Map<Object?, Object?>? ?? const {};
      final answers = <String, DecisionAnswer>{};
      for (final entry in rawAnswers.entries) {
        final qid = '${entry.key}';
        final map = entry.value as Map<Object?, Object?>?;
        if (map == null) continue;
        final kind = map['kind'] as String?;
        switch (kind) {
          case 'boolean':
            answers[qid] = BooleanAnswer(
              qid,
              value: map['value'] as bool? ?? false,
              probabilityTrue:
                  (map['probabilityTrue'] as num?)?.toDouble() ?? 0.0,
            );
          case 'choice':
            final probs =
                (map['probabilities'] as Map<Object?, Object?>? ?? const {})
                    .map((k, v) => MapEntry('$k', (v as num).toDouble()));
            answers[qid] = ChoiceAnswer(
              qid,
              selectedLabel: map['selectedLabel'] as String? ?? '',
              probabilities: probs,
            );
          case 'score':
            final probs =
                (map['probabilities'] as Map<Object?, Object?>? ?? const {})
                    .map((k, v) => MapEntry('$k', (v as num).toDouble()));
            answers[qid] = ScoreAnswer(
              qid,
              score: (map['score'] as num?)?.toDouble() ?? 0.0,
              mostLikelyLevel: map['mostLikelyLevel'] as String? ?? '',
              probabilities: probs,
            );
        }
      }

      return DecisionBatchResult(
        answers: answers,
        latencyMs: (raw['latencyMs'] as num?)?.toInt() ?? 0,
        modelId: raw['modelId'] as String? ?? 'mlkit-genai-decision',
      );
    } on TimeoutException {
      throw DecisionBackendException(
        'ML Kit Decisions timed out after ${timeout.inMilliseconds} ms',
        code: 'timeout',
      );
    } on PlatformException catch (e) {
      throw DecisionBackendException(
        e.message ?? 'ML Kit Decisions platform error',
        code: e.code,
      );
    } on MissingPluginException {
      throw const DecisionBackendException(
        'Android ML Kit Decisions channel not registered on this platform',
        code: 'unavailable',
      );
    } on TypeError catch (e) {
      throw DecisionBackendException(
        'Malformed ML Kit Decisions payload: $e',
        code: 'invalid_payload',
      );
    } on FormatException catch (e) {
      throw DecisionBackendException(
        'Malformed ML Kit Decisions payload: ${e.message}',
        code: 'invalid_payload',
      );
    }
  }
}

/// Android [NoteExtractor] backed by ML Kit GenAI Prompt `@Generable` Structured Output.
final class AndroidNoteExtractor implements NoteExtractor {
  const AndroidNoteExtractor({
    this.channel = const MethodChannel(kOnDeviceAiChannelName),
    this.timeout = const Duration(seconds: 30),
  });

  final MethodChannel channel;
  final Duration timeout;

  @override
  String get extractorName => 'ML Kit GenAI @Generable (Pixel 10)';

  @override
  Future<ExtractedFacts> extractText(String text) =>
      _invokeExtract('extractFromText', {'text': text});

  @override
  Future<ExtractedFacts> extractImage(String imagePath) =>
      _invokeExtract('extractFromImage', {'imagePath': imagePath});

  Future<ExtractedFacts> _invokeExtract(
    String method,
    Map<String, Object?> args,
  ) async {
    try {
      final raw = await channel
          .invokeMapMethod<String, Object?>(method, args)
          .timeout(timeout);
      final factsMap = raw?['facts'] as Map<Object?, Object?>?;
      if (factsMap == null) {
        throw const ExtractionException('Missing facts map in bridge response');
      }
      return ExtractedFacts.fromJson(_deepCastMap(factsMap));
    } on TimeoutException {
      throw ExtractionException(
        'Extraction timed out after ${timeout.inSeconds} s',
        code: 'timeout',
      );
    } on PlatformException catch (e) {
      throw ExtractionException(
        e.message ?? 'Android extraction failed',
        code: e.code,
      );
    } on MissingPluginException {
      throw const ExtractionException(
        'Android extraction channel unavailable',
        code: 'unavailable',
      );
    } on TypeError catch (e) {
      throw ExtractionException(
        'Malformed extraction payload: $e',
        code: 'invalid_payload',
      );
    } on FormatException catch (e) {
      throw ExtractionException(
        'Malformed extraction payload: ${e.message}',
        code: 'invalid_payload',
      );
    }
  }

  static Map<String, Object?> _deepCastMap(Map<Object?, Object?> input) {
    return input.map((k, v) {
      if (v is Map<Object?, Object?>) {
        return MapEntry('$k', _deepCastMap(v));
      }
      if (v is List<Object?>) {
        return MapEntry(
          '$k',
          v
              .map((e) => e is Map<Object?, Object?> ? _deepCastMap(e) : e)
              .toList(),
        );
      }
      return MapEntry('$k', v);
    });
  }
}

/// Android [SpeechCaptureService] backed by `SpeechRecognizer` (prefers
/// `createOnDeviceSpeechRecognizer` on Android 12+ when available).
final class AndroidSpeechCaptureService implements SpeechCaptureService {
  const AndroidSpeechCaptureService({
    this.channel = const MethodChannel(kOnDeviceAiChannelName),
  });

  final MethodChannel channel;

  @override
  bool get isSupported => true;

  @override
  Future<String?> startListening() async {
    try {
      return await channel.invokeMethod<String>('startSpeechToText');
    } on PlatformException catch (e) {
      throw ExtractionException(
        e.message ?? 'Speech recognition failed (${e.code})',
        code: e.code,
      );
    } on MissingPluginException {
      return null;
    }
  }

  @override
  Future<void> stopListening() async {
    try {
      await channel.invokeMethod<void>('stopSpeechToText');
    } on PlatformException {
      // Ignore stop failures when recognizer is already idle.
    } on MissingPluginException {
      // Ignore on non-Android platforms.
    }
  }
}
