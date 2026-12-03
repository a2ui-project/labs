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

// The preview page: static HTML, CSS and JavaScript, served by
// PreviewServer under a strict Content-Security-Policy (no inline script or
// style, same-origin requests only).

/// `/`: the page.
const String previewHtml = '''
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Craft Studio</title>
<link rel="stylesheet" href="/preview.css">
<script src="/preview.js" defer></script>
</head>
<body>
<header>
  <h1><span id="project">Craft Studio</span> <span id="status" class="pill">connecting</span></h1>
  <form id="filters" aria-label="Filters">
    <fieldset id="sizes"><legend>Size</legend></fieldset>
    <fieldset id="modes"><legend>Mode</legend></fieldset>
  </form>
</header>
<section id="problems" hidden>
  <h2>Problems</h2>
  <ul id="problem-list"></ul>
</section>
<main id="states"></main>
</body>
</html>
''';

/// `/preview.css`.
const String previewCss = '''
:root { color-scheme: light; font: 14px/1.4 system-ui, sans-serif; color: #1f1f1f; }
body { margin: 0; background: #f4f4f6; }
header { position: sticky; top: 0; z-index: 1; display: flex; flex-wrap: wrap; gap: 8px 24px;
  align-items: center; padding: 10px 20px; background: #fff; border-bottom: 1px solid #dadce0; }
h1 { margin: 0; font-size: 16px; font-weight: 600; }
h2 { margin: 0 0 8px; font-size: 15px; font-weight: 600; }
form { display: flex; gap: 16px; }
fieldset { display: flex; gap: 10px; border: 0; margin: 0; padding: 0; align-items: center; }
legend { float: left; margin-right: 6px; color: #5f6368; }
.pill { display: inline-block; margin-left: 8px; padding: 1px 8px; border-radius: 10px;
  font-size: 12px; font-weight: 500; background: #e8eaed; color: #3c4043; }
.pill.ok { background: #e6f4ea; color: #137333; }
.pill.error { background: #fce8e6; color: #a50e0e; }
.pill.busy { background: #e8f0fe; color: #174ea6; }
#problems { margin: 16px 20px 0; padding: 12px 16px; background: #fff; border: 1px solid #f4c7c3;
  border-radius: 8px; }
#problems ul { margin: 0; padding-left: 18px; }
#problems li { margin: 2px 0; font-family: ui-monospace, monospace; font-size: 12px; white-space: pre-wrap; }
li.warning { color: #8a5300; }
li.error { color: #a50e0e; }
main { padding: 8px 20px 40px; }
.state { margin-top: 20px; }
.cells { display: flex; flex-wrap: wrap; gap: 16px; align-items: flex-start; }
figure { margin: 0; }
figcaption { margin-bottom: 4px; color: #5f6368; font-size: 12px; }
figure img { display: block; border: 1px solid #dadce0; border-radius: 4px; background: #fff; }
.missing { padding: 12px; border: 1px dashed #dadce0; color: #a50e0e; }
''';

/// `/preview.js`.
const String previewJs = r'''
'use strict';
// What the user turned off, so that sizes and modes the page hasn't seen
// (such as a --sizes 412) show.
const hiddenSizes = new Set(JSON.parse(localStorage.getItem('craftStudioHiddenSizes') || '[]'));
const hiddenModes = new Set(JSON.parse(localStorage.getItem('craftStudioHiddenModes') || '[]'));
let snapshot = null;

function el(tag, attrs, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') e.className = v; else e.setAttribute(k, v);
  }
  for (const c of children) e.append(c);
  return e;
}

function toggles(id, hidden, values, key) {
  const box = document.getElementById(id);
  box.querySelectorAll('label').forEach((l) => l.remove());
  for (const v of values) {
    const input = el('input', { type: 'checkbox', value: v });
    input.checked = !hidden.has(v);
    input.addEventListener('change', () => {
      if (input.checked) hidden.delete(v); else hidden.add(v);
      localStorage.setItem(key, JSON.stringify([...hidden]));
      draw();
    });
    box.append(el('label', {}, input, ' ' + v));
  }
}

function status(text, kind) {
  const s = document.getElementById('status');
  s.textContent = text;
  s.className = 'pill ' + (kind || '');
}

function describe(d) {
  const where = d.file ? d.file + (d.line ? ':' + d.line + ':' + (d.column || 1) : '') + ': ' : '';
  const about = d.cell ? ' (cell ' + d.cell + ')' : d.state ? ' (state "' + d.state + '")' : '';
  return where + d.severity + ' [' + d.code + '] ' + d.message + about + (d.hint ? '\n    hint: ' + d.hint : '');
}

function draw() {
  if (!snapshot) return;
  document.getElementById('project').textContent = snapshot.project;
  document.title = snapshot.project + ' - Craft Studio';
  const index = snapshot.index;
  if (snapshot.failure) status('render failed', 'error');
  else if (snapshot.rendering) status('rendering', 'busy');
  else if (!index) status('waiting', '');
  else status(index.errorCount + ' errors, ' + index.warningCount + ' warnings',
    index.errorCount ? 'error' : 'ok');
  const problems = document.getElementById('problems');
  const list = document.getElementById('problem-list');
  list.replaceChildren(...(index ? index.diagnostics : []).map((d) => el('li', { class: d.severity }, describe(d))));
  if (snapshot.failure) list.prepend(el('li', { class: 'error' }, snapshot.failure));
  problems.hidden = list.children.length === 0;
  if (!index) return;

  const cells = index.cells;
  toggles('sizes', hiddenSizes, [...new Set(cells.map((c) => c.size))], 'craftStudioHiddenSizes');
  toggles('modes', hiddenModes, [...new Set(cells.map((c) => c.mode))], 'craftStudioHiddenModes');

  const main = document.getElementById('states');
  const states = [...new Set(cells.map((c) => c.state))];
  main.replaceChildren(...states.map((state) => {
    const shown = cells.filter((c) => c.state === state && !hiddenSizes.has(c.size) && !hiddenModes.has(c.mode));
    const failed = index.diagnostics.some((d) => d.state === state && d.severity === 'error');
    return el('section', { class: 'state' },
      el('h2', {}, state, el('span', { class: 'pill ' + (failed ? 'error' : 'ok') }, failed ? 'errors' : 'ok')),
      el('div', { class: 'cells' }, ...shown.map((c) => el('figure', {},
        el('figcaption', {}, c.size + ' · ' + c.width + 'px · ' + c.mode),
        c.file
          ? el('img', { src: '/cell/' + snapshot.version + '/' + c.file, width: String(c.width),
              alt: state + ', ' + c.size + ', ' + c.mode })
          : el('div', { class: 'missing' }, 'Not rendered: see the problems.')))));
  }));
}

async function refresh() {
  const response = await fetch('/api/project');
  snapshot = await response.json();
  draw();
}

function connect() {
  const events = new EventSource('/api/events');
  events.addEventListener('change', refresh);
  events.addEventListener('open', refresh);
  events.addEventListener('error', () => status('disconnected', 'error'));
}

connect();
''';
