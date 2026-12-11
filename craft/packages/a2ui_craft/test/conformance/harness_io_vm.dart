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

// The conformance harness's file access on the VM (see harness_io.dart).

import 'dart:io';
import 'dart:isolate';

String currentDirectory() => Directory.current.absolute.path;

bool fileExists(String path) => File(path).existsSync();

String readFile(String path) => File(path).readAsStringSync();

String? environment(String name) => Platform.environment[name];

/// A file name that no other test process or isolate uses.
String processFileName(String prefix) =>
    '$prefix-$pid-${Isolate.current.hashCode}';

void createDirectory(String path) =>
    Directory(path).createSync(recursive: true);

void appendFile(String path, String text) =>
    File(path).writeAsStringSync(text, mode: FileMode.append, flush: true);
