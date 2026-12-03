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

// The craft-studio command line, run as a user runs it: init, then check,
// render and schema on the project it made.

// Each test starts the CLI, and most of them a Flutter render worker.
@Timeout(Duration(minutes: 5))
library;

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:path/path.dart' as p;

final String _cli = p.join(Directory.current.path, 'bin', 'craft_studio.dart');

/// Runs `craft-studio` with [args], with [tmp] as its temporary directory
/// if given.
Future<ProcessResult> craftStudio(List<String> args, {String? tmp}) =>
    Process.run(
      'dart',
      <String>['run', _cli, ...args],
      environment: <String, String>{'TMPDIR': ?tmp},
    );

void main() {
  late Directory root;
  late String project;
  setUp(() {
    root = Directory.systemTemp.createTempSync('craft_studio_cli');
    project = p.join(root.path, 'task_card');
  });
  tearDown(() => root.deleteSync(recursive: true));

  test('init writes a starter project, once', () async {
    final ProcessResult init = await craftStudio(<String>['init', project]);
    expect(init.exitCode, 0, reason: '${init.stderr}');
    expect(
      Directory(project).listSync().map((e) => p.basename(e.path)).toSet(),
      <String>{'task_card.craft', 'tests.json', '.gitignore'},
    );
    final ProcessResult again = await craftStudio(<String>['init', project]);
    expect(again.exitCode, 1);
    expect(again.stderr, contains('--force'));
    expect(
      (await craftStudio(<String>['init', project, '--force'])).exitCode,
      0,
    );
  });

  test('check --json reports structured diagnostics', () async {
    await craftStudio(<String>['init', project]);
    final ProcessResult clean = await craftStudio(<String>[
      'check',
      project,
      '--json',
    ]);
    expect(clean.exitCode, 0, reason: '${clean.stdout}${clean.stderr}');
    expect(jsonDecode(clean.stdout as String), <String, Object?>{
      'ok': true,
      'errorCount': 0,
      'warningCount': 0,
      'diagnostics': <Object?>[],
    });

    final File library = File(p.join(project, 'task_card.craft'));
    library.writeAsStringSync(
      library
          .readAsStringSync()
          .replaceFirst('variant: "title"', 'variant: "heading"')
          .replaceFirst('Text(text: args.due', 'Txt(text: args.due'),
    );
    final ProcessResult broken = await craftStudio(<String>[
      'check',
      project,
      '--json',
    ]);
    expect(broken.exitCode, 1);
    final Map<String, Object?> json =
        jsonDecode(broken.stdout as String) as Map<String, Object?>;
    expect(json['ok'], false);
    expect(
      <Object?>[
        for (final Object? d in json['diagnostics']! as List<Object?>)
          for (final Map<String, Object?> m in <Map<String, Object?>>[
            d! as Map<String, Object?>,
          ])
            <Object?>[m['code'], m['file'], m['line'], m['hint']],
      ],
      <Object?>[
        <Object?>['invalid-value', 'task_card.craft', 13, null],
        <Object?>[
          'unknown-widget',
          'task_card.craft',
          14,
          'Did you mean "Text"?',
        ],
      ],
    );

    final ProcessResult text = await craftStudio(<String>['check', project]);
    expect(
      text.stdout,
      contains('task_card.craft:14:7: error [unknown-widget]'),
    );
    expect(text.stdout, contains('FAILED: 2 error(s), 0 warning(s)'));
  });

  test('check --json reports a directory without libraries as JSON', () async {
    for (final String dir in <String>[root.path, p.join(root.path, 'none')]) {
      final ProcessResult check = await craftStudio(<String>[
        'check',
        dir,
        '--json',
      ]);
      expect(check.exitCode, 1, reason: dir);
      final Map<String, Object?> json =
          jsonDecode(check.stdout as String) as Map<String, Object?>;
      expect(json['ok'], false);
      expect(
        ((json['diagnostics']! as List<Object?>).first! as Map)['code'],
        'missing-file',
      );
    }
  });

  test('render writes a PNG per cell and index.json', () async {
    await craftStudio(<String>['init', project]);
    final String out = p.join(root.path, 'out');
    final ProcessResult render = await craftStudio(<String>[
      'render',
      project,
      '--out',
      out,
      '--sizes',
      'compact,412',
      '--modes',
      'light,dark',
      '--states',
      'notes-open',
      '--json',
    ]);
    expect(render.exitCode, 0, reason: '${render.stdout}${render.stderr}');
    final Map<String, Object?> index =
        jsonDecode(render.stdout as String) as Map<String, Object?>;
    expect(index, containsPair('rendered', 4));
    expect(index, containsPair('errorCount', 0));
    final List<Object?> cells = index['cells']! as List<Object?>;
    expect(
      <Object?>[for (final Object? c in cells) (c! as Map)['id']],
      <String>[
        'notes-open__compact__light',
        'notes-open__412__light',
        'notes-open__compact__dark',
        'notes-open__412__dark',
      ],
    );
    for (final Object? c in cells) {
      final Map<Object?, Object?> cell = c! as Map<Object?, Object?>;
      final File png = File(p.join(out, cell['file']! as String));
      // A PNG of the frame at scale 2.
      final List<int> bytes = png.readAsBytesSync();
      expect(bytes.sublist(1, 4), 'PNG'.codeUnits);
      final int width = _uint32(bytes, 16), height = _uint32(bytes, 20);
      expect(width, 2 * (cell['width']! as int));
      expect(height, (2 * (cell['height']! as num)).round());
    }
    expect(
      jsonDecode(File(p.join(out, 'index.json')).readAsStringSync()),
      index,
    );
  });

  test('render and check --render report what the layout shows', () async {
    await craftStudio(<String>['init', project]);
    final File library = File(p.join(project, 'task_card.craft'));
    library.writeAsStringSync(
      library.readAsStringSync().replaceFirst(
        'Text(text: args.due, variant: "caption")',
        'Box(width: 600, child: Text(text: args.due, variant: "caption"))',
      ),
    );
    final ProcessResult check = await craftStudio(<String>[
      'check',
      project,
      '--render',
      p.join(root.path, 'out'),
      '--sizes',
      'compact,expanded',
      '--modes',
      'light',
      '--states',
      'short',
      '--json',
    ]);
    // Warnings only: exit 0.
    expect(check.exitCode, 0, reason: '${check.stdout}${check.stderr}');
    final Map<String, Object?> index =
        jsonDecode(check.stdout as String) as Map<String, Object?>;
    expect(
      <Object?>[
        for (final Object? d in index['diagnostics']! as List<Object?>)
          <Object?>[(d! as Map)['code'], (d as Map)['cell']],
      ],
      <Object?>[
        <Object?>['geometry-outside-frame', 'short__compact__light'],
      ],
    );
  });

  test('watch checks and renders again on every change', () async {
    await craftStudio(<String>['init', project]);
    final Process watch = await Process.start('dart', <String>[
      'run',
      _cli,
      'watch',
      project,
      '--render',
      p.join(root.path, 'out'),
      '--states',
      'short',
      '--sizes',
      'compact',
      '--modes',
      'light',
    ]);
    final StreamIterator<String> lines = StreamIterator<String>(
      watch.stdout.transform(utf8.decoder).transform(const LineSplitter()),
    );
    Future<Map<String, Object?>> next() async {
      expect(await lines.moveNext(), isTrue);
      return jsonDecode(lines.current) as Map<String, Object?>;
    }

    try {
      final Map<String, Object?> first = await next();
      expect(first, containsPair('version', 1));
      expect(first, containsPair('rendered', 1));
      expect(first, containsPair('ok', true));
      final File library = File(p.join(project, 'task_card.craft'));
      library.writeAsStringSync(
        library.readAsStringSync().replaceFirst('"Done"', '"Finish"'),
      );
      final Map<String, Object?> second = await next();
      expect(second, containsPair('version', 2));
      expect(second, containsPair('changed', <Object?>['task_card.craft']));
      expect(second, containsPair('rendered', 1));
      library.writeAsStringSync('import core;\nexport widget A = Txt();');
      final Map<String, Object?> third = await next();
      expect(third, containsPair('ok', false));
    } finally {
      watch.kill(ProcessSignal.sigint);
      expect(await watch.exitCode.timeout(const Duration(seconds: 30)), 0);
    }
  });

  test('preview serves the project until stopped', () async {
    await craftStudio(<String>['init', project]);
    expect(
      (await craftStudio(<String>[
        'preview',
        project,
        '--host',
        '0.0.0.0',
      ])).exitCode,
      64,
    );
    final Process preview = await Process.start('dart', <String>[
      'run',
      _cli,
      'preview',
      project,
      '--port',
      '0',
      '--json',
      '--sizes',
      'compact',
    ]);
    try {
      final String line = await preview.stdout
          .transform(utf8.decoder)
          .transform(const LineSplitter())
          .first;
      final Map<String, Object?> json =
          jsonDecode(line) as Map<String, Object?>;
      expect(json['url'], 'http://127.0.0.1:${json['port']}/');
      expect(json['localUrl'], json['url']);
      final HttpClient client = HttpClient();
      final HttpClientResponse page = await (await client.getUrl(
        Uri.parse(json['url']! as String),
      )).close();
      expect(page.statusCode, 200);
      client.close();
    } finally {
      preview.kill(ProcessSignal.sigint);
      expect(await preview.exitCode.timeout(const Duration(seconds: 30)), 0);
    }
  });

  test('schema prints the component schemas the engine derives', () async {
    await craftStudio(<String>['init', project]);
    final ProcessResult schema = await craftStudio(<String>['schema', project]);
    expect(schema.exitCode, 0);
    final Map<String, Object?> json =
        jsonDecode(schema.stdout as String) as Map<String, Object?>;
    final Map<String, Object?> taskCard =
        (json['task_card']! as Map<String, Object?>)['TaskCard']!
            as Map<String, Object?>;
    final Map<Object?, Object?> properties =
        ((taskCard['allOf']! as List<Object?>).single! as Map)['properties']!
            as Map<Object?, Object?>;
    expect(properties.keys, <String>[
      'component',
      'title',
      'due',
      'notes',
      'onDone',
    ]);
    expect(properties['onDone'], <String, Object?>{
      r'$ref': r'common_types.json#/$defs/Action',
    });
  });

  test('usage errors exit 64', () async {
    expect((await craftStudio(<String>['check'])).exitCode, 64);
    expect((await craftStudio(<String>['render', root.path])).exitCode, 64);
    await craftStudio(<String>['init', project]);
    final ProcessResult size = await craftStudio(<String>[
      'render',
      project,
      '--sizes',
      'huge',
    ]);
    expect(size.exitCode, 64);
    expect(size.stderr, contains('Unknown size "huge"'));
  });

  test('preview validates filters before starting the worker', () async {
    await craftStudio(<String>['init', project]);
    // A worker that was started and never closed leaves its jobs here.
    final Directory tmp = Directory(p.join(root.path, 'tmp'))..createSync();
    final ProcessResult bad = await craftStudio(<String>[
      'preview',
      project,
      '--sizes',
      'not-a-size',
    ], tmp: tmp.path).timeout(const Duration(seconds: 60));
    expect(bad.exitCode, 64);
    expect(bad.stderr, contains('Unknown size'));
    expect(
      tmp.listSync().where(
        (FileSystemEntity e) => p.basename(e.path).startsWith('craft-studio-'),
      ),
      isEmpty,
    );
  });

  test('preview validates --scale option', () async {
    await craftStudio(<String>['init', project]);
    final ProcessResult bad = await craftStudio(<String>[
      'preview',
      project,
      '--scale',
      'bogus',
    ]).timeout(const Duration(seconds: 60));
    expect(bad.exitCode, 64);
    expect(bad.stderr, contains('--scale'));
  });

  test('render rejects --scale=NaN with usage exit code', () async {
    await craftStudio(<String>['init', project]);
    final ProcessResult res = await craftStudio(<String>[
      'render',
      project,
      '--scale',
      'NaN',
    ]);
    expect(res.exitCode, 64);
    expect(res.stderr, contains('--scale'));
  });

  test(
    'watch exits cleanly on an unknown --states filter without leaking',
    () async {
      await craftStudio(<String>['init', project]);
      final ProcessResult res = await craftStudio(<String>[
        'watch',
        project,
        '--states',
        'nonexistent',
      ]).timeout(const Duration(seconds: 30));
      expect(res.exitCode, 64);
      expect(res.stderr, contains('Unknown state'));
    },
  );

  test('watch validates --sizes before starting the worker', () async {
    await craftStudio(<String>['init', project]);
    // A worker that was started and never closed leaves its jobs here.
    final Directory tmp = Directory(p.join(root.path, 'tmp'))..createSync();
    final ProcessResult bad = await craftStudio(<String>[
      'watch',
      project,
      '--sizes',
      'huge',
    ], tmp: tmp.path).timeout(const Duration(seconds: 60));
    expect(bad.exitCode, 64);
    expect(bad.stderr, contains('Unknown size "huge"'));
    expect(
      tmp.listSync().where(
        (FileSystemEntity e) => p.basename(e.path).startsWith('craft-studio-'),
      ),
      isEmpty,
    );
  });
}

int _uint32(List<int> b, int at) =>
    (b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3];
