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

import 'package:a2ui_core/a2ui_core.dart';
import 'package:a2ui_flutter/a2ui_flutter.dart';
import 'package:material_ui/material_ui.dart';

import '../catalog/jotboard_catalog.dart';
import '../compiler/a2ui_surface_compiler.dart';
import '../compiler/surface_action_handler.dart';
import '../contracts/decision_backend.dart';
import '../contracts/note_extractor.dart';
import '../data/local_notebook_repository.dart';
import '../data/notebook_fact_reducer.dart';
import '../models/decision_models.dart';
import '../models/notebook_models.dart';
import 'capture_sheet.dart';
import 'smart_dashboard_view.dart';
import 'system1_inspector_drawer.dart';
import '../planner/decision_layout_planner.dart';

/// Main JotBoard screen with notebook switcher, Raw Notes vs Smart View toggle,
/// latency/offline status pill, capture FAB, and collapsible System 1 Inspector.
class NotebookShell extends StatefulWidget {
  const NotebookShell({
    super.key,
    required this.repository,
    required this.decisionBackend,
    required this.noteExtractor,
    required this.speechService,
    this.deviceSignalsProvider,
  });

  final LocalNotebookRepository repository;
  final DecisionBackend decisionBackend;
  final NoteExtractor noteExtractor;
  final SpeechCaptureService speechService;
  final Future<DeviceSignals> Function()? deviceSignalsProvider;

  @override
  State<NotebookShell> createState() => _NotebookShellState();
}

class _NotebookShellState extends State<NotebookShell> {
  final NotebookFactReducer _reducer = const NotebookFactReducer();
  final A2uiSurfaceCompiler _compiler = const A2uiSurfaceCompiler();

  late DecisionLayoutPlanner _planner;
  late final MessageProcessor<ComponentImplementation> _processor;
  late SurfaceActionHandler _actionHandler;

  List<Notebook> _notebooks = const [];
  String? _activeNotebookId;
  bool _showSmartView = true;
  bool _isLoading = true;
  DecisionBackendException? _error;
  LayoutPlan? _activePlan;
  int _componentCount = 0;
  int _recomposeSeq = 0;
  DeviceSignals _deviceSignals = DeviceSignals.offlineLocal;
  DataSubscription<Map<String, Object?>>? _tasksSubscription;
  SurfaceModel<ComponentImplementation>? _observedSurface;

  Notebook? get _activeNotebook {
    if (_activeNotebookId == null) return null;
    for (final n in _notebooks) {
      if (n.id == _activeNotebookId) return n;
    }
    return null;
  }

  @override
  void initState() {
    super.initState();
    _planner = DecisionLayoutPlanner(backend: widget.decisionBackend);
    _actionHandler = SurfaceActionHandler(
      repository: widget.repository,
      onNotebookMutated: _handleNotebookMutated,
      onOpenCapture: _openCaptureSheet,
    );
    _processor = MessageProcessor<ComponentImplementation>(
      catalogs: [buildJotBoardCatalog()],
      validationConfig: const ValidationConfig(allowOrphanComponents: true),
      onAction: _handleSurfaceAction,
    );
    _bootstrap();
  }

  @override
  void didUpdateWidget(NotebookShell oldWidget) {
    super.didUpdateWidget(oldWidget);
    var shouldRecompose = false;
    if (widget.decisionBackend != oldWidget.decisionBackend) {
      _planner = DecisionLayoutPlanner(backend: widget.decisionBackend);
      shouldRecompose = true;
    }
    if (widget.repository != oldWidget.repository) {
      _actionHandler = SurfaceActionHandler(
        repository: widget.repository,
        onNotebookMutated: _handleNotebookMutated,
        onOpenCapture: _openCaptureSheet,
      );
    }
    if (shouldRecompose) {
      _recompose(replaceSurface: false);
    }
  }

  @override
  void dispose() {
    _tasksSubscription?.unsubscribe();
    _tasksSubscription = null;
    _observedSurface = null;
    super.dispose();
  }

  void _syncTaskDataSubscription(
    SurfaceModel<ComponentImplementation>? surface,
  ) {
    if (identical(surface, _observedSurface)) return;
    _tasksSubscription?.unsubscribe();
    _tasksSubscription = null;
    _observedSurface = surface;
    if (surface == null) return;
    _tasksSubscription = surface.dataModel.subscribe<Map<String, Object?>>(
      '/tasks',
      (tasksMap) {
        final notebook = _activeNotebook;
        if (notebook == null || tasksMap == null) return;
        for (final task in _reducer.reduce(notebook).tasks) {
          final next = tasksMap[task.id];
          if (next is bool && next != task.done) {
            widget.repository.updateTaskStatus(notebook.id, task.id, next).then(
              (updated) {
                if (!mounted) return;
                setState(() {
                  _notebooks = _notebooks
                      .map((n) => n.id == updated.id ? updated : n)
                      .toList();
                });
              },
            );
          }
        }
      },
    );
  }

  Future<void> _bootstrap() async {
    final signals =
        await (widget.deviceSignalsProvider?.call() ??
            Future.value(DeviceSignals.offlineLocal));
    final notebooks = await widget.repository.loadNotebooks();
    if (!mounted) return;
    setState(() {
      _deviceSignals = signals;
      _notebooks = notebooks;
      _activeNotebookId = notebooks.isNotEmpty ? notebooks.first.id : null;
    });
    await _recompose(replaceSurface: true);
  }

  void _handleSurfaceAction(A2uiRendererAction action) {
    final notebookId = _activeNotebookId;
    if (notebookId == null) return;
    _actionHandler.handleAction(
      notebookId: notebookId,
      actionName: action.name,
      context: action.context,
    );
  }

  void _handleNotebookMutated(Notebook updated) {
    setState(() {
      _notebooks = _notebooks
          .map((n) => n.id == updated.id ? updated : n)
          .toList();
    });
    if (updated.id == _activeNotebookId) {
      _recompose(replaceSurface: false);
    }
  }

  Future<void> _selectNotebook(String notebookId) async {
    if (_activeNotebookId == notebookId) return;
    setState(() {
      _activeNotebookId = notebookId;
      _error = null;
    });
    await _recompose(replaceSurface: true);
  }

  Future<void> _recompose({
    required bool replaceSurface,
    bool forceRefresh = false,
  }) async {
    final seq = ++_recomposeSeq;
    final notebook = _activeNotebook;
    if (notebook == null || notebook.notes.isEmpty) {
      if (_processor.model.getSurface(A2uiSurfaceCompiler.surfaceId) != null) {
        _processor.processMessages([
          {
            'version': '1.0',
            'deleteSurface': {'surfaceId': A2uiSurfaceCompiler.surfaceId},
          },
        ]);
        _syncTaskDataSubscription(null);
      }
      setState(() {
        _isLoading = false;
        _error = null;
        _activePlan = null;
        _componentCount = 0;
      });
      return;
    }

    setState(() {
      _isLoading = true;
      _error = null;
    });

    try {
      final summary = _reducer.reduce(notebook);
      final plan = await _planner.plan(summary, forceRefresh: forceRefresh);
      if (!mounted ||
          seq != _recomposeSeq ||
          _activeNotebookId != notebook.id) {
        return;
      }
      final hasSurface =
          _processor.model.getSurface(A2uiSurfaceCompiler.surfaceId) != null;
      final envelopes = !hasSurface
          ? _compiler.compileInitial(plan, summary)
          : _compiler.compileReplace(plan, summary);

      _processor.processMessages(envelopes);
      final surface = _processor.model.getSurface(
        A2uiSurfaceCompiler.surfaceId,
      );
      _syncTaskDataSubscription(surface);
      final gateSummary = plan.trace.blockRecords
          .map(
            (r) =>
                '${r.block.name}:${r.gateProbability.toStringAsFixed(2)}'
                '/${r.threshold.toStringAsFixed(2)}'
                '${r.included ? "*" : ""}',
          )
          .join(' ');
      debugPrint(
        '[JotBoard] recompose(${notebook.id}): archetype=${plan.archetype} '
        'blocks=${plan.orderedBlocks.map((b) => b.name).toList()} '
        'gates=[$gateSummary] '
        'latencyMs=${plan.trace.latencyMs} cacheHit=${plan.trace.cacheHit} '
        'backend=${plan.trace.backendName}',
      );
      if (!mounted) return;
      setState(() {
        _activePlan = plan;
        _componentCount = surface?.componentsModel.entries.length ?? 0;
        _isLoading = false;
      });
    } on DecisionBackendException catch (e) {
      debugPrint('[JotBoard] recompose ERROR (${notebook.id}): $e');
      if (!mounted ||
          seq != _recomposeSeq ||
          _activeNotebookId != notebook.id) {
        return;
      }
      setState(() {
        _error = e;
        _isLoading = false;
      });
    } on Object catch (e) {
      debugPrint('[JotBoard] recompose UNEXPECTED (${notebook.id}): $e');
      if (!mounted ||
          seq != _recomposeSeq ||
          _activeNotebookId != notebook.id) {
        return;
      }
      setState(() {
        _error = DecisionBackendException(
          'Unexpected composition error: $e',
          code: 'unexpected',
        );
        _isLoading = false;
      });
    }
  }

  Future<void> _openCaptureSheet(NoteKind preferredKind) async {
    final notebook = _activeNotebook;
    if (notebook == null) return;
    final captured = await showModalBottomSheet<CapturedNoteInput>(
      context: context,
      isScrollControlled: true,
      builder: (_) => CaptureSheet(
        initialKind: preferredKind,
        speechService: widget.speechService,
      ),
    );
    if (captured == null || !mounted) return;

    final noteId = 'note_${DateTime.now().microsecondsSinceEpoch}';
    final pendingNote = NoteEntry(
      id: noteId,
      kind: captured.kind,
      rawText: captured.rawText,
      imagePath: captured.imagePath,
      createdAt: DateTime.now().toUtc(),
      extractionStatus: ExtractionStatus.extracting,
    );
    var updatedNotebook = await widget.repository.appendNote(
      notebook.id,
      pendingNote,
    );
    if (!mounted) return;
    setState(() {
      _notebooks = _notebooks
          .map((n) => n.id == updatedNotebook.id ? updatedNotebook : n)
          .toList();
    });

    try {
      final facts =
          captured.kind == NoteKind.image && captured.imagePath != null
          ? await widget.noteExtractor.extractImage(captured.imagePath!)
          : await widget.noteExtractor.extractText(captured.rawText);
      final generatedTitle = facts.title?.trim();
      final indexedNote = pendingNote.copyWith(
        rawText:
            captured.kind == NoteKind.image &&
                generatedTitle != null &&
                generatedTitle.isNotEmpty
            ? generatedTitle
            : null,
        extractionStatus: ExtractionStatus.indexed,
        facts: facts,
      );
      updatedNotebook = await widget.repository.updateNote(
        notebook.id,
        indexedNote,
      );
    } on Object catch (e) {
      debugPrint('[JotBoard] extraction ERROR (${notebook.id}): $e');
      final failedNote = pendingNote.copyWith(
        extractionStatus: ExtractionStatus.failed,
      );
      updatedNotebook = await widget.repository.updateNote(
        notebook.id,
        failedNote,
      );
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text('Extraction failed: $e')));
      }
    }

    if (!mounted) return;
    setState(() {
      _notebooks = _notebooks
          .map((n) => n.id == updatedNotebook.id ? updatedNotebook : n)
          .toList();
    });
    if (updatedNotebook.id == _activeNotebookId) {
      await _recompose(replaceSurface: false);
    }
  }

  void _openInspector() {
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (_) => System1InspectorDrawer(
        trace: _activePlan?.trace,
        deviceSignals: _deviceSignals,
        componentCount: _componentCount,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final notebook = _activeNotebook;
    final surface = _processor.model.getSurface(A2uiSurfaceCompiler.surfaceId);
    final latencyLabel = _activePlan != null
        ? 'S1 · ${_activePlan!.trace.latencyMs} ms'
        : 'System 1';

    return Scaffold(
      appBar: AppBar(
        title: const Text('JotBoard'),
        actions: [
          Padding(
            padding: const EdgeInsets.only(right: 8),
            child: ActionChip(
              avatar: Icon(
                _deviceSignals.airplaneMode
                    ? Icons.airplanemode_active
                    : Icons.psychology_alt_outlined,
                size: 16,
              ),
              label: Text(latencyLabel),
              onPressed: _openInspector,
            ),
          ),
        ],
      ),
      body: Column(
        children: [
          if (_notebooks.isNotEmpty)
            SizedBox(
              height: 52,
              child: ListView.separated(
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.symmetric(
                  horizontal: 16,
                  vertical: 6,
                ),
                itemCount: _notebooks.length,
                separatorBuilder: (_, _) => const SizedBox(width: 8),
                itemBuilder: (context, index) {
                  final nb = _notebooks[index];
                  return ChoiceChip(
                    label: Text(nb.title),
                    selected: nb.id == _activeNotebookId,
                    onSelected: (_) => _selectNotebook(nb.id),
                  );
                },
              ),
            ),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
            child: Row(
              children: [
                SegmentedButton<bool>(
                  segments: const [
                    ButtonSegment(
                      value: true,
                      icon: Icon(Icons.auto_awesome, size: 16),
                      label: Text('Smart View'),
                    ),
                    ButtonSegment(
                      value: false,
                      icon: Icon(Icons.notes, size: 16),
                      label: Text('Notes'),
                    ),
                  ],
                  selected: {_showSmartView},
                  onSelectionChanged: (sel) =>
                      setState(() => _showSmartView = sel.first),
                ),
                const Spacer(),
                if (_activePlan != null)
                  Text(
                    _activePlan!.archetype.toUpperCase(),
                    style: Theme.of(context).textTheme.labelSmall,
                  ),
                IconButton(
                  icon: const Icon(Icons.refresh, size: 18),
                  tooltip: 'Regenerate UI',
                  visualDensity: VisualDensity.compact,
                  onPressed: _isLoading
                      ? null
                      : () => _recompose(
                          replaceSurface: false,
                          forceRefresh: true,
                        ),
                ),
              ],
            ),
          ),
          Expanded(
            child: notebook == null
                ? const Center(child: CircularProgressIndicator())
                : _showSmartView
                ? SmartDashboardView(
                    notebook: notebook,
                    isLoading: _isLoading,
                    surface: surface,
                    error: _error,
                    onRetry: () =>
                        _recompose(replaceSurface: false, forceRefresh: true),
                    onOpenCapture: _openCaptureSheet,
                  )
                : _buildRawNotesList(notebook),
          ),
        ],
      ),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => _openCaptureSheet(NoteKind.text),
        icon: const Icon(Icons.add),
        label: const Text('Capture'),
      ),
    );
  }

  Widget _buildRawNotesList(Notebook notebook) {
    return ListView.builder(
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 96),
      itemCount: notebook.notes.length,
      itemBuilder: (context, index) {
        final note = notebook.notes[index];
        final icon = switch (note.kind) {
          NoteKind.text => Icons.notes,
          NoteKind.voice => Icons.mic_none,
          NoteKind.image => Icons.photo_outlined,
        };
        return Card(
          margin: const EdgeInsets.only(bottom: 8),
          child: ListTile(
            leading: Icon(icon),
            title: Text(note.rawText),
            subtitle: Text('${note.kind.name} · ${note.extractionStatus.name}'),
            trailing: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (note.extractionStatus == ExtractionStatus.failed)
                  ActionChip(
                    label: const Text('Retry'),
                    onPressed: () => _retryExtraction(notebook.id, note),
                  )
                else
                  IconButton(
                    icon: const Icon(Icons.refresh, size: 20),
                    tooltip: 'Re-extract note',
                    onPressed: () => _retryExtraction(notebook.id, note),
                  ),
                IconButton(
                  icon: const Icon(Icons.delete_outline, size: 20),
                  tooltip: 'Delete note',
                  onPressed: () => _deleteNote(notebook.id, note),
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  Future<void> _deleteNote(String notebookId, NoteEntry note) async {
    final updatedNotebook = await widget.repository.deleteNote(
      notebookId,
      note.id,
    );
    if (!mounted) return;
    setState(() {
      _notebooks = _notebooks
          .map((n) => n.id == updatedNotebook.id ? updatedNotebook : n)
          .toList();
    });
    debugPrint('[JotBoard] deleted note ${note.id} from $notebookId');
    if (updatedNotebook.id == _activeNotebookId) {
      await _recompose(replaceSurface: false);
    }
  }

  Future<void> _retryExtraction(String notebookId, NoteEntry note) async {
    final pending = note.copyWith(
      extractionStatus: ExtractionStatus.extracting,
    );
    var updatedNotebook = await widget.repository.updateNote(
      notebookId,
      pending,
    );
    if (!mounted) return;
    setState(() {
      _notebooks = _notebooks
          .map((n) => n.id == updatedNotebook.id ? updatedNotebook : n)
          .toList();
    });

    try {
      final facts = note.kind == NoteKind.image && note.imagePath != null
          ? await widget.noteExtractor.extractImage(note.imagePath!)
          : await widget.noteExtractor.extractText(note.rawText);
      final generatedTitle = facts.title?.trim();
      updatedNotebook = await widget.repository.updateNote(
        notebookId,
        pending.copyWith(
          rawText:
              note.kind == NoteKind.image &&
                  generatedTitle != null &&
                  generatedTitle.isNotEmpty
              ? generatedTitle
              : null,
          extractionStatus: ExtractionStatus.indexed,
          facts: facts,
        ),
      );
    } on Object catch (e) {
      debugPrint('[JotBoard] extraction retry ERROR ($notebookId): $e');
      updatedNotebook = await widget.repository.updateNote(
        notebookId,
        pending.copyWith(extractionStatus: ExtractionStatus.failed),
      );
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text('Extraction retry failed: $e')));
      }
    }
    if (!mounted) return;
    setState(() {
      _notebooks = _notebooks
          .map((n) => n.id == updatedNotebook.id ? updatedNotebook : n)
          .toList();
    });
    if (updatedNotebook.id == _activeNotebookId) {
      await _recompose(replaceSurface: false);
    }
  }
}
