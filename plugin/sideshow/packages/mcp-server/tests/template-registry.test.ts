/*
 * Copyright 2024 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     https://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import {describe, it, expect, beforeEach, afterEach} from 'vitest';
import {mkdtempSync, mkdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
  TemplateRegistry,
  checkTemplateData,
  checkTemplateDslData,
  parseDeclaredDataKeys,
  parseTemplateHeader,
} from '../src/template-registry.js';

const SAMPLE = `// @sideshow id=triage_matrix surface=pane
// @summary Classify items into buckets.
// @data /title /items[] {title,bucket}
// @action submit_triage_matrix
// @customize bucket_picker submit_btn

$/title = "Default title"
root = Card(Text($/title))
`;

describe('parseTemplateHeader', () => {
  it('reads id, surface, summary, data keys, action, and customize', () => {
    const header = parseTemplateHeader(SAMPLE);
    expect(header).toEqual({
      id: 'triage_matrix',
      surface: 'pane',
      summary: 'Classify items into buckets.',
      dataKeys: ['/title', '/items[]', '{title,bucket}'],
      action: 'submit_triage_matrix',
      customize: ['bucket_picker', 'submit_btn'],
    });
  });

  it('stops at the first non-header line and tolerates missing keys', () => {
    const header = parseTemplateHeader('root = Text("x")\n// @summary ignored');
    expect(header.id).toBeUndefined();
    expect(header.surface).toBe('either');
    expect(header.summary).toBe('');
    expect(header.dataKeys).toEqual([]);
    expect(header.customize).toEqual([]);
  });

  it('ignores an invalid surface value', () => {
    expect(parseTemplateHeader('// @sideshow id=x surface=huge').surface).toBe('either');
  });
});

describe('parseDeclaredDataKeys', () => {
  it('reads scalar, list, and shaped keys', () => {
    const keys = parseDeclaredDataKeys([
      '/title',
      '/overall',
      '{score,max}',
      '/rows[]',
      '{label,score,max,tone,rationale}',
      '/labels[]',
    ]);
    expect(keys).toEqual([
      {name: 'title', isList: false, rowFields: []},
      {name: 'overall', isList: false, rowFields: ['score', 'max']},
      {name: 'rows', isList: true, rowFields: ['label', 'score', 'max', 'tone', 'rationale']},
      {name: 'labels', isList: true, rowFields: []},
    ]);
  });

  it('treats nested shapes as opaque', () => {
    const keys = parseDeclaredDataKeys(['/transitions', '{t1:{desc,policy},t2:{desc}}']);
    expect(keys).toEqual([{name: 'transitions', isList: false, rowFields: []}]);
  });
});

describe('checkTemplateData', () => {
  const scorecard = parseDeclaredDataKeys([
    '/title',
    '/intro',
    '/overall',
    '{score,max}',
    '/rows[]',
    '{label,score,max,tone,rationale}',
    '/note',
    '/submitLabel',
  ]);

  it('accepts data that uses declared keys, with or without a path prefix', () => {
    const data = {
      '$/title': '### Frozen',
      '/overall': {score: 9, max: 10},
      rows: [{label: 'a', score: 9, max: 10, tone: 'success', rationale: 'ok'}],
      'overall/score': 8,
    };
    expect(checkTemplateData('scorecard', scorecard, data)).toBeUndefined();
  });

  it('rejects keys the template never reads', () => {
    const problem = checkTemplateData('scorecard', scorecard, {
      title: 'x',
      items: [{id: 'a', title: 'A', score: 100, status: 'pass'}],
      overall_score: 97,
    });
    expect(problem).toContain("Template 'scorecard' does not read the data you passed");
    expect(problem).toContain('unknown data keys `items`, `overall_score`');
    expect(problem).toContain(
      'Declared data keys: title, intro, overall {score,max}, rows[] {label,score,max,tone,rationale}',
    );
  });

  it('rejects list rows whose fields share nothing with the declared row shape', () => {
    const problem = checkTemplateData('scorecard', scorecard, {
      rows: [{id: 'a', title: 'A', status: 'pass'}],
    });
    expect(problem).toContain(
      '`rows[]` rows have fields {id,title,status} but the template reads {label,score,max,tone,rationale}',
    );
  });

  it('accepts partial rows and empty lists, and skips templates without declared keys', () => {
    expect(
      checkTemplateData('scorecard', scorecard, {rows: [{label: 'only label'}]}),
    ).toBeUndefined();
    expect(checkTemplateData('scorecard', scorecard, {rows: []})).toBeUndefined();
    expect(checkTemplateData('bare', [], {anything: 1})).toBeUndefined();
  });
});

describe('TemplateRegistry', () => {
  let root: string;
  let userDir: string;
  let pluginDir: string;
  let logs: string[];

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'template-registry-'));
    userDir = join(root, 'user');
    pluginDir = join(root, 'plugin');
    mkdirSync(pluginDir);
    writeFileSync(join(pluginDir, 'triage_matrix.a2ui'), SAMPLE);
    writeFileSync(join(pluginDir, 'plain.a2ui'), 'root = Text("plain")\n');
    writeFileSync(join(pluginDir, 'Bad-Id.a2ui'), 'root = Text("bad")\n');
    writeFileSync(join(pluginDir, 'notes.txt'), 'ignored');
    logs = [];
  });

  afterEach(() => {
    rmSync(root, {recursive: true, force: true});
  });

  const make = () =>
    new TemplateRegistry(
      [
        {dir: userDir, source: 'user'},
        {dir: pluginDir, source: 'plugin'},
      ],
      l => logs.push(l),
    );

  it('lists valid templates sorted by id, deriving ids from filenames when no header', () => {
    const registry = make();
    expect(registry.list().map(e => e.id)).toEqual(['plain', 'triage_matrix']);
    expect(logs.some(l => l.includes("invalid id 'Bad-Id'"))).toBe(true);
    expect(registry.resolve('plain')?.source).toBe('plugin');
  });

  it('tolerates a missing user directory', () => {
    expect(make().resolve('triage_matrix')).toBeDefined();
  });

  it('lets a user template shadow a plugin template and logs it', () => {
    mkdirSync(userDir);
    writeFileSync(
      join(userDir, 'triage_matrix.a2ui'),
      '// @sideshow id=triage_matrix\nroot = Text("mine")\n',
    );
    const registry = make();
    const entry = registry.resolve('triage_matrix');
    expect(entry?.source).toBe('user');
    expect(logs.some(l => l.includes('shadows'))).toBe(true);
  });

  it('inflates with a surface header, the body, and caller overrides last', () => {
    const source = make().inflate('triage_matrix', 'grill-1', {callerDsl: '$/title = "Mine"'});
    const lines = source.trim().split('\n');
    expect(lines[0]).toBe('surface("grill-1", sendDataModel=true)');
    expect(source).toContain('$/title = "Default title"');
    expect(lines[lines.length - 1]).toBe('$/title = "Mine"');
    expect(source.indexOf('Default title')).toBeLessThan(source.indexOf('"Mine"'));
  });

  it('omits sendDataModel when asked and rejects unknown ids with the available list', () => {
    const registry = make();
    expect(registry.inflate('plain', 's', {sendDataModel: false})).toMatch(/^surface\("s"\)\n/);
    expect(() => registry.inflate('nope', 's')).toThrow(
      /Unknown template 'nope'.*plain, triage_matrix/,
    );
  });

  it('rejects caller dsl that opens its own surface scope', () => {
    const registry = make();
    for (const dsl of [
      'surface("other")\n$/title = "x"',
      '$/title = "x"\n  deleteSurface("triage_matrix")',
    ]) {
      expect(() => registry.inflate('triage_matrix', 's', {callerDsl: dsl})).toThrow(
        /must not contain surface\(\.\.\.\) or deleteSurface\(\.\.\.\)/,
      );
    }
    // A mention inside a string or comment is not a statement.
    expect(() =>
      registry.inflate('triage_matrix', 's', {callerDsl: '$/title = "surface(x)"'}),
    ).not.toThrow();
  });

  it('renders a markdown index and re-scans when an id is missing', () => {
    const registry = make();
    const index = registry.renderIndex();
    expect(index).toContain('| `triage_matrix` | pane | Classify items into buckets. |');
    expect(index).toContain('`submit_triage_matrix`');
    expect(index).toContain('`bucket_picker` `submit_btn`');
    expect(registry.resolve('extra')).toBeUndefined();
    writeFileSync(join(pluginDir, 'extra.a2ui'), 'root = Text("extra")\n');
    expect(registry.resolve('extra')).toBeDefined();
    expect(registry.list().map(e => e.id)).toContain('extra');
  });

  it('returns an empty index with no templates', () => {
    expect(new TemplateRegistry([{dir: join(root, 'none'), source: 'plugin'}]).renderIndex()).toBe(
      '',
    );
  });
});

describe('checkTemplateDslData', () => {
  const confirmGateDeclared = parseDeclaredDataKeys([
    '/title',
    '/summary',
    '/confirmLabel',
    '/confirmed',
    '/confirmButtonLabel',
    '/cancelLabel',
  ]);

  it('rejects undeclared top-level $/key assignments', () => {
    const dsl = [
      '$/title = "### Land this work"',
      '$/actionLabel = "Push & Open PR"',
      '$/items = [{label: "Branch", value: "main"}]',
    ].join('\n');
    const problem = checkTemplateDslData('confirm_gate', confirmGateDeclared, dsl);
    expect(problem).toBeDefined();
    expect(problem).toContain("Template 'confirm_gate' does not read the data you passed");
    expect(problem).toContain('unknown data keys `actionLabel`, `items`');
    expect(problem).toContain(
      'Declared data keys: title, summary, confirmLabel, confirmed, confirmButtonLabel, cancelLabel',
    );
  });

  it('accepts declared keys and nested path updates', () => {
    const declared = parseDeclaredDataKeys(['/title', '/items[]', '{label,status}']);
    const dsl = '$/title = "Board"\n$/items/0/status = "Done"\n';
    expect(checkTemplateDslData('progress_board', declared, dsl)).toBeUndefined();
  });

  it('ignores $/key = ... inside triple-quoted strings, regular strings, and comments', () => {
    const dsl = [
      '// $/commented = "nope"',
      '# $/hashComment = 1',
      '-- $/sqlComment = 2',
      '/* $/blockComment = 3 */',
      '$/title = "Example: $/inline = 1"',
      '$/summary = """',
      'Line 1',
      '$/tripleFake = "should be ignored"',
      '"""',
    ].join('\n');
    expect(checkTemplateDslData('confirm_gate', confirmGateDeclared, dsl)).toBeUndefined();
  });

  it('allows undeclared $/key when referenced elsewhere in caller dsl', () => {
    const dsl = ['$/customNote = "Extra context"', 'extra_text = Text($/customNote)'].join('\n');
    expect(checkTemplateDslData('confirm_gate', confirmGateDeclared, dsl)).toBeUndefined();
  });

  it('allows undeclared $/key referenced via ${/key} string interpolation in custom overrides', () => {
    const dsl = [
      '$/apiVersion = "v2"',
      'preview_text = Text(formatString("**Preview:** `${/title}` (${/apiVersion})"))',
    ].join('\n');
    expect(checkTemplateDslData('confirm_gate', confirmGateDeclared, dsl)).toBeUndefined();

    const commentedOnly = ['$/apiVersion = "v2"', '// ${/apiVersion}'].join('\n');
    expect(checkTemplateDslData('confirm_gate', confirmGateDeclared, commentedOnly)).toContain(
      'unknown data key `apiVersion`',
    );
  });

  it('handles raw strings with trailing backslashes and semicolon-separated statements', () => {
    const rawDsl = '$/summary = r"""C:\\path\\"""\n$/bogus = "x"';
    const rawProblem = checkTemplateDslData('confirm_gate', confirmGateDeclared, rawDsl);
    expect(rawProblem).toContain('unknown data key `bogus`');

    const semiDsl = '$/title = "Hi"; $/bogus = "x"';
    const semiProblem = checkTemplateDslData('confirm_gate', confirmGateDeclared, semiDsl);
    expect(semiProblem).toContain('unknown data key `bogus`');
  });
});
