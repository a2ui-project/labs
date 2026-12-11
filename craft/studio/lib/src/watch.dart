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
import 'dart:io';

import 'package:path/path.dart' as p;
import 'package:watcher/watcher.dart';

import 'check/project.dart';

/// Calls [onChange] with the project files in [dir] that changed (after a
/// short quiet time), one call at a time, until cancelled. Completes once the
/// watcher is ready, so that no change made afterwards is missed.
///
/// An error from [onChange] goes to [onError] (by default printed to
/// stderr), and later changes are still reported.
Future<StreamSubscription<WatchEvent>> watchProject(
  String dir,
  Future<void> Function(List<String> changed) onChange, {
  void Function(Object error, StackTrace stack)? onError,
}) async {
  final void Function(Object, StackTrace) report =
      onError ?? (Object e, StackTrace _) => stderr.writeln('craft-studio: $e');
  Timer? debounce;
  bool cancelled = false;
  final Set<String> changed = <String>{};
  Future<void> running = Future<void>.value();
  final DirectoryWatcher watcher = DirectoryWatcher(dir);
  final StreamSubscription<WatchEvent> source = watcher.events
      .where(
        (WatchEvent e) =>
            p.equals(p.dirname(e.path), dir) &&
            (e.path.endsWith('.craft') || p.basename(e.path) == testsFile),
      )
      .listen((WatchEvent e) {
        changed.add(p.basename(e.path));
        debounce?.cancel();
        debounce = Timer(const Duration(milliseconds: 150), () {
          if (cancelled) return;
          final List<String> files = changed.toList()..sort();
          changed.clear();
          running = running.then((_) async {
            if (cancelled) return;
            try {
              await onChange(files);
            } on Object catch (e, st) {
              report(e, st);
            }
          });
        });
      });
  // The returned subscription's cancel also stops a pending debounce.
  final StreamController<WatchEvent> controller = StreamController<WatchEvent>(
    onCancel: () {
      cancelled = true;
      debounce?.cancel();
      return source.cancel();
    },
  );
  await watcher.ready;
  return controller.stream.listen(null);
}
