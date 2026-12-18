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
import 'dart:typed_data';

import 'dependencies.dart';
import 'expansion.dart';
import 'name_resolution.dart';
import 'rfw/binary.dart';
import 'rfw/model.dart';
import 'rfw/text.dart';
import 'template_registry.dart';

/// How the bytes of a [LoadedLibrary] are encoded.
enum LibraryFormat {
  /// The text format, in UTF-8.
  text,

  /// The binary format.
  binary,
}

/// What a fetch gives for a library: its source and its dependency
/// declaration.
final class LoadedLibrary {
  /// Creates a fetched library.
  const LoadedLibrary(
    this.bytes, {
    this.format = LibraryFormat.text,
    this.dependencies = const LibraryDependencies(),
  });

  /// The source as fetched, which [CraftLibraryLoader.digests] checks.
  final Uint8List bytes;
  final LibraryFormat format;
  final LibraryDependencies dependencies;
}

/// Fetches template libraries into a registry: marks each pending while it
/// loads, then registers it, or marks it failed.
class CraftLibraryLoader {
  /// Creates a loader that fetches with [fetch] into [registry].
  ///
  /// When [digests] has an expected digest for a library, its bytes must
  /// pass [verify] (for example a SHA-256 check with `package:crypto`, which
  /// this package does not depend on) or the library fails to load.
  CraftLibraryLoader(
    this.registry, {
    required this.fetch,
    this.digests = const <LibraryName, String>{},
    this.verify,
    this.timeout = const Duration(seconds: 30),
    this.onError,
  }) {
    if (digests.isNotEmpty && verify == null) {
      throw ArgumentError.value(verify, 'verify', 'Required with digests');
    }
  }

  final TemplateRegistry registry;
  final Future<LoadedLibrary> Function(LibraryName name) fetch;
  final Map<LibraryName, String> digests;
  final bool Function(Uint8List bytes, String expectedDigest)? verify;
  final Duration timeout;

  /// Receives why a library failed to load.
  final void Function(LibraryName name, Object error)? onError;

  final Map<LibraryName, Future<bool>> _inFlight =
      <LibraryName, Future<bool>>{};

  /// Loads the libraries that [expansion] is waiting for.
  Future<bool> loadPending(Expansion expansion) =>
      loadAll(expansion.pendingLibraries);

  /// Loads each of [names], such as a prefetch list; true when all of them
  /// registered.
  Future<bool> loadAll(Iterable<LibraryName> names) async =>
      (await Future.wait(names.map(load))).every((bool ok) => ok);

  /// Loads [name] unless a template library of that name is registered;
  /// concurrent calls share one fetch. True when it registered.
  Future<bool> load(LibraryName name) {
    if (registry.templateLibraryNames.contains(name)) {
      return Future<bool>.value(true);
    }
    // The callback returns nothing: whenComplete would wait for a future.
    return _inFlight[name] ??= _load(name).whenComplete(() {
      _inFlight.remove(name);
    });
  }

  Future<bool> _load(LibraryName name) async {
    if (registry.loadState(name) != LibraryLoadState.pending) {
      registry.setPendingLibrary(name);
    }
    try {
      final LoadedLibrary loaded = await fetch(name).timeout(timeout);
      if (digests[name] case final String digest
          when !verify!(loaded.bytes, digest)) {
        throw FormatException('Library $name does not match its digest.');
      }
      registry.setTemplateLibrary(
        name,
        _parse(loaded),
        dependencies: loaded.dependencies,
      );
      return true;
    } on Object catch (error) {
      registry.setFailedLibrary(name);
      onError?.call(name, error);
      return false;
    }
  }

  RemoteWidgetLibrary _parse(LoadedLibrary loaded) => switch (loaded.format) {
    LibraryFormat.text => parseLibraryFile(
      utf8.decode(loaded.bytes),
      limits: registry.limits,
    ),
    LibraryFormat.binary => decodeLibraryBlob(
      loaded.bytes,
      limits: registry.limits,
    ),
  };
}
