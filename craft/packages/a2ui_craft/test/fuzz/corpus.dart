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

// The seeds of the decoder and parser fuzz tests: every blob and every
// source in the conformance suites, and the blobs of the sources that parse.

import 'dart:typed_data';

import 'package:a2ui_craft/a2ui_craft.dart';

import '../conformance/conformance_harness.dart';
import '../conformance/suite_registry.dart';

/// The keys of a case whose strings are not sources.
const Set<String> _prose = <String>{
  'name',
  'description',
  'action',
  'features',
  'requirement',
  'message',
};

/// The strings of the conformance suites that may be sources, and their
/// blobs (written in `hex`).
final ({List<String> sources, List<Uint8List> blobs}) _suiteInputs = () {
  final Set<String> sources = <String>{};
  final List<Uint8List> blobs = <Uint8List>[];
  void visit(Object? node, String? key) {
    switch (node) {
      case String() when key == 'hex':
        blobs.add(hexBytes(node));
      case String() when !_prose.contains(key) && node.length > 2:
        sources.add(node);
      case List<Object?>():
        for (final Object? e in node) {
          visit(e, key);
        }
      case Map<String, Object?>():
        for (final MapEntry<String, Object?> e in node.entries) {
          if (!_prose.contains(e.key)) visit(e.value, e.key);
        }
    }
  }

  for (final String suite in craftSuites.keys) {
    visit(loadConformanceSuite(suite), null);
  }
  return (sources: sources.toList(), blobs: blobs);
}();

/// The sources of the conformance suites: libraries and data files, valid
/// and not.
List<String> get sourceCorpus => _suiteInputs.sources;

/// The blobs of the conformance suites, valid and not, and the blobs of
/// their sources that parse.
final List<Uint8List> blobCorpus = <Uint8List>[
  ..._suiteInputs.blobs,
  for (final String source in sourceCorpus) ..._encoded(source),
];

/// The blobs of [source] as a library and as a data file, where it parses
/// and encodes (a string with an unpaired surrogate has no encoding).
List<Uint8List> _encoded(String source) => <Uint8List>[
  ?_tryEncode(() => encodeLibraryBlob(parseLibraryFile(source))),
  ?_tryEncode(() => encodeDataBlob(parseDataFile(source))),
];

Uint8List? _tryEncode(Uint8List Function() encode) {
  try {
    return encode();
  } on ParserException {
    return null;
  } on StateError {
    return null;
  }
}

/// The bytes written in [hex]: pairs of hex digits, with `#` comments.
Uint8List hexBytes(String hex) {
  final String digits = hex
      .split('\n')
      .map((String line) => line.split('#').first)
      .join()
      .replaceAll(RegExp(r'\s'), '');
  return Uint8List.fromList(<int>[
    for (int i = 0; i + 1 < digits.length; i += 2)
      int.parse(digits.substring(i, i + 2), radix: 16),
  ]);
}
