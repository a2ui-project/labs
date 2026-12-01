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

const STAGES = [
  {name: 'Model', detail: 'Gemini (BYOK) or bundled replay streams Express text', side: 'agent'},
  {name: 'Express stream', detail: 'compiles statements to A2UI v1.0 as they close', side: 'agent'},
  {
    name: 'ReactAppTransformer',
    detail: 'checks each EmbeddedWebApp; one retry on errors',
    side: 'agent',
  },
  {name: 'Renderer', detail: 'MessageProcessor and @a2ui/react paint natives', side: 'page'},
  {name: 'Sandbox', detail: 'double-iframe proxy and opaque app origin', side: 'page'},
  {
    name: 'EmbeddedWebApp',
    detail: 'React runtime transpiles TSX and mounts in frame',
    side: 'frame',
  },
] as const;

/** One-screen overview of the pure-browser embedded web app pipeline. */
export function AboutPanel({onClose}: {onClose: () => void}) {
  return (
    <section className="about" data-testid="about-panel" aria-label="About this demo">
      <div className="about-inner">
        <div className="about-head">
          <h2>How a turn becomes a working interface</h2>
          <button type="button" className="text-button" onClick={onClose}>
            Close
          </button>
        </div>
        <ol className="pipeline">
          {STAGES.map((stage, index) => (
            <li key={stage.name} className={`stage stage-${stage.side}`}>
              <span className="stage-index">{String(index + 1).padStart(2, '0')}</span>
              <span className="stage-name">{stage.name}</span>
              <span className="stage-detail">{stage.detail}</span>
            </li>
          ))}
        </ol>
        <div className="loops">
          <p>
            <span className="loop-label">Bridge</span>
            The app talks JSON-RPC 2.0 over <code>postMessage</code>: it reads and writes shared
            data model paths (<code>data/get</code>, <code>data/set</code>,{' '}
            <code>data/changed</code>), calls functions (<code>function/call</code>), and reports{' '}
            <code>ui/rendered</code>. Native components bound to the same paths update with it.
          </p>
          <p>
            <span className="loop-label">Agent functions</span>
            Calls not implemented in the renderer leave <code>MessageProcessor</code> as{' '}
            <code>callAgentFunction</code>, run in-browser through{' '}
            <code>RendererToAgentMessageProcessor</code>, and return as{' '}
            <code>agentFunctionResponse</code>.
          </p>
        </div>
        <p className="about-hint">
          Under every answer, <em>How this was built</em> shows the generated React source, the
          Express and A2UI JSON messages, and the live bridge log alongside the surface data model.
        </p>
      </div>
    </section>
  );
}
