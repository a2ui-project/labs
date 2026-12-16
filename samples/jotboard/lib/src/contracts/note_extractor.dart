// Copyright 2026 Google LLC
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

import '../models/notebook_models.dart';

/// Raised when capture-time note or image extraction fails or times out.
final class ExtractionException implements Exception {
  const ExtractionException(this.message, {this.code = 'extraction_error'});

  final String message;
  final String code;

  @override
  String toString() => 'ExtractionException($code): $message';
}

/// Swappable capture-time extractor (local heuristic or ML Kit @Generable).
abstract interface class NoteExtractor {
  String get extractorName;

  Future<ExtractedFacts> extractText(String text);
  Future<ExtractedFacts> extractImage(String imagePath);
}

/// Swappable on-device speech-to-text capture service.
abstract interface class SpeechCaptureService {
  bool get isSupported;

  Future<String?> startListening();
  Future<void> stopListening();
}
