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

/// The `craft-studio` command line: check, render and watch Craft projects.
///
/// Experimental: the commands and their output will change.
library;

export 'src/cli.dart' show ExitCode, buildRunner, runCli;
export 'src/matrix.dart';
export 'src/render/render_client.dart'
    show FlutterWorker, RenderUnavailable, defaultRenderDir, renderProject;
export 'src/preview/access.dart' show PreviewAccess;
export 'src/preview/server.dart' show PreviewServer, defaultPreviewPort;
export 'src/scaffold.dart' show scaffold;
export 'src/watch.dart' show watchProject;
