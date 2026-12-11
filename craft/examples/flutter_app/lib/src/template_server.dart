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

import 'package:a2ui_craft/a2ui_craft.dart';
import 'package:flutter/services.dart';

/// Stands in for a server that serves template libraries compiled to Craft's
/// binary format. A real server compiles them when it builds or publishes
/// them (with the same [encodeLibraryBlob]); this one compiles the text
/// sources in the assets on request, so the example needs no generated files.
class FakeTemplateServer {
  FakeTemplateServer(this.bundle);

  final AssetBundle bundle;

  /// The compiled bytes of [library], from `assets/templates/<name>.craft`.
  Future<Uint8List> download(LibraryName library) async {
    final String source = await bundle.loadString(
      'assets/templates/${library.parts.join('.')}.craft',
    );
    return encodeLibraryBlob(parseLibraryFile(source));
  }
}
