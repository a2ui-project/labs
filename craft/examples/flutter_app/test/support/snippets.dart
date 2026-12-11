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

// Reads the fenced code blocks of a Markdown file, so tests can check and run
// the snippets of the docs.

import 'dart:io';

/// A fenced code block: its language, the other words of its info string,
/// its code and where it starts.
class Snippet {
  const Snippet(this.file, this.line, this.language, this.tags, this.code);

  final String file;
  final int line;
  final String language;
  final List<String> tags;
  final String code;

  @override
  String toString() => '$file:$line ($language)';
}

final RegExp _fence = RegExp(r'^( *)```(.*)$');

/// The fenced code blocks of the Markdown file at [path].
List<Snippet> snippetsOf(String path) {
  final List<String> lines = File(path).readAsLinesSync();
  final List<Snippet> snippets = <Snippet>[];
  for (int i = 0; i < lines.length; i++) {
    final RegExpMatch? open = _fence.firstMatch(lines[i]);
    if (open == null) continue;
    final String indent = open[1]!;
    final List<String> info = open[2]!.trim().split(RegExp(r'\s+'));
    final List<String> code = <String>[];
    final int start = i + 1;
    for (i++; !lines[i].startsWith('$indent```'); i++) {
      code.add(
        lines[i].startsWith(indent)
            ? lines[i].substring(indent.length)
            : lines[i],
      );
    }
    snippets.add(
      Snippet(path, start, info.first, info.skip(1).toList(), code.join('\n')),
    );
  }
  return snippets;
}

/// The one snippet in [path] of [language] whose code contains [text].
Snippet snippetWith(String path, String language, String text) => snippetsOf(
  path,
).singleWhere((Snippet s) => s.language == language && s.code.contains(text));

/// Whether [code] appears in [file] as whole lines, all indented alike.
bool containsLines(String file, String code) {
  final List<String> haystack = file.split('\n');
  final List<String> needle = code.split('\n');
  for (int start = 0; start + needle.length <= haystack.length; start++) {
    final String first = haystack[start];
    if (!first.endsWith(needle.first)) continue;
    final String indent = first.substring(
      0,
      first.length - needle.first.length,
    );
    if (indent.trim().isNotEmpty) continue;
    bool all = true;
    for (int j = 1; j < needle.length && all; j++) {
      final String expected = needle[j].isEmpty ? '' : '$indent${needle[j]}';
      all = haystack[start + j] == expected;
    }
    if (all) return true;
  }
  return false;
}
