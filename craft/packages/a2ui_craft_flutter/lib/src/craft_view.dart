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

import 'dart:math' as math;

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:a2ui_craft/names.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter/widgets.dart';

import 'primitive_widgets.dart';
import 'space_builder.dart';

/// A node of an expansion that the adapter cannot render: a primitive with
/// no [PrimitiveWidget] in the libraries given to [CraftView].
class MissingPrimitiveWidget {
  /// Reports [node].
  const MissingPrimitiveWidget(this.node);

  /// The primitive's node.
  final WidgetNode node;

  @override
  String toString() =>
      'MissingPrimitiveWidget(${widgetNameString(node.name)} at '
      '${node.path.join('.')})';
}

/// A problem that a primitive found in its arguments (see
/// [PrimitiveArguments.reportError]), such as a list whose item ids repeat.
class PrimitiveArgumentError {
  /// Reports [message] about [node].
  const PrimitiveArgumentError(this.node, this.message);

  /// The primitive's node.
  final WidgetNode node;

  /// What is wrong, for authors.
  final String message;

  @override
  String toString() =>
      'PrimitiveArgumentError(${widgetNameString(node.name)} at '
      '${node.path.isEmpty ? 'the root' : node.path.join('.')}: $message)';
}

/// Where a [CraftView] takes the media context of its runtime from.
enum MediaSource {
  /// The space the view is given: the maximum width and height of its
  /// layout constraints, an unbounded one replaced by that of the size of
  /// the nearest [MediaQuery]. Before its first layout the view takes the
  /// [MediaQuery] size, and it answers intrinsic size queries (as in
  /// [IntrinsicWidth]) with the expansion it last rendered, so at first with
  /// the one for the [MediaQuery] size.
  layout,

  /// The size of the nearest [MediaQuery]: the window in an app.
  window,

  /// The host: the view leaves the runtime's media context alone.
  host,
}

/// Renders the expansion of [runtime] with the widgets of [libraries], and
/// expands it again whenever the runtime notifies a change. When the
/// runtime's registry notifies a change, the view calls
/// [CraftRuntime.refresh], so that templates on screen follow new
/// registrations.
///
/// Unless [media] is [MediaSource.host], the view sets the runtime's media
/// context before it renders (see [MediaContext.fromSize]): a size from
/// [media], the platform from [defaultTargetPlatform] (`web` on the web),
/// and the reduced-motion preference from [MediaQueryData.disableAnimations].
/// It renders the expansion for that media context, so a change of size
/// class shows up in the same frame, and notifies the runtime's other
/// listeners after that frame, so that they may rebuild.
///
/// A node that an expansion reuses from the previous one (see
/// [CraftRuntime.expand]) renders as the same widget, so Flutter does not
/// build its subtree again: a change rebuilds the primitives of the template
/// instances that it changed. Host widget and error nodes build again
/// whenever the view is updated, since [hostWidgetBuilder] and
/// [errorBuilder] may show something else.
///
/// The expansions of one frame (the root's and the builder outputs') share
/// one budget of the runtime's `maxSteps` steps, `maxNodes` nodes and
/// `maxTextUnits` code units of text, and the root's expansion and the
/// outputs the view shows hold at most `maxNodes` nodes and `maxTextUnits`
/// code units of text together (see the `craft_limits` blueprint,
/// requirements 8 and 11). Each output is expanded with what is left of
/// both ([ExpansionBudget]); one that this stops shows what it showed before
/// (nothing at first) and is expanded again in a later frame, or once the
/// other outputs shown hold less.
///
/// Firing a handler goes to the runtime; the events it gives go to
/// [onEvent]. Every error of an expansion, of a builder's output or of a
/// firing (an [ExpansionError], a [FireError], a [MissingPrimitiveWidget] or
/// a [PrimitiveArgumentError]) goes to [onError] after the frame that renders
/// it, unless the view is gone by then. An error found while rendering (in a
/// builder's output, a primitive without a widget, or a problem a primitive
/// reports with [PrimitiveArguments.reportError]) is reported once per
/// expansion of the root that gives a new node with it, however often it is
/// rebuilt; a reused node is not built again, so it is not reported again,
/// but an error of a node that a later expansion in the same frame reuses is
/// still reported.
class CraftView extends StatefulWidget {
  /// Creates a view of [runtime].
  const CraftView({
    super.key,
    required this.runtime,
    required this.libraries,
    this.onEvent,
    this.onError,
    this.errorBuilder,
    this.hostWidgetBuilder,
    this.media = MediaSource.layout,
  });

  /// The runtime whose expansion is rendered.
  final CraftRuntime runtime;

  /// The Flutter widgets of the primitives, by library name.
  final Map<LibraryName, PrimitiveWidgetLibrary> libraries;

  /// Receives the events that firing gives.
  final ValueChanged<HostEvent>? onEvent;

  /// Receives the errors.
  final ValueChanged<Object>? onError;

  /// Builds the placeholder of an error node; by default a small
  /// [ErrorWidget].
  final Widget Function(BuildContext context, ErrorNode node)? errorBuilder;

  /// Builds the widget a host widget node stands for (see `HostWidget`);
  /// without it, a host widget node renders nothing.
  final Widget Function(BuildContext context, HostWidgetNode node)?
  hostWidgetBuilder;

  /// Where the runtime's media context comes from. A runtime should be
  /// shown by at most one view that sets it.
  final MediaSource media;

  @override
  State<CraftView> createState() => _CraftViewState();
}

class _CraftViewState extends State<CraftView> {
  /// The expansion rendered; null when the runtime changed since.
  Expansion? _expansion;

  /// The errors to report after the frame.
  final List<_PendingError> _pendingErrors = <_PendingError>[];

  /// The last expansion of the root; errors of earlier ones that are still
  /// pending were superseded in the same frame and are not reported.
  Expansion? _latest;
  bool _expansionScheduled = false;

  /// Whether the view is notifying of its own media change, so that it
  /// does not take the notification for a change from elsewhere.
  bool _notifyingMedia = false;

  /// Whether a notification of a media change is scheduled.
  bool _mediaNotificationScheduled = false;

  /// The errors of rendering ([ExpansionError]s of builder outputs and
  /// [MissingPrimitiveWidget]s) already reported for [_expansion], by kind
  /// and path, so that rebuilds do not report them again.
  final Set<_ErrorKey> _reported = <_ErrorKey>{};

  /// The widget of each node rendered, so that a node that the next
  /// expansion reuses gives the same widget, which Flutter does not build
  /// again.
  Expando<Widget> _widgets = Expando<Widget>();

  /// Counts the updates of the widget, so that host widget and error nodes,
  /// whose builders it holds, build again even inside reused subtrees.
  int _generation = 0;

  @override
  void initState() {
    super.initState();
    _listen(widget.runtime);
  }

  @override
  void didUpdateWidget(CraftView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.runtime, widget.runtime)) {
      _stopListening(oldWidget.runtime);
      _listen(widget.runtime);
      _expansion = null;
    }
    _generation += 1;
    if (!identical(oldWidget.runtime, widget.runtime) ||
        !_sameLibraries(oldWidget.libraries, widget.libraries)) {
      _widgets = Expando<Widget>();
    }
  }

  static bool _sameLibraries(
    Map<LibraryName, PrimitiveWidgetLibrary> a,
    Map<LibraryName, PrimitiveWidgetLibrary> b,
  ) =>
      a.length == b.length &&
      a.entries.every(
        (MapEntry<LibraryName, PrimitiveWidgetLibrary> e) =>
            identical(b[e.key], e.value),
      );

  @override
  void dispose() {
    _stopListening(widget.runtime);
    super.dispose();
  }

  void _listen(CraftRuntime runtime) {
    runtime.addListener(_changed);
    runtime.registry.addListener(_registryChanged);
  }

  void _stopListening(CraftRuntime runtime) {
    runtime.removeListener(_changed);
    runtime.registry.removeListener(_registryChanged);
  }

  /// Tells the runtime, which drops stale state at once and notifies.
  void _registryChanged() => widget.runtime.refresh();

  Expansion _expand() {
    final Expansion expansion = _latest = widget.runtime.expand();
    _spend(expansion);
    final ({int nodes, int text}) shown = _shownOf(expansion);
    final bool shrank = shown.nodes < _rootNodes || shown.text < _rootText;
    _rootNodes = shown.nodes;
    _rootText = shown.text;
    if (shrank) _wakeWaiting();
    _reported.clear();
    _report(expansion.errors, of: expansion);
    return expansion;
  }

  void _invalidate() => _expansion = null;

  /// Expands again; while a frame is being built (a host changed the
  /// runtime from a build method), once after that frame however many
  /// changes come, so that no rebuild is requested during a build.
  void _changed() {
    if (_notifyingMedia) return;
    if (SchedulerBinding.instance.schedulerPhase !=
        SchedulerPhase.persistentCallbacks) {
      setState(_invalidate);
      return;
    }
    if (_expansionScheduled) return;
    _expansionScheduled = true;
    SchedulerBinding.instance.addPostFrameCallback((Duration _) {
      _expansionScheduled = false;
      if (mounted) setState(_invalidate);
    });
  }

  /// Sets the runtime's media context for a space of [size].
  void _setMedia(BuildContext context, Size size) {
    final MediaContext media = MediaContext.fromSize(
      size.width,
      size.height,
      platform: kIsWeb ? HostPlatform.web : _platforms[defaultTargetPlatform],
      reducedMotion: MediaQuery.maybeDisableAnimationsOf(context) ?? false,
    );
    final CraftRuntime runtime = widget.runtime;
    if (!runtime.setMedia(media, notify: false)) return;
    _expansion = null;
    if (_mediaNotificationScheduled) return;
    _mediaNotificationScheduled = true;
    SchedulerBinding.instance.addPostFrameCallback((Duration _) {
      _mediaNotificationScheduled = false;
      _notifyingMedia = true;
      try {
        runtime.refresh();
      } finally {
        _notifyingMedia = false;
      }
    });
  }

  static const Map<TargetPlatform, HostPlatform> _platforms =
      <TargetPlatform, HostPlatform>{
        TargetPlatform.android: HostPlatform.android,
        TargetPlatform.fuchsia: HostPlatform.fuchsia,
        TargetPlatform.iOS: HostPlatform.ios,
        TargetPlatform.linux: HostPlatform.linux,
        TargetPlatform.macOS: HostPlatform.macos,
        TargetPlatform.windows: HostPlatform.windows,
      };

  /// Reports [error], found while building [node], unless it was already
  /// reported for this expansion.
  void _reportOnce(_ErrorKey key, Object error, {WidgetNode? node}) {
    if (_reported.add(key)) _report(<Object>[error], of: _latest, node: node);
  }

  void _report(
    Iterable<Object> errors, {
    required Expansion? of,
    WidgetNode? node,
  }) {
    if (errors.isEmpty || widget.onError == null) return;
    final bool schedule = _pendingErrors.isEmpty;
    _pendingErrors.addAll(<_PendingError>[
      for (final Object error in errors) _PendingError(error, of, node),
    ]);
    if (!schedule) return;
    SchedulerBinding.instance.addPostFrameCallback((Duration _) {
      final List<Object> errors = <Object>[
        for (final _PendingError pending in _pendingErrors)
          if (pending.of == null || identical(pending.of, _latest))
            pending.error,
      ];
      _pendingErrors.clear();
      final ValueChanged<Object>? onError = widget.onError;
      if (mounted && onError != null) errors.forEach(onError);
    });
    SchedulerBinding.instance.ensureVisualUpdate();
  }

  void _fire(Object handler, Map<String, Object?> arguments) {
    final FireResult result = widget.runtime.fire(handler, arguments);
    if (widget.onEvent case final ValueChanged<HostEvent> onEvent) {
      result.events.forEach(onEvent);
    }
    _report(result.errors, of: null);
  }

  /// The steps, nodes and text of the expansions of this frame, the root's
  /// and the builder outputs', which share one budget (`craft_limits`,
  /// requirement 8).
  int _frameSteps = 0;
  int _frameNodes = 0;
  int _frameText = 0;
  bool _frameBudgetResetScheduled = false;

  /// The nodes and text of the root's expansion and of each builder output
  /// shown, which together stay within `maxNodes` and `maxTextUnits`.
  int _rootNodes = 0;
  int _rootText = 0;
  final Map<_BuilderOutputState, ({int nodes, int text})> _shown =
      <_BuilderOutputState, ({int nodes, int text})>{};
  int _shownNodes = 0;
  int _shownText = 0;

  /// The outputs waiting for the outputs shown to hold less.
  final Set<_BuilderOutputState> _waiting = <_BuilderOutputState>{};
  bool _wakeScheduled = false;

  /// The nodes and text that [expansion] shows: an error node shows nothing
  /// of what was counted before it stopped.
  static ({int nodes, int text}) _shownOf(Expansion expansion) =>
      expansion.root is ErrorNode
      ? (nodes: 1, text: 0)
      : (nodes: expansion.nodes, text: expansion.text);

  /// Counts [expansion] in the frame's budget: its steps, and the nodes and
  /// text it shows, which are laid out in this frame.
  void _spend(Expansion expansion) {
    final ({int nodes, int text}) shown = _shownOf(expansion);
    _frameSteps += expansion.steps;
    _frameNodes += shown.nodes;
    _frameText += shown.text;
    if (_frameBudgetResetScheduled) return;
    _frameBudgetResetScheduled = true;
    SchedulerBinding.instance.addPostFrameCallback((Duration _) {
      _frameBudgetResetScheduled = false;
      _frameSteps = 0;
      _frameNodes = 0;
      _frameText = 0;
    });
  }

  /// Records what [output] shows: [counts], or nothing when null.
  void _setShown(_BuilderOutputState output, ({int nodes, int text})? counts) {
    final ({int nodes, int text})? before = counts == null
        ? _shown.remove(output)
        : _shown[output];
    if (counts != null) _shown[output] = counts;
    _shownNodes += (counts?.nodes ?? 0) - (before?.nodes ?? 0);
    _shownText += (counts?.text ?? 0) - (before?.text ?? 0);
    if (before != null &&
        (counts == null ||
            counts.nodes < before.nodes ||
            counts.text < before.text)) {
      _wakeWaiting();
    }
  }

  /// Expands, after this frame, the outputs waiting for room.
  void _wakeWaiting() {
    if (_waiting.isEmpty || _wakeScheduled) return;
    _wakeScheduled = true;
    SchedulerBinding.instance.addPostFrameCallback((Duration _) {
      _wakeScheduled = false;
      final List<_BuilderOutputState> waiting = _waiting.toList();
      _waiting.clear();
      for (final _BuilderOutputState output in waiting) {
        output._retry();
      }
    });
    SchedulerBinding.instance.ensureVisualUpdate();
  }

  Widget _buildOutput(BuilderNode builder, Object key, Object? argument) =>
      _BuilderOutput(
        view: this,
        runtime: widget.runtime,
        builder: builder,
        itemKey: key,
        argument: argument,
      );

  /// Expands the output that [output] shows with what is left of the
  /// frame's budget and of what is shown, and renders it; or gives null and
  /// has it expanded again after this frame, or once the outputs shown hold
  /// less, whichever budget fell short.
  Widget? _expandOutput(_BuilderOutputState output) {
    final CraftLimits limits = widget.runtime.limits;
    final ({int nodes, int text}) own = _shown[output] ?? (nodes: 0, text: 0);
    // What the output may hold once the root alone is counted.
    final int ownNodes = limits.maxNodes - _rootNodes;
    final int ownText = limits.maxTextUnits - _rootText;
    final int frameNodes = limits.maxNodes - _frameNodes;
    final int frameText = limits.maxTextUnits - _frameText;
    final int shownNodes = ownNodes - (_shownNodes - own.nodes);
    final int shownText = ownText - (_shownText - own.text);
    final ExpansionBudget budget = ExpansionBudget(
      steps: math.max(0, limits.maxSteps - _frameSteps),
      nodes: math.max(0, math.min(frameNodes, shownNodes)),
      text: math.max(0, math.min(frameText, shownText)),
    );
    if (budget.steps == 0) {
      // The frame's steps are spent: no output can expand in it.
      output._retryAfterFrame();
      return null;
    }
    final _BuilderOutput w = output.widget;
    final Expansion expansion = widget.runtime.expandBuilder(
      w.builder,
      w.itemKey,
      w.argument,
      budget: budget,
    );
    _spend(expansion);
    // A stop on less than the output's own budget is no error of its own.
    final (int given, int frame, int shown, int ownBudget)? short =
        switch (expansion.root) {
          ErrorNode(kind: ExpansionErrorKind.stepsExceeded) => (
            budget.steps,
            limits.maxSteps - _frameSteps + expansion.steps,
            limits.maxSteps,
            limits.maxSteps,
          ),
          ErrorNode(kind: ExpansionErrorKind.nodesExceeded) => (
            budget.nodes,
            frameNodes,
            shownNodes,
            ownNodes,
          ),
          ErrorNode(kind: ExpansionErrorKind.textExceeded) => (
            budget.text,
            frameText,
            shownText,
            ownText,
          ),
          _ => null,
        };
    if (short case (
      final int given,
      final int frame,
      final int shown,
      final int own,
    ) when given < own) {
      if (frame <= shown) {
        output._retryAfterFrame();
      } else {
        // What it showed is over what is shown now: it shows nothing.
        _waiting.add(output);
        output._shown = const SizedBox.shrink();
        _setShown(output, null);
      }
      return null;
    }
    _waiting.remove(output);
    _setShown(output, _shownOf(expansion));
    for (final ExpansionError error in expansion.errors) {
      _reportOnce(_ErrorKey(error.kind.name, error.path), error);
    }
    return _render(expansion.root);
  }

  Widget _render(Object node) {
    if (_widgets[node] case final Widget reused) {
      if (node is WidgetNode) _keepErrorsOf(node);
      return reused;
    }
    return _widgets[node] = switch (node) {
      WidgetNode() => _NodeWidget(node: node, view: this),
      HostWidgetNode() => _HostScoped(
        (BuildContext context) =>
            widget.hostWidgetBuilder?.call(context, node) ??
            const SizedBox.shrink(),
      ),
      ErrorNode() => _HostScoped(
        (BuildContext context) =>
            widget.errorBuilder?.call(context, node) ??
            _placeholder(node.message),
      ),
      _ => throw ArgumentError.value(
        node,
        'node',
        'Not a node of an expansion',
      ),
    };
  }

  /// Keeps the pending rendering errors of [node] and of its subtree, which
  /// the latest expansion reuses and Flutter does not build again, as errors
  /// of that expansion.
  void _keepErrorsOf(WidgetNode node) {
    for (final _PendingError pending in _pendingErrors) {
      final WidgetNode? at = pending.node;
      if (pending.of != null && at != null && _within(at.path, node.path)) {
        pending.of = _latest;
      }
    }
  }

  static bool _within(ExpansionPath path, ExpansionPath prefix) {
    if (path.length < prefix.length) return false;
    for (int i = 0; i < prefix.length; i += 1) {
      if (path[i] != prefix[i]) return false;
    }
    return true;
  }

  Widget _renderRoot() => _render((_expansion ??= _expand()).root);

  @override
  Widget build(BuildContext context) =>
      _Generation(generation: _generation, child: _build(context));

  Widget _build(BuildContext context) {
    switch (widget.media) {
      case MediaSource.host:
        return _renderRoot();
      case MediaSource.window:
        _setMedia(context, MediaQuery.sizeOf(context));
        return _renderRoot();
      case MediaSource.layout:
        final Size window = MediaQuery.sizeOf(context);
        return SpaceBuilder(
          window: window,
          builder: (BuildContext context, Size? space) {
            // Before the first layout, keep a media context set earlier (by
            // another view of the runtime), so that no state is dropped.
            if (space != null || widget.runtime.media == null) {
              _setMedia(context, space ?? window);
            }
            return _renderRoot();
          },
        );
    }
  }
}

/// The default placeholder: an [ErrorWidget] of a fixed small size, so that
/// it fits in any layout.
Widget _placeholder(String message) =>
    SizedBox.square(dimension: 24, child: ErrorWidget(message));

/// One primitive of the expansion.
class _NodeWidget extends StatelessWidget {
  const _NodeWidget({required this.node, required this.view});

  final WidgetNode node;
  final _CraftViewState view;

  @override
  Widget build(BuildContext context) {
    final PrimitiveWidget? primitive =
        view.widget.libraries[node.name.library]?.widgets[node.name.widget];
    if (primitive == null) {
      view._reportOnce(
        _ErrorKey('missing', node.path),
        MissingPrimitiveWidget(node),
        node: node,
      );
      return _placeholder(MissingPrimitiveWidget(node).toString());
    }
    return primitive.builder(
      context,
      PrimitiveArguments(
        node,
        render: view._render,
        fire: view._fire,
        build: view._buildOutput,
        limits: view.widget.runtime.limits,
        report: (String message) => view._reportOnce(
          _ErrorKey('argument', node.path, message),
          PrimitiveArgumentError(node, message),
          node: node,
        ),
      ),
    );
  }
}

/// The output of [builder] for [itemKey] and [argument], or, while the
/// budgets of the view leave no room for it, what this widget showed before
/// (nothing at first).
class _BuilderOutput extends StatefulWidget {
  const _BuilderOutput({
    required this.view,
    required this.runtime,
    required this.builder,
    required this.itemKey,
    required this.argument,
  });

  final _CraftViewState view;

  /// The runtime of the output; what it showed is not kept for another.
  final CraftRuntime runtime;
  final BuilderNode builder;
  final Object itemKey;
  final Object? argument;

  @override
  State<_BuilderOutput> createState() => _BuilderOutputState();
}

class _BuilderOutputState extends State<_BuilderOutput> {
  Widget _shown = const SizedBox.shrink();

  /// Whether the output is to be expanded when this builds.
  bool _stale = true;
  bool _retryScheduled = false;

  @override
  void didUpdateWidget(_BuilderOutput oldWidget) {
    super.didUpdateWidget(oldWidget);
    _stale = true;
    if (!identical(oldWidget.runtime, widget.runtime)) {
      _shown = const SizedBox.shrink();
      oldWidget.view._setShown(this, null);
    }
  }

  @override
  void dispose() {
    widget.view
      .._waiting.remove(this)
      .._setShown(this, null);
    super.dispose();
  }

  void _retry() {
    if (mounted) setState(() {});
  }

  void _retryAfterFrame() {
    if (_retryScheduled) return;
    _retryScheduled = true;
    SchedulerBinding.instance.addPostFrameCallback((Duration _) {
      _retryScheduled = false;
      _retry();
    });
  }

  @override
  Widget build(BuildContext context) {
    if (!_stale) return _shown;
    if (widget.view._expandOutput(this) case final Widget output) {
      _stale = false;
      _shown = output;
    }
    return _shown;
  }
}

/// An error to report after the frame, with the expansion it was found in
/// (null for a firing's errors) and the node whose building found it.
class _PendingError {
  _PendingError(this.error, this.of, this.node);

  final Object error;
  Expansion? of;
  final WidgetNode? node;
}

/// The view's update count, which host widget and error nodes depend on.
class _Generation extends InheritedWidget {
  const _Generation({required this.generation, required super.child});

  final int generation;

  @override
  bool updateShouldNotify(_Generation oldWidget) =>
      oldWidget.generation != generation;
}

/// A host widget or error node, built again whenever the view is updated,
/// since what it shows comes from the view's builders.
class _HostScoped extends StatelessWidget {
  const _HostScoped(this.builder);

  final WidgetBuilder builder;

  @override
  Widget build(BuildContext context) {
    context.dependOnInheritedWidgetOfExactType<_Generation>();
    return builder(context);
  }
}

/// What an error is reported once for: its kind, the path of the node and a
/// message, compared without copying the path (whose names can be long) into
/// a new string.
final class _ErrorKey {
  _ErrorKey(this.kind, this.path, [this.message]);

  final String kind;
  final List<Object> path;
  final String? message;

  // The hashes that the expansion keeps for the path's names (see
  // NameMap), which a template cannot make collide.
  @override
  late final int hashCode = Object.hash(
    kind,
    Object.hashAll(pathHashes(path)),
    message,
  );

  @override
  bool operator ==(Object other) =>
      other is _ErrorKey &&
      other.kind == kind &&
      other.message == message &&
      _samePath(other.path, path);

  static bool _samePath(List<Object> a, List<Object> b) {
    if (a.length != b.length) return false;
    for (int i = 0; i < a.length; i += 1) {
      if (!identical(a[i], b[i]) && a[i] != b[i]) return false;
    }
    return true;
  }
}
