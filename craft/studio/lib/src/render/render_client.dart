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
import 'dart:convert';
import 'dart:io';
import 'dart:isolate';

import 'package:path/path.dart' as p;

import '../check/checker.dart';
import '../check/diagnostic.dart';
import '../check/project.dart';
import '../matrix.dart';
import 'cell_result.dart';

/// Thrown when renders can't run: no Flutter SDK, or no Craft Studio
/// package to run the worker from.
class RenderUnavailable implements Exception {
  RenderUnavailable(this.message);
  final String message;

  @override
  String toString() => message;
}

/// The Flutter half of rendering: a `flutter test` process running
/// `tool/render_worker.dart`, started once and given jobs through files.
class FlutterWorker {
  FlutterWorker._(this._process, this._jobs);

  /// Starts a worker in the craft_studio package [home] (by default
  /// [studioHome]). Throws a [RenderUnavailable] when there is no Flutter
  /// SDK or no package to run it from, or when it fails to start.
  static Future<FlutterWorker> start({String? home}) async {
    final String? flutter = _flutter();
    if (flutter == null) {
      throw RenderUnavailable(
        'Rendering needs the Flutter SDK: put flutter on PATH or set '
        'FLUTTER_ROOT.',
      );
    }
    home ??= await studioHome();
    if (home == null) {
      throw RenderUnavailable(
        'The craft_studio package was not found; set CRAFT_STUDIO_HOME to '
        'craft/studio in your checkout of the labs repository.',
      );
    }
    final Directory jobs = Directory.systemTemp.createTempSync(
      'craft-studio-jobs-',
    );
    final Process process = await Process.start(
      flutter,
      <String>['test', '--no-pub', 'tool/render_worker.dart', '-r', 'expanded'],
      workingDirectory: home,
      environment: <String, String>{
        'CRAFT_STUDIO_JOBS': jobs.path,
        'CRAFT_STUDIO_PARENT_PID': '$pid',
      },
    );
    final FlutterWorker worker = FlutterWorker._(process, jobs.path);
    final Completer<void> ready = Completer<void>();
    final List<String> tail = <String>[];
    void onLine(String line) {
      tail.add(line);
      if (tail.length > 30) tail.removeAt(0);
      if (line.contains('craft-studio-worker: ready') && !ready.isCompleted) {
        ready.complete();
      }
    }

    for (final Stream<List<int>> s in <Stream<List<int>>>[
      process.stdout,
      process.stderr,
    ]) {
      s.transform(utf8.decoder).transform(const LineSplitter()).listen(onLine);
    }
    unawaited(
      process.exitCode.then((int code) {
        worker._exited = true;
        if (!ready.isCompleted) {
          ready.completeError(
            RenderUnavailable(
              'The Flutter render worker exited ($code):\n${tail.join('\n')}',
            ),
          );
        }
      }),
    );
    try {
      await ready.future.timeout(
        const Duration(minutes: 5),
        onTimeout: () => throw RenderUnavailable(
          'The Flutter render worker did not start:\n${tail.join('\n')}',
        ),
      );
    } on Object {
      if (!worker._exited) process.kill();
      if (jobs.existsSync()) jobs.deleteSync(recursive: true);
      rethrow;
    }
    return worker;
  }

  final Process _process;
  final String _jobs;
  bool _exited = false;
  int _sequence = 0;

  /// Renders [cells] of the project in [project] to `<out>/<cell id>.png`.
  Future<Map<String, CellResult>> render(
    String project,
    List<Cell> cells,
    String out, {
    double scale = 2,
  }) async {
    final String name = (++_sequence).toString().padLeft(6, '0');
    final File tmp = File(p.join(_jobs, '$name.tmp'));
    tmp.writeAsStringSync(
      jsonEncode(<String, Object?>{
        'project': p.absolute(project),
        'out': p.absolute(out),
        'scale': scale,
        'cells': <Object?>[for (final Cell c in cells) c.toJson()],
      }),
    );
    tmp.renameSync(p.join(_jobs, '$name.job.json'));
    final File done = File(p.join(_jobs, '$name.done.json'));
    while (!done.existsSync()) {
      if (_exited) throw RenderUnavailable('The Flutter render worker exited.');
      await Future<void>.delayed(const Duration(milliseconds: 50));
    }
    final Map<String, Object?> result =
        jsonDecode(done.readAsStringSync()) as Map<String, Object?>;
    done.deleteSync();
    return <String, CellResult>{
      for (final MapEntry<String, Object?> c
          in (result['cells']! as Map<String, Object?>).entries)
        c.key: CellResult.fromJson(c.value! as Map<String, Object?>),
    };
  }

  /// Stops the worker.
  Future<void> close() async {
    if (!_exited) {
      File(p.join(_jobs, 'stop')).createSync();
      await _process.exitCode.timeout(
        const Duration(seconds: 10),
        onTimeout: () {
          _process.kill();
          return -1;
        },
      );
    }
    Directory(_jobs).deleteSync(recursive: true);
  }
}

/// The craft_studio package directory, from which the worker runs:
/// `$CRAFT_STUDIO_HOME`, else where `package:craft_studio` resolves.
Future<String?> studioHome() async {
  Uri? package;
  try {
    package = await Isolate.resolvePackageUri(
      Uri.parse('package:craft_studio/craft_studio.dart'),
    );
  } on UnsupportedError {
    // Compiled executables and the Flutter test runner can't resolve it.
  }
  final List<String> candidates = <String>[
    if (Platform.environment['CRAFT_STUDIO_HOME'] case final String env
        when env.isNotEmpty)
      env,
    if (package != null) p.dirname(p.dirname(package.toFilePath())),
  ];
  for (final String c in candidates) {
    if (File(p.join(c, 'tool', 'render_worker.dart')).existsSync()) return c;
  }
  return null;
}

String? _flutter() {
  final String exe = Platform.isWindows ? 'flutter.bat' : 'flutter';
  if (Platform.environment['FLUTTER_ROOT'] case final String root) {
    final String f = p.join(root, 'bin', exe);
    if (File(f).existsSync()) return f;
  }
  for (final String dir in (Platform.environment['PATH'] ?? '').split(
    Platform.isWindows ? ';' : ':',
  )) {
    final String f = p.join(dir, exe);
    if (dir.isNotEmpty && File(f).existsSync()) return f;
  }
  return null;
}

/// The default output directory of renders, inside the project.
const String defaultRenderDir = '.craft-studio/render';

/// Checks the project in [dir], renders the cells of [filter] with
/// [worker] to [out], and writes `<out>/index.json`, which it returns:
/// every cell with its PNG and size, and every diagnostic of the check and
/// of the renders.
Future<Map<String, Object?>> renderProject(
  FlutterWorker worker,
  String dir,
  String out, {
  CellFilter filter = const CellFilter(),
  double scale = 2,
}) async {
  final CraftProject project = CraftProject.load(dir);
  final CheckResult check = checkProject(project);
  final List<Cell> cells = filter.cells(<String>[
    for (final SampleState s in project.states) s.name,
  ]);
  final Directory outDir = Directory(out)..createSync(recursive: true);
  for (final File f in outDir.listSync().whereType<File>()) {
    if (f.path.endsWith('.png')) f.deleteSync();
  }
  final bool renderable = !check.diagnostics.any(
    (Diagnostic d) =>
        d.code == 'parse-error' ||
        d.code == 'limit-exceeded' ||
        d.code == 'invalid-library-name',
  );
  final Map<String, CellResult> results = renderable && cells.isNotEmpty
      ? await worker.render(dir, cells, out, scale: scale)
      : const <String, CellResult>{};
  // The check expands every state too, so a template error that a render
  // reports again is left out.
  String key(Diagnostic d) =>
      '${d.code}|${d.message}|${d.file}|${d.line}|${d.state}';
  final Set<String> seen = <String>{...check.diagnostics.map(key)};
  final List<Diagnostic> diagnostics = <Diagnostic>[
    ...check.diagnostics,
    for (final Cell c in cells)
      for (final Diagnostic d in results[c.id]?.diagnostics ?? <Diagnostic>[])
        if (d.code != 'render-error' || seen.add(key(d))) d,
  ];
  final CheckResult all = CheckResult(diagnostics);
  final Map<String, Object?> index = <String, Object?>{
    'project': p.absolute(dir),
    'out': p.absolute(out),
    'rendered': results.values.where((CellResult r) => r.file != null).length,
    ...all.toJson(),
    'cells': <Object?>[
      for (final Cell c in cells)
        <String, Object?>{
          ...c.toJson(),
          'file': results[c.id]?.file,
          'height': results[c.id]?.height,
        },
    ],
  };
  File(
    p.join(out, 'index.json'),
  ).writeAsStringSync(const JsonEncoder.withIndent('  ').convert(index));
  return index;
}
