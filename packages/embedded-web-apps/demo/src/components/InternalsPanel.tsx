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

/**
 * Consolidated 3-tab "How this was built" drawer:
 * - Source: generated React TSX source + allowlists and check diagnostics.
 * - A2UI: toggle between raw Express output and compiled A2UI v1.0 JSON messages.
 * - Bridge & Data: live `postMessage` bridge log alongside the surface data model.
 */

import {APP_INITIALIZE_METHOD} from '@a2ui-labs/app-bridge/host';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from 'react';

import {writtenPaths, type BridgeEntry} from '../services/bridge_log';
import type {DemoSession, TurnState} from '../services/session';

const TABS = [
  {id: 'source', label: 'Source'},
  {id: 'a2ui', label: 'A2UI'},
  {id: 'bridge', label: 'Bridge & Data'},
] as const;

type TabId = (typeof TABS)[number]['id'];

const BRIDGE_FILTERS = [
  {id: 'all', label: 'All'},
  {id: 'data', label: 'Data'},
  {id: 'function', label: 'Functions'},
  {id: 'action', label: 'Actions'},
  {id: 'ui', label: 'UI'},
] as const;

type BridgeFilterId = (typeof BRIDGE_FILTERS)[number]['id'];

const DATA_POLL_MS = 300;

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value) ?? 'undefined';
  } catch {
    return String(value);
  }
}

function summarizeMessage(message: Record<string, unknown>): {kind: string; detail: string} {
  const kind = Object.keys(message).find(key => key !== 'version') ?? 'message';
  const body = (message[kind] ?? {}) as {
    surfaceId?: string;
    components?: Array<{component?: string}>;
    path?: string;
  };
  const parts = [body.surfaceId ? `surface ${body.surfaceId}` : ''];
  if (body.components?.length) {
    const names = body.components.map(c => c.component ?? '?');
    parts.push(
      `${names.length} component${names.length === 1 ? '' : 's'}: ${[...new Set(names)].join(', ')}`,
    );
  }
  if (body.path) {
    parts.push(`path ${body.path}`);
  }
  return {kind, detail: parts.filter(Boolean).join(' · ')};
}

function bridgeFamily(entry: BridgeEntry): BridgeFilterId {
  const method = entry.request?.method ?? entry.method;
  if (method.startsWith('data/') || method === APP_INITIALIZE_METHOD) {
    return 'data';
  }
  if (method.startsWith('function/')) {
    return 'function';
  }
  if (method.startsWith('action/')) {
    return 'action';
  }
  return 'ui';
}

function describeBridgeEntry(entry: BridgeEntry): string {
  const payload = entry.payload as Record<string, unknown> | null;
  if (entry.direction === 'lifecycle') {
    if (entry.method === 'rendered') {
      const ms = (payload as {frameReadyToRenderedMs?: number} | null)?.frameReadyToRenderedMs;
      return ms !== undefined ? `frame ready → rendered in ${Math.round(ms)} ms` : '';
    }
    if (entry.method === 'error') {
      return String((payload as {error?: {message?: string}} | null)?.error?.message ?? '');
    }
    return '';
  }
  if (!payload || typeof payload !== 'object') {
    return payload === null ? '' : safeJson(payload);
  }
  if (Object.keys(payload).length === 0) {
    return '';
  }
  if (entry.method === 'function/call') {
    return `${String(payload['name'])}(${truncate(safeJson(payload['args'] ?? {}), 70)})`;
  }
  if (typeof payload['path'] === 'string') {
    const value = 'value' in payload ? ` = ${truncate(safeJson(payload['value']), 60)}` : '';
    return `${payload['path']}${value}`;
  }
  if (entry.method === APP_INITIALIZE_METHOD) {
    const paths = payload['paths'];
    return Array.isArray(paths) ? `paths ${paths.join(', ')}` : '';
  }
  return truncate(safeJson(payload), 90);
}

function SourceTab({turn}: {turn: TurnState}) {
  const debug = turn.debug;
  if (!debug) {
    return <p className="tab-empty">The app&apos;s source appears here when the turn completes.</p>;
  }
  if (debug.embeddedApps.length === 0) {
    return (
      <p className="tab-empty">
        This turn has no EmbeddedWebApp; native components covered everything.
      </p>
    );
  }
  const transpileMs = turn.frameTimings?.transpileMs;
  return (
    <div className="tab-stack">
      <p className="tab-caption">
        <code>ReactAppTransformer</code> checked{' '}
        {debug.embeddedApps.length === 1 ? 'this app' : 'these apps'} before rendering: default
        export, imports restricted to <code>react</code> and <code>a2ui</code>, and declared
        allowlists.
        {debug.retries > 0
          ? ' The first draft failed and was regenerated once.'
          : ' It passed on the first try.'}
        {transpileMs !== undefined ? ` Transpiled in-frame in ${transpileMs.toFixed(1)} ms.` : ''}
      </p>
      {debug.embeddedApps.map(app => (
        <section key={`${app.surfaceId}/${app.id}`} className="source">
          <header className="source-head">
            <span className="source-title">{app.title ?? app.id}</span>
            <span className="source-meta">
              {app.surfaceId} / {app.id} · {app.source.split('\n').length} lines
            </span>
          </header>
          <dl className="source-facts">
            <dt>dataPaths</dt>
            <dd>{app.dataPaths?.length ? app.dataPaths.join(', ') : 'none (denied by default)'}</dd>
            <dt>functions</dt>
            <dd>{app.functions?.length ? app.functions.join(', ') : 'none (denied by default)'}</dd>
            <dt>actions</dt>
            <dd>{app.actions?.length ? app.actions.join(', ') : 'none (denied by default)'}</dd>
          </dl>
          <pre className="code" data-testid="react-source">
            <code>{app.source}</code>
          </pre>
        </section>
      ))}
      {debug.attempts.length > 1 && (
        <section className="source">
          <header className="source-head">
            <span className="source-title">Checks</span>
          </header>
          <ul className="diagnostics">
            {debug.attempts.map(attempt => (
              <li key={attempt.attempt}>
                Attempt {attempt.attempt}: {attempt.ok ? 'passed' : attempt.errors.join(' · ')}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function A2uiTab({turn}: {turn: TurnState}) {
  const [view, setView] = useState<'express' | 'json'>('express');
  const debug = turn.debug;
  if (!debug) {
    return <p className="tab-empty">Express and A2UI messages appear when the turn completes.</p>;
  }
  const failed = debug.attempts.filter(attempt => !attempt.ok);
  return (
    <div className="tab-stack">
      <div className="tab-toolbar">
        <p className="tab-caption">
          {view === 'express'
            ? `Raw Express stream from ${debug.model} (${debug.mode === 'replay' ? 'recorded' : 'live'}).`
            : `${debug.messages.length} compiled A2UI v1.0 message${debug.messages.length === 1 ? '' : 's'}.`}
        </p>
        <div className="filter-chips" role="group" aria-label="A2UI format">
          <button
            type="button"
            className="chip"
            aria-pressed={view === 'express'}
            data-testid="a2ui-mode-express"
            onClick={() => setView('express')}
          >
            Express
          </button>
          <button
            type="button"
            className="chip"
            aria-pressed={view === 'json'}
            data-testid="a2ui-mode-json"
            onClick={() => setView('json')}
          >
            JSON ({debug.messages.length})
          </button>
        </div>
      </div>

      {view === 'express' ? (
        <>
          <pre className="code" data-testid="express-code">
            <code>{debug.express}</code>
          </pre>
          {failed.map(attempt => (
            <details key={attempt.attempt} className="attempt">
              <summary>
                Attempt {attempt.attempt}: rejected with {attempt.errors.length} problem
                {attempt.errors.length === 1 ? '' : 's'}
              </summary>
              <ul className="diagnostics">
                {attempt.errors.map((error, index) => (
                  <li key={`${index}-${error}`}>{error}</li>
                ))}
              </ul>
              <pre className="code">
                <code>{attempt.express}</code>
              </pre>
            </details>
          ))}
        </>
      ) : (
        <ol className="message-list">
          {debug.messages.map((rawMessage, index) => {
            const message = rawMessage as unknown as Record<string, unknown>;
            const {kind, detail} = summarizeMessage(message);
            return (
              <li key={index}>
                <details className="message" data-testid="json-message">
                  <summary>
                    <span className="message-index">{index + 1}</span>
                    <span className="message-kind">{kind}</span>
                    <span className="message-detail">{detail}</span>
                  </summary>
                  <pre className="code">
                    <code>{JSON.stringify(message, null, 2)}</code>
                  </pre>
                </details>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

function readDataSnapshot(session: DemoSession, surfaceIds: readonly string[]): string {
  return JSON.stringify(
    Object.fromEntries(
      surfaceIds.map(id => [
        id,
        session.processor.model.getSurface(id)?.dataModel.get('/') ?? null,
      ]),
    ),
  );
}

function useDataSnapshot(
  session: DemoSession,
  surfaceIds: readonly string[],
  trigger: number,
): Record<string, unknown> {
  const [snapshot, setSnapshot] = useState(() => readDataSnapshot(session, surfaceIds));
  useEffect(() => {
    setSnapshot(readDataSnapshot(session, surfaceIds));
    if (surfaceIds.length === 0) {
      return undefined;
    }
    const timer = setInterval(
      () => setSnapshot(readDataSnapshot(session, surfaceIds)),
      DATA_POLL_MS,
    );
    return () => clearInterval(timer);
  }, [session, surfaceIds, trigger]);
  return useMemo(() => JSON.parse(snapshot) as Record<string, unknown>, [snapshot]);
}

function BridgeAndDataTab({turn, session}: {turn: TurnState; session: DemoSession}) {
  const log = session.bridgeLog(turn.id);
  const entries = useSyncExternalStore(log.subscribe, log.getEntries);
  const [filter, setFilter] = useState<BridgeFilterId>('all');
  const models = useDataSnapshot(session, turn.surfaceIds, entries.length);
  const start = entries[0]?.time ?? 0;

  const visible = useMemo(
    () => entries.filter(entry => filter === 'all' || bridgeFamily(entry) === filter),
    [entries, filter],
  );
  const written = useMemo(() => writtenPaths(entries), [entries]);

  return (
    <div className="tab-stack">
      <div className="tab-toolbar">
        <p className="section-heading">Bridge traffic ({entries.length})</p>
        <div className="filter-chips" role="group" aria-label="Filter bridge messages">
          {BRIDGE_FILTERS.map(({id, label}) => (
            <button
              key={id}
              type="button"
              className="chip"
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {entries.length === 0 ? (
        <p className="tab-empty">No bridge traffic yet. It starts when an EmbeddedWebApp loads.</p>
      ) : visible.length === 0 ? (
        <p className="tab-empty">No {filter} bridge messages in this turn.</p>
      ) : (
        <div className="bridge-table" role="table" aria-label="Bridge messages">
          <div className="visually-hidden" role="row">
            <span role="columnheader">Time (ms)</span>
            <span role="columnheader">Direction</span>
            <span role="columnheader">Method</span>
            <span role="columnheader">Detail</span>
            <span role="columnheader">Duration</span>
          </div>
          {visible.map(entry => (
            <div
              key={entry.seq}
              className={`bridge-row bridge-${entry.direction === 'lifecycle' ? 'life' : entry.direction === 'app→host' ? 'up' : 'down'}`}
              role="row"
              data-testid="bridge-row"
              data-method={entry.request?.method ?? entry.method}
            >
              <span className="bridge-time" role="cell">
                +{Math.round(entry.time - start)}
              </span>
              <span className="bridge-dir" role="cell">
                {entry.direction}
              </span>
              <span className="bridge-method" role="cell">
                {entry.request ? `${entry.request.method} ↩` : entry.method}
              </span>
              <span className="bridge-detail" role="cell">
                {describeBridgeEntry(entry)}
              </span>
              <span className="bridge-ms" role="cell">
                {entry.request ? `${entry.request.durationMs.toFixed(0)} ms` : ''}
              </span>
            </div>
          ))}
        </div>
      )}

      <p className="section-heading">Surface data model</p>
      {written.length > 0 && (
        <div className="written-badges">
          <span>Written by app:</span>
          {written.map(path => (
            <span key={path} className="written-badge">
              {path}
            </span>
          ))}
        </div>
      )}
      {turn.surfaceIds.length === 0 ? (
        <p className="tab-empty">This turn has no active surface.</p>
      ) : (
        Object.entries(models).map(([surfaceId, value]) => (
          <section key={surfaceId} className="source" data-testid="data-model-tree">
            <span className="source-meta">surface {surfaceId}</span>
            <pre className="code">
              <code>{JSON.stringify(value ?? {}, null, 2)}</code>
            </pre>
          </section>
        ))
      )}
    </div>
  );
}

/** 3-tab "How this was built" drawer under each completed turn. */
export function InternalsPanel({turn, session}: {turn: TurnState; session: DemoSession}) {
  const [tab, setTab] = useState<TabId>('source');
  const tabRefs = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});
  const panelId = `${turn.id}-internals`;

  const onTabListKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = TABS.findIndex(item => item.id === tab);
    let nextIndex = -1;
    if (event.key === 'ArrowRight') {
      nextIndex = (current + 1) % TABS.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (current - 1 + TABS.length) % TABS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = TABS.length - 1;
    }
    if (nextIndex >= 0) {
      event.preventDefault();
      const nextId = TABS[nextIndex].id;
      setTab(nextId);
      tabRefs.current[nextId]?.focus();
    }
  };

  return (
    <div className="internals-panel">
      <div
        className="tabs"
        role="tablist"
        aria-label="How this was built"
        onKeyDown={onTabListKeyDown}
      >
        {TABS.map(({id, label}) => (
          <button
            key={id}
            ref={element => {
              tabRefs.current[id] = element;
            }}
            type="button"
            role="tab"
            id={`${panelId}-${id}`}
            className="tab"
            tabIndex={tab === id ? 0 : -1}
            aria-selected={tab === id}
            aria-controls={`${panelId}-panel`}
            data-testid={`tab-${id}`}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <div
        className="tab-panel"
        role="tabpanel"
        id={`${panelId}-panel`}
        aria-labelledby={`${panelId}-${tab}`}
        data-testid={`tabpanel-${tab}`}
      >
        {tab === 'source' && <SourceTab turn={turn} />}
        {tab === 'a2ui' && <A2uiTab turn={turn} />}
        {tab === 'bridge' && <BridgeAndDataTab turn={turn} session={session} />}
      </div>
    </div>
  );
}
