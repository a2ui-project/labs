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

// Checks every snippet of Craft's docs (craft/docs, craft/README.md and this
// example's README.md) against the code:
// - `craft` snippets parse, register next to the example's libraries, name
//   only widgets and functions that exist, and render without errors;
//   `craft rejected` snippets don't parse, and `craft placeholder` snippets
//   render with an error;
// - `dart` snippets appear verbatim in this app's lib/ or test/, where they
//   compile and run; those tagged with a file name (`dart main.dart`) are
//   assembled into that file of a new app by getting_started_app_test.dart,
//   which analyzes and runs it;
// - `yaml` snippets match this app's pubspec.yaml, with `<commit>` for
//   every git ref (getting_started_app_test.dart resolves them);
// - `json` snippets parse (getting_started_test.dart uses them);
// - tables with `Example` and `Result` columns hold expressions and the
//   values they evaluate to.

import 'dart:convert';
import 'dart:io';

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:a2ui_craft/model.dart' show ConstructorCall;
import 'package:a2ui_craft_building_blocks/a2ui_craft_building_blocks.dart';
import 'package:craft_example/src/craft_host.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:yaml/yaml.dart';

import 'support/snippets.dart';
import 'support/template_lint.dart';

/// The repository's root, from this package.
const String _root = '../../..';

final List<String> _docs = <String>[
  for (final FileSystemEntity f in Directory('$_root/craft/docs').listSync())
    if (f.path.endsWith('.md')) f.path,
  '$_root/craft/README.md',
  'README.md',
]..sort();

/// The commands of a README, which a test can't run.
const Set<String> _commands = <String>{'sh'};

const LibraryName _doc = LibraryName(<String>['doc']);

/// A registry with the building blocks and the example's libraries, which
/// snippets may import.
TemplateRegistry _registry() {
  final TemplateRegistry registry = TemplateRegistry()
    ..setPrimitiveLibrary(coreLibrary, craftBuildingBlocks());
  for (final LibraryName name in <LibraryName>[
    ...assetLibraries.keys,
    ...downloadedLibraries,
  ]) {
    registry.setTemplateLibrary(
      name,
      parseLibraryFile(File('assets/templates/$name.craft').readAsStringSync()),
    );
  }
  return registry;
}

final MediaContext _phone = MediaContext.fromSize(400, 800);

void _checkCraft(Snippet snippet) {
  if (snippet.tags.contains('rejected')) {
    expect(
      () => parseLibraryFile(snippet.code),
      throwsA(isA<ParserException>()),
    );
    return;
  }
  final RemoteWidgetLibrary library = parseLibraryFile(
    snippet.code,
    sourceIdentifier: '$snippet',
  );
  final TemplateRegistry registry = _registry()
    ..setTemplateLibrary(_doc, library);
  expect(lintLibrary(registry, _doc, library), isEmpty);
  final bool placeholder = snippet.tags.contains('placeholder');
  for (final WidgetDeclaration declaration in library.widgets) {
    final Expansion expansion = CraftRuntime(
      registry,
      library: _doc,
      widget: declaration.name,
      media: _phone,
    ).expand();
    if (placeholder) {
      expect(expansion.errors, isNotEmpty, reason: declaration.name);
      continue;
    }
    expect(
      expansion.errors.map(
        (ExpansionError e) => '${e.kind.name} ${e.location}',
      ),
      isEmpty,
      reason: declaration.name,
    );
  }
}

final List<String> _sources = <String>[
  for (final String dir in <String>['lib', 'test'])
    for (final FileSystemEntity f in Directory(dir).listSync(recursive: true))
      if (f.path.endsWith('.dart')) File(f.path).readAsStringSync(),
];

void _checkDart(Snippet snippet) {
  if (snippet.tags.any((String tag) => tag.endsWith('.dart'))) return;
  expect(
    _sources.any((String source) => containsLines(source, snippet.code)),
    isTrue,
    reason: 'the snippet is not in lib/ or test/:\n${snippet.code}',
  );
}

final YamlMap _pubspec =
    loadYaml(File('pubspec.yaml').readAsStringSync()) as YamlMap;

void _checkYaml(Snippet snippet) {
  final YamlMap yaml = loadYaml(snippet.code) as YamlMap;
  expect(yaml.keys, isNotEmpty);
  if (yaml['environment'] case final YamlMap environment) {
    expect(environment, _pubspec['environment']);
  }
  if (yaml['dependencies'] case final YamlMap dependencies) {
    final YamlMap ours = _pubspec['dependencies'] as YamlMap;
    expect(dependencies.keys.toSet(), ours.keys.toSet());
    for (final MapEntry<Object?, Object?> d in dependencies.entries) {
      switch (d.value) {
        case {'git': final YamlMap git}:
          expect(git['url'], 'https://github.com/a2ui-project/labs.git');
          expect(git['ref'], '<commit>');
          final YamlMap package =
              loadYaml(
                    File(
                      '$_root/${git['path']}/pubspec.yaml',
                    ).readAsStringSync(),
                  )
                  as YamlMap;
          expect(package['name'], d.key);
          expect(ours[d.key], <String, Object?>{
            'path': '../../packages/${d.key}',
          }, reason: 'the example uses the same package by path');
        default:
          expect(d.value, ours[d.key], reason: '${d.key}');
      }
    }
  }
}

/// The `Example` and `Result` pairs of the tables in [path].
List<(String, String)> _examples(String path) {
  final List<(String, String)> examples = <(String, String)>[];
  int? example;
  int? result;
  for (final String line in File(path).readAsLinesSync()) {
    if (!line.startsWith('|')) {
      example = result = null;
      continue;
    }
    final List<String> cells = line
        .split('|')
        .map((String c) => c.trim())
        .toList();
    if (example == null) {
      if (cells.contains('Example') && cells.contains('Result')) {
        example = cells.indexOf('Example');
        result = cells.indexOf('Result');
      }
      continue;
    }
    String? code(String cell) => RegExp('`([^`]*)`').firstMatch(cell)?[1];
    if (code(cells[example]) case final String e) {
      examples.add((e, code(cells[result!])!));
    }
  }
  return examples;
}

Object _evaluate(TemplateRegistry registry, String expression) {
  const LibraryName name = LibraryName(<String>['expression']);
  final RemoteWidgetLibrary library = parseLibraryFile(
    'import core;\nwidget W = F(v: $expression);',
  );
  registry.setTemplateLibrary(name, library);
  final ConstructorCall root = library.widgets.single.root as ConstructorCall;
  return registry.evaluate(
    root.arguments['v'],
    library: name,
    declaration: 'W',
    media: _phone,
  );
}

Object? _literal(String result) =>
    result == 'absent' ? missing : parseDataFile('{v: $result}')['v'];

void main() {
  for (final String doc in _docs) {
    final String name = doc.replaceFirst('$_root/', '');
    group(name, () {
      final List<Snippet> snippets = snippetsOf(doc);
      for (final Snippet snippet in snippets) {
        final String title = '${snippet.language} at line ${snippet.line}';
        switch (snippet.language) {
          case 'craft':
            test(title, () => _checkCraft(snippet));
          case 'dart':
            test(title, () => _checkDart(snippet));
          case 'yaml':
            test(title, () => _checkYaml(snippet));
          case 'json':
            test(title, () => jsonDecode(snippet.code));
          case final String language
              when _commands.contains(language) && !doc.contains('/docs/'):
            break;
          default:
            test(
              title,
              () => fail('no check for ${snippet.language} snippets'),
            );
        }
      }
      final List<(String, String)> examples = _examples(doc);
      if (examples.isNotEmpty) {
        test('the examples of the tables evaluate to their results', () {
          final TemplateRegistry registry = _registry();
          for (final (String example, String result) in examples) {
            expect(
              canonicalValue(_evaluate(registry, example)),
              canonicalValue(_literal(result)),
              reason: example,
            );
          }
        });
      }
    });
  }

  test('the docs have snippets of every kind checked here', () {
    final Set<String> languages = <String>{
      for (final String doc in _docs)
        for (final Snippet s in snippetsOf(doc)) s.language,
    };
    expect(languages, containsAll(<String>['craft', 'dart', 'yaml', 'json']));
  });
}
