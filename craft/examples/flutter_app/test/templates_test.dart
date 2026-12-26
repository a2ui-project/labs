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

// The template sources in assets/templates: each parses, registers with the
// shipped building blocks, names only widgets and functions that exist with
// arguments the blocks take, survives the binary round trip, and offers the
// agent the components and properties the screens rely on.

import 'dart:io';

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:a2ui_craft_building_blocks/a2ui_craft_building_blocks.dart';
import 'package:craft_example/src/craft_host.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/template_lint.dart';

/// Every library the app registers, by name, with its source.
Map<LibraryName, String> _sources() => <LibraryName, String>{
  for (final LibraryName name in <LibraryName>[
    ...assetLibraries.keys,
    ...downloadedLibraries,
  ])
    name: File(
      'assets/templates/${name.parts.join('.')}.craft',
    ).readAsStringSync(),
};

TemplateRegistry _registry(Map<LibraryName, RemoteWidgetLibrary> libraries) {
  final TemplateRegistry registry = TemplateRegistry(limits: CraftHost.limits)
    ..setPrimitiveLibrary(coreLibrary, craftBuildingBlocks());
  libraries.forEach(registry.setTemplateLibrary);
  return registry;
}

void main() {
  final Map<LibraryName, String> sources = _sources();
  final Map<LibraryName, RemoteWidgetLibrary> libraries =
      <LibraryName, RemoteWidgetLibrary>{
        for (final MapEntry<LibraryName, String> s in sources.entries)
          s.key: parseLibraryFile(s.value, limits: CraftHost.limits),
      };

  test('every source file is registered by the app', () {
    expect(
      Directory(
        'assets/templates',
      ).listSync().map((FileSystemEntity f) => f.uri.pathSegments.last).toSet(),
      <String>{for (final LibraryName name in sources.keys) '$name.craft'},
    );
  });

  test('every library is available with every component', () {
    final TemplateRegistry registry = _registry(libraries);
    for (final LibraryName name in libraries.keys) {
      final LibraryAvailability availability = registry.availability(name)!;
      expect(availability.available, isTrue, reason: '$name');
      expect(availability.unmet, isEmpty, reason: '$name');
      for (final MapEntry<String, ComponentAvailability> c
          in availability.components.entries) {
        expect(c.value.available, isTrue, reason: '$name::${c.key}');
      }
    }
  });

  test('every call names a widget or a function, with arguments the blocks '
      'take', () {
    final TemplateRegistry registry = _registry(libraries);
    for (final MapEntry<LibraryName, RemoteWidgetLibrary> l
        in libraries.entries) {
      expect(
        lintLibrary(registry, l.key, l.value),
        isEmpty,
        reason: '${l.key}',
      );
    }
  });

  test('the lint catches unknown names and arguments', () {
    final LibraryName name = const LibraryName(<String>['typos']);
    final RemoteWidgetLibrary library = parseLibraryFile('''
      import core;
      widget A = Column(children: [Txt(text: "a"), Text(txt: "b")]);
    ''');
    final TemplateRegistry registry = _registry(
      <LibraryName, RemoteWidgetLibrary>{name: library},
    );
    expect(lintLibrary(registry, name, library), <String>[
      'typos::A: Txt is neither a widget nor a function',
      'typos::A: Text takes no argument txt',
    ]);
  });

  test('every library survives the binary round trip', () {
    for (final MapEntry<LibraryName, RemoteWidgetLibrary> l
        in libraries.entries) {
      final RemoteWidgetLibrary decoded = decodeLibraryBlob(
        encodeLibraryBlob(l.value),
        limits: CraftHost.limits,
      );
      expect(
        canonicalLibrary(decoded),
        canonicalLibrary(l.value),
        reason: '${l.key}',
      );
    }
  });

  test('the catalogs offer the components and properties the agent uses', () {
    final TemplateRegistry registry = _registry(libraries);
    final Map<String, Object?> interfaces = <String, Object?>{
      for (final LibraryName name in catalogIds.keys)
        for (final MapEntry<String, TemplateInterface> c in templateInterfaces(
          registry,
          name,
        ).entries)
          c.key: <String, Object?>{
            for (final MapEntry<String, ArgKind> p
                in c.value.properties.entries)
              p.key: p.value.name,
            if (c.value.checkable) '@checks': true,
          },
    };
    // `status`, `from`, `to` and the details reach the template through
    // switches, parts and `orElse`, which give no kind: they are values.
    expect(interfaces, <String, Object?>{
      'FlightCard': <String, Object?>{
        'airline': 'string',
        'flightNumber': 'string',
        'status': 'value',
        'from': 'value',
        'departs': 'string',
        'to': 'value',
        'arrives': 'string',
        'terminal': 'value',
        'gate': 'value',
        'seat': 'value',
        'delayMinutes': 'value',
        'onChange': 'action',
      },
      'SettingsPage': <String, Object?>{
        'title': 'string',
        'sections': 'children',
        'onSave': 'action',
      },
      'SettingsSection': <String, Object?>{
        'title': 'string',
        'subtitle': 'string',
        'rows': 'children',
      },
      'ToggleRow': <String, Object?>{
        'label': 'string',
        'value': 'boolean',
        'description': 'string',
      },
      'SelectRow': <String, Object?>{
        'label': 'string',
        'value': 'string',
        'options': 'value',
      },
      'TextRow': <String, Object?>{
        'label': 'string',
        'value': 'string',
        'type': 'string',
        '@checks': true,
      },
      'DangerZone': <String, Object?>{
        'title': 'string',
        'description': 'string',
        'confirmWord': 'string',
        'actionLabel': 'string',
      },
      'AccessRequestForm': <String, Object?>{
        'mode': 'string',
        'tier': 'string',
        'owners': 'string',
        'count': 'string',
        'startDate': 'string',
        'endDate': 'string',
        'detail': 'string',
        'consent': 'boolean',
      },
    });
  });
}
