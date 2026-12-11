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

import {USE_CASES} from '../use_cases';
import {UseCaseGlyph} from './glyphs';

interface EmptyStateProps {
  recordedMode: boolean;
  hasApiKey: boolean;
  model: string;
  onPick: (prompt: string) => void;
  onOpenApiKey: () => void;
}

/** First screen: editorial intro and the three interactive starter use cases. */
export function EmptyState({
  recordedMode,
  hasApiKey,
  model,
  onPick,
  onOpenApiKey,
}: EmptyStateProps) {
  return (
    <section className="empty" data-testid="empty-state">
      <p className="eyebrow">A2UI · Embedded Web Apps</p>
      <h1 className="empty-title">
        Ask for an interface, <em>get one that works.</em>
      </h1>
      <p className="empty-lede">
        The agent answers with native A2UI components, and writes a small React app for the part
        they can&apos;t express. The app runs sandboxed next to them and shares their data.
      </p>
      {recordedMode ? (
        <p className="mode-banner" data-testid="mode-banner">
          Running in <strong>Recorded demo</strong> mode (no API key or sign-in needed) — try any
          starter below, or{' '}
          <button type="button" className="text-button" onClick={onOpenApiKey}>
            {hasApiKey ? 'switch to your Gemini API key' : 'add a Gemini API key'}
          </button>{' '}
          for live prompts with <code>{model}</code>.
        </p>
      ) : (
        <p className="mode-banner" data-testid="mode-banner">
          <strong>Live mode</strong> · Using <code>{model}</code> with your browser-stored Gemini
          API key (no sign-in required).{' '}
          <button type="button" className="text-button" onClick={onOpenApiKey}>
            Change key or model
          </button>
        </p>
      )}
      <ul className="use-cases" aria-label="Suggested prompts">
        {USE_CASES.map(useCase => (
          <li key={useCase.id}>
            <button
              type="button"
              className="use-case"
              data-testid={`chip-${useCase.id}`}
              onClick={() => onPick(useCase.prompt)}
            >
              <UseCaseGlyph id={useCase.id} />
              <span className="use-case-title">{useCase.title}</span>
              <span className="use-case-blurb">{useCase.blurb}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
