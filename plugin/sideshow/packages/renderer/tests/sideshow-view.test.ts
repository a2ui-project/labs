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
import '../src/sideshow-view.js';
import {
  SideshowView,
  SurfaceChangedDetail,
  type LayoutChangedDetail,
  type A2uiLinkClickDetail,
} from '../src/sideshow-view.js';
import {DEFAULT_PANE_LAYOUT, type PaneLayout} from '@sideshow/protocol';
import {ICON_SVG_PATHS, resolveIconSvgPath} from '../src/icon-paths.js';
import {createProcessor} from '../src/processor.js';

describe('SideshowView', () => {
  let element: SideshowView;

  beforeEach(() => {
    element = document.createElement('sideshow-view');
    document.body.appendChild(element);
  });

  afterEach(() => {
    if (element.parentElement) {
      document.body.removeChild(element);
    }
  });

  it('renders default empty state when processor is absent or surfaces are empty', async () => {
    await element.updateComplete;
    const shadowRoot = element.shadowRoot;
    expect(shadowRoot).not.toBeNull();
    const emptyState = shadowRoot!.querySelector('.a2ui-empty-state');
    expect(emptyState).not.toBeNull();
    expect(emptyState!.textContent).toContain('No surfaces rendered');
  });

  it('renders an error card for a failed surface beside live ones and removes it on click', async () => {
    const processor = createProcessor();
    processor.processMessages([
      {
        version: 'v0.9',
        createSurface: {surfaceId: 'live', catalogId: 'basic'},
      },
    ]);
    element.processor = processor;
    element.dismissibleSurfaces = true;
    element.failedSurfaces = new Map([['broken', "Component 'root' names no catalogId"]]);
    await element.updateComplete;

    const shadowRoot = element.shadowRoot!;
    expect(shadowRoot.querySelector('.a2ui-empty-state')).toBeNull();
    expect(shadowRoot.querySelectorAll('a2ui-surface')).toHaveLength(1);
    const card = shadowRoot.querySelector('[data-failed-surface="broken"]')!;
    expect(card).not.toBeNull();
    expect(card.textContent).toContain('Surface "broken" could not be rendered');
    expect(card.textContent).toContain('names no catalogId');

    const dismissed: string[] = [];
    element.addEventListener('surface-dismissed', evt => {
      dismissed.push((evt as CustomEvent<{surfaceId: string}>).detail.surfaceId);
    });
    (card.querySelector('button') as HTMLButtonElement).click();
    await element.updateComplete;
    expect(dismissed).toEqual(['broken']);
    expect(shadowRoot.querySelector('[data-failed-surface="broken"]')).toBeNull();
    expect(shadowRoot.querySelectorAll('a2ui-surface')).toHaveLength(1);
  });

  it('shows a failed surface even when no live surface exists', async () => {
    element.processor = createProcessor();
    element.failedSurfaces = new Map([['only', 'boom']]);
    await element.updateComplete;
    const shadowRoot = element.shadowRoot!;
    expect(shadowRoot.querySelector('.a2ui-empty-state')).toBeNull();
    expect(shadowRoot.querySelector('[data-failed-surface="only"]')).not.toBeNull();
  });

  it('renders surfaces present on the processor when bound', async () => {
    const processor = createProcessor();
    processor.processMessages([
      {
        version: 'v0.9',
        createSurface: {surfaceId: 'surfA', catalogId: 'basic'},
      },
      {
        version: 'v0.9',
        createSurface: {surfaceId: 'surfB', catalogId: 'basic'},
      },
    ]);

    element.processor = processor;
    await element.updateComplete;

    const shadowRoot = element.shadowRoot!;
    const wrappers = shadowRoot.querySelectorAll('.a2ui-surface-wrapper');
    expect(wrappers).toHaveLength(2);
    expect(wrappers[0].getAttribute('data-surface-id')).toBe('surfA');
    expect(wrappers[1].getAttribute('data-surface-id')).toBe('surfB');

    const surfaceElements = shadowRoot.querySelectorAll('a2ui-surface');
    expect(surfaceElements).toHaveLength(2);
    const layoutStyle = (surfaceElements[0].shadowRoot ?? surfaceElements[0]).querySelector(
      'style[data-a2ui-surface-layout]',
    );
    expect(layoutStyle).not.toBeNull();
    expect(layoutStyle?.textContent).toContain('a2ui-basic-row > a2ui-card > .a2ui-card');
    expect(layoutStyle?.textContent).toContain('a2ui-basic-text .a2ui-text pre');
    expect(layoutStyle?.textContent).toContain('white-space: pre-wrap');
    expect(layoutStyle?.textContent).toContain('a2ui-basic-text .a2ui-text pre code');
  });

  it('listens to onSurfaceCreated, updates DOM and dispatches surface-changed event', async () => {
    const processor = createProcessor();
    element.processor = processor;
    await element.updateComplete;

    const events: CustomEvent<SurfaceChangedDetail>[] = [];
    element.addEventListener('surface-changed', e => {
      events.push(e as CustomEvent<SurfaceChangedDetail>);
    });

    processor.processMessages([
      {
        version: 'v0.9',
        createSurface: {surfaceId: 'dynamicSurf', catalogId: 'basic'},
      },
    ]);

    await element.updateComplete;

    expect(events).toHaveLength(1);
    expect(events[0].detail).toEqual({
      surfaceId: 'dynamicSurf',
      action: 'created',
    });

    const wrapper = element.shadowRoot!.querySelector('[data-surface-id="dynamicSurf"]');
    expect(wrapper).not.toBeNull();
  });

  it('listens to onSurfaceDeleted, updates DOM and dispatches surface-changed event', async () => {
    const processor = createProcessor();
    processor.processMessages([
      {
        version: 'v0.9',
        createSurface: {surfaceId: 'surfToDelete', catalogId: 'basic'},
      },
    ]);

    element.processor = processor;
    await element.updateComplete;

    expect(element.shadowRoot!.querySelector('[data-surface-id="surfToDelete"]')).not.toBeNull();

    const events: CustomEvent<SurfaceChangedDetail>[] = [];
    element.addEventListener('surface-changed', e => {
      events.push(e as CustomEvent<SurfaceChangedDetail>);
    });

    processor.processMessages([
      {
        version: 'v0.9',
        deleteSurface: {surfaceId: 'surfToDelete'},
      },
    ]);

    await element.updateComplete;

    expect(events).toHaveLength(1);
    expect(events[0].detail).toEqual({
      surfaceId: 'surfToDelete',
      action: 'deleted',
    });

    expect(element.shadowRoot!.querySelector('[data-surface-id="surfToDelete"]')).toBeNull();
  });

  it('unsubscribes and cleans up when processor is unassigned or element disconnected', async () => {
    const processor = createProcessor();
    element.processor = processor;
    await element.updateComplete;

    // Disconnect element
    document.body.removeChild(element);

    const events: any[] = [];
    element.addEventListener('surface-changed', e => events.push(e));

    // Message on processor should not trigger events since disconnected
    processor.processMessages([
      {
        version: 'v0.9',
        createSurface: {surfaceId: 'postDisconnect', catalogId: 'basic'},
      },
    ]);

    expect(events).toHaveLength(0);

    // Reconnect and unassign processor
    document.body.appendChild(element);
    element.processor = undefined;
    await element.updateComplete;

    expect(element.surfaceIds).toEqual([]);
    expect(element.shadowRoot!.querySelector('.a2ui-empty-state')).not.toBeNull();
  });

  it('renders data-busy and data-pending-components when pendingComponents is non-empty (M4)', async () => {
    const processor = createProcessor();
    processor.processMessages([
      {
        version: 'v0.9',
        createSurface: {surfaceId: 'surfBusy', catalogId: 'basic'},
      },
    ]);

    element.processor = processor;
    element.pendingComponents = new Set(['btnSubmit', 'btnCancel']);
    await element.updateComplete;

    const surfacesDiv = element.shadowRoot!.querySelector('.a2ui-surfaces');
    expect(surfacesDiv).not.toBeNull();
    expect(surfacesDiv!.hasAttribute('data-busy')).toBe(true);
    expect(surfacesDiv!.getAttribute('data-pending-components')).toBe('btnSubmit,btnCancel');

    element.pendingComponents = new Set();
    await element.updateComplete;
    expect(surfacesDiv!.hasAttribute('data-busy')).toBe(false);
    expect(surfacesDiv!.hasAttribute('data-pending-components')).toBe(false);
  });

  it('replaces a submitted surface with a Submitted banner and supports Edit/Resubmit, Clear, and auto-dismiss on new surface', async () => {
    const processor = createProcessor();
    processor.processMessages([
      {
        version: 'v0.9',
        createSurface: {surfaceId: 'surfSubmit', catalogId: 'basic'},
      },
    ]);

    element.processor = processor;
    await element.updateComplete;

    expect(element.shadowRoot!.querySelector('a2ui-surface')).not.toBeNull();
    expect(element.isSurfaceSubmitted('surfSubmit')).toBe(false);

    // Mark surface submitted -> replaces <a2ui-surface> with banner
    element.markSurfaceSubmitted('surfSubmit', 'Submit Alignment');
    await element.updateComplete;

    expect(element.isSurfaceSubmitted('surfSubmit')).toBe(true);
    expect(element.shadowRoot!.querySelector('a2ui-surface')).toBeNull();
    const banner = element.shadowRoot!.querySelector('.a2ui-surface-submitted-banner');
    expect(banner).not.toBeNull();
    expect(banner!.textContent).toContain('✓ Submitted "Submit Alignment" to agent.');

    // Click Edit / Resubmit -> restores <a2ui-surface>
    const resubmitBtn = banner!.querySelector('.a2ui-surface-resubmit-btn') as HTMLButtonElement;
    resubmitBtn.click();
    await element.updateComplete;

    expect(element.isSurfaceSubmitted('surfSubmit')).toBe(false);
    expect(element.shadowRoot!.querySelector('a2ui-surface')).not.toBeNull();

    // Mark submitted again, then click Clear -> removes surface and renders empty state
    element.markSurfaceSubmitted('surfSubmit');
    await element.updateComplete;
    const clearBtn = element.shadowRoot!.querySelector(
      '.a2ui-surface-dismiss-btn',
    ) as HTMLButtonElement;
    clearBtn.click();
    await element.updateComplete;

    expect(element.shadowRoot!.querySelector('.a2ui-empty-state')).not.toBeNull();

    // Re-marking a dismissed surface restores its submitted banner, and clearSubmittedSurfaces resets all
    element.markSurfaceSubmitted('surfSubmit');
    await element.updateComplete;
    expect(element.shadowRoot!.querySelector('.a2ui-surface-submitted-banner')).not.toBeNull();

    // Creating a new surface auto-dismisses the previously submitted surface
    processor.processMessages([
      {
        version: 'v0.9',
        createSurface: {surfaceId: 'surfNext', catalogId: 'basic'},
      },
    ]);
    await element.updateComplete;

    expect(element.shadowRoot!.querySelector('[data-surface-id="surfSubmit"]')).toBeNull();
    expect(element.shadowRoot!.querySelector('[data-surface-id="surfNext"]')).not.toBeNull();

    element.clearSubmittedSurfaces();
    await element.updateComplete;
    expect(element.shadowRoot!.querySelector('[data-surface-id="surfSubmit"]')).not.toBeNull();
  });

  it('renders top-right X close button when dismissibleSurfaces is true and dispatches surface-dismissed on click', async () => {
    const processor = createProcessor();
    processor.processMessages([
      {
        version: 'v0.9',
        createSurface: {surfaceId: 'surfDismissible', catalogId: 'basic'},
      },
    ]);

    element.processor = processor;
    element.dismissibleSurfaces = true;
    await element.updateComplete;

    const wrapper = element.shadowRoot!.querySelector('.a2ui-surface-wrapper') as HTMLElement;
    const surfaceEl = element.shadowRoot!.querySelector('a2ui-surface') as HTMLElement;
    expect(wrapper.hasAttribute('data-dismissible')).toBe(true);
    expect(surfaceEl.hasAttribute('data-dismissible')).toBe(true);

    const layoutStyle = (surfaceEl.shadowRoot ?? surfaceEl).querySelector(
      'style[data-a2ui-surface-layout]',
    );
    expect(layoutStyle?.textContent).toContain('--a2ui-collapsible-close-clearance: 26px');
    expect(layoutStyle?.textContent).toContain('--a2ui-progress-close-clearance: 32px');

    const closeBtn = element.shadowRoot!.querySelector(
      '.a2ui-surface-close-btn',
    ) as HTMLButtonElement;
    expect(closeBtn).not.toBeNull();

    const dismissedIds: string[] = [];
    element.addEventListener('surface-dismissed', (evt: Event) => {
      dismissedIds.push((evt as CustomEvent).detail.surfaceId);
    });

    closeBtn.click();
    await element.updateComplete;

    expect(dismissedIds).toEqual(['surfDismissible']);
    expect(element.isSurfaceDismissed('surfDismissible')).toBe(true);
    expect(element.shadowRoot!.querySelector('.a2ui-empty-state')).not.toBeNull();
  });

  it('renders named A2UI catalog icons as inline SVGs instead of web font ligatures', async () => {
    expect(Object.keys(ICON_SVG_PATHS).length).toBeGreaterThanOrEqual(59);
    expect(resolveIconSvgPath('warning')).toBe(ICON_SVG_PATHS.warning);
    expect(resolveIconSvgPath('favorite_border')).toBe(ICON_SVG_PATHS.favoriteOff);
    expect(resolveIconSvgPath('account_circle')).toBe(ICON_SVG_PATHS.accountCircle);

    const processor = createProcessor();
    processor.processMessages([
      {
        version: 'v0.9',
        createSurface: {surfaceId: 'surfIcon', catalogId: 'basic'},
      },
      {
        version: 'v0.9',
        updateComponents: {
          surfaceId: 'surfIcon',
          components: [
            {
              id: 'root',
              component: 'Row',
              children: ['warn-icon'],
            },
            {
              id: 'warn-icon',
              component: 'Icon',
              name: 'warning',
            },
          ],
        },
      },
    ]);

    element.processor = processor;
    await element.updateComplete;

    const surfaceEl = element.shadowRoot!.querySelector('a2ui-surface')!;
    await (surfaceEl as any).updateComplete;
    const iconEl = (surfaceEl.shadowRoot ?? surfaceEl).querySelector('a2ui-icon');
    expect(iconEl).not.toBeNull();
    await (iconEl as any).updateComplete;

    const svgEl = iconEl!.querySelector('svg.a2ui-icon.svg');
    expect(svgEl).not.toBeNull();
    expect(svgEl!.getAttribute('data-icon')).toBe('warning');
    expect(svgEl!.querySelector('path')?.getAttribute('d')).toBe(ICON_SVG_PATHS.warning);
    expect(iconEl!.querySelector('i.material-icons')).toBeNull();
  });

  it('renders inline Markdown inside caption and h1-h5 Text variants', async () => {
    const processor = createProcessor();
    processor.processMessages([
      {
        version: 'v0.9',
        createSurface: {surfaceId: 'surfRichText', catalogId: 'basic'},
      },
      {
        version: 'v0.9',
        updateComponents: {
          surfaceId: 'surfRichText',
          components: [
            {
              id: 'root',
              component: 'Column',
              children: ['h4-node', 'caption-node'],
            },
            {
              id: 'h4-node',
              component: 'Text',
              variant: 'h4',
              text: '#### Heading with `code`',
            },
            {
              id: 'caption-node',
              component: 'Text',
              variant: 'caption',
              text: '**Rollout:** `Stacked PRs`',
            },
          ],
        },
      },
    ]);

    element.processor = processor;
    await element.updateComplete;

    const surfaceEl = element.shadowRoot!.querySelector('a2ui-surface')!;
    await (surfaceEl as any).updateComplete;
    await new Promise(r => setTimeout(r, 30));

    const captionSpan = (surfaceEl.shadowRoot ?? surfaceEl).querySelector(
      '.a2ui-text.caption .a2ui-caption',
    );
    expect(captionSpan).not.toBeNull();
    expect(captionSpan!.innerHTML).toContain('<strong>Rollout:</strong>');
    expect(captionSpan!.innerHTML).toContain('<code>Stacked PRs</code>');

    const h4El = (surfaceEl.shadowRoot ?? surfaceEl).querySelector('.a2ui-text.h4 h4');
    expect(h4El).not.toBeNull();
    expect(h4El!.innerHTML).toContain('<code>code</code>');
  });

  it('disables one-shot and grouped buttons on click while keeping repeatable buttons active', async () => {
    const actions: any[] = [];
    const processor = createProcessor(action => {
      actions.push(action);
    });

    processor.processMessages([
      {
        version: 'v0.9',
        createSurface: {surfaceId: 'surfButtons', catalogId: 'basic'},
      },
      {
        version: 'v0.9',
        updateComponents: {
          surfaceId: 'surfButtons',
          components: [
            {
              id: 'root',
              component: 'Row',
              children: ['approve_btn', 'cancel_btn', 'helper_btn'],
            },
            {id: 'approve_txt', component: 'Text', text: 'Approve'},
            {id: 'cancel_txt', component: 'Text', text: 'Cancel'},
            {id: 'helper_txt', component: 'Text', text: 'Inspect'},
            {
              id: 'approve_btn',
              component: 'Button',
              variant: 'primary',
              child: 'approve_txt',
              action: {
                event: {
                  name: 'decide',
                  context: {approved: true, _oneShot: true, _group: 'gate'},
                },
              },
            },
            {
              id: 'cancel_btn',
              component: 'Button',
              variant: 'default',
              child: 'cancel_txt',
              action: {
                event: {
                  name: 'decide',
                  context: {approved: false, _oneShot: true, _group: 'gate'},
                },
              },
            },
            {
              id: 'helper_btn',
              component: 'Button',
              variant: 'borderless',
              child: 'helper_txt',
              action: {
                event: {
                  name: 'inspect',
                  context: {_oneShot: false},
                },
              },
            },
          ],
        },
      },
    ]);

    element.processor = processor;
    await element.updateComplete;

    const surfaceEl = element.shadowRoot!.querySelector('a2ui-surface')!;
    await (surfaceEl as any).updateComplete;
    await new Promise(r => setTimeout(r, 30));

    const buttonHosts = Array.from(
      (surfaceEl.shadowRoot ?? surfaceEl).querySelectorAll('a2ui-basic-button'),
    );
    expect(buttonHosts).toHaveLength(3);
    for (const host of buttonHosts) {
      await (host as any).updateComplete;
    }

    const approveBtn = buttonHosts[0].querySelector('button') as HTMLButtonElement;
    const cancelBtn = buttonHosts[1].querySelector('button') as HTMLButtonElement;
    const helperBtn = buttonHosts[2].querySelector('button') as HTMLButtonElement;

    expect(approveBtn.disabled).toBe(false);
    expect(cancelBtn.disabled).toBe(false);
    expect(helperBtn.disabled).toBe(false);

    // Clicking repeatable borderless button fires action and stays enabled
    helperBtn.click();
    await (buttonHosts[2] as any).updateComplete;
    expect(actions).toHaveLength(1);
    expect(actions[0].name).toBe('inspect');
    expect(actions[0].oneShot).toBe(false);
    expect(helperBtn.disabled).toBe(false);

    helperBtn.click();
    expect(actions).toHaveLength(2);

    // Clicking primary button disables both approveBtn and grouped cancelBtn
    approveBtn.click();
    for (const host of buttonHosts) {
      await (host as any).updateComplete;
    }

    expect(actions).toHaveLength(3);
    expect(actions[2].name).toBe('decide');
    expect(actions[2].oneShot).toBe(true);
    expect(actions[2].group).toBe('gate');
    expect(actions[2].context).toEqual({approved: true});

    expect(approveBtn.disabled).toBe(true);
    expect(approveBtn.hasAttribute('data-submitted')).toBe(true);
    expect(cancelBtn.disabled).toBe(true);
    expect(cancelBtn.hasAttribute('data-submitted')).toBe(true);
    expect(helperBtn.disabled).toBe(false);

    // Clicking disabled buttons does not fire another action
    approveBtn.click();
    cancelBtn.click();
    expect(actions).toHaveLength(3);

    // Clearing submitted state re-enables both grouped buttons
    element.clearSubmittedState('surfButtons');
    for (const host of buttonHosts) {
      await (host as any).updateComplete;
    }
    expect(approveBtn.disabled).toBe(false);
    expect(approveBtn.hasAttribute('data-submitted')).toBe(false);
    expect(cancelBtn.disabled).toBe(false);
  });

  describe('Markdown link routing', () => {
    async function renderLinkSurface(): Promise<ParentNode> {
      const processor = createProcessor();
      processor.processMessages([
        {
          version: 'v0.9',
          createSurface: {surfaceId: 'surfLinks', catalogId: 'basic'},
        },
        {
          version: 'v0.9',
          updateComponents: {
            surfaceId: 'surfLinks',
            components: [
              {
                id: 'root',
                component: 'Column',
                children: ['web_txt', 'file_txt', 'link_btn'],
              },
              {
                id: 'web_txt',
                component: 'Text',
                text: 'See [PR 3339](https://github.com/a2ui-project/a2ui/pull/3339).',
              },
              {
                id: 'file_txt',
                component: 'Text',
                text: 'Open [notes](file:///tmp/a.md).',
              },
              {
                id: 'btn_txt',
                component: 'Text',
                text: '[docs](https://example.com/docs)',
              },
              {
                id: 'link_btn',
                component: 'Button',
                variant: 'borderless',
                child: 'btn_txt',
                action: {
                  event: {name: 'inspect', context: {_oneShot: false}},
                },
              },
            ],
          },
        },
      ]);

      element.processor = processor;
      await element.updateComplete;
      const surfaceEl = element.shadowRoot!.querySelector('a2ui-surface')!;
      await (surfaceEl as any).updateComplete;
      await new Promise(r => setTimeout(r, 30));
      return surfaceEl.shadowRoot ?? surfaceEl;
    }

    function click(target: Element, init: MouseEventInit = {}): MouseEvent {
      const evt = new MouseEvent('click', {
        bubbles: true,
        composed: true,
        cancelable: true,
        button: 0,
        ...init,
      });
      target.dispatchEvent(evt);
      return evt;
    }

    it('routes a primary click on an http(s) anchor to a2ui-link-click and prevents default', async () => {
      const root = await renderLinkSurface();
      const events: CustomEvent<A2uiLinkClickDetail>[] = [];
      element.addEventListener('a2ui-link-click', e => {
        events.push(e as CustomEvent<A2uiLinkClickDetail>);
      });

      const anchor = root.querySelector('a[href^="https://github.com"]')!;
      expect(anchor).not.toBeNull();
      expect(anchor.getAttribute('rel')).toBe('noopener noreferrer');
      const evt = click(anchor);

      expect(evt.defaultPrevented).toBe(true);
      expect(events).toHaveLength(1);
      expect(events[0].detail).toEqual({
        href: 'https://github.com/a2ui-project/a2ui/pull/3339',
        label: 'PR 3339',
        scheme: 'https',
      });
    });

    it('styles http(s) and data-a2ui-href anchors through the same attribute-keyed rules', async () => {
      const root = await renderLinkSurface();
      const httpsAnchor = root.querySelector('a[href^="https://github.com"]')!;
      const fileAnchor = root.querySelector('a[data-a2ui-href]')!;

      // The layout CSS keys on a[href] and a[data-a2ui-href]; both anchors sit inside
      // a2ui-basic-text .a2ui-text so both selectors match the rendered DOM.
      expect(httpsAnchor.hasAttribute('href')).toBe(true);
      expect(httpsAnchor.closest('a2ui-basic-text .a2ui-text')).not.toBeNull();
      expect(fileAnchor.closest('a2ui-basic-text .a2ui-text')).not.toBeNull();
      expect(httpsAnchor.matches('a2ui-basic-text .a2ui-text a[href]')).toBe(true);
      expect(fileAnchor.matches('a2ui-basic-text .a2ui-text a[data-a2ui-href]')).toBe(true);

      // web_core adopts "a2ui-basic-text .a2ui-text a { color: var(--a2ui-text-a-color, inherit) }"
      // at the same specificity as a plain "a" rule and outranks a <style> element, so the
      // layout CSS must use the attribute selectors and set the variable.
      const layoutCss = root.querySelector('style[data-a2ui-surface-layout]')!.textContent ?? '';
      expect(layoutCss).toContain('a2ui-basic-text .a2ui-text a[href],');
      expect(layoutCss).toContain('a2ui-basic-text .a2ui-text a[data-a2ui-href] {');
      expect(layoutCss).toMatch(/a2ui-basic-text \{\s*--a2ui-text-a-color:/);
      expect(layoutCss).not.toMatch(/a2ui-basic-text \.a2ui-text a,\n/);
    });

    it('routes file:// anchors through data-a2ui-href', async () => {
      const root = await renderLinkSurface();
      const events: CustomEvent<A2uiLinkClickDetail>[] = [];
      element.addEventListener('a2ui-link-click', e => {
        events.push(e as CustomEvent<A2uiLinkClickDetail>);
      });

      const anchor = root.querySelector('a[data-a2ui-href]')!;
      expect(anchor).not.toBeNull();
      expect(anchor.hasAttribute('href')).toBe(false);
      const evt = click(anchor);

      expect(evt.defaultPrevented).toBe(true);
      expect(events).toHaveLength(1);
      expect(events[0].detail).toEqual({
        href: 'file:///tmp/a.md',
        label: 'notes',
        scheme: 'file',
      });
    });

    it('does not intercept modified clicks or clicks on non-link content', async () => {
      const root = await renderLinkSurface();
      const events: Event[] = [];
      element.addEventListener('a2ui-link-click', e => events.push(e));

      const anchor = root.querySelector('a[href^="https://github.com"]')!;
      expect(click(anchor, {ctrlKey: true}).defaultPrevented).toBe(false);
      expect(click(anchor, {metaKey: true}).defaultPrevented).toBe(false);
      expect(click(anchor, {shiftKey: true}).defaultPrevented).toBe(false);
      expect(click(anchor, {button: 1}).defaultPrevented).toBe(false);

      const plainText = root.querySelector('a2ui-basic-text')!;
      expect(click(plainText).defaultPrevented).toBe(false);
      expect(events).toHaveLength(0);
    });

    it('does not intercept an anchor rendered inside a Button', async () => {
      const root = await renderLinkSurface();
      const events: Event[] = [];
      element.addEventListener('a2ui-link-click', e => events.push(e));

      const buttonHost = root.querySelector('a2ui-basic-button')!;
      await (buttonHost as any).updateComplete;
      const anchor = buttonHost.querySelector('a')!;
      expect(anchor).not.toBeNull();

      const evt = click(anchor);
      expect(evt.defaultPrevented).toBe(false);
      expect(events).toHaveLength(0);
    });

    it('stops listening once disconnected', async () => {
      const root = await renderLinkSurface();
      const anchor = root.querySelector('a[href^="https://github.com"]')!;
      document.body.removeChild(element);

      const evt = click(anchor);
      expect(evt.defaultPrevented).toBe(false);
    });

    it('toggles data-zoomed and svg.style.minWidth on .a2ui-mermaid[data-natural-width] while ignoring non-zoomable diagrams and keeping link routing intact', async () => {
      const root = await renderLinkSurface();
      const linkEvents: CustomEvent<A2uiLinkClickDetail>[] = [];
      element.addEventListener('a2ui-link-click', e => {
        linkEvents.push(e as CustomEvent<A2uiLinkClickDetail>);
      });

      const hostContainer = root.querySelector('a2ui-basic-text .a2ui-text') as HTMLElement;
      expect(hostContainer).not.toBeNull();

      const zoomable = document.createElement('div');
      zoomable.className = 'a2ui-mermaid';
      zoomable.setAttribute('data-natural-width', '520');
      zoomable.innerHTML =
        '<svg class="a2ui-mermaid-svg" viewBox="0 0 520 300" style="max-width:520px;min-width:406px;height:auto"><g class="a2ui-mermaid-node"><rect x="10" y="10" width="120" height="34" /></g></svg>';
      hostContainer.appendChild(zoomable);

      const nonZoomable = document.createElement('div');
      nonZoomable.className = 'a2ui-mermaid';
      nonZoomable.innerHTML =
        '<svg class="a2ui-mermaid-svg" viewBox="0 0 280 120" style="max-width:280px;height:auto"><rect x="10" y="10" width="100" height="34" /></svg>';
      hostContainer.appendChild(nonZoomable);

      const zoomSvg = zoomable.querySelector('svg')!;
      const innerRect = zoomable.querySelector('rect')!;
      const nonZoomSvg = nonZoomable.querySelector('svg')!;

      // First click inside zoomable mermaid container zooms in to 520px
      click(innerRect);
      expect(zoomable.hasAttribute('data-zoomed')).toBe(true);
      expect(zoomSvg.style.minWidth).toBe('520px');
      expect(linkEvents).toHaveLength(0);

      // Second click zooms back out to the 0.78x readability floor (Math.round(520 * 0.78) = 406px)
      click(innerRect);
      expect(zoomable.hasAttribute('data-zoomed')).toBe(false);
      expect(zoomSvg.style.minWidth).toBe('406px');

      // Clicking a diagram without data-natural-width does nothing
      click(nonZoomSvg);
      expect(nonZoomable.hasAttribute('data-zoomed')).toBe(false);
      expect(nonZoomSvg.style.minWidth).toBe('');

      // Normal link clicks still fire a2ui-link-click
      const anchor = root.querySelector('a[href^="https://github.com"]')!;
      const linkEvt = click(anchor);
      expect(linkEvt.defaultPrevented).toBe(true);
      expect(linkEvents).toHaveLength(1);
    });
  });

  describe('Adaptive Surface Deck chrome (manageableSurfaces)', () => {
    const V1_BASIC_CATALOG = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';

    function makeLayout(patch: Partial<PaneLayout> = {}): PaneLayout {
      return {
        ...DEFAULT_PANE_LAYOUT,
        order: [...DEFAULT_PANE_LAYOUT.order],
        pinned: [...DEFAULT_PANE_LAYOUT.pinned],
        collapsed: [...DEFAULT_PANE_LAYOUT.collapsed],
        ...patch,
      };
    }

    function createV1TitleSurface(
      processor: ReturnType<typeof createProcessor>,
      surfaceId: string,
      title: string,
    ): void {
      processor.processMessages([
        {
          version: '1.0',
          createSurface: {
            surfaceId,
            catalogId: V1_BASIC_CATALOG,
            components: [
              {
                id: 'root',
                component: 'Column',
                catalogId: V1_BASIC_CATALOG,
                children: ['hdr'],
              },
              {
                id: 'hdr',
                component: 'Text',
                catalogId: V1_BASIC_CATALOG,
                text: {'@path': '/title'},
              },
            ],
            dataModel: {title},
          },
        } as any,
      ]);
    }

    function createV09Surface(
      processor: ReturnType<typeof createProcessor>,
      surfaceId: string,
      components: Array<Record<string, unknown>>,
    ): void {
      processor.processMessages([
        {version: 'v0.9', createSurface: {surfaceId, catalogId: 'basic'}},
        {version: 'v0.9', updateComponents: {surfaceId, components}},
      ]);
    }

    it('renders zero deck chrome when manageableSurfaces is false (default)', async () => {
      const processor = createProcessor();
      createV1TitleSurface(processor, 's1', '### First');
      createV1TitleSurface(processor, 's2', '### Second');

      element.processor = processor;
      element.layout = makeLayout({
        viewMode: 'tabs',
        activeSurfaceId: 's2',
        pinned: ['s2'],
        collapsed: ['s1'],
      });
      await element.updateComplete;

      expect(element.manageableSurfaces).toBe(false);
      expect(element.getVisibleSurfaceCount()).toBe(2);
      expect(element.shadowRoot!.querySelector('.a2ui-surface-bar')).toBeNull();
      expect(element.shadowRoot!.querySelector('.a2ui-deck-tabs')).toBeNull();
      const wrappers = Array.from(element.shadowRoot!.querySelectorAll('.a2ui-surface-wrapper'));
      expect(wrappers.map(w => w.getAttribute('data-surface-id'))).toEqual(['s1', 's2']);
      expect(wrappers.every(w => !(w as HTMLElement).hidden)).toBe(true);
    });

    it('includes display: none !important CSS for [hidden] wrappers and a2ui-surface', () => {
      const cssText = SideshowView.styles.map(s => s.cssText).join('\n');
      expect(cssText).toMatch(
        /\.a2ui-surface-wrapper\[hidden\],\s*a2ui-surface\[hidden\]\s*\{\s*display:\s*none\s*!important;/,
      );
    });

    it('derives titles from v1.0 $/title dynamic bindings, v0.9 h1-h5 headings, truncates at 48 chars, and falls back to surfaceId', async () => {
      const processor = createProcessor();
      createV1TitleSurface(processor, 'v1-surf', '### Deploy Pipeline');
      createV09Surface(processor, 'v09-surf', [
        {id: 'root', component: 'Column', children: ['cap', 'heading']},
        {
          id: 'cap',
          component: 'Text',
          variant: 'caption',
          text: 'Eyebrow caption',
        },
        {
          id: 'heading',
          component: 'Text',
          variant: 'h2',
          text: '## Release Readiness',
        },
      ]);
      createV1TitleSurface(
        processor,
        'long-surf',
        '# This is a very long surface title that definitely exceeds forty eight characters in length',
      );
      processor.processMessages([
        {
          version: 'v0.9',
          createSurface: {surfaceId: 'empty-surf', catalogId: 'basic'},
        },
      ]);

      element.manageableSurfaces = true;
      element.processor = processor;
      await element.updateComplete;

      const titleOf = (id: string) =>
        element.shadowRoot!.querySelector(
          `.a2ui-surface-wrapper[data-surface-id="${id}"] .a2ui-surface-title`,
        )?.textContent;

      expect(titleOf('v1-surf')).toBe('Deploy Pipeline');
      expect(titleOf('v09-surf')).toBe('Release Readiness');
      const longTitle = titleOf('long-surf')!;
      expect(longTitle.length).toBeLessThanOrEqual(48);
      expect(longTitle.endsWith('…')).toBe(true);
      expect(titleOf('empty-surf')).toBe('empty-surf');

      // In-place data update refreshes the derived title when markSurfaceUpdated is called
      processor.processMessages([
        {
          version: '1.0',
          updateDataModel: {
            surfaceId: 'v1-surf',
            path: '/title',
            value: '### Updated Pipeline',
          },
        } as any,
      ]);
      element.markSurfaceUpdated('v1-surf');
      await element.updateComplete;
      expect(titleOf('v1-surf')).toBe('Updated Pipeline');
    });

    it('orders pinned surfaces first, respects layout.order, and emits layout-changed on Pin toggle', async () => {
      const processor = createProcessor();
      createV1TitleSurface(processor, 'a', '### Alpha');
      createV1TitleSurface(processor, 'b', '### Beta');
      createV1TitleSurface(processor, 'c', '### Gamma');

      element.manageableSurfaces = true;
      element.processor = processor;
      element.layout = makeLayout({order: ['c', 'a'], pinned: ['b']});
      await element.updateComplete;

      const renderedIds = () =>
        Array.from(element.shadowRoot!.querySelectorAll('.a2ui-surface-wrapper')).map(el =>
          el.getAttribute('data-surface-id'),
        );
      // Pinned 'b' first, then unpinned sorted by layout.order ('c', 'a')
      expect(renderedIds()).toEqual(['b', 'c', 'a']);

      const layoutEvents: PaneLayout[] = [];
      element.addEventListener('layout-changed', evt => {
        layoutEvents.push((evt as CustomEvent<LayoutChangedDetail>).detail.layout);
      });

      // Pin 'a' via its bar Pin button -> moves into pinned section (after 'b' or before by order: 'a' is order index 1, 'b' is Infinity -> 'a', 'b', 'c')
      const pinBtnA = element.shadowRoot!.querySelector(
        '[data-surface-id="a"] .a2ui-surface-pin-btn',
      ) as HTMLButtonElement;
      pinBtnA.click();
      await element.updateComplete;

      expect(layoutEvents).toHaveLength(1);
      expect(layoutEvents[0].pinned).toEqual(['b', 'a']);
      expect(renderedIds()).toEqual(['a', 'b', 'c']);
    });

    it('collapses surface in Stack mode while keeping <a2ui-surface> mounted, shows unread dot on markSurfaceUpdated, and clears it on expand', async () => {
      const processor = createProcessor();
      createV1TitleSurface(processor, 's1', '### Board');
      createV1TitleSurface(processor, 's2', '### Form');

      element.manageableSurfaces = true;
      element.processor = processor;
      await element.updateComplete;

      const surfaceElBefore = element.shadowRoot!.querySelector(
        '[data-surface-id="s1"] a2ui-surface',
      ) as HTMLElement;
      expect(surfaceElBefore.hidden).toBe(false);

      const layoutEvents: PaneLayout[] = [];
      element.addEventListener('layout-changed', evt => {
        layoutEvents.push((evt as CustomEvent<LayoutChangedDetail>).detail.layout);
      });

      const collapseBtn = element.shadowRoot!.querySelector(
        '[data-surface-id="s1"] .a2ui-surface-collapse-btn',
      ) as HTMLButtonElement;
      collapseBtn.click();
      await element.updateComplete;

      expect(layoutEvents).toHaveLength(1);
      expect(layoutEvents[0].collapsed).toEqual(['s1']);
      const surfaceElCollapsed = element.shadowRoot!.querySelector(
        '[data-surface-id="s1"] a2ui-surface',
      ) as HTMLElement;
      expect(surfaceElCollapsed).toBe(surfaceElBefore);
      expect(surfaceElCollapsed.hidden).toBe(true);
      expect(
        element.shadowRoot!.querySelector('[data-surface-id="s1"] .a2ui-unread-dot'),
      ).toBeNull();

      // Background update on collapsed surface triggers unread dot; expanded s2 does not
      element.markSurfaceUpdated('s1');
      element.markSurfaceUpdated('s2');
      await element.updateComplete;
      expect(
        element.shadowRoot!.querySelector('[data-surface-id="s1"] .a2ui-unread-dot'),
      ).not.toBeNull();
      expect(
        element.shadowRoot!.querySelector('[data-surface-id="s2"] .a2ui-unread-dot'),
      ).toBeNull();

      // Expanding clears the unread dot and restores visibility
      collapseBtn.click();
      await element.updateComplete;
      expect(surfaceElCollapsed.hidden).toBe(false);
      expect(
        element.shadowRoot!.querySelector('[data-surface-id="s1"] .a2ui-unread-dot'),
      ).toBeNull();
    });

    it('renders Tabs mode with pinned tabs first, preserves inactive wrappers with [hidden], shows unread dot, and auto-focuses adjacent tab on dismiss/delete', async () => {
      const processor = createProcessor();
      createV1TitleSurface(processor, 't1', '### First');
      createV1TitleSurface(processor, 't2', '### Second');
      createV1TitleSurface(processor, 't3', '### Third');

      element.manageableSurfaces = true;
      element.processor = processor;
      element.layout = makeLayout({
        viewMode: 'tabs',
        activeSurfaceId: 't2',
        pinned: ['t3'],
      });
      await element.updateComplete;

      // Tab order: pinned 't3' first (with pin icon), then 't1', 't2'
      const tabs = Array.from(element.shadowRoot!.querySelectorAll('.a2ui-deck-tab'));
      expect(tabs.map(t => t.getAttribute('data-surface-id'))).toEqual(['t3', 't1', 't2']);
      expect(tabs[0].querySelector('.a2ui-deck-pin-icon')).not.toBeNull();
      expect(tabs[1].querySelector('.a2ui-deck-pin-icon')).toBeNull();

      // Inactive wrappers stay mounted with hidden attribute
      const w3 = element.shadowRoot!.querySelector(
        '.a2ui-surface-wrapper[data-surface-id="t3"]',
      ) as HTMLElement;
      const w1 = element.shadowRoot!.querySelector(
        '.a2ui-surface-wrapper[data-surface-id="t1"]',
      ) as HTMLElement;
      const w2 = element.shadowRoot!.querySelector(
        '.a2ui-surface-wrapper[data-surface-id="t2"]',
      ) as HTMLElement;
      expect(w3.hidden).toBe(true);
      expect(w1.hidden).toBe(true);
      expect(w2.hidden).toBe(false);
      const t1SurfaceBefore = w1.querySelector('a2ui-surface');

      // Mark unfocused tab 't1' updated -> unread dot appears on its tab
      element.markSurfaceUpdated('t1');
      await element.updateComplete;
      expect(
        element.shadowRoot!.querySelector('.a2ui-deck-tab[data-surface-id="t1"] .a2ui-unread-dot'),
      ).not.toBeNull();

      // Clicking tab 't1' focuses it, preserves <a2ui-surface>, and clears unread dot
      const layoutEvents: PaneLayout[] = [];
      element.addEventListener('layout-changed', evt => {
        layoutEvents.push((evt as CustomEvent<LayoutChangedDetail>).detail.layout);
      });
      (
        element.shadowRoot!.querySelector(
          '.a2ui-deck-tab-btn[data-surface-id="t1"]',
        ) as HTMLButtonElement
      ).click();
      await element.updateComplete;

      expect(layoutEvents[layoutEvents.length - 1].activeSurfaceId).toBe('t1');
      expect(w1.hidden).toBe(false);
      expect(w2.hidden).toBe(true);
      expect(w1.querySelector('a2ui-surface')).toBe(t1SurfaceBefore);
      expect(
        element.shadowRoot!.querySelector('.a2ui-deck-tab[data-surface-id="t1"] .a2ui-unread-dot'),
      ).toBeNull();

      // Dismissing middle active tab 't1' (in ['t3', 't1', 't2']) auto-focuses next tab 't2'
      const dismissedIds: string[] = [];
      element.addEventListener('surface-dismissed', evt => {
        dismissedIds.push((evt as CustomEvent<{surfaceId: string}>).detail.surfaceId);
      });
      (
        element.shadowRoot!.querySelector(
          '.a2ui-deck-tab[data-surface-id="t1"] .a2ui-deck-tab-close-btn',
        ) as HTMLButtonElement
      ).click();
      await element.updateComplete;

      expect(dismissedIds).toEqual(['t1']);
      expect(element.layout.activeSurfaceId).toBe('t2');
      expect(element.getVisibleSurfaceCount()).toBe(2);
      expect(w2.hidden).toBe(false);

      // Deleting last active tab 't2' (in ['t3', 't2']) via processor auto-focuses previous tab 't3'
      processor.processMessages([{version: '1.0', deleteSurface: {surfaceId: 't2'}} as any]);
      await element.updateComplete;
      expect(element.layout.activeSurfaceId).toBe('t3');
      expect(element.getVisibleSurfaceCount()).toBe(1);
      expect(w3.hidden).toBe(false);
    });

    it('reorders surfaces via keyboard Move Up/Down buttons and drag-and-drop, emitting layout-changed', async () => {
      const processor = createProcessor();
      createV1TitleSurface(processor, 'a', '### Alpha');
      createV1TitleSurface(processor, 'b', '### Beta');
      createV1TitleSurface(processor, 'c', '### Gamma');

      element.manageableSurfaces = true;
      element.processor = processor;
      await element.updateComplete;

      const renderedIds = () =>
        Array.from(element.shadowRoot!.querySelectorAll('.a2ui-surface-wrapper')).map(el =>
          el.getAttribute('data-surface-id'),
        );
      expect(renderedIds()).toEqual(['a', 'b', 'c']);

      // First item's Up button and last item's Down button are disabled
      const upA = element.shadowRoot!.querySelector(
        '[data-surface-id="a"] .a2ui-surface-move-up-btn',
      ) as HTMLButtonElement;
      const downC = element.shadowRoot!.querySelector(
        '[data-surface-id="c"] .a2ui-surface-move-down-btn',
      ) as HTMLButtonElement;
      expect(upA.disabled).toBe(true);
      expect(downC.disabled).toBe(true);

      const layoutEvents: PaneLayout[] = [];
      element.addEventListener('layout-changed', evt => {
        layoutEvents.push((evt as CustomEvent<LayoutChangedDetail>).detail.layout);
      });

      // Click Move Up on 'c' -> ['a', 'c', 'b']
      const upC = element.shadowRoot!.querySelector(
        '[data-surface-id="c"] .a2ui-surface-move-up-btn',
      ) as HTMLButtonElement;
      upC.click();
      await element.updateComplete;
      expect(renderedIds()).toEqual(['a', 'c', 'b']);
      expect(layoutEvents[0].order).toEqual(['a', 'c', 'b']);

      // Drag 'b' onto 'a' -> ['b', 'a', 'c']
      const barB = element.shadowRoot!.querySelector(
        '[data-surface-id="b"] .a2ui-surface-bar',
      ) as HTMLElement;
      const wrapperA = element.shadowRoot!.querySelector(
        '.a2ui-surface-wrapper[data-surface-id="a"]',
      ) as HTMLElement;
      barB.dispatchEvent(new Event('dragstart', {bubbles: true}));
      wrapperA.dispatchEvent(new Event('dragover', {bubbles: true, cancelable: true}));
      wrapperA.dispatchEvent(new Event('drop', {bubbles: true, cancelable: true}));
      barB.dispatchEvent(new Event('dragend', {bubbles: true}));
      await element.updateComplete;

      expect(renderedIds()).toEqual(['b', 'a', 'c']);
      expect(layoutEvents[1].order).toEqual(['b', 'a', 'c']);

      // Close button inside manageable bar keeps class .a2ui-surface-close-btn
      const closeBtn = element.shadowRoot!.querySelector(
        '[data-surface-id="b"] .a2ui-surface-bar .a2ui-surface-close-btn',
      ) as HTMLButtonElement;
      expect(closeBtn).not.toBeNull();
    });

    it('caches derived surface titles across layout changes until markSurfaceUpdated is called', async () => {
      const processor = createProcessor();
      createV1TitleSurface(processor, 's1', '### Alpha');
      createV1TitleSurface(processor, 's2', '### Beta');

      element.manageableSurfaces = true;
      element.processor = processor;
      element.layout = makeLayout({viewMode: 'tabs', activeSurfaceId: 's1'});
      await element.updateComplete;

      const tabTitleOf = (id: string) =>
        element.shadowRoot!.querySelector(
          `.a2ui-deck-tab[data-surface-id="${id}"] .a2ui-deck-tab-title`,
        )?.textContent;

      expect(tabTitleOf('s1')).toBe('Alpha');

      // Mutate data model without bumping titleRevision; switching tabs reuses cached title
      processor.processMessages([
        {
          version: '1.0',
          updateDataModel: {
            surfaceId: 's1',
            path: '/title',
            value: '### Alpha Updated',
          },
        } as any,
      ]);
      element.layout = makeLayout({viewMode: 'tabs', activeSurfaceId: 's2'});
      await element.updateComplete;
      expect(tabTitleOf('s1')).toBe('Alpha');

      // Calling markSurfaceUpdated invalidates the title cache and re-derives the new title
      element.markSurfaceUpdated('s1');
      await element.updateComplete;
      expect(tabTitleOf('s1')).toBe('Alpha Updated');
    });
  });
});
