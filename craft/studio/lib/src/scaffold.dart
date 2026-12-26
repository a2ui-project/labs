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

import 'dart:io';

import 'package:path/path.dart' as p;

import 'check/project.dart';

/// The library name `init` gives a project in [dir]: the directory's name,
/// made a valid library name.
String starterLibraryName(String dir) {
  final String name = p
      .basename(p.absolute(dir))
      .toLowerCase()
      .replaceAll(RegExp('[^a-z0-9_]+'), '_')
      .replaceAll(RegExp('^[^a-z]+|_+\$'), '');
  return name.isEmpty || name == 'core' ? 'main' : name;
}

/// A working starter template: a card with a local show/hide toggle.
const String starterTemplate = '''
import core;

// A task card. The agent passes the task's fields and an action for "Done";
// whether the notes show is local state.
export widget TaskCard { open: false } = Box(
  width: "fill",
  padding: 16,
  cornerRadius: 12,
  border: {width: 1, color: "#FFDADCE0"},
  child: Column(gap: 8, crossAxisAlignment: "stretch", children: [
    Row(gap: 8, crossAxisAlignment: "center", children: [
      Icon(name: "check", label: "Task"),
      Box(flex: 1, child: Text(text: args.title, variant: "title")),
      Text(text: args.due, variant: "caption"),
    ]),
    ...if state.open: Text(text: orElse(value: args.notes, otherwise: "No notes")),
    Row(gap: 8, mainAxisAlignment: "end", children: [
      Button(
        variant: "text",
        child: Text(text: switch state.open { true: "Hide notes", default: "Show notes" }),
        onPressed: set state.open = not(value: state.open),
      ),
      Button(child: Text(text: "Done"), onPressed: args.onDone),
    ]),
  ]),
);
''';

/// Sample states for [starterTemplate].
const String starterTests = '''
{
  "short": {
    "component": "TaskCard",
    "title": "Book flights",
    "due": "Today",
    "onDone": {"event": {"name": "done"}}
  },
  "notes-open": {
    "component": "TaskCard",
    "title": "Renew the passport before the trip to Lisbon in March",
    "due": "Fri, Mar 6",
    "notes": "Bring two photos and the old passport.",
    "onDone": {"event": {"name": "done"}},
    "\$state": {"open": true}
  }
}
''';

/// Writes a starter project to [dir]: a library, `tests.json` and a
/// `.gitignore` for render output. Returns the files written, or null when
/// [dir] already has project files and [force] is false.
List<String>? scaffold(String dir, {bool force = false}) {
  final String library = '${starterLibraryName(dir)}.craft';
  final Map<String, String> files = <String, String>{
    library: starterTemplate,
    testsFile: starterTests,
    '.gitignore': '.craft-studio/\n',
  };
  final Directory d = Directory(dir);
  if (!force &&
      d.existsSync() &&
      d.listSync().any(
        (FileSystemEntity e) =>
            e.path.endsWith('.craft') || p.basename(e.path) == testsFile,
      )) {
    return null;
  }
  d.createSync(recursive: true);
  return <String>[
    for (final MapEntry<String, String> f in files.entries)
      (File(p.join(dir, f.key))..writeAsStringSync(f.value)).path,
  ];
}
