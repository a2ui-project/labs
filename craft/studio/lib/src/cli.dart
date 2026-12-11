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

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:args/command_runner.dart';
import 'package:path/path.dart' as p;
import 'package:watcher/watcher.dart';

import 'check/checker.dart';
import 'check/diagnostic.dart';
import 'check/project.dart';
import 'check/workspace.dart';
import 'matrix.dart';
import 'preview/access.dart';
import 'preview/server.dart';
import 'render/render_client.dart';
import 'scaffold.dart';
import 'watch.dart';

/// The exit codes of every command.
abstract final class ExitCode {
  static const int ok = 0;
  static const int failed = 1;
  static const int usage = 64;
  static const int unavailable = 69;
}

/// The `craft-studio` command runner.
CommandRunner<int> buildRunner() =>
    CommandRunner<int>(
        'craft-studio',
        'Check, render and preview Craft projects: a directory of .craft '
            'template libraries with sample states in tests.json.',
      )
      ..addCommand(_InitCommand())
      ..addCommand(_CheckCommand())
      ..addCommand(_RenderCommand())
      ..addCommand(_WatchCommand())
      ..addCommand(_PreviewCommand())
      ..addCommand(_SchemaCommand());

/// Runs the CLI with [args] and returns the exit code.
Future<int> runCli(List<String> args) async {
  try {
    return await buildRunner().run(args) ?? ExitCode.ok;
  } on UsageException catch (e) {
    stderr.writeln(e);
    return ExitCode.usage;
  } on FormatException catch (e) {
    stderr.writeln(e.message);
    return ExitCode.usage;
  } on RenderUnavailable catch (e) {
    stderr.writeln(e.message);
    return ExitCode.unavailable;
  }
}

String _json(Object? value) =>
    const JsonEncoder.withIndent('  ').convert(value);

abstract class _ProjectCommand extends Command<int> {
  @override
  String get invocation => '${runner!.executableName} $name <project-dir>';

  /// The one argument: the project directory, which may not exist.
  String get projectArg {
    final List<String> rest = argResults!.rest;
    if (rest.length != 1) usageException('Expected one project directory.');
    return rest.single;
  }

  /// The project directory, which must hold a `.craft` file.
  String get projectDir {
    final String dir = projectArg;
    final Directory d = Directory(dir);
    if (!d.existsSync() ||
        !d.listSync().any((FileSystemEntity e) => e.path.endsWith('.craft'))) {
      usageException(
        'No .craft file in "$dir". Create a project with: '
        'craft-studio init $dir',
      );
    }
    return dir;
  }
}

class _InitCommand extends Command<int> {
  _InitCommand() {
    argParser.addFlag(
      'force',
      negatable: false,
      help: 'Overwrite the files of an existing project.',
    );
  }

  @override
  String get name => 'init';
  @override
  String get description =>
      'Create a starter project: a task card with a show/hide toggle.';
  @override
  String get invocation => '${runner!.executableName} init <project-dir>';

  @override
  Future<int> run() async {
    final List<String> rest = argResults!.rest;
    if (rest.length != 1) usageException('Expected one project directory.');
    final List<String>? written = scaffold(
      rest.single,
      force: argResults!.flag('force'),
    );
    if (written == null) {
      stderr.writeln(
        '"${rest.single}" already has project files; pass --force to '
        'overwrite them.',
      );
      return ExitCode.failed;
    }
    written.forEach(stdout.writeln);
    stdout.writeln('\nNext: craft-studio check ${rest.single} --json');
    return ExitCode.ok;
  }
}

/// The options of the commands that render.
mixin _RenderOptions on _ProjectCommand {
  void addRenderOptions() {
    argParser
      ..addOption('states', help: 'Comma-separated state names or slugs [all].')
      ..addOption(
        'sizes',
        help:
            'Comma-separated: '
            '${frameSizes.map((FrameSize s) => s.id).join(', ')}, or widths '
            'in pixels such as 412 [all named sizes].',
      )
      ..addOption('modes', help: 'Comma-separated: light, dark [both].')
      ..addOption('scale', defaultsTo: '2', help: 'Device pixel ratio.');
  }

  CellFilter get filter => CellFilter.parse(
    states: argResults!.option('states'),
    sizes: argResults!.option('sizes'),
    modes: argResults!.option('modes'),
  );

  double get scale {
    final double? scale = double.tryParse(argResults!.option('scale')!);
    if (scale == null || !scale.isFinite || scale <= 0 || scale > 4) {
      usageException('--scale must be a number in (0, 4].');
    }
    return scale;
  }

  /// Renders the project in [dir] to [out] with a worker of its own.
  Future<Map<String, Object?>> renderOnce(String dir, String out) async {
    final CellFilter activeFilter = filter;
    final double activeScale = scale;
    final FlutterWorker worker = await FlutterWorker.start();
    try {
      return await renderProject(
        worker,
        dir,
        out,
        filter: activeFilter,
        scale: activeScale,
      );
    } finally {
      await worker.close();
    }
  }
}

/// A one-line summary of a render's `index.json`.
String renderSummary(Map<String, Object?> index) =>
    '${index['rendered']} PNG(s), ${index['errorCount']} error(s), '
    '${index['warningCount']} warning(s) → '
    '${p.join('${index['out']}', 'index.json')}';

void _printResult(CheckResult result) {
  result.diagnostics.forEach(stdout.writeln);
  stdout.writeln(
    '${result.ok ? 'OK' : 'FAILED'}: ${result.errors.length} error(s), '
    '${result.warnings.length} warning(s)',
  );
}

class _CheckCommand extends _ProjectCommand with _RenderOptions {
  _CheckCommand() {
    argParser
      ..addFlag('json', negatable: false, help: 'Print JSON only.')
      ..addFlag('strict', negatable: false, help: 'Fail on warnings too.')
      ..addOption(
        'render',
        valueHelp: 'out-dir',
        help:
            'Also render PNGs and index.json to <out-dir>, as `render` does, '
            'and add what the renders found to the diagnostics.',
      );
    addRenderOptions();
  }

  @override
  String get name => 'check';
  @override
  String get description =>
      'Check a project: syntax, names, arguments and values, local state, '
      'sample states against the components, and an expansion of every '
      'state. Exit 0 means no errors.';

  @override
  Future<int> run() async {
    // A directory without libraries is a finding (missing-file), not a
    // usage error, so that --json always prints JSON.
    final String dir = projectArg;
    final String? out = argResults!.option('render');
    final CraftProject project = CraftProject.load(dir);
    final Map<String, Object?>? index = out == null || project.libraries.isEmpty
        ? null
        : await renderOnce(dir, out);
    final CheckResult result = index == null
        ? checkProject(project)
        : CheckResult(<Diagnostic>[
            for (final Object? d in index['diagnostics']! as List<Object?>)
              Diagnostic.fromJson(d! as Map<String, Object?>),
          ]);
    if (argResults!.flag('json')) {
      stdout.writeln(_json(index ?? result.toJson()));
    } else {
      _printResult(result);
      if (index != null) stdout.writeln(renderSummary(index));
    }
    return !result.ok ||
            (argResults!.flag('strict') && result.warnings.isNotEmpty)
        ? ExitCode.failed
        : ExitCode.ok;
  }
}

class _RenderCommand extends _ProjectCommand with _RenderOptions {
  _RenderCommand() {
    argParser
      ..addOption(
        'out',
        help:
            'Where to write the PNGs and index.json '
            '[<project-dir>/$defaultRenderDir].',
      )
      ..addFlag('json', negatable: false, help: 'Print index.json.')
      ..addFlag(
        'verbose',
        abbr: 'v',
        negatable: false,
        help: 'List every PNG.',
      );
    addRenderOptions();
  }

  @override
  String get name => 'render';
  @override
  String get description =>
      'Render every cell (state × size × light/dark) to a PNG with Flutter, '
      'and write index.json with each cell\'s size and every diagnostic.';

  @override
  Future<int> run() async {
    final String dir = projectDir;
    final String out =
        argResults!.option('out') ?? p.join(dir, defaultRenderDir);
    final Map<String, Object?> index = await renderOnce(dir, out);
    if (argResults!.flag('json')) {
      stdout.writeln(_json(index));
    } else {
      for (final Object? d in index['diagnostics']! as List<Object?>) {
        stdout.writeln(Diagnostic.fromJson(d! as Map<String, Object?>));
      }
      for (final Object? c in index['cells']! as List<Object?>) {
        final Map<String, Object?> cell = c! as Map<String, Object?>;
        if (cell['file'] == null) {
          stdout.writeln('${cell['id']}: not rendered (see the diagnostics)');
        } else if (argResults!.flag('verbose')) {
          stdout.writeln(
            '${p.join(out, '${cell['file']}')}  '
            '${cell['width']}×${(cell['height']! as num).round()}',
          );
        }
      }
      stdout.writeln(renderSummary(index));
    }
    return index['errorCount'] == 0 && index['rendered'] != 0
        ? ExitCode.ok
        : ExitCode.failed;
  }
}

class _WatchCommand extends _ProjectCommand with _RenderOptions {
  _WatchCommand() {
    argParser.addOption(
      'render',
      valueHelp: 'out-dir|none',
      help:
          'Where to render on each change, or "none" to only check '
          '[<project-dir>/$defaultRenderDir].',
    );
    addRenderOptions();
  }

  @override
  String get name => 'watch';
  @override
  String get description =>
      'Check (and render) again whenever a project file changes; prints one '
      'JSON line per version. Stop with Ctrl-C.';

  @override
  Future<int> run() async {
    final String dir = projectDir;
    final String option =
        argResults!.option('render') ?? p.join(dir, defaultRenderDir);
    final String? out = option == 'none' ? null : option;
    // Invalid options fail before the worker starts, so nothing leaks.
    final CellFilter activeFilter = filter;
    final double activeScale = scale;
    final FlutterWorker? worker = out == null
        ? null
        : await FlutterWorker.start();
    int version = 0;
    Future<void> once(List<String> changed) async {
      version += 1;
      final Map<String, Object?> summary;
      if (worker != null) {
        final Map<String, Object?> index = await renderProject(
          worker,
          dir,
          out!,
          filter: activeFilter,
          scale: activeScale,
        );
        summary = <String, Object?>{
          for (final String k in <String>[
            'ok',
            'errorCount',
            'warningCount',
            'diagnostics',
            'rendered',
            'out',
          ])
            k: index[k],
        };
      } else {
        summary = checkProject(CraftProject.load(dir)).toJson();
      }
      stdout.writeln(
        jsonEncode(<String, Object?>{
          'version': version,
          'changed': changed,
          ...summary,
        }),
      );
    }

    StreamSubscription<WatchEvent>? watching;
    try {
      // Watch before the first round, so that no change after its output is
      // missed.
      final Completer<void> first = Completer<void>();
      watching = await watchProject(dir, (List<String> changed) async {
        await first.future;
        await once(changed);
      });
      await once(const <String>[]);
      first.complete();
      await _untilStopped();
    } finally {
      await watching?.cancel();
      await worker?.close();
    }
    return ExitCode.ok;
  }
}

class _PreviewCommand extends _ProjectCommand with _RenderOptions {
  _PreviewCommand() {
    argParser
      ..addOption(
        'port',
        defaultsTo: '$defaultPreviewPort',
        help: 'The port, or the first of the next 20 that is free.',
      )
      ..addFlag(
        'json',
        negatable: false,
        help: 'Print {"url", "localUrl", "port"} as JSON once serving.',
      )
      ..addFlag(
        'remote',
        negatable: false,
        help:
            'Serve on all interfaces for other machines, with a token that '
            'every request needs.',
      )
      ..addOption('host', help: 'With --remote: the address to bind.')
      ..addMultiOption(
        'allow-host',
        help:
            'With --remote: another name that browsers reach this machine by.',
      );
    addRenderOptions();
  }

  @override
  String get name => 'preview';
  @override
  String get description =>
      'Serve a live page of every rendered cell on http://127.0.0.1:<port>/; '
      'it renders again and reloads when a project file changes. Stop with '
      'Ctrl-C.';

  @override
  Future<int> run() async {
    final String dir = projectDir;
    final int? port = int.tryParse(argResults!.option('port')!);
    if (port == null || port < 0 || port > 65535) {
      usageException('--port must be a port number.');
    }
    final bool remote = argResults!.flag('remote');
    if (!remote &&
        (argResults!.wasParsed('host') ||
            argResults!.wasParsed('allow-host'))) {
      usageException('--host and --allow-host need --remote.');
    }
    // Invalid options fail before the worker starts, so nothing leaks.
    final CellFilter activeFilter = filter;
    final double activeScale = scale;
    final FlutterWorker worker = await FlutterWorker.start();
    PreviewServer? server;
    try {
      server = await PreviewServer.start(
        dir,
        worker: worker,
        port: port,
        host: argResults!.option('host'),
        filter: activeFilter,
        scale: activeScale,
        access: remote
            ? PreviewAccess.remote(
                hostnames: <String>[
                  Platform.localHostname,
                  ...argResults!.multiOption('allow-host'),
                ],
              )
            : PreviewAccess.loopback(),
      );
      if (argResults!.flag('json')) {
        stdout.writeln(
          jsonEncode(<String, Object?>{
            'url': server.url,
            'localUrl': server.localUrl,
            'port': server.port,
          }),
        );
      } else {
        stdout.writeln('Previewing ${server.dir} on ${server.url}');
      }
      await _untilStopped();
    } finally {
      await server?.close();
      await worker.close();
    }
    return ExitCode.ok;
  }
}

class _SchemaCommand extends _ProjectCommand {
  @override
  String get name => 'schema';
  @override
  String get description =>
      'Print the A2UI catalog schema of each component, as the engine '
      'derives it from the templates: what the agent sees.';

  @override
  Future<int> run() async {
    final Workspace workspace = Workspace.parse(CraftProject.load(projectDir));
    final TemplateRegistry registry = workspace.registry(
      const BlockVocabulary(),
    );
    stdout.writeln(
      _json(<String, Object?>{
        for (final ProjectLibrary l in workspace.libraries.keys)
          '${l.name}': templateCatalogSchemas(registry, l.name),
      }),
    );
    return workspace.problems.any((Diagnostic d) => d.isError)
        ? ExitCode.failed
        : ExitCode.ok;
  }
}

/// Completes on Ctrl-C or SIGTERM.
Future<void> _untilStopped() {
  final Completer<void> stop = Completer<void>();
  final List<StreamSubscription<ProcessSignal>> subscriptions =
      <StreamSubscription<ProcessSignal>>[];
  for (final ProcessSignal s in <ProcessSignal>[
    ProcessSignal.sigint,
    if (!Platform.isWindows) ProcessSignal.sigterm,
  ]) {
    subscriptions.add(
      s.watch().listen((_) {
        for (final StreamSubscription<ProcessSignal> sub in subscriptions) {
          sub.cancel();
        }
        if (!stop.isCompleted) stop.complete();
      }),
    );
  }
  return stop.future;
}
