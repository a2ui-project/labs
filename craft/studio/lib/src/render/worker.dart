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

import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:path/path.dart' as p;

import '../check/project.dart';
import '../check/workspace.dart';
import 'cell_renderer.dart';
import 'cell_result.dart';

/// Tells the client that the worker is ready for jobs.
const String workerReady = 'craft-studio-worker: ready';

/// Renders the jobs that a client puts in [jobs] until a `stop` file
/// appears there or the client's process ([parentPid]) is gone.
///
/// A job is `<name>.job.json`: `{"project": dir, "out": dir, "scale": 2,
/// "cells": [{"id", "state", "width", "mode"}, ...]}`. The worker writes
/// `<out>/<id>.png` for each cell, then `<name>.done.json`:
/// `{"ms": ..., "cells": {id: CellResult}}`.
Future<void> runWorker(
  WidgetTester tester,
  String jobs, {
  int? parentPid,
}) async {
  await tester.runAsync(loadFonts);
  // flutter_test answers every HTTP request with 400; renders want the
  // template's real images.
  HttpOverrides.global = null;
  stdout.writeln(workerReady);
  while (true) {
    final File? job = await tester.runAsync<File?>(() async {
      while (true) {
        if (File(p.join(jobs, 'stop')).existsSync() ||
            (parentPid != null && !_alive(parentPid))) {
          return null;
        }
        final List<File> pending =
            Directory(jobs)
                .listSync()
                .whereType<File>()
                .where((File f) => f.path.endsWith('.job.json'))
                .toList()
              ..sort((File a, File b) => a.path.compareTo(b.path));
        if (pending.isNotEmpty) return pending.first;
        await Future<void>.delayed(const Duration(milliseconds: 100));
      }
    });
    if (job == null) return;
    final Map<String, Object?> spec =
        jsonDecode(job.readAsStringSync()) as Map<String, Object?>;
    job.deleteSync();
    final Map<String, Object?> result = await _render(tester, spec);
    final String done = job.path.replaceFirst(RegExp(r'\.job\.json$'), '');
    File('$done.tmp').writeAsStringSync(jsonEncode(result));
    File('$done.tmp').renameSync('$done.done.json');
  }
}

bool _alive(int pid) =>
    !Directory('/proc').existsSync() || Directory('/proc/$pid').existsSync();

Future<Map<String, Object?>> _render(
  WidgetTester tester,
  Map<String, Object?> spec,
) async {
  final Stopwatch watch = Stopwatch()..start();
  final String out = spec['out']! as String;
  Directory(out).createSync(recursive: true);
  final Workspace workspace = Workspace.parse(
    CraftProject.load(spec['project']! as String),
  );
  final Map<String, Object?> cells = <String, Object?>{};
  for (final Object? c in spec['cells']! as List<Object?>) {
    final Map<String, Object?> cell = c! as Map<String, Object?>;
    final String id = cell['id']! as String;
    final SampleState? state = workspace.project.states
        .where((SampleState s) => s.name == cell['state'])
        .firstOrNull;
    if (state == null) continue;
    CellResult result;
    try {
      result = await renderCell(
        tester,
        workspace: workspace,
        state: state,
        width: (cell['width']! as num).toDouble(),
        dark: cell['mode'] == 'dark',
        png: p.join(out, '$id.png'),
        cell: id,
        scale: (spec['scale'] as num?)?.toDouble() ?? 2,
      );
    } on Object catch (e) {
      result = CellResult.failed(state, id, '$e'.split('\n').first);
    }
    cells[id] = result.toJson();
  }
  return <String, Object?>{'ms': watch.elapsedMilliseconds, 'cells': cells};
}
