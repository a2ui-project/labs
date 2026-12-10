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

// The blocks and their metadata (craft_building_blocks requirement 1),
// checked against the blueprint's tables, and the schemas they derive
// (craft_a2ui_integration requirement 2).

import 'dart:io';

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:a2ui_craft_building_blocks/a2ui_craft_building_blocks.dart';
import 'package:a2ui_craft_building_blocks/src/icons.dart';
import 'package:a2ui_craft_flutter/a2ui_craft_flutter.dart';
import 'package:flutter_test/flutter_test.dart';

final String _blueprint = File(
  '../../blueprints/features/craft_building_blocks.blueprint.md',
).readAsStringSync();

/// The section of requirement [n] of the blueprint.
String _requirement(int n) {
  final int start = _blueprint.indexOf('### **$n. ');
  final int end = _blueprint.indexOf(RegExp(r'\n### |\n---'), start + 1);
  return _blueprint.substring(start, end);
}

/// The arguments and kinds of each block in requirement 1's table.
Map<String, Map<String, String>> _table() {
  final RegExp row = RegExp(r'^\| `(\w+)` +\| (.+?) +\|$', multiLine: true);
  final RegExp arg = RegExp(r'`(\w+)` \((\w+)\)');
  return <String, Map<String, String>>{
    for (final RegExpMatch m in row.allMatches(_requirement(1)))
      m[1]!: <String, String>{
        for (final RegExpMatch a in arg.allMatches(m[2]!)) a[1]!: a[2]!,
      },
  };
}

/// The text arguments of each block that has them, from requirement 1.
Map<String, List<String>> _textArguments() {
  final String bullet = _requirement(
    1,
  ).split('**text arguments**')[1].split('\n')[0];
  final String list = bullet.split(': ').skip(1).join(': ').split('. ')[0];
  return <String, List<String>>{
    for (final String entry in list.split('; '))
      entry.split(':')[0].replaceAll('`', ''): <String>[
        for (final RegExpMatch m in RegExp(
          r'`(\w+)`',
        ).allMatches(entry.split(':')[1]))
          m[1]!,
      ],
  };
}

Map<String, Object?> _ref(String type) => <String, Object?>{
  r'$ref': 'common_types.json#/\$defs/$type',
};

void main() {
  test('the blocks and their argument kinds are those of the blueprint', () {
    final Map<String, Map<String, String>> table = _table();
    expect(table, hasLength(19));
    expect(buildingBlocks.keys, table.keys);
    for (final MapEntry<String, Map<String, String>> block in table.entries) {
      expect(buildingBlocks[block.key]!.args, block.value, reason: block.key);
    }
  }, testOn: 'vm');

  test('the text arguments are those of the blueprint', () {
    final Map<String, List<String>> text = _textArguments();
    expect(text, hasLength(11));
    expect(buildingBlockTextArguments, text);
    for (final MapEntry<String, List<String>> block in text.entries) {
      for (final String arg in block.value) {
        expect(buildingBlocks[block.key]!.args, contains(arg));
      }
    }
  }, testOn: 'vm');

  test('the library has every block with the metadata {args: kinds} and '
      'its text arguments', () {
    final PrimitiveWidgetLibrary library = craftBuildingBlocks();
    expect(library.widgetNames, buildingBlocks.keys);
    for (final String name in buildingBlocks.keys) {
      expect(library.widgetMeta[name], <String, Object?>{
        'args': buildingBlocks[name]!.args,
        if (buildingBlockTextArguments[name] case final List<String> text)
          'text': text,
      });
    }
    const Set<String> kinds = <String>{
      'widget',
      'widgets',
      'handler',
      'string',
      'number',
      'boolean',
      'value',
      'builder',
    };
    for (final BuildingBlock block in buildingBlocks.values) {
      expect(block.args.values.toSet().difference(kinds), isEmpty);
    }
  });

  test('the icon names are those of the blueprint', () {
    final String list = _requirement(7).split('(v1.0): ')[1].split('.\n')[0];
    final List<String> names = <String>[
      for (final RegExpMatch m in RegExp(r'`(\w+)`').allMatches(list)) m[1]!,
    ];
    expect(names, hasLength(59));
    expect(iconGlyphs.keys, names);
  }, testOn: 'vm');

  test('templates passing their arguments to blocks get typed schemas', () {
    final TemplateRegistry registry = TemplateRegistry()
      ..setPrimitiveLibrary(coreLibrary, craftBuildingBlocks())
      ..setTemplateLibrary(
        const LibraryName(<String>['main']),
        parseLibraryFile('''
          import core;
          export widget Panel = Column(children: [
            Text(text: args.title, maxLines: args.lines),
            Checkbox(value: args.on, onChanged: args.setOn),
            Slider(value: args.level, onChanged: args.setLevel),
            Button(child: args.content, onPressed: args.onGo),
            Row(children: args.items),
            Box(width: args.w, padding: args.pad),
            LazyList(items: args.rows, builder: (r) => Text(text: r.name)),
          ]);
        '''),
      );
    final Map<String, Object?> schema = templateCatalogSchemas(
      registry,
      const LibraryName(<String>['main']),
    )['Panel']!;
    final Map<String, Object?> props =
        ((schema['allOf']! as List<Object?>).last!
                as Map<String, Object?>)['properties']!
            as Map<String, Object?>;
    expect(props, <String, Object?>{
      'component': <String, Object?>{'const': 'Panel'},
      'title': _ref('DynamicString'),
      'lines': _ref('DynamicNumber'),
      'on': _ref('DynamicBoolean'),
      'level': _ref('DynamicNumber'),
      'content': _ref('Child'),
      'onGo': _ref('Action'),
      'items': _ref('ChildList'),
      'w': _ref('DynamicValue'),
      'pad': _ref('DynamicValue'),
      'rows': _ref('DynamicValue'),
    });
  });
}
