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

// The conformance harness's file access on Node.js, for `dart test -p node`
// with dart2js or dart2wasm (see harness_io.dart).

import 'dart:js_interop';
import 'dart:js_interop_unsafe';

@JS('require')
external _Fs _require(String module);

@JS('process')
external _Process get _process;

extension type _Fs(JSObject _) implements JSObject {
  external bool existsSync(String path);
  external String readFileSync(String path, String encoding);
  external void mkdirSync(String path, _MkdirOptions options);
  external void appendFileSync(String path, String text);
}

extension type _MkdirOptions._(JSObject _) implements JSObject {
  external factory _MkdirOptions({bool recursive});
}

extension type _Process(JSObject _) implements JSObject {
  external _Fs getBuiltinModule(String module);
  external String cwd();
  external JSObject get env;
  external int get pid;
}

// dart2wasm loads tests as ES modules, which have no global `require`.
final _Fs _fs = _process.has('getBuiltinModule')
    ? _process.getBuiltinModule('fs')
    : _require('fs');

String currentDirectory() => _process.cwd();

bool fileExists(String path) => _fs.existsSync(path);

String readFile(String path) => _fs.readFileSync(path, 'utf8');

String? environment(String name) =>
    _process.env.getProperty<JSString?>(name.toJS)?.toDart;

/// A file name that no other test process uses.
String processFileName(String prefix) => '$prefix-${_process.pid}';

void createDirectory(String path) =>
    _fs.mkdirSync(path, _MkdirOptions(recursive: true));

void appendFile(String path, String text) => _fs.appendFileSync(path, text);
