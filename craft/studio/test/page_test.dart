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

// The preview page's script, run under Node with a minimal DOM.

import 'dart:convert';
import 'dart:io';

import 'package:craft_studio/src/preview/page.dart';
import 'package:flutter_test/flutter_test.dart';

final bool _hasNode = () {
  try {
    return Process.runSync('node', <String>['--version']).exitCode == 0;
  } on ProcessException {
    return false;
  }
}();

/// Runs the page against [snapshot] (with empty localStorage) and returns
/// the `#problems` section's hidden flag and the JSON of `#problem-list` and
/// `#states`.
Future<Map<String, Object?>> drawPage(Map<String, Object?> snapshot) async {
  final ProcessResult res = await Process.run('node', <String>[
    '-e',
    '''
const makeEl = (tag) => ({
  tag, children: [], hidden: true, className: '', textContent: '', checked: false,
  attrs: {}, setAttribute(k, v) { this.attrs[k] = v; },
  addEventListener() {}, querySelectorAll() { return []; },
  append(...c) { this.children.push(...c); },
  prepend(...c) { this.children.unshift(...c); },
  replaceChildren(...c) { this.children = [...c]; },
});
const els = Object.fromEntries(
  ['project', 'status', 'sizes', 'modes', 'problems', 'problem-list', 'states']
    .map((id) => [id, makeEl(id)])
);
global.document = { title: '', getElementById: (id) => els[id], createElement: makeEl };
global.localStorage = { getItem: () => null, setItem() {} };
global.fetch = async () => ({ json: async () => (${jsonEncode(snapshot)}) });
global.EventSource = class { addEventListener(e, fn) { if (e === 'open') fn(); } };
eval(${jsonEncode(previewJs)});
setTimeout(() => {
  console.log(JSON.stringify({
    hidden: els.problems.hidden,
    problems: JSON.stringify(els['problem-list'].children),
    states: JSON.stringify(els.states.children),
  }));
}, 20);
''',
  ]);
  expect(res.exitCode, 0, reason: '${res.stderr}');
  return jsonDecode((res.stdout as String).trim()) as Map<String, Object?>;
}

void main() {
  test(
    'custom --sizes width is shown on initial load with empty localStorage',
    () async {
      final Map<String, Object?> out = await drawPage(<String, Object?>{
        'project': 'card',
        'version': 1,
        'rendering': false,
        'index': <String, Object?>{
          'errorCount': 0,
          'warningCount': 0,
          'diagnostics': <Object?>[],
          'cells': <Object?>[
            <String, Object?>{
              'state': 'default',
              'size': '412',
              'width': 412,
              'mode': 'light',
              'file': 'default__412__light.png',
            },
          ],
        },
      });
      expect(out['states'], contains('default__412__light.png'));
    },
    skip: _hasNode ? false : 'needs node',
  );

  test(
    'initial render failure displays failure message in #problems',
    () async {
      final Map<String, Object?> out = await drawPage(<String, Object?>{
        'project': 'card',
        'version': 0,
        'rendering': false,
        'failure': 'worker crashed',
      });
      expect(out['hidden'], isFalse);
      expect(out['problems'], contains('worker crashed'));
    },
    skip: _hasNode ? false : 'needs node',
  );
}
