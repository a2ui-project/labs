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

// The file access of the conformance harness, on the VM (dart:io) and on
// Node.js (its fs module), so the suites also run compiled to JavaScript and
// to WebAssembly.

export 'harness_io_node.dart' if (dart.library.io) 'harness_io_vm.dart';
