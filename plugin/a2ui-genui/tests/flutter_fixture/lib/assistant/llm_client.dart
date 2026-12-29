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

import 'package:dartantic_ai/dartantic_ai.dart' as dartantic;

/// One turn of a conversation with a model.
typedef ChatTurn = ({bool fromUser, String text});

/// A language model that streams its replies.
abstract interface class LlmClient {
  /// Yields the model's reply to [turns], which end with a user turn, under
  /// [systemPrompt], as the model streams it.
  Stream<String> generate(String systemPrompt, List<ChatTurn> turns);
}

/// The text of [results], from `Agent.sendStream`. It fails with a
/// `TimeoutException` when no text comes for [limit].
Stream<String> textOf(
  Stream<dartantic.ChatResult<String>> results,
  Duration limit,
) => results
    .map((result) => result.output)
    // sendStream also yields results with no text, and each event restarts
    // a stream timeout, so the timeout must come after this filter.
    .where((text) => text.isNotEmpty)
    .timeout(limit);

/// A Gemini model, reached through `package:dartantic_ai`.
class GeminiClient implements LlmClient {
  /// [apiKey] is read for each request, so a key that the user saves later
  /// takes effect.
  GeminiClient({
    required this.apiKey,
    this.modelName = 'gemini-3.6-flash',
    this.tools = const [],
  });

  final String Function() apiKey;
  final String modelName;
  final List<dartantic.Tool> tools;

  /// Retries a failed request twice while nothing has been yielded, since the
  /// API sometimes rejects one under load (HTTP 503), and rethrows the last
  /// failure. Starts no retry once the listener has cancelled.
  @override
  Stream<String> generate(String systemPrompt, List<ChatTurn> turns) async* {
    final agent = dartantic.Agent.forProvider(
      dartantic.GoogleProvider(apiKey: apiKey()),
      chatModelName: modelName,
      tools: tools,
    );
    final List<dartantic.ChatMessage> history = [
      dartantic.ChatMessage.system(systemPrompt),
      for (final ChatTurn turn in turns.take(turns.length - 1))
        turn.fromUser
            ? dartantic.ChatMessage.user(turn.text)
            : dartantic.ChatMessage.model(turn.text),
    ];
    for (var attempt = 1; ; attempt++) {
      var yielded = false;
      try {
        await for (final String text in textOf(
          agent.sendStream(turns.last.text, history: history),
          const Duration(seconds: 90),
        )) {
          yielded = true;
          yield text;
        }
        return;
      } on Exception {
        if (yielded || attempt == 3) rethrow;
        await Future<void>.delayed(Duration(seconds: 5 * attempt));
        // Returns here if the listener cancelled during the wait.
        yield* const Stream.empty();
      }
    }
  }
}
