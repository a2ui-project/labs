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

import {useEffect, useMemo, useRef, useState, type FormEvent} from 'react';

import {
  DEFAULT_MODEL_OPTIONS,
  listAvailableGeminiModels,
  type GeminiModelOption,
} from '../agent/gemini';

export type ModelLister = (apiKey: string, signal?: AbortSignal) => Promise<GeminiModelOption[]>;

interface ApiKeyModalProps {
  apiKey: string;
  model: string;
  onSave: (apiKey: string, model: string) => void;
  onClear: () => void;
  onClose: () => void;
  /** Override model listing in tests; defaults to {@link listAvailableGeminiModels}. */
  listModels?: ModelLister;
}

const FOCUSABLE_SELECTOR =
  'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

const MIN_KEY_LENGTH_FOR_LIST = 10;
const KEY_DEBOUNCE_MS = 400;

type ModelsStatus = 'idle' | 'loading' | 'loaded' | 'error';

/** Modal for configuring a remembered BYOK Gemini API key and model. */
export function ApiKeyModal({
  apiKey,
  model,
  onSave,
  onClear,
  onClose,
  listModels = listAvailableGeminiModels,
}: ApiKeyModalProps) {
  const [draftKey, setDraftKey] = useState(apiKey);
  const [draftModel, setDraftModel] = useState(model);
  const [fetchedModels, setFetchedModels] = useState<readonly GeminiModelOption[] | null>(null);
  const [modelsStatus, setModelsStatus] = useState<ModelsStatus>('idle');
  const [refreshNonce, setRefreshNonce] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  const immediateFetchRef = useRef(true);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const trimmedKey = draftKey.trim();
    if (trimmedKey.length < MIN_KEY_LENGTH_FOR_LIST) {
      immediateFetchRef.current = false;
      setFetchedModels(null);
      setModelsStatus('idle');
      return;
    }

    const controller = new AbortController();
    const delayMs = immediateFetchRef.current ? 0 : KEY_DEBOUNCE_MS;
    immediateFetchRef.current = false;

    const timer = setTimeout(() => {
      setModelsStatus('loading');
      void listModels(trimmedKey, controller.signal).then(
        models => {
          if (controller.signal.aborted) {
            return;
          }
          setFetchedModels(models.length > 0 ? models : null);
          setModelsStatus('loaded');
        },
        () => {
          if (controller.signal.aborted) {
            return;
          }
          setFetchedModels(null);
          setModelsStatus('error');
        },
      );
    }, delayMs);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [draftKey, listModels, refreshNonce]);

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    inputRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) {
        return;
      }
      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      );
      if (focusable.length === 0) {
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (event.shiftKey) {
        if (!active || active === first || !dialogRef.current.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (!active || active === last || !dialogRef.current.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      previouslyFocused?.focus();
    };
  }, []);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    onSave(draftKey, draftModel);
    onClose();
  };

  const handleClear = () => {
    setDraftKey('');
    onClear();
    onClose();
  };

  const modelOptions = useMemo<readonly GeminiModelOption[]>(() => {
    const base = fetchedModels && fetchedModels.length > 0 ? fetchedModels : DEFAULT_MODEL_OPTIONS;
    return base.some(option => option.id === draftModel) ? base : [{id: draftModel}, ...base];
  }, [draftModel, fetchedModels]);

  const canRefresh = draftKey.trim().length >= MIN_KEY_LENGTH_FOR_LIST;
  const statusHint =
    modelsStatus === 'loading'
      ? 'Checking available models…'
      : modelsStatus === 'loaded' && fetchedModels && fetchedModels.length > 0
        ? `Loaded ${fetchedModels.length} ${fetchedModels.length === 1 ? 'model' : 'models'} available for your key.`
        : modelsStatus === 'error'
          ? 'Could not load models for this key; showing defaults.'
          : 'Showing default models (add an API key to load all models for your region).';

  return (
    <div
      className="modal-backdrop"
      data-testid="api-key-backdrop"
      onClick={event => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="api-key-modal-title"
        aria-describedby="api-key-modal-desc"
        data-testid="api-key-modal"
      >
        <div className="modal-head">
          <h2 className="modal-title" id="api-key-modal-title">
            Gemini API Key
          </h2>
          <button type="button" className="text-button" onClick={onClose}>
            Close
          </button>
        </div>
        <p className="modal-desc" id="api-key-modal-desc">
          Your key is stored only in this browser&apos;s <code>localStorage</code> and sent directly
          to the Gemini API — no sign-in required. Get a key at{' '}
          <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">
            aistudio.google.com/apikey
          </a>
          . Leave empty to stay in Recorded demo mode.
        </p>
        <form className="tab-stack" onSubmit={handleSubmit}>
          <div className="modal-field">
            <label htmlFor="gemini-api-key">API Key</label>
            <input
              ref={inputRef}
              id="gemini-api-key"
              type="password"
              className="modal-input"
              placeholder="AIza…"
              autoComplete="off"
              spellCheck={false}
              value={draftKey}
              data-testid="api-key-input"
              onChange={event => setDraftKey(event.target.value)}
            />
          </div>
          <div className="modal-field">
            <div className="modal-field-head">
              <label htmlFor="gemini-model">Model</label>
              {canRefresh && (
                <button
                  type="button"
                  className="text-button modal-refresh-btn"
                  disabled={modelsStatus === 'loading'}
                  data-testid="model-refresh"
                  onClick={() => {
                    immediateFetchRef.current = true;
                    setRefreshNonce(count => count + 1);
                  }}
                >
                  {modelsStatus === 'loading' ? 'Checking…' : 'Refresh'}
                </button>
              )}
            </div>
            <select
              id="gemini-model"
              className="modal-select"
              value={draftModel}
              data-testid="model-select"
              onChange={event => setDraftModel(event.target.value)}
            >
              {modelOptions.map(option => (
                <option key={option.id} value={option.id}>
                  {option.displayName ? `${option.displayName} (${option.id})` : option.id}
                </option>
              ))}
            </select>
            <p className="modal-hint" data-testid="model-status" aria-live="polite">
              {statusHint}
            </p>
          </div>
          <div className="modal-actions">
            <button
              type="button"
              className="btn-secondary"
              disabled={!apiKey && !draftKey}
              data-testid="api-key-clear"
              onClick={handleClear}
            >
              Clear key
            </button>
            <div className="modal-actions-right">
              <button type="button" className="text-button" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn-primary" data-testid="api-key-save">
                Save
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
