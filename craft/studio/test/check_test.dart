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

// The checker's findings: one project per kind of mistake, each with the
// code, severity and position it must report, and a clean control.

import 'dart:io';

import 'package:craft_studio/craft_check.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support.dart';

/// The findings for a project of [files], as `severity code file:line`.
List<String> findings(Map<String, String> files) {
  final Directory dir = projectWith(files);
  try {
    return <String>[
      for (final Diagnostic d in checkProject(
        CraftProject.load(dir.path),
      ).diagnostics)
        '${d.severity.name} ${d.code} ${d.file}:${d.line}',
    ];
  } finally {
    dir.deleteSync(recursive: true);
  }
}

/// The findings of `main.craft` holding [source] with no sample states.
List<String> libraryFindings(String source) =>
    findings(<String, String>{'main.craft': source, 'tests.json': '{}'});

Diagnostic only(Map<String, String> files) {
  final Directory dir = projectWith(files);
  try {
    return checkProject(CraftProject.load(dir.path)).diagnostics.single;
  } finally {
    dir.deleteSync(recursive: true);
  }
}

const String card = '''
import core;

export widget Card { open: false } = Column(children: [
  Text(text: args.title),
  Switch(value: state.open, onChanged: set state.open = event.value),
  Button(child: Text(text: "Go"), onPressed: args.onGo),
]);
''';

void main() {
  group('files', () {
    test('a clean project has no findings', () {
      expect(
        findings(<String, String>{
          'main.craft': card,
          'tests.json':
              '{"a": {"component": "Card", "title": "Hi", '
                      '"onGo": {"event": {"name": "go"}}, r"\$state": {"open": true}}}'
                  .replaceAll(r'r"$state"', r'"$state"'),
        }),
        isEmpty,
      );
    });

    test('no library', () {
      expect(findings(<String, String>{'tests.json': '{}'}), <String>[
        'error missing-file null:null',
      ]);
    });

    test('no tests.json is a warning', () {
      expect(findings(<String, String>{'main.craft': card}), <String>[
        'warning missing-file tests.json:null',
      ]);
    });

    test('tests.json that is not JSON', () {
      expect(
        findings(<String, String>{
          'main.craft': card,
          'tests.json': '{\n  "a": {,\n}',
        }),
        <String>['error invalid-json tests.json:2'],
      );
    });

    test('a state without a component', () {
      expect(
        findings(<String, String>{
          'main.craft': card,
          'tests.json': '{\n  "a": {"title": "x"}\n}',
        }),
        <String>['error invalid-tests tests.json:2'],
      );
    });

    test('a file name that is no library name', () {
      expect(
        findings(<String, String>{'Main-Card.craft': card, 'tests.json': '{}'}),
        <String>['error invalid-library-name Main-Card.craft:null'],
      );
    });
  });

  group('libraries', () {
    test('syntax errors, with a hint', () {
      final Diagnostic d = only(<String, String>{
        'main.craft':
            'import core;\nexport widget A = Text(text: args.a && args.b);',
        'tests.json': '{}',
      });
      expect('${d.code} ${d.line}:${d.column}', 'parse-error 2:37');
      expect(d.hint, contains('and(a: x, b: y)'));
    });

    test('unknown widgets, with a suggestion or advice', () {
      expect(
        libraryFindings(
          'import core;\nexport widget A = Column(children: [\n  Txt(text: "a"),\n'
          '  Container(),\n]);',
        ),
        <String>[
          'error unknown-widget main.craft:3',
          'error unknown-widget main.craft:4',
        ],
      );
      final Diagnostic d = only(<String, String>{
        'main.craft': 'export widget A = Text(text: "a");',
        'tests.json': '{}',
      });
      expect(d.code, 'unknown-widget');
      expect(d.hint, contains('import core;'));
    });

    test('arguments a block, a function or a template does not take', () {
      expect(
        libraryFindings('''
import core;
widget Label = Text(text: args.text);
export widget A = Column(spacing: 8, children: [
  Text(text: concat(a: "x", c: "y")),
  Label(txt: "x"),
]);'''),
        <String>[
          'error unknown-arg main.craft:3',
          'error unknown-arg main.craft:4',
          'warning unknown-arg main.craft:5',
        ],
      );
    });

    test('literals outside their format, and unknown icons', () {
      expect(
        libraryFindings('''
import core;
export widget A = Column(width: "full", children: [
  Text(text: "a", variant: "heading", color: "red"),
  Icon(name: "stars"),
  Row(mainAxisAlignment: "spaceBetween", crossAxisAlignment: "middle", children: []),
]);'''),
        <String>[
          'error invalid-value main.craft:2',
          'error invalid-value main.craft:3',
          'error invalid-value main.craft:3',
          'error unknown-icon main.craft:4',
          'error invalid-value main.craft:5',
        ],
      );
    });

    test('literals of the wrong kind or out of range', () {
      expect(
        libraryFindings('''
import core;
export widget A = Column(gap: "8", children: [
  Box(padding: [1, 2, 3], margin: [4, 8], cornerRadius: 12, border: {width: 1, color: "#FFDADCE0"}),
  Text(text: 5, maxLines: 0),
  Text(text: "t", maxLines: 2, level: 9),
  Checkbox(value: "yes"),
  Slider(value: 0.5, steps: 0),
  Image(url: "https://example.com/a.png", aspectRatio: 0),
  DatePicker(value: "2026-02-30", min: "2026-01-01"),
  Box(border: {width: 1, colour: "#FF000000"}, flex: 1.5),
]);'''),
        <String>[
          'error invalid-value main.craft:2',
          'error invalid-value main.craft:3',
          'error invalid-value main.craft:4',
          'error invalid-value main.craft:5',
          'error invalid-value main.craft:6',
          'error invalid-value main.craft:7',
          'error invalid-value main.craft:8',
          'error invalid-value main.craft:9',
          'error invalid-value main.craft:10',
          'error invalid-value main.craft:10',
        ],
      );
    });

    test('widget, widget list and handler arguments given values', () {
      expect(
        libraryFindings('''
import core;
widget Label = Text(text: args.text);
export widget A = Column(children: [
  Box(child: "label"),
  Button(child: Text(text: "Go"), onPressed: "click"),
  Row(children: Label(text: "one")),
  Column(children: "x"),
  Checkbox(value: true, onChanged: ["a"]),
  LazyList(items: [], builder: "x"),
  Box(child: Label(text: "ok")),
  Row(children: [Label(text: "ok")]),
  Button(child: Text(text: "Go"), onPressed: absent),
]);'''),
        <String>[
          'error wrong-kind main.craft:4',
          'error wrong-kind main.craft:5',
          'error wrong-kind main.craft:6',
          'error wrong-kind main.craft:7',
          'error wrong-kind main.craft:8',
          'error wrong-kind main.craft:9',
        ],
      );
      final Diagnostic d = only(<String, String>{
        'main.craft':
            'import core;\nexport widget A = Row(children: Text(text: "x"));',
        'tests.json': '{}',
      });
      expect(d.hint, 'Wrap it in a list: children: [Text(...)].');
    });

    test('state that the template does not declare', () {
      expect(
        libraryFindings('''
import core;
export widget A { open: false } = Button(
  child: Text(text: state.label),
  onPressed: set state.opened = true,
);
export widget B = Text(text: state.x);'''),
        <String>[
          'error undeclared-state main.craft:4',
          'warning undeclared-state main.craft:3',
          'warning undeclared-state main.craft:6',
        ],
      );
    });

    test('theme, data and media references', () {
      expect(
        libraryFindings('''
import core;
export widget A = Column(children: [
  Text(text: "a", color: theme.color.primary),
  Text(text: data.user.name),
  Text(text: media.dark),
  Text(text: media.width),
]);'''),
        <String>[
          'error theme-reference main.craft:3',
          'error unknown-media main.craft:5',
          'warning data-reference main.craft:4',
        ],
      );
    });

    test('imports, qualified names and unused private widgets', () {
      expect(
        findings(<String, String>{
          'main.craft':
              'import core;\nimport ui;\nimport widgets;\n'
              'widget Unused = Text(text: "x");\n'
              'export widget A = ui::Card(child: Text(text: "a"));',
          'ui.craft':
              'import core;\nexport widget Card = Box(child: args.child);',
          'tests.json': '{}',
        }),
        <String>[
          'error unknown-import main.craft:3',
          'warning unused-widget main.craft:4',
        ],
      );
    });
  });

  group('sample states', () {
    String states(String json) => json.replaceAll("'", '"');

    test('components that are unknown, private or ambiguous', () {
      expect(
        findings(<String, String>{
          'main.craft':
              '$card\nwidget Private = Text(text: "p");\n'
              'export widget Used = Private();',
          'other.craft': card,
          'tests.json': states(
            "{\n'a': {'component': 'Kard'},\n'b': {'component': 'Private'},\n"
            "'c': {'component': 'Card'},\n"
            "'d': {'component': 'Card', '\$library': 'other'}\n}",
          ),
        }),
        <String>[
          'error unknown-component tests.json:2',
          'error component-not-exported tests.json:3',
          'error ambiguous-component tests.json:4',
        ],
      );
    });

    test('properties the template never reads, or of the wrong type', () {
      final List<String> found = findings(<String, String>{
        'main.craft': card,
        'tests.json': states(
          "{'a': {'component': 'Card', 'titel': 'x', 'title': ['x'], "
          "'onGo': 'go'}}",
        ),
      });
      expect(found, <String>[
        'warning unknown-prop tests.json:1',
        'warning prop-type tests.json:1',
        'warning prop-type tests.json:1',
      ]);
    });

    test(r'$state keys the template does not have', () {
      expect(
        findings(<String, String>{
          'main.craft': '$card\nexport widget Plain = Text(text: "p");',
          'tests.json': states(
            "{'a': {'component': 'Card', '\$state': {'close': true}},\n"
            "'b': {'component': 'Plain', '\$state': {'x': 1}}}",
          ),
        }),
        <String>[
          'error state-override tests.json:1',
          'error state-override tests.json:2',
        ],
      );
    });

    test(r'$state changes what renders', () {
      // Only the open state evaluates the regex, whose pattern is invalid.
      const String toggle = '''
import core;
export widget T { open: false } = Column(children: [
  ...if state.open: Text(text: orElse(value: regex(value: "x", pattern: "("), otherwise: "-")),
]);''';
      expect(
        findings(<String, String>{
          'main.craft': toggle,
          'tests.json': states(
            "{'closed': {'component': 'T'}, "
            "'open': {'component': 'T', '\$state': {'open': true}}}",
          ),
        }),
        <String>['error render-error main.craft:3'],
      );
    });

    test('expansion errors, with the template line and the state', () {
      final Diagnostic d = only(<String, String>{
        'main.craft': '''
import core;
export widget A = Column(children: [
  Text(text: "ok"),
  switch args.kind { "text": Text(text: "x") },
]);
export widget B = switch args.kind { "text": Text(text: "x") };''',
        'tests.json': states(
          "{'s': {'component': 'A', 'kind': 'text'}, "
          "'t': {'component': 'B', 'kind': 'other'}}",
        ),
      });
      expect(
        '${d.severity.name} ${d.code} ${d.file}:${d.line} ${d.state}',
        'error render-error main.craft:6 t',
      );
      expect(d.message, startsWith('notAWidget'));
    });

    test('bindings read the state\'s data model', () {
      String project(String pattern) => findings(<String, String>{
        'main.craft': '''
import core;
export widget A = Text(
  text: orElse(value: regex(value: "x", pattern: args.p), otherwise: "-"),
);''',
        'tests.json': states(
          "{'s': {'component': 'A', 'p': {'@path': '/p'}, "
          "'\$data': {'p': '$pattern'}}}",
        ),
      }).join();
      expect(project('x+'), isEmpty);
      expect(project('('), 'error render-error main.craft:3');
    });

    test('state with \$library does not blame another library', () {
      expect(
        findings(<String, String>{
          'a.craft': card,
          'b.craft': 'import core; export widget Other = Text(text: "ok");',
          'tests.json': '{"s": {"\$library": "b", "component": "Card"}}',
        }),
        <String>['error unknown-component tests.json:1'],
      );
    });

    test('\$state exceeding limits reports limit-exceeded', () {
      final String huge = 'a' * 70000;
      final List<String> got = findings(<String, String>{
        'main.craft':
            'import core; export widget Card { note: "" } = '
            'Text(text: state.note);',
        'tests.json':
            '{"big": {"component": "Card", "\$state": {"note": "$huge"}}}',
      });
      expect(got, <String>['error limit-exceeded tests.json:1']);
    });
  });

  test('every code in the README is one the checker reports', () {
    final String readme = File('README.md').readAsStringSync();
    final Set<String> documented = RegExp(
      r'^\| `([a-z-]+)`',
      multiLine: true,
    ).allMatches(readme).map((Match m) => m.group(1)!).toSet();
    final String sources = <String>[
      for (final FileSystemEntity f in Directory(
        'lib',
      ).listSync(recursive: true))
        if (f is File && f.path.endsWith('.dart')) f.readAsStringSync(),
    ].join();
    final Set<String> used = RegExp(r"'([a-z]+(?:-[a-z]+)+)'")
        .allMatches(sources)
        .map((Match m) => m.group(1)!)
        .where(documented.contains)
        .toSet();
    expect(documented, isNotEmpty);
    expect(documented.difference(used), isEmpty);
  });
}
