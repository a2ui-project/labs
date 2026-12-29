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

/// Typed question kinds matching ML Kit GenAI Decisions API (1.0.0-alpha1).
@immutable
sealed class DecisionQuestion {
  const DecisionQuestion(this.id, this.prompt);

  final String id;
  final String prompt;

  Map<String, Object?> toWireMap();
}

/// Single-select across 2 to 26 mutually exclusive options.
@immutable
final class ChoiceQuestion extends DecisionQuestion {
  const ChoiceQuestion(super.id, super.prompt, this.options);

  final List<String> options;

  @override
  Map<String, Object?> toWireMap() => {
    'kind': 'choice',
    'id': id,
    'prompt': prompt,
    'options': options,
  };
}

/// Yes/No proposition with configurable probability threshold.
@immutable
final class BooleanQuestion extends DecisionQuestion {
  const BooleanQuestion(super.id, super.prompt, {this.threshold = 0.5});

  final double threshold;

  @override
  Map<String, Object?> toWireMap() => {
    'kind': 'boolean',
    'id': id,
    'prompt': prompt,
    'threshold': threshold,
  };
}

/// Ordered rubric scale across 2 to 10 discrete levels.
@immutable
final class ScoreQuestion extends DecisionQuestion {
  const ScoreQuestion(super.id, super.prompt, this.levels);

  final List<String> levels;

  @override
  Map<String, Object?> toWireMap() => {
    'kind': 'score',
    'id': id,
    'prompt': prompt,
    'levels': levels,
  };
}

/// Typed answer returned by a [DecisionBackend].
@immutable
sealed class DecisionAnswer {
  const DecisionAnswer(this.questionId);

  final String questionId;
}

@immutable
final class ChoiceAnswer extends DecisionAnswer {
  const ChoiceAnswer(
    super.questionId, {
    required this.selectedLabel,
    required this.probabilities,
  });

  final String selectedLabel;
  final Map<String, double> probabilities;
}

@immutable
final class BooleanAnswer extends DecisionAnswer {
  const BooleanAnswer(
    super.questionId, {
    required this.value,
    required this.probabilityTrue,
  });

  final bool value;
  final double probabilityTrue;
}

@immutable
final class ScoreAnswer extends DecisionAnswer {
  const ScoreAnswer(
    super.questionId, {
    required this.score,
    required this.mostLikelyLevel,
    required this.probabilities,
  });

  final double score;
  final String mostLikelyLevel;
  final Map<String, double> probabilities;
}

/// Result of a single batched decision-model evaluation.
@immutable
final class DecisionBatchResult {
  const DecisionBatchResult({
    required this.answers,
    required this.latencyMs,
    required this.modelId,
  });

  final Map<String, DecisionAnswer> answers;
  final int latencyMs;
  final String modelId;
}

/// Explicit failure raised when the System 1 decision backend fails or times out.
final class DecisionBackendException implements Exception {
  const DecisionBackendException(this.message, {this.code = 'backend_error'});

  final String message;
  final String code;

  @override
  String toString() => 'DecisionBackendException($code): $message';
}

/// Canonical block identifiers composed by [DecisionLayoutPlanner].
enum DashboardBlock {
  riskBanner,
  budgetBar,
  timeline,
  comparisonTable,
  assignmentGrid,
  checklist,
  notesDigest,
}

/// Trace of one block's gate probability, salience score, and pruning reason.
@immutable
final class BlockDecisionRecord {
  const BlockDecisionRecord({
    required this.block,
    required this.gateProbability,
    required this.threshold,
    required this.salienceScore,
    required this.included,
    this.exclusionReason,
  });

  final DashboardBlock block;
  final double gateProbability;
  final double threshold;
  final double salienceScore;
  final bool included;
  final String? exclusionReason;
}

/// Diagnostic trace shown in the collapsible System 1 Inspector drawer.
@immutable
final class DecisionTrace {
  const DecisionTrace({
    required this.backendName,
    required this.modelId,
    required this.latencyMs,
    required this.cacheHit,
    required this.archetype,
    required this.blockRecords,
    required this.anatomyChoices,
  });

  final String backendName;
  final String modelId;
  final int latencyMs;
  final bool cacheHit;
  final String archetype;
  final List<BlockDecisionRecord> blockRecords;
  final Map<String, String> anatomyChoices;
}

/// Deterministic layout plan compiled into A2UI v1.0 messages.
@immutable
final class LayoutPlan {
  const LayoutPlan({
    required this.notebookId,
    required this.factHash,
    required this.archetype,
    required this.orderedBlocks,
    required this.listDensity,
    required this.budgetMode,
    required this.timelineMode,
    required this.checklistGrouping,
    required this.primaryAction,
    required this.bannerTone,
    required this.showPhotoEvidence,
    required this.trace,
  });

  final String notebookId;
  final String factHash;
  final String archetype;
  final List<DashboardBlock> orderedBlocks;
  final String listDensity;
  final String budgetMode;
  final String timelineMode;
  final String checklistGrouping;
  final String primaryAction;
  final String bannerTone;
  final bool showPhotoEvidence;
  final DecisionTrace trace;
}
