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

// Fuzzes the binary decoders with mutations of the conformance blobs: bit
// flips, other bytes, truncation, lengths and counts made larger, splices of
// two blobs, and repeated or dropped chunks. Decoding must give a library or
// a value, or fail with a BlobFormatException (the `craft_binary_format`
// and `craft_limits` blueprints); it must take a bounded time; and what it
// gives must be proportional to the blob and encode back to the same.

import 'dart:math';
import 'dart:typed_data';

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:test/test.dart';

import 'corpus.dart';
import 'fuzz_support.dart';

/// Counts and lengths, as 8 little-endian bytes, that a mutation writes over
/// a length field: 2^16, 2^24, 2^31, 2^32, 2^40, 2^52, 2^62, 2^63 - 1, -1 and
/// -2^63 (written as bytes, which JavaScript numbers can't all hold).
const List<List<int>> _inflated = <List<int>>[
  <int>[0, 0, 1, 0, 0, 0, 0, 0],
  <int>[0, 0, 0, 1, 0, 0, 0, 0],
  <int>[0, 0, 0, 0x80, 0, 0, 0, 0],
  <int>[0, 0, 0, 0, 1, 0, 0, 0],
  <int>[0, 0, 0, 0, 0, 1, 0, 0],
  <int>[0, 0, 0, 0, 0, 0, 0x10, 0],
  _twoTo62,
  <int>[0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0x7F],
  <int>[0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF],
  <int>[0, 0, 0, 0, 0, 0, 0, 0x80],
];

const List<int> _twoTo62 = <int>[0, 0, 0, 0, 0, 0, 0, 0x40];

/// [blob] mutated once or twice.
Uint8List mutateBlob(Random random, Uint8List blob, List<Uint8List> corpus) {
  List<int> bytes = List<int>.of(blob);
  for (int n = 1 + random.nextInt(3) ~/ 2; n > 0; n -= 1) {
    bytes = _mutateOnce(random, bytes, corpus);
  }
  return Uint8List.fromList(bytes);
}

List<int> _mutateOnce(Random random, List<int> bytes, List<Uint8List> corpus) {
  final int length = bytes.length;
  // Mostly past the 8-byte header, which most mutations would otherwise
  // just make invalid.
  int at() => length > 8 && random.nextInt(8) > 0
      ? 8 + random.nextInt(length - 8)
      : random.nextInt(max(1, length));
  switch (random.nextInt(8)) {
    case 0 when length > 0:
      final int i = at();
      return bytes..[i] ^= 1 << random.nextInt(8);
    case 1 when length > 0:
      // Tags are small numbers.
      final int i = at();
      return bytes
        ..[i] = random.nextBool() ? random.nextInt(0x20) : random.nextInt(256);
    case 2:
      return bytes.sublist(0, at());
    case 3:
      return _inflate(random, bytes);
    case 4:
      final Uint8List other = corpus[random.nextInt(corpus.length)];
      return <int>[
        ...bytes.sublist(0, at()),
        ...other.sublist(random.nextInt(max(1, other.length))),
      ];
    case 5 when length > 0:
      final int start = at();
      final int end = min(length, start + 1 + random.nextInt(16));
      return <int>[
        ...bytes.sublist(0, end),
        for (int i = 0; i < 1 + random.nextInt(4); i += 1)
          ...bytes.sublist(start, end),
        ...bytes.sublist(end),
      ];
    case 6 when length > 0:
      final int start = at();
      final int end = min(length, start + 1 + random.nextInt(16));
      return <int>[...bytes.sublist(0, start), ...bytes.sublist(end)];
    default:
      final int i = random.nextInt(length + 1);
      return <int>[
        ...bytes.sublist(0, i),
        for (int j = 0; j < 1 + random.nextInt(9); j += 1) random.nextInt(256),
        ...bytes.sublist(i),
      ];
  }
}

/// Makes a length field larger: an 8-byte little-endian integer that fits in
/// the rest of the blob becomes a bit larger or much larger.
List<int> _inflate(Random random, List<int> bytes) {
  final List<int> fields = <int>[
    for (int i = 8; i + 8 <= bytes.length; i += 1)
      if (_int64(bytes, i) case final int v
          when v >= 0 && v <= bytes.length - i - 8)
        i,
  ];
  if (fields.isEmpty) return bytes;
  final int i = fields[random.nextInt(fields.length)];
  final List<int> field = random.nextBool()
      ? _bytesOf(_int64(bytes, i) + 1 + random.nextInt(64))
      : _inflated[random.nextInt(_inflated.length)];
  return bytes..setRange(i, i + 8, field);
}

/// [value], at least 0 and below 2^53, as 8 little-endian bytes.
List<int> _bytesOf(int value) => <int>[
  for (int j = 0; j < 8; j += 1) (value ~/ pow(256, j)) % 256,
];

/// The 8 bytes at [i], little-endian; exact up to 2^53 also on the web.
int _int64(List<int> bytes, int i) {
  int value = 0;
  for (int j = 7; j >= 0; j -= 1) {
    value = value * 256 + bytes[i + j];
  }
  return value;
}

/// Decodes [blob] both ways and checks what each gives; returns how many
/// ways it decoded.
int checkDecoding(Uint8List blob, String reason) {
  int decodings = 0;
  for (final bool library in <bool>[true, false]) {
    final Stopwatch watch = Stopwatch()..start();
    try {
      if (library) {
        final RemoteWidgetLibrary decoded = decodeLibraryBlob(blob);
        _checkLibrary(decoded, blob, reason);
      } else {
        final Object decoded = decodeDataBlob(blob);
        _checkData(decoded, blob, reason);
      }
      decodings += 1;
    } on BlobFormatException {
      // The documented failure.
    } on Object catch (error, stack) {
      fail(
        '${library ? 'decodeLibraryBlob' : 'decodeDataBlob'} threw '
        '${error.runtimeType}: $error\n$stack\n$reason',
      );
    }
    expect(watch.elapsed, lessThan(operationBound(500)), reason: reason);
  }
  return decodings;
}

/// Each node takes at least one byte of a blob, so a decoded library or
/// value holds no more nodes than the blob has bytes, and encoding it gives
/// a blob of about the same size, which decodes to the same; except that a
/// library holding a skipped extension value (missing) has no encoding, and
/// an empty initial state decodes as none (`craft_binary_format`,
/// requirements 7, 9 and 11).
void _checkLibrary(RemoteWidgetLibrary decoded, Uint8List blob, String reason) {
  final Map<String, Object?> form = canonicalLibrary(decoded);
  final Uint8List encoded;
  try {
    encoded = encodeLibraryBlob(decoded);
  } on StateError {
    expect(canonical(form), contains('"missing"'), reason: reason);
    return;
  }
  // An RFW blob has no version header (4 bytes) and no flags (8 bytes per
  // declaration), which the encoder writes.
  expect(
    encoded.length,
    lessThanOrEqualTo(blob.length + 4 + 8 * decoded.widgets.length),
    reason: reason,
  );
  if (!exactNumbers(form)) return;
  expect(
    canonical(canonicalLibrary(decodeLibraryBlob(encoded))),
    canonical(_withoutEmptyStates(form)),
    reason: reason,
  );
}

Map<String, Object?> _withoutEmptyStates(Map<String, Object?> library) =>
    <String, Object?>{
      ...library,
      'widgets': <Object?>[
        for (final Object? widget in library['widgets']! as List<Object?>)
          <String, Object?>{
            for (final MapEntry<String, Object?> e
                in (widget! as Map<String, Object?>).entries)
              if (!(e.key == 'state' &&
                  (e.value! as Map<Object?, Object?>).isEmpty))
                e.key: e.value,
          },
      ],
    };

void _checkData(Object decoded, Uint8List blob, String reason) {
  final Uint8List encoded = encodeDataBlob(decoded);
  expect(encoded.length, lessThanOrEqualTo(blob.length + 4), reason: reason);
  if (!exactNumbers(canonicalValue(decoded))) return;
  expect(
    canonical(decodeDataBlob(encoded)),
    canonical(decoded),
    reason: reason,
  );
}

String _hex(Uint8List blob) =>
    blob.map((int b) => b.toRadixString(16).padLeft(2, '0')).join(' ');

void main() {
  test('the corpus has blobs', () {
    expect(blobCorpus.length, greaterThan(50));
    for (final Uint8List blob in blobCorpus) {
      checkDecoding(blob, _hex(blob));
    }
  });

  test('mutated blobs decode or fail with a BlobFormatException', () {
    final List<Uint8List> corpus = blobCorpus;
    final int iterations = fuzzIterations(onTheWeb ? 10000 : 60000);
    final Stopwatch watch = Stopwatch()..start();
    int decoded = 0;
    for (int seed = fuzzSeed; seed < fuzzSeed + iterations; seed += 1) {
      final Random random = Random(seed);
      final Uint8List blob = mutateBlob(
        random,
        corpus[random.nextInt(corpus.length)],
        corpus,
      );
      decoded += checkDecoding(blob, 'seed $seed: ${_hex(blob)}');
    }
    print(
      'decoder fuzz: $iterations blobs, $decoded decodings, '
      'in ${watch.elapsed}',
    );
    // Enough mutations must still decode for the checks of what decoding
    // gives to run.
    expect(decoded, greaterThan(iterations ~/ 20));
  }, timeout: const Timeout(Duration(minutes: 30)));

  test('lengths and counts beyond the blob fail before allocating', () {
    // A blob that claims 2^62 elements, at each length field of each blob.
    for (final Uint8List blob in blobCorpus) {
      for (int i = 8; i + 8 <= blob.length; i += 1) {
        if (_int64(blob, i) case final int v
            when v >= 0 && v <= blob.length - i - 8) {
          final Uint8List inflated = Uint8List.fromList(blob)
            ..setRange(i, i + 8, _twoTo62);
          checkDecoding(inflated, 'at $i: ${_hex(inflated)}');
        }
      }
    }
  }, timeout: const Timeout(Duration(minutes: 30)));
}
