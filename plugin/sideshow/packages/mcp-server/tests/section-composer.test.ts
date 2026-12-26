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

import {describe, it, expect, beforeAll, afterAll} from 'vitest';
import {resolve} from 'node:path';
import {ExpressWorker} from '../src/express-worker.js';
import {TemplateRegistry} from '../src/template-registry.js';
import {composeSections, rewriteBlockSource} from '../src/section-composer.js';
import {resolveMessages} from '../src/tools/render.js';

const REPO_ROOT = resolve(__dirname, '..', '..', '..');
const TEMPLATES_DIR = resolve(REPO_ROOT, 'plugin', 'skills', 'sideshow', 'templates');
const BLOCKS_DIR = resolve(REPO_ROOT, 'plugin', 'skills', 'sideshow', 'blocks');
const CATALOG = resolve(REPO_ROOT, 'catalogs', 'v1_0', 'basic', 'catalog.json');
const CHARTS_CATALOG = resolve(REPO_ROOT, 'catalogs', 'v1_0', 'charts', 'catalog.json');
const SIDESHOW_CATALOG = resolve(REPO_ROOT, 'catalogs', 'v1_0', 'sideshow', 'catalog.json');
const WORKER = resolve(__dirname, '..', 'python', 'express_worker.py');
const pythonBin = process.env.SIDESHOW_PYTHON;
const agentSdkPath = process.env.SIDESHOW_AGENT_SDK_PATH;

describe('rewriteBlockSource', () => {
  it('preserves Express.g4 literals, map keys, named args, calls, ?check, @sys, and non-formatString ${/...}', () => {
    const src = [
      '# hash comment with $/x and foo',
      '// slash comment',
      '/* block comment */',
      '$/code = """const a = "${/keep_me}";"""',
      '$/name = "Alice"',
      'lbl = Text(formatString("Hi ${/name}"), variant="body")',
      'box = CodeBlock($/code, _, _, true, false)',
      'obj = {title: lbl, flag: null, check: ?is_valid, sys: @now}',
      'lst = List(_template($/items, item_row))',
      'item_row = Text($label)',
    ].join('\n');

    const out = rewriteBlockSource(src, 's0');
    expect(out).toContain('$/s0/code = """const a = "${/keep_me}";"""');
    expect(out).toContain('s0_lbl = Text(formatString("Hi ${/s0/name}"), variant="body")');
    expect(out).toContain('s0_box = CodeBlock($/s0/code, _, _, true, false)');
    expect(out).toContain('s0_obj = {title: s0_lbl, flag: null, check: ?is_valid, sys: @now}');
    expect(out).toContain('s0_lst = List(_template($/s0/items, s0_item_row))');
    expect(out).toContain('s0_item_row = Text($label)');
  });

  it('preserves scientific-notation numbers, uppercase R raw strings, and multiline named args', () => {
    const src = [
      '$/limit = 1e5',
      '$/raw = R"keep ${/x}"',
      'lbl = Text(\n  "ok",\n  variant\n  = "body"\n)',
    ].join('\n');
    const out = rewriteBlockSource(src, 's0');
    expect(out).toContain('$/s0/limit = 1e5');
    expect(out).toContain('$/s0/raw = R"keep ${/x}"');
    expect(out).toContain('variant\n  = "body"');
    expect(out).not.toContain('s0_variant');
  });
});

describe('composeSections validation & aliasing', () => {
  const registry = new TemplateRegistry([{dir: TEMPLATES_DIR, source: 'plugin'}], () => {}, [
    {dir: BLOCKS_DIR, source: 'plugin'},
  ]);

  it('discovers all 10 bundled blocks', () => {
    expect(registry.listBlocks().map(b => b.id)).toEqual([
      'chart_section',
      'code_snippet',
      'decision_group',
      'diff_list',
      'kpi_strip',
      'log_panel',
      'status_grid',
      'transition_tabs',
      'tree_panel',
      'wave_dag',
    ]);
  });

  it('avoids self-referential alias when export=root and emits alias when export differs', () => {
    const src = composeSections(
      'mix',
      [
        {id: 'snip', block: 'code_snippet', data: {code: 'echo 1'}},
        {id: 'kpis', block: 'kpi_strip', data: {items: [{label: 'Tests', value: '188'}]}},
      ],
      registry,
    );
    expect(src).not.toContain('snip_root = snip_root');
    expect(src).toContain('kpis_root = kpis_kpi_root');
    expect(src).toContain('$/snip/code = "echo 1"');
  });

  it('rejects duplicate ids, unknown blocks, unknown data keys, and top-level data with sections', async () => {
    expect(() =>
      composeSections(
        'x',
        [
          {id: 'a', block: 'kpi_strip'},
          {id: 'a', block: 'kpi_strip'},
        ],
        registry,
      ),
    ).toThrow(/Duplicate section id/);
    expect(() => composeSections('x', [{block: 'nope'}], registry)).toThrow(/Unknown block/);
    expect(() => composeSections('x', [{block: 'kpi_strip', data: {bogus: 1}}], registry)).toThrow(
      /unknown data key/,
    );

    const res = await resolveMessages(
      {sections: [{block: 'kpi_strip'}], data: {foo: 'bar'}},
      {templates: registry},
    );
    expect('isError' in res && res.isError).toBe(true);
  });

  it('rejects notes section collision with footer.noteLabel, dsl+title/footer, and handles auto-id skips', () => {
    expect(() =>
      composeSections('x', [{id: 'notes', block: 'kpi_strip'}], registry, {
        footer: {noteLabel: 'Notes'},
      }),
    ).toThrow(/conflicts with `footer.noteLabel`/);

    expect(() =>
      composeSections('x', [{block: 'kpi_strip'}], registry, {
        title: '### T',
        callerDsl: 'root = Column([s0_root])',
      }),
    ).toThrow(/Do not combine `dsl` with `title`/);

    const src = composeSections(
      'x',
      [{block: 'code_snippet'}, {id: 's0', block: 'kpi_strip'}],
      registry,
    );
    expect(src).toContain('s0_root');
    expect(src).toContain('s1_root');
  });

  it('rejects title, subtitle, or footer when sections is omitted', async () => {
    const res = await resolveMessages(
      {dsl: 'root = Text("hi")', title: '### T'},
      {templates: registry},
    );
    expect('isError' in res && res.isError).toBe(true);
  });

  it('hides deprecated templates from renderIndex and exposes deprecationNotice', () => {
    const index = registry.renderIndex();
    for (const id of ['status_matrix', 'state_walkthrough', 'wave_sequencer']) {
      expect(index).not.toContain(`| \`${id}\` |`);
      expect(registry.deprecationNotice(id)).toMatch(/deprecated/i);
    }
    expect(registry.deprecationNotice('patch_review')).toBeUndefined();
  });
});

describe.skipIf(!pythonBin && !agentSdkPath)('composeSections real Express compilation', () => {
  let worker: ExpressWorker;
  const registry = new TemplateRegistry([{dir: TEMPLATES_DIR, source: 'plugin'}], () => {}, [
    {dir: BLOCKS_DIR, source: 'plugin'},
  ]);

  beforeAll(() => {
    worker = new ExpressWorker({
      pythonBin,
      agentSdkPath,
      uvBin: process.env.SIDESHOW_UV,
      workerScript: WORKER,
      catalogPaths: [CATALOG, CHARTS_CATALOG, SIDESHOW_CATALOG],
      startupTimeoutMs: 60_000,
      log: () => {},
    });
  });

  afterAll(() => worker.dispose());

  it('compiles every bundled block individually and a multi-section surface with footer', async () => {
    for (const block of registry.listBlocks()) {
      const src = composeSections(`blk-${block.id}`, [{block: block.id}], registry);
      const msgs = await worker.compile(src, `blk-${block.id}`);
      expect(msgs.length, block.id).toBeGreaterThan(0);
    }

    const combined = composeSections(
      'multi',
      [
        {id: 'kpis', block: 'kpi_strip', data: {items: [{label: 'Pass', value: '100%'}]}},
        {
          id: 'logs',
          block: 'log_panel',
          data: {title: 'Logs', entries: [{message: 'ok', tone: 'success'}]},
        },
      ],
      registry,
      {
        title: '### Composed',
        footer: {noteLabel: 'Notes', submitLabel: 'Done', actionName: 'done'},
      },
    );
    const msgs = await worker.compile(combined, 'multi');
    expect(msgs.length).toBeGreaterThan(0);
  });
});
