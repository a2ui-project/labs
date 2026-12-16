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

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:jotboard/src/backends/android_platform_bridge.dart';
import 'package:jotboard/src/contracts/note_extractor.dart';
import 'package:jotboard/src/models/decision_models.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  const channel = MethodChannel(kOnDeviceAiChannelName);
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  tearDown(() {
    messenger.setMockMethodCallHandler(channel, null);
  });

  group('AndroidDecisionBackend', () {
    test(
      'serializes questions + imagePaths and parses all 3 ML Kit answer kinds',
      () async {
        Map<Object?, Object?>? capturedArgs;
        messenger.setMockMethodCallHandler(channel, (call) async {
          expect(call.method, 'evaluateDecisionBatch');
          capturedArgs = call.arguments as Map<Object?, Object?>;
          return {
            'latencyMs': 92,
            'modelId': 'mlkit-genai-decision-1.0.0-alpha1',
            'answers': {
              'archetype': {
                'kind': 'choice',
                'selectedLabel': 'dashboard',
                'probabilities': {'dashboard': 0.91, 'timeline': 0.09},
              },
              'show_budget_bar': {
                'kind': 'boolean',
                'value': true,
                'probabilityTrue': 0.94,
              },
              'salience_budget_bar': {
                'kind': 'score',
                'score': 4.0,
                'mostLikelyLevel': '4_high',
                'probabilities': {'4_high': 0.8},
              },
            },
          };
        });

        const backend = AndroidDecisionBackend();
        final result = await backend.evaluateBatch(
          context: 'notebook: Deck DIY',
          questions: const [
            ChoiceQuestion('archetype', 'Pick archetype', [
              'dashboard',
              'timeline',
            ]),
            BooleanQuestion('show_budget_bar', 'Show budget?', threshold: 0.5),
            ScoreQuestion('salience_budget_bar', 'Salience?', [
              '1_minimal',
              '4_high',
            ]),
          ],
        );

        expect(capturedArgs!.containsKey('imagePaths'), isFalse);
        expect(result.latencyMs, 92);
        expect(
          (result.answers['archetype']! as ChoiceAnswer).selectedLabel,
          'dashboard',
        );
        expect(
          (result.answers['show_budget_bar']! as BooleanAnswer).value,
          isTrue,
        );
        expect(
          (result.answers['salience_budget_bar']! as ScoreAnswer).score,
          4.0,
        );
      },
    );

    test(
      'wraps malformed probability payload as DecisionBackendException',
      () async {
        messenger.setMockMethodCallHandler(channel, (_) async {
          return {
            'latencyMs': 42,
            'answers': {
              'archetype': {
                'kind': 'choice',
                'selectedLabel': 'dashboard',
                'probabilities': {'dashboard': 'not_a_number'},
              },
            },
          };
        });

        const backend = AndroidDecisionBackend();
        await expectLater(
          () => backend.evaluateBatch(
            context: 'ctx',
            questions: const [
              ChoiceQuestion('archetype', 'Pick?', ['dashboard', 'timeline']),
            ],
          ),
          throwsA(
            isA<DecisionBackendException>().having(
              (e) => e.code,
              'code',
              'invalid_payload',
            ),
          ),
        );
      },
    );

    test('maps PlatformException to DecisionBackendException', () async {
      messenger.setMockMethodCallHandler(channel, (_) async {
        throw PlatformException(code: 'unavailable', message: 'AICore missing');
      });

      const backend = AndroidDecisionBackend();
      await expectLater(
        () => backend.evaluateBatch(
          context: 'test',
          questions: const [BooleanQuestion('q1', 'Q?')],
        ),
        throwsA(
          isA<DecisionBackendException>().having(
            (e) => e.code,
            'code',
            'unavailable',
          ),
        ),
      );
    });
  });

  group('AndroidNoteExtractor & DeviceSignals', () {
    test(
      'parses @Generable ExtractedFacts from text and image calls',
      () async {
        messenger.setMockMethodCallHandler(channel, (call) async {
          if (call.method == 'extractFromImage' ||
              call.method == 'extractFromText') {
            return {
              'latencyMs': 180,
              'facts': {
                'title': 'Hardware Store Receipt',
                'amounts': [
                  {'label': 'Deck stain', 'cost': 128.3, 'isBudgetCap': false},
                ],
                'events': <Object?>[],
                'options': [
                  {
                    'name': 'Cedar Quote',
                    'attributes': {'Price': r'$390', 'Delivery': 'Tomorrow'},
                    'badge': 'Fastest',
                    'badgeTone': 'success',
                  },
                ],
                'tasks': <Object?>[],
                'assignments': <Object?>[],
                'constraints': <Object?>[],
              },
            };
          }
          if (call.method == 'getDeviceSignals') {
            return {
              'airplaneMode': true,
              'isOffline': true,
              'decisionApiStatus': 'AVAILABLE',
              'structuredOutputAvailable': true,
            };
          }
          if (call.method == 'startSpeechToText') {
            return 'Sam is gluten-free';
          }
          return null;
        });

        const extractor = AndroidNoteExtractor();
        final textFacts = await extractor.extractText('Bought stain \$128.30');
        final imgFacts = await extractor.extractImage('/tmp/receipt.jpg');
        expect(textFacts.amounts.single.cost, closeTo(128.3, 0.01));
        expect(imgFacts.title, 'Hardware Store Receipt');
        expect(imgFacts.amounts.single.label, 'Deck stain');
        expect(imgFacts.options.single.name, 'Cedar Quote');
        expect(imgFacts.options.single.attributes['Price'], r'$390');

        final signals = await fetchAndroidDeviceSignals();
        expect(signals.airplaneMode, isTrue);
        expect(signals.onDeviceAiReady, isTrue);

        const speech = AndroidSpeechCaptureService();
        expect(await speech.startListening(), 'Sam is gluten-free');
      },
    );

    test('maps extraction PlatformException to ExtractionException', () async {
      messenger.setMockMethodCallHandler(channel, (_) async {
        throw PlatformException(code: 'extraction_error', message: 'Nano busy');
      });

      const extractor = AndroidNoteExtractor();
      await expectLater(
        () => extractor.extractText('hello'),
        throwsA(isA<ExtractionException>()),
      );
    });
  });
}
