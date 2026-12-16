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

import '../contracts/decision_backend.dart';
import '../models/decision_models.dart';
import '../models/notebook_models.dart';
import 'decision_question_bank.dart';

/// Evaluates the 21-question System 1 batch and produces a deterministic [LayoutPlan].
final class DecisionLayoutPlanner {
  DecisionLayoutPlanner({required this.backend});

  final DecisionBackend backend;
  final Map<String, LayoutPlan> _planCache = {};

  static const List<DashboardBlock> _canonicalOrder = [
    DashboardBlock.riskBanner,
    DashboardBlock.budgetBar,
    DashboardBlock.timeline,
    DashboardBlock.comparisonTable,
    DashboardBlock.assignmentGrid,
    DashboardBlock.checklist,
    DashboardBlock.notesDigest,
  ];

  void clearCache() => _planCache.clear();

  Future<LayoutPlan> plan(
    NotebookSummary summary, {
    Duration timeout = const Duration(seconds: 15),
    bool forceRefresh = false,
  }) async {
    final cacheKey = '${summary.notebookId}:${summary.factHash}';
    final cached = forceRefresh ? null : _planCache[cacheKey];
    if (cached != null) {
      return LayoutPlan(
        notebookId: cached.notebookId,
        factHash: cached.factHash,
        archetype: cached.archetype,
        orderedBlocks: cached.orderedBlocks,
        listDensity: cached.listDensity,
        budgetMode: cached.budgetMode,
        timelineMode: cached.timelineMode,
        checklistGrouping: cached.checklistGrouping,
        primaryAction: cached.primaryAction,
        bannerTone: cached.bannerTone,
        showPhotoEvidence: cached.showPhotoEvidence,
        trace: DecisionTrace(
          backendName: cached.trace.backendName,
          modelId: cached.trace.modelId,
          latencyMs: 0,
          cacheHit: true,
          archetype: cached.trace.archetype,
          blockRecords: cached.trace.blockRecords,
          anatomyChoices: cached.trace.anatomyChoices,
        ),
      );
    }

    final context = DecisionQuestionBank.serializeContext(summary);
    final batch = await backend.evaluateBatch(
      context: context,
      questions: DecisionQuestionBank.questions,
      imagePaths: summary.photoPaths,
      timeout: timeout,
    );

    final archetype = _choice(batch, 'archetype', 'dashboard');
    final expected =
        DecisionQuestionBank.expectedBlocksByArchetype[archetype] ?? const {};

    final records = <BlockDecisionRecord>[];
    final activeBlocks = <DashboardBlock>[];

    for (final block in _canonicalOrder) {
      final gateId = _gateQuestionId(block);
      final prob = _boolProb(batch, gateId);
      final threshold = block == DashboardBlock.riskBanner
          ? 0.75
          : (expected.contains(block) ? 0.50 : 0.55);
      final salience = block == DashboardBlock.notesDigest
          ? 0.0
          : _score(batch, _salienceQuestionId(block));
      final backed = _isDataBacked(block, summary);

      String? exclusionReason;
      var included = true;
      if (!backed) {
        included = false;
        exclusionReason = 'No backing data in notebook';
      } else if (prob < threshold) {
        included = false;
        exclusionReason =
            'Gate p=${prob.toStringAsFixed(2)} < ${threshold.toStringAsFixed(2)}';
      }

      if (included) activeBlocks.add(block);
      records.add(
        BlockDecisionRecord(
          block: block,
          gateProbability: prob,
          threshold: threshold,
          salienceScore: salience,
          included: included,
          exclusionReason: exclusionReason,
        ),
      );
    }

    // Never render a blank Smart View for a non-empty notebook: if every gate
    // was filtered out, promote the highest-probability data-backed blocks
    // (or fall back to NotesDigest).
    if (activeBlocks.isEmpty && summary.noteCount > 0) {
      final backedCandidates =
          records
              .where(
                (r) =>
                    r.block != DashboardBlock.notesDigest &&
                    _isDataBacked(r.block, summary),
              )
              .toList()
            ..sort((a, b) => b.gateProbability.compareTo(a.gateProbability));
      final promoted = backedCandidates.where((r) => r.gateProbability >= 0.35);
      final chosen = promoted.isNotEmpty
          ? promoted.map((r) => r.block).toSet()
          : (backedCandidates.isNotEmpty
                ? {backedCandidates.first.block}
                : {DashboardBlock.notesDigest});
      for (var i = 0; i < records.length; i++) {
        final r = records[i];
        if (chosen.contains(r.block)) {
          activeBlocks.add(r.block);
          records[i] = BlockDecisionRecord(
            block: r.block,
            gateProbability: r.gateProbability,
            threshold: r.threshold,
            salienceScore: r.salienceScore,
            included: true,
            exclusionReason: 'Promoted: prevented empty dashboard',
          );
        }
      }
    }

    // Sort active blocks: NotesDigest always trails last; primary blocks sort by
    // descending salience with canonical order tie-break.
    final scoreByBlock = {for (final r in records) r.block: r.salienceScore};
    activeBlocks.sort((a, b) {
      if (a == DashboardBlock.notesDigest) return 1;
      if (b == DashboardBlock.notesDigest) return -1;
      final scoreCmp = (scoreByBlock[b] ?? 0).compareTo(scoreByBlock[a] ?? 0);
      if (scoreCmp != 0) return scoreCmp;
      return _canonicalOrder.indexOf(a).compareTo(_canonicalOrder.indexOf(b));
    });

    final listDensity = _choice(batch, 'list_density', 'cards');
    final budgetMode = _choice(batch, 'budget_mode', 'progress');
    final timelineMode = _choice(batch, 'timeline_mode', 'chronological');
    final checklistGrouping = _choice(batch, 'checklist_grouping', 'flat');
    final primaryAction = _choice(batch, 'primary_action', 'open_capture');
    final bannerTone = _choice(batch, 'banner_tone', 'warning');
    final showPhotoEvidence =
        _choice(batch, 'photo_evidence_strip', 'hide') == 'show' &&
        summary.photoPaths.isNotEmpty;

    final plan = LayoutPlan(
      notebookId: summary.notebookId,
      factHash: summary.factHash,
      archetype: archetype,
      orderedBlocks: activeBlocks,
      listDensity: listDensity,
      budgetMode: budgetMode,
      timelineMode: timelineMode,
      checklistGrouping: checklistGrouping,
      primaryAction: primaryAction,
      bannerTone: bannerTone,
      showPhotoEvidence: showPhotoEvidence,
      trace: DecisionTrace(
        backendName: backend.backendName,
        modelId: batch.modelId,
        latencyMs: batch.latencyMs,
        cacheHit: false,
        archetype: archetype,
        blockRecords: records,
        anatomyChoices: {
          'list_density': listDensity,
          'budget_mode': budgetMode,
          'timeline_mode': timelineMode,
          'checklist_grouping': checklistGrouping,
          'primary_action': primaryAction,
          'banner_tone': bannerTone,
          'photo_evidence_strip': showPhotoEvidence ? 'show' : 'hide',
        },
      ),
    );
    _planCache[cacheKey] = plan;
    return plan;
  }

  static bool _isDataBacked(DashboardBlock block, NotebookSummary summary) {
    return switch (block) {
      DashboardBlock.riskBanner => summary.risks.isNotEmpty,
      DashboardBlock.budgetBar =>
        summary.budgetCap != null || summary.expenses.isNotEmpty,
      DashboardBlock.timeline => summary.events.isNotEmpty,
      DashboardBlock.comparisonTable => summary.options.isNotEmpty,
      DashboardBlock.assignmentGrid => summary.assignments.isNotEmpty,
      DashboardBlock.checklist => summary.tasks.isNotEmpty,
      DashboardBlock.notesDigest => summary.recentSnippets.isNotEmpty,
    };
  }

  static String _gateQuestionId(DashboardBlock block) => switch (block) {
    DashboardBlock.riskBanner => 'show_risk_banner',
    DashboardBlock.budgetBar => 'show_budget_bar',
    DashboardBlock.timeline => 'show_timeline',
    DashboardBlock.comparisonTable => 'show_comparison_table',
    DashboardBlock.assignmentGrid => 'show_assignment_grid',
    DashboardBlock.checklist => 'show_checklist',
    DashboardBlock.notesDigest => 'show_notes_digest',
  };

  static String _salienceQuestionId(DashboardBlock block) => switch (block) {
    DashboardBlock.riskBanner => 'salience_risk_banner',
    DashboardBlock.budgetBar => 'salience_budget_bar',
    DashboardBlock.timeline => 'salience_timeline',
    DashboardBlock.comparisonTable => 'salience_comparison_table',
    DashboardBlock.assignmentGrid => 'salience_assignment_grid',
    DashboardBlock.checklist => 'salience_checklist',
    DashboardBlock.notesDigest => 'salience_checklist',
  };

  static String _choice(DecisionBatchResult batch, String id, String fallback) {
    final answer = batch.answers[id];
    return answer is ChoiceAnswer ? answer.selectedLabel : fallback;
  }

  static double _boolProb(DecisionBatchResult batch, String id) {
    final answer = batch.answers[id];
    return answer is BooleanAnswer ? answer.probabilityTrue : 0.0;
  }

  static double _score(DecisionBatchResult batch, String id) {
    final answer = batch.answers[id];
    return answer is ScoreAnswer ? answer.score : 0.0;
  }
}
