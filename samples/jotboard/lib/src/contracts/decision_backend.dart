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

import '../models/decision_models.dart';

/// Live device and on-device AI capability signals from Android.
@immutable
final class DeviceSignals {
  const DeviceSignals({
    required this.airplaneMode,
    required this.isOffline,
    required this.decisionApiStatus,
    required this.structuredOutputAvailable,
  });

  static const DeviceSignals offlineLocal = DeviceSignals(
    airplaneMode: true,
    isOffline: true,
    decisionApiStatus: 'RECORDED_LOCAL',
    structuredOutputAvailable: false,
  );

  final bool airplaneMode;
  final bool isOffline;
  final String decisionApiStatus;
  final bool structuredOutputAvailable;

  bool get onDeviceAiReady =>
      decisionApiStatus == 'AVAILABLE' && structuredOutputAvailable;
}

/// Swappable System 1 decision model boundary (recorded mock or ML Kit Decisions).
abstract interface class DecisionBackend {
  String get backendName;

  Future<DecisionBatchResult> evaluateBatch({
    required String context,
    required List<DecisionQuestion> questions,
    List<String> imagePaths = const [],
    Duration timeout = const Duration(seconds: 15),
  });
}
