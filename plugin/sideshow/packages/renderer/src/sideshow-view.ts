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

import {LitElement, html, css, unsafeCSS, nothing, PropertyValues} from 'lit';
import {repeat} from 'lit/directives/repeat.js';
import {ContextProvider} from '@lit/context';
import {Context} from '@a2ui/lit';
import '@a2ui/lit';
import '@a2ui/lit/v0_9';
import './charts-catalog.js';
import './sideshow-catalog.js';
import {renderRichMarkdown} from './markdown-renderer.js';
import {installIconSvgRenderer, installRichTextVariantRenderer} from './icon-paths.js';
import {installButtonStateRenderer} from './button-state.js';
import {markComponentSubmitted, clearSubmittedState} from './processor.js';
import {SURFACE_LAYOUT_CSS} from './surface-layout-css.js';
import {
  canMoveSurface,
  deriveSurfaceTitle,
  moveSurfaceByOffset,
  orderSurfaceIds,
  reorderSurface,
  resolveActiveSurfaceId,
  resolveNextActiveAfterRemoval,
  selectActiveSurface,
  toggleCollapseSurface,
  togglePinSurface,
  withActiveSurface,
} from './surface-deck.js';
import {DEFAULT_PANE_LAYOUT, type PaneLayout} from '@sideshow/protocol';
import {MessageProcessor} from '@a2ui/web_core/v1_0';

installIconSvgRenderer();
installRichTextVariantRenderer();
installButtonStateRenderer();

/** Event detail dispatched when a surface is created or deleted. */
export interface SurfaceChangedDetail {
  surfaceId: string;
  action: 'created' | 'deleted';
}

/** Event detail dispatched when a surface's submission status changes. */
export interface SurfaceSubmissionChangedDetail {
  surfaceId: string;
  status: 'active' | 'submitted' | 'dismissed';
  label?: string;
}

/** Event detail dispatched when a user explicitly dismisses a surface. */
export interface SurfaceDismissedDetail {
  surfaceId: string;
}

/** Event detail dispatched when a user mutates the surface deck layout. */
export interface LayoutChangedDetail {
  layout: PaneLayout;
}

/**
 * Event detail dispatched as `a2ui-link-click` when the user clicks a Markdown link inside a
 * surface. `href` is the original destination (`data-a2ui-href` wins over `href`), `label` is
 * the anchor text, and `scheme` is the text before the first `:` (empty for relative links).
 */
export interface A2uiLinkClickDetail {
  href: string;
  label: string;
  scheme: string;
}

/**
 * Returns the link detail for a click whose composed path reaches an anchor with `href` or
 * `data-a2ui-href`, or `undefined` when there is no such anchor or the path also contains an
 * `a2ui-basic-button` (the button's own handler has already run, so routing the link would
 * trigger a second navigation).
 */
function resolveLinkClick(path: EventTarget[]): A2uiLinkClickDetail | undefined {
  let anchor: Element | undefined;
  for (const node of path) {
    if (!(node instanceof Element)) continue;
    const tag = node.tagName.toLowerCase();
    if (tag === 'a2ui-basic-button') return undefined;
    if (
      !anchor &&
      tag === 'a' &&
      (node.hasAttribute('href') || node.hasAttribute('data-a2ui-href'))
    ) {
      anchor = node;
    }
  }
  if (!anchor) return undefined;
  const href = anchor.getAttribute('data-a2ui-href') ?? anchor.getAttribute('href') ?? '';
  const colon = href.indexOf(':');
  return {
    href,
    label: anchor.textContent?.trim() ?? '',
    scheme: colon > 0 ? href.slice(0, colon).toLowerCase() : '',
  };
}

function findZoomableMermaidContainer(path: EventTarget[]): HTMLElement | undefined {
  for (const node of path) {
    if (
      node instanceof HTMLElement &&
      node.classList.contains('a2ui-mermaid') &&
      node.hasAttribute('data-natural-width')
    ) {
      return node;
    }
  }
  return undefined;
}

function toggleMermaidZoom(path: EventTarget[]): void {
  const el = findZoomableMermaidContainer(path);
  if (!el) return;
  const naturalWidth = Number(el.getAttribute('data-natural-width'));
  if (!Number.isFinite(naturalWidth) || naturalWidth <= 0) return;
  const svg = el.querySelector<SVGElement>('svg');
  if (!svg) return;
  if (el.hasAttribute('data-zoomed')) {
    el.removeAttribute('data-zoomed');
    svg.style.minWidth = `${Math.round(naturalWidth * 0.78)}px`;
  } else {
    el.setAttribute('data-zoomed', '');
    svg.style.minWidth = `${naturalWidth}px`;
  }
}

function renderDragIcon() {
  return html`
    <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
      <circle cx="4" cy="2.5" r="1"></circle>
      <circle cx="8" cy="2.5" r="1"></circle>
      <circle cx="4" cy="6" r="1"></circle>
      <circle cx="8" cy="6" r="1"></circle>
      <circle cx="4" cy="9.5" r="1"></circle>
      <circle cx="8" cy="9.5" r="1"></circle>
    </svg>
  `;
}

function renderPinIcon(pinned: boolean) {
  return html`
    <svg
      width="12"
      height="12"
      viewBox="0 0 16 16"
      fill=${pinned ? 'currentColor' : 'none'}
      stroke="currentColor"
      stroke-width="1.4"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M5.5 2.5h5l-.8 4.2 2.3 2v1.3H4V8.7l2.3-2-.8-4.2Z"></path>
      <path d="M8 10v4"></path>
    </svg>
  `;
}

function renderChevronIcon(direction: 'up' | 'down' | 'right') {
  const path =
    direction === 'right'
      ? 'M4.5 2.5 8 6l-3.5 3.5'
      : direction === 'up'
        ? 'M2.5 7.5 6 4l3.5 3.5'
        : 'M2.5 4.5 6 8l3.5-3.5';
  return html`
    <svg
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="${path}"></path>
    </svg>
  `;
}

/**
 * Lit custom element rendering multiple A2UI surfaces in creation or user-managed order.
 * Provides the required markdown context to descendant text components
 * and dispatches 'surface-changed' and 'layout-changed' events.
 */
export class SideshowView extends LitElement {
  static override properties = {
    processor: {type: Object},
    pendingComponents: {type: Object},
    dismissibleSurfaces: {type: Boolean},
    manageableSurfaces: {type: Boolean},
    layout: {type: Object},
    failedSurfaces: {type: Object},
    surfaceIds: {state: true},
    submittedSurfaces: {state: true},
    dismissedSurfaces: {state: true},
    unreadSurfaces: {state: true},
    titleRevision: {state: true},
    draggingSurfaceId: {state: true},
    dragOverSurfaceId: {state: true},
  };

  declare processor?: MessageProcessor<any>;
  declare pendingComponents: ReadonlySet<string>;
  declare dismissibleSurfaces: boolean;
  /** Opt-in flag enabling per-surface deck chrome (collapse, pin, reorder, Tabs mode). */
  declare manageableSurfaces: boolean;
  /** User-managed deck layout (stack/tabs mode, order, pinned, collapsed, activeSurfaceId). */
  declare layout: PaneLayout;
  /**
   * Surfaces that failed to apply, keyed by surface id with the failure text.
   * Each is shown as an error card where the surface would be, so a bad
   * surface is visible and dismissible instead of silently missing.
   */
  declare failedSurfaces: ReadonlyMap<string, string>;
  declare surfaceIds: string[];
  declare submittedSurfaces: ReadonlyMap<string, string>;
  declare dismissedSurfaces: ReadonlySet<string>;
  declare unreadSurfaces: ReadonlySet<string>;
  declare titleRevision: number;
  declare draggingSurfaceId?: string;
  declare dragOverSurfaceId?: string;

  private unsubscribeCreated?: {unsubscribe: () => void};
  private unsubscribeDeleted?: {unsubscribe: () => void};

  constructor() {
    super();
    this.surfaceIds = [];
    this.pendingComponents = new Set();
    this.dismissibleSurfaces = false;
    this.manageableSurfaces = false;
    this.layout = DEFAULT_PANE_LAYOUT;
    this.failedSurfaces = new Map();
    this.submittedSurfaces = new Map();
    this.dismissedSurfaces = new Set();
    this.unreadSurfaces = new Set();
    this.titleRevision = 0;
    // Provide markdown renderer context to descendant components (e.g. Text)
    new ContextProvider(this, {
      context: Context.markdown,
      initialValue: renderRichMarkdown,
    });
  }

  static override styles = [
    css`
      :host {
        display: block;
        width: 100%;
        height: 100%;
        box-sizing: border-box;
        overflow-y: auto;
        color: var(--a2ui-text-color-text, var(--foreground, #24292f));
        background-color: var(--a2ui-color-surface, var(--background, #ffffff));
        font-family:
          -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
      }

      .a2ui-surfaces {
        display: flex;
        flex-direction: column;
        gap: var(--a2ui-surfaces-gap, 16px);
        padding: var(--a2ui-surfaces-padding, 16px);
        box-sizing: border-box;
      }

      .a2ui-math-block {
        margin: 6px 0;
        padding: 2px 0;
        overflow-x: auto;
        overflow-y: hidden;
      }

      .a2ui-mermaid {
        margin: 6px 0;
        overflow-x: auto;
        overflow-y: hidden;
        text-align: center;
      }

      .a2ui-mermaid[data-natural-width] {
        cursor: zoom-in;
      }

      .a2ui-mermaid[data-zoomed] {
        cursor: zoom-out;
      }

      .a2ui-mermaid[data-zoomed] svg {
        max-width: none !important;
      }

      .a2ui-mermaid-svg {
        display: block;
        margin: 0 auto;
        max-width: 100%;
        height: auto;
      }

      .a2ui-surfaces[data-busy] {
        opacity: 0.75;
        pointer-events: none;
      }

      .a2ui-surface-wrapper {
        position: relative;
        display: flex;
        flex-direction: column;
        width: 100%;
        box-sizing: border-box;
      }

      .a2ui-surface-wrapper[hidden],
      a2ui-surface[hidden] {
        display: none !important;
      }

      .a2ui-surface-wrapper[data-drag-over] {
        outline: 2px dashed var(--a2ui-color-primary, var(--primary, #0b57d0));
        outline-offset: 2px;
        border-radius: 6px;
      }

      .a2ui-deck-tabs {
        display: flex;
        align-items: center;
        gap: 4px;
        padding: 6px var(--a2ui-surfaces-padding, 16px) 0;
        border-bottom: 1px solid var(--a2ui-color-border, #d0d7de);
        overflow-x: auto;
        scrollbar-width: thin;
        box-sizing: border-box;
      }

      .a2ui-deck-tab {
        display: inline-flex;
        align-items: center;
        max-width: 220px;
        flex-shrink: 0;
        border: 1px solid transparent;
        border-bottom: none;
        border-radius: 6px 6px 0 0;
        background: transparent;
        color: var(--a2ui-text-color-text, var(--foreground, #24292f));
      }

      .a2ui-deck-tab[data-active] {
        border-color: var(--a2ui-color-border, #d0d7de);
        background: var(--a2ui-color-surface, var(--background, #ffffff));
        margin-bottom: -1px;
        padding-bottom: 1px;
      }

      .a2ui-deck-tab[data-drag-over] {
        outline: 2px dashed var(--a2ui-color-primary, var(--primary, #0b57d0));
        outline-offset: -2px;
      }

      .a2ui-deck-tab-btn {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        min-width: 0;
        padding: 5px 6px 5px 8px;
        border: none;
        background: transparent;
        color: inherit;
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
      }

      .a2ui-deck-tab:not([data-active]) .a2ui-deck-tab-btn {
        opacity: 0.72;
      }

      .a2ui-deck-tab:not([data-active]) .a2ui-deck-tab-btn:hover {
        opacity: 1;
      }

      .a2ui-deck-tab-title {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .a2ui-deck-pin-icon {
        display: inline-flex;
        align-items: center;
        flex-shrink: 0;
        color: var(--a2ui-color-primary, var(--primary, #0b57d0));
      }

      .a2ui-deck-tab-close-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 18px;
        height: 18px;
        margin-right: 4px;
        padding: 0;
        border: none;
        border-radius: 4px;
        background: transparent;
        color: var(--a2ui-color-border, #6e7781);
        font-size: 11px;
        line-height: 1;
        cursor: pointer;
        flex-shrink: 0;
      }

      .a2ui-deck-tab-close-btn:hover {
        background-color: var(--a2ui-color-secondary, rgba(175, 184, 193, 0.25));
        color: var(--a2ui-text-color-text, #24292f);
      }

      .a2ui-surface-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        min-height: 28px;
        padding: 2px 6px;
        margin-bottom: 4px;
        border: 1px solid var(--a2ui-color-border, #d0d7de);
        border-radius: 6px;
        background-color: var(--a2ui-color-secondary, #f6f8fa);
        color: var(--a2ui-text-color-text, var(--foreground, #24292f));
        font-size: 12px;
        box-sizing: border-box;
      }

      .a2ui-surface-bar[data-minimal] {
        border-color: transparent;
        background-color: transparent;
        padding-inline: 2px;
      }

      .a2ui-surface-bar[data-pinned] {
        border-color: color-mix(
          in srgb,
          var(--a2ui-color-primary, var(--primary, #0b57d0)) 45%,
          var(--a2ui-color-border, #d0d7de)
        );
      }

      .a2ui-surface-bar[data-collapsed] {
        margin-bottom: 0;
      }

      .a2ui-surface-bar-left {
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
        flex: 1;
      }

      .a2ui-surface-drag-handle {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 16px;
        height: 20px;
        color: var(--a2ui-color-border, #6e7781);
        cursor: grab;
        flex-shrink: 0;
      }

      .a2ui-surface-drag-handle:active {
        cursor: grabbing;
      }

      .a2ui-surface-title {
        font-weight: 500;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        min-width: 0;
      }

      .a2ui-unread-dot {
        display: inline-block;
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background-color: var(--a2ui-color-primary, var(--primary, #0b57d0));
        flex-shrink: 0;
      }

      .a2ui-surface-bar-actions {
        display: flex;
        align-items: center;
        gap: 2px;
        flex-shrink: 0;
      }

      .a2ui-surface-bar-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 22px;
        height: 22px;
        padding: 0;
        border: 1px solid transparent;
        border-radius: 4px;
        background: transparent;
        color: var(--a2ui-color-border, #6e7781);
        cursor: pointer;
      }

      .a2ui-surface-bar-btn:hover:not(:disabled) {
        background-color: var(--a2ui-color-secondary, rgba(175, 184, 193, 0.25));
        border-color: var(--a2ui-color-border, #d0d7de);
        color: var(--a2ui-text-color-text, #24292f);
      }

      .a2ui-surface-bar-btn:disabled {
        opacity: 0.35;
        cursor: default;
      }

      .a2ui-surface-pin-btn[data-pinned] {
        color: var(--a2ui-color-primary, var(--primary, #0b57d0));
      }

      .a2ui-surface-close-btn {
        position: absolute;
        top: 8px;
        right: 8px;
        z-index: 10;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 22px;
        height: 22px;
        padding: 0;
        border: 1px solid transparent;
        border-radius: 4px;
        background: transparent;
        color: var(--a2ui-color-border, #6e7781);
        font-size: 13px;
        line-height: 1;
        cursor: pointer;
      }

      .a2ui-surface-bar .a2ui-surface-close-btn {
        position: static;
        top: auto;
        right: auto;
        z-index: auto;
      }

      .a2ui-surface-close-btn:hover {
        background-color: var(--a2ui-color-secondary, rgba(175, 184, 193, 0.2));
        border-color: var(--a2ui-color-border, #d0d7de);
        color: var(--a2ui-text-color-text, #24292f);
      }

      .a2ui-surface-submitted-banner {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 10px 14px;
        border-radius: var(--a2ui-card-border-radius, 8px);
        border: 1px solid var(--a2ui-color-border, #d0d7de);
        background-color: var(--a2ui-color-secondary, #f6f8fa);
        color: var(--a2ui-text-color-text, #24292f);
        font-size: 13px;
      }

      .a2ui-submitted-text {
        font-weight: 500;
      }

      .a2ui-submitted-actions {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
      }

      .a2ui-surface-resubmit-btn,
      .a2ui-surface-dismiss-btn {
        background: transparent;
        border: 1px solid var(--a2ui-color-border, #6a737d);
        border-radius: 4px;
        color: inherit;
        cursor: pointer;
        font-size: 11px;
        padding: 3px 8px;
      }

      .a2ui-empty-state {
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 48px 16px;
        color: var(--a2ui-color-border, #6e7781);
        font-size: 14px;
        text-align: center;
      }

      .a2ui-surface-failed {
        display: flex;
        align-items: flex-start;
        gap: 8px;
        padding: 10px 12px;
        border: 1px solid var(--a2ui-color-error, #cf222e);
        border-radius: 6px;
        background: color-mix(in srgb, var(--a2ui-color-error, #cf222e) 8%, transparent);
        font-size: 12px;
      }

      .a2ui-surface-failed-body {
        flex: 1;
        min-width: 0;
      }

      .a2ui-surface-failed-title {
        font-weight: 600;
        margin-bottom: 4px;
      }

      .a2ui-surface-failed-error {
        font-family: var(--a2ui-font-mono, monospace);
        white-space: pre-wrap;
        word-break: break-word;
        opacity: 0.85;
      }
    `,
    unsafeCSS(SURFACE_LAYOUT_CSS),
  ];

  private emitSubmissionChanged(
    surfaceId: string,
    status: 'active' | 'submitted' | 'dismissed',
    label?: string,
  ): void {
    this.dispatchEvent(
      new CustomEvent<SurfaceSubmissionChangedDetail>('surface-submission-changed', {
        detail: {surfaceId, status, label},
        bubbles: true,
        composed: true,
      }),
    );
  }

  markSurfaceSubmitted(surfaceId: string, label = ''): void {
    const nextSubmitted = new Map(this.submittedSurfaces);
    nextSubmitted.set(surfaceId, label);
    this.submittedSurfaces = nextSubmitted;

    if (this.dismissedSurfaces.has(surfaceId)) {
      const nextDismissed = new Set(this.dismissedSurfaces);
      nextDismissed.delete(surfaceId);
      this.dismissedSurfaces = nextDismissed;
    }
    this.emitSubmissionChanged(surfaceId, 'submitted', label);
  }

  unsubmitSurface(surfaceId: string): void {
    this.clearSubmittedState(surfaceId);
    if (this.submittedSurfaces.has(surfaceId)) {
      const nextSubmitted = new Map(this.submittedSurfaces);
      nextSubmitted.delete(surfaceId);
      this.submittedSurfaces = nextSubmitted;
    }
    if (this.dismissedSurfaces.has(surfaceId)) {
      const nextDismissed = new Set(this.dismissedSurfaces);
      nextDismissed.delete(surfaceId);
      this.dismissedSurfaces = nextDismissed;
    }
    this.emitSubmissionChanged(surfaceId, 'active');
  }

  /**
   * Marks a button component (and optional `_group`) as submitted on the given surface.
   */
  markComponentSubmitted(surfaceId: string, componentId?: string, group?: string): void {
    markComponentSubmitted(this.processor, surfaceId, componentId, group);
  }

  /**
   * Clears all one-shot button submission flags on the given surface.
   */
  clearSubmittedState(surfaceId: string): void {
    clearSubmittedState(this.processor, surfaceId);
  }

  dismissSurface(surfaceId: string): void {
    if (this.submittedSurfaces.has(surfaceId)) {
      const nextSubmitted = new Map(this.submittedSurfaces);
      nextSubmitted.delete(surfaceId);
      this.submittedSurfaces = nextSubmitted;
    }
    const nextDismissed = new Set(this.dismissedSurfaces);
    nextDismissed.add(surfaceId);
    this.dismissedSurfaces = nextDismissed;
    this.emitSubmissionChanged(surfaceId, 'dismissed');
  }

  clearSubmittedSurfaces(): void {
    this.submittedSurfaces = new Map();
    this.dismissedSurfaces = new Set();
  }

  isSurfaceSubmitted(surfaceId: string): boolean {
    return this.submittedSurfaces.has(surfaceId);
  }

  isSurfaceDismissed(surfaceId: string): boolean {
    return this.dismissedSurfaces.has(surfaceId);
  }

  /** Returns the count of currently visible (non-dismissed, mounted) surfaces. */
  getVisibleSurfaceCount(): number {
    return this.getVisibleSurfaceIds().length;
  }

  /**
   * Refreshes derived titles for `surfaceId` and marks it unread when it is
   * currently hidden (collapsed in stack mode or unfocused in tabs mode).
   */
  markSurfaceUpdated(surfaceId: string): void {
    if (
      !surfaceId ||
      !this.processor?.getSurface(surfaceId) ||
      this.dismissedSurfaces.has(surfaceId)
    ) {
      return;
    }
    this.titleRevision += 1;
    if (!this.manageableSurfaces) return;

    const layout = this.effectiveLayout();
    const hiddenInStack = layout.viewMode === 'stack' && layout.collapsed.includes(surfaceId);
    const hiddenInTabs =
      layout.viewMode === 'tabs' && this.getEffectiveActiveSurfaceId() !== surfaceId;
    if ((hiddenInStack || hiddenInTabs) && !this.unreadSurfaces.has(surfaceId)) {
      const nextUnread = new Set(this.unreadSurfaces);
      nextUnread.add(surfaceId);
      this.unreadSurfaces = nextUnread;
    }
  }

  private effectiveLayout(): PaneLayout {
    return this.layout ?? DEFAULT_PANE_LAYOUT;
  }

  private getVisibleSurfaceIds(includeDeletedId?: string): string[] {
    if (!this.processor) return [];
    return this.surfaceIds.filter(
      id =>
        !this.dismissedSurfaces.has(id) &&
        (id === includeDeletedId || Boolean(this.processor?.getSurface(id))),
    );
  }

  private getOrderedVisibleIds(includeDeletedId?: string): string[] {
    const visibleIds = this.getVisibleSurfaceIds(includeDeletedId);
    if (!this.manageableSurfaces) return visibleIds;
    return orderSurfaceIds(visibleIds, this.effectiveLayout());
  }

  private getEffectiveActiveSurfaceId(): string | undefined {
    const orderedIds = this.getOrderedVisibleIds();
    return resolveActiveSurfaceId(orderedIds, this.effectiveLayout().activeSurfaceId);
  }

  private removeUnreadSurface(surfaceId: string): void {
    if (!this.unreadSurfaces.has(surfaceId)) return;
    const nextUnread = new Set(this.unreadSurfaces);
    nextUnread.delete(surfaceId);
    this.unreadSurfaces = nextUnread;
  }

  private pruneUnreadSurfaces(): void {
    if (this.unreadSurfaces.size === 0) return;
    const layout = this.effectiveLayout();
    const visibleIds = this.getVisibleSurfaceIds();
    const orderedIds = this.manageableSurfaces ? orderSurfaceIds(visibleIds, layout) : visibleIds;
    const activeId = resolveActiveSurfaceId(orderedIds, layout.activeSurfaceId);
    const collapsedSet = new Set(layout.collapsed);
    const nextUnread = new Set<string>();
    for (const id of this.unreadSurfaces) {
      if (!visibleIds.includes(id)) continue;
      const hiddenInTabs = layout.viewMode === 'tabs' && id !== activeId;
      const hiddenInStack = layout.viewMode === 'stack' && collapsedSet.has(id);
      if (hiddenInTabs || hiddenInStack) {
        nextUnread.add(id);
      }
    }
    if (nextUnread.size !== this.unreadSurfaces.size) {
      this.unreadSurfaces = nextUnread;
    }
  }

  private isUserInteractingWithOtherSurface(newId: string): boolean {
    const active = this.shadowRoot?.activeElement;
    if (!(active instanceof Element)) return false;
    const wrapper = active.closest('.a2ui-surface-wrapper');
    const activeSurfaceId = wrapper?.getAttribute('data-surface-id');
    if (!activeSurfaceId || activeSurfaceId === newId) return false;
    return (
      active.tagName.toLowerCase() === 'a2ui-surface' || Boolean(active.closest('a2ui-surface'))
    );
  }

  private maybeAutoFocusNewSurface(id: string): void {
    const layout = this.effectiveLayout();
    if (!this.manageableSurfaces || layout.viewMode !== 'tabs') return;
    if (layout.order.includes(id)) return;
    if (this.isUserInteractingWithOtherSurface(id)) return;
    this.layout = withActiveSurface(layout, id);
  }

  private applyUserLayout(nextLayout: PaneLayout): void {
    this.layout = nextLayout;
    this.pruneUnreadSurfaces();
    this.dispatchEvent(
      new CustomEvent<LayoutChangedDetail>('layout-changed', {
        detail: {layout: nextLayout},
        bubbles: true,
        composed: true,
      }),
    );
  }

  private handleTogglePin(surfaceId: string): void {
    this.applyUserLayout(togglePinSurface(this.effectiveLayout(), surfaceId));
  }

  private handleToggleCollapse(surfaceId: string): void {
    const nextLayout = toggleCollapseSurface(this.effectiveLayout(), surfaceId);
    if (!nextLayout.collapsed.includes(surfaceId)) {
      this.removeUnreadSurface(surfaceId);
    }
    this.applyUserLayout(nextLayout);
  }

  private handleSelectTab(surfaceId: string): void {
    this.removeUnreadSurface(surfaceId);
    this.applyUserLayout(selectActiveSurface(this.effectiveLayout(), surfaceId));
  }

  private handleMoveSurface(surfaceId: string, delta: -1 | 1): void {
    const nextLayout = moveSurfaceByOffset(
      this.effectiveLayout(),
      this.getOrderedVisibleIds(),
      surfaceId,
      delta,
    );
    if (nextLayout) {
      this.applyUserLayout(nextLayout);
    }
  }

  private handleDragStart(event: DragEvent, surfaceId: string): void {
    this.draggingSurfaceId = surfaceId;
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', surfaceId);
    }
  }

  private handleDragOver(event: DragEvent, targetId: string): void {
    if (!this.manageableSurfaces) return;
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'move';
    }
    if (this.dragOverSurfaceId !== targetId) {
      this.dragOverSurfaceId = targetId;
    }
  }

  private handleDragLeave(targetId: string): void {
    if (this.dragOverSurfaceId === targetId) {
      this.dragOverSurfaceId = undefined;
    }
  }

  private handleDrop(event: DragEvent, targetId: string): void {
    if (!this.manageableSurfaces) return;
    event.preventDefault();
    const sourceId = this.draggingSurfaceId || event.dataTransfer?.getData('text/plain') || '';
    this.draggingSurfaceId = undefined;
    this.dragOverSurfaceId = undefined;
    const nextLayout = reorderSurface(
      this.effectiveLayout(),
      this.getOrderedVisibleIds(),
      sourceId,
      targetId,
    );
    if (nextLayout) {
      this.applyUserLayout(nextLayout);
    }
  }

  private handleDragEnd(): void {
    this.draggingSurfaceId = undefined;
    this.dragOverSurfaceId = undefined;
  }

  private handleSurfaceCreated(surface: any): void {
    const id = surface?.id;
    if (!id) return;

    // Auto-dismiss any previously submitted surfaces when a new surface arrives
    const autoDismissed: string[] = [];
    const nextDismissed = new Set(this.dismissedSurfaces);
    nextDismissed.delete(id);
    for (const prevSubmittedId of this.submittedSurfaces.keys()) {
      if (prevSubmittedId !== id) {
        nextDismissed.add(prevSubmittedId);
        autoDismissed.push(prevSubmittedId);
      }
    }
    this.dismissedSurfaces = nextDismissed;
    this.submittedSurfaces = new Map();
    for (const prevId of autoDismissed) {
      this.emitSubmissionChanged(prevId, 'dismissed');
    }

    if (!this.surfaceIds.includes(id)) {
      this.cachedTitles.delete(id);
      this.surfaceIds = [...this.surfaceIds, id];
      this.maybeAutoFocusNewSurface(id);
      this.dispatchEvent(
        new CustomEvent<SurfaceChangedDetail>('surface-changed', {
          detail: {surfaceId: id, action: 'created'},
          bubbles: true,
          composed: true,
        }),
      );
    }
  }

  private handleSurfaceDeleted(id: string): void {
    if (!id || !this.surfaceIds.includes(id)) return;
    const orderedBefore = this.getOrderedVisibleIds(id);
    const layout = this.effectiveLayout();
    const wasActive =
      this.manageableSurfaces &&
      resolveActiveSurfaceId(orderedBefore, layout.activeSurfaceId) === id;

    this.cachedTitles.delete(id);
    this.surfaceIds = this.surfaceIds.filter(s => s !== id);
    this.removeUnreadSurface(id);
    this.unsubmitSurface(id);

    if (wasActive) {
      const nextActive = resolveNextActiveAfterRemoval(orderedBefore, id, layout.activeSurfaceId);
      this.layout = withActiveSurface(layout, nextActive);
    }

    this.dispatchEvent(
      new CustomEvent<SurfaceChangedDetail>('surface-changed', {
        detail: {surfaceId: id, action: 'deleted'},
        bubbles: true,
        composed: true,
      }),
    );
  }

  override willUpdate(changedProperties: PropertyValues<this>): void {
    if (changedProperties.has('processor')) {
      this.cleanupSubscriptions();

      if (this.processor) {
        this.surfaceIds = Array.from(this.processor.getSurfaces().keys());

        this.unsubscribeCreated = this.processor.onSurfaceCreated((surface: any) => {
          this.handleSurfaceCreated(surface);
        });

        this.unsubscribeDeleted = this.processor.onSurfaceDeleted((id: string) => {
          this.handleSurfaceDeleted(id);
        });
      } else {
        this.surfaceIds = [];
      }
    }
    if (changedProperties.has('layout')) {
      if (!this.layout) {
        this.layout = DEFAULT_PANE_LAYOUT;
      }
      this.pruneUnreadSurfaces();
    }
  }

  override updated(changedProperties: PropertyValues<this>): void {
    super.updated(changedProperties);
    this.injectSurfaceStyles();
  }

  private injectSurfaceStyles(): void {
    const surfaces = this.renderRoot.querySelectorAll('a2ui-surface');
    for (const surfaceEl of Array.from(surfaces)) {
      const sr = surfaceEl.shadowRoot ?? surfaceEl;
      if (sr.querySelector('style[data-a2ui-surface-layout]')) {
        continue;
      }
      const style = document.createElement('style');
      style.setAttribute('data-a2ui-surface-layout', 'true');
      style.textContent = SURFACE_LAYOUT_CSS;
      sr.appendChild(style);
    }
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.addEventListener('click', this.onAnchorClick);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.removeEventListener('click', this.onAnchorClick);
    this.cleanupSubscriptions();
  }

  /**
   * Delegated click handler that routes Markdown links to the host. Modified clicks
   * (meta, ctrl, shift, or a non-primary button) keep the browser default so users can
   * still open http(s) links in a new tab themselves.
   */
  private readonly onAnchorClick = (event: MouseEvent): void => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
    const path = event.composedPath();
    const detail = resolveLinkClick(path);
    if (detail) {
      event.preventDefault();
      this.dispatchEvent(
        new CustomEvent<A2uiLinkClickDetail>('a2ui-link-click', {
          detail,
          bubbles: true,
          composed: true,
        }),
      );
      return;
    }
    toggleMermaidZoom(path);
  };

  private cleanupSubscriptions(): void {
    if (this.unsubscribeCreated) {
      this.unsubscribeCreated.unsubscribe();
      this.unsubscribeCreated = undefined;
    }
    if (this.unsubscribeDeleted) {
      this.unsubscribeDeleted.unsubscribe();
      this.unsubscribeDeleted = undefined;
    }
  }

  private handleCloseSurfaceClick(surfaceId: string): void {
    const orderedBefore = this.getOrderedVisibleIds();
    const layout = this.effectiveLayout();
    const wasActiveInTabs =
      this.manageableSurfaces &&
      layout.viewMode === 'tabs' &&
      resolveActiveSurfaceId(orderedBefore, layout.activeSurfaceId) === surfaceId;

    this.dismissSurface(surfaceId);
    this.removeUnreadSurface(surfaceId);

    if (wasActiveInTabs) {
      const nextActive = resolveNextActiveAfterRemoval(
        orderedBefore,
        surfaceId,
        layout.activeSurfaceId,
      );
      this.applyUserLayout({
        ...withActiveSurface(layout, nextActive),
        updatedAt: new Date().toISOString(),
      });
    }

    this.dispatchEvent(
      new CustomEvent<SurfaceDismissedDetail>('surface-dismissed', {
        detail: {surfaceId},
        bubbles: true,
        composed: true,
      }),
    );
  }

  private renderDeckTabs(
    orderedIds: readonly string[],
    activeId: string | undefined,
    pinnedSet: ReadonlySet<string>,
    titles: ReadonlyMap<string, string>,
  ) {
    return html`
      <div class="a2ui-deck-tabs" role="tablist" aria-label="Surfaces">
        ${orderedIds.map(id => {
          const isActive = id === activeId;
          const isPinned = pinnedSet.has(id);
          const isUnread = !isActive && this.unreadSurfaces.has(id);
          const title = titles.get(id) ?? id;
          return html`
            <div
              class="a2ui-deck-tab"
              role="presentation"
              data-surface-id="${id}"
              ?data-active=${isActive}
              ?data-pinned=${isPinned}
              ?data-drag-over=${this.dragOverSurfaceId === id && this.draggingSurfaceId !== id}
              draggable=${orderedIds.length >= 2 ? 'true' : 'false'}
              @dragstart=${(e: DragEvent) => this.handleDragStart(e, id)}
              @dragover=${(e: DragEvent) => this.handleDragOver(e, id)}
              @dragleave=${() => this.handleDragLeave(id)}
              @drop=${(e: DragEvent) => this.handleDrop(e, id)}
              @dragend=${() => this.handleDragEnd()}
            >
              <button
                type="button"
                class="a2ui-deck-tab-btn"
                role="tab"
                aria-selected=${isActive ? 'true' : 'false'}
                data-surface-id="${id}"
                title="${title}"
                @click=${() => this.handleSelectTab(id)}
              >
                ${isPinned
                  ? html`<span class="a2ui-deck-pin-icon" aria-label="Pinned"
                      >${renderPinIcon(true)}</span
                    >`
                  : nothing}
                <span class="a2ui-deck-tab-title">${title}</span>
                ${isUnread
                  ? html`<span
                      class="a2ui-unread-dot"
                      data-unread-dot
                      aria-label="Updated"
                      title="Updated"
                    ></span>`
                  : nothing}
              </button>
              <button
                type="button"
                class="a2ui-deck-tab-close-btn"
                title="Dismiss"
                aria-label="Dismiss ${title}"
                @click=${(e: Event) => {
                  e.stopPropagation();
                  this.handleCloseSurfaceClick(id);
                }}
              >
                ✕
              </button>
            </div>
          `;
        })}
      </div>
    `;
  }

  private renderBarCollapseButton(id: string, isCollapsed: boolean) {
    return html`
      <button
        type="button"
        class="a2ui-surface-bar-btn a2ui-surface-collapse-btn"
        data-action="collapse"
        aria-expanded=${isCollapsed ? 'false' : 'true'}
        aria-label=${isCollapsed ? 'Expand surface' : 'Collapse surface'}
        title=${isCollapsed ? 'Expand' : 'Collapse'}
        @click=${() => this.handleToggleCollapse(id)}
      >
        ${renderChevronIcon(isCollapsed ? 'right' : 'down')}
      </button>
    `;
  }

  private renderBarReorderButtons(id: string, canUp: boolean, canDown: boolean) {
    return html`
      <button
        type="button"
        class="a2ui-surface-bar-btn a2ui-surface-move-up-btn"
        data-action="move-up"
        aria-label="Move surface up"
        title="Move up"
        ?disabled=${!canUp}
        @click=${() => this.handleMoveSurface(id, -1)}
      >
        ${renderChevronIcon('up')}
      </button>
      <button
        type="button"
        class="a2ui-surface-bar-btn a2ui-surface-move-down-btn"
        data-action="move-down"
        aria-label="Move surface down"
        title="Move down"
        ?disabled=${!canDown}
        @click=${() => this.handleMoveSurface(id, 1)}
      >
        ${renderChevronIcon('down')}
      </button>
    `;
  }

  private renderSurfaceBar(
    id: string,
    title: string,
    orderedIds: readonly string[],
    pinnedSet: ReadonlySet<string>,
    isCollapsed: boolean,
    isTabsMode: boolean,
  ) {
    const isPinned = pinnedSet.has(id);
    const showReorder = orderedIds.length >= 2;
    const isMinimal = !isTabsMode && orderedIds.length === 1 && !isPinned && !isCollapsed;
    const showUnread = !isTabsMode && isCollapsed && this.unreadSurfaces.has(id);
    const canUp = showReorder && canMoveSurface(orderedIds, pinnedSet, id, -1);
    const canDown = showReorder && canMoveSurface(orderedIds, pinnedSet, id, 1);

    return html`
      <div
        class="a2ui-surface-bar"
        ?data-pinned=${isPinned}
        ?data-collapsed=${isCollapsed}
        ?data-minimal=${isMinimal}
        draggable=${showReorder ? 'true' : 'false'}
        @dragstart=${(e: DragEvent) => this.handleDragStart(e, id)}
        @dragend=${() => this.handleDragEnd()}
      >
        <div class="a2ui-surface-bar-left">
          ${showReorder
            ? html`<span class="a2ui-surface-drag-handle" title="Drag to reorder" aria-hidden="true"
                >${renderDragIcon()}</span
              >`
            : nothing}
          <span class="a2ui-surface-title" title="${title}">${title}</span>
          ${showUnread
            ? html`<span
                class="a2ui-unread-dot"
                data-unread-dot
                aria-label="Updated"
                title="Updated"
              ></span>`
            : nothing}
        </div>
        <div class="a2ui-surface-bar-actions">
          ${!isTabsMode ? this.renderBarCollapseButton(id, isCollapsed) : nothing}
          <button
            type="button"
            class="a2ui-surface-bar-btn a2ui-surface-pin-btn"
            data-action="pin"
            ?data-pinned=${isPinned}
            aria-pressed=${isPinned ? 'true' : 'false'}
            aria-label=${isPinned ? 'Unpin surface' : 'Pin surface'}
            title=${isPinned ? 'Unpin' : 'Pin'}
            @click=${() => this.handleTogglePin(id)}
          >
            ${renderPinIcon(isPinned)}
          </button>
          ${showReorder ? this.renderBarReorderButtons(id, canUp, canDown) : nothing}
          <button
            type="button"
            class="a2ui-surface-close-btn"
            title="Dismiss"
            aria-label="Dismiss surface"
            @click=${() => this.handleCloseSurfaceClick(id)}
          >
            ✕
          </button>
        </div>
      </div>
    `;
  }

  private renderSurfaceEntry(
    id: string,
    surface: any,
    orderedIds: readonly string[],
    pinnedSet: ReadonlySet<string>,
    collapsedSet: ReadonlySet<string>,
    isTabsMode: boolean,
    activeId: string | undefined,
    title: string,
  ) {
    const isHiddenInTabs = isTabsMode && id !== activeId;
    if (this.submittedSurfaces.has(id)) {
      const label = this.submittedSurfaces.get(id);
      return html`
        <div class="a2ui-surface-wrapper" data-surface-id="${id}" ?hidden=${isHiddenInTabs}>
          <div class="a2ui-surface-submitted-banner" data-submitted-surface="${id}">
            <span class="a2ui-submitted-text">
              ✓ Submitted${label ? ` "${label}"` : ''} to agent.
            </span>
            <div class="a2ui-submitted-actions">
              <button
                type="button"
                class="a2ui-surface-resubmit-btn"
                @click=${() => this.unsubmitSurface(id)}
              >
                Edit / Resubmit
              </button>
              <button
                type="button"
                class="a2ui-surface-dismiss-btn"
                @click=${() => this.dismissSurface(id)}
              >
                Clear
              </button>
            </div>
          </div>
        </div>
      `;
    }

    const isPinned = this.manageableSurfaces && pinnedSet.has(id);
    const isCollapsedInStack = this.manageableSurfaces && !isTabsMode && collapsedSet.has(id);
    const useFloatingClose = this.dismissibleSurfaces && !this.manageableSurfaces;

    return html`
      <div
        class="a2ui-surface-wrapper"
        data-surface-id="${id}"
        ?hidden=${isHiddenInTabs}
        ?data-dismissible=${useFloatingClose}
        ?data-manageable=${this.manageableSurfaces}
        ?data-pinned=${isPinned}
        ?data-collapsed=${isCollapsedInStack}
        ?data-drag-over=${this.dragOverSurfaceId === id && this.draggingSurfaceId !== id}
        @dragover=${(e: DragEvent) => this.handleDragOver(e, id)}
        @dragleave=${() => this.handleDragLeave(id)}
        @drop=${(e: DragEvent) => this.handleDrop(e, id)}
      >
        ${this.manageableSurfaces
          ? this.renderSurfaceBar(id, title, orderedIds, pinnedSet, isCollapsedInStack, isTabsMode)
          : useFloatingClose
            ? html`
                <button
                  type="button"
                  class="a2ui-surface-close-btn"
                  title="Dismiss"
                  aria-label="Dismiss surface"
                  @click=${() => this.handleCloseSurfaceClick(id)}
                >
                  ✕
                </button>
              `
            : nothing}
        <a2ui-surface
          .surface=${surface}
          ?hidden=${isCollapsedInStack}
          ?data-dismissible=${useFloatingClose}
        ></a2ui-surface>
      </div>
    `;
  }

  private renderFailedSurface(id: string, error: string) {
    return html`
      <div class="a2ui-surface-wrapper" data-surface-id="${id}" data-failed-surface="${id}">
        <div class="a2ui-surface-failed" role="alert">
          <div class="a2ui-surface-failed-body">
            <div class="a2ui-surface-failed-title">Surface "${id}" could not be rendered</div>
            <div class="a2ui-surface-failed-error">${error}</div>
          </div>
          <button
            type="button"
            class="a2ui-surface-dismiss-btn"
            title="Remove this surface"
            @click=${() => this.handleCloseSurfaceClick(id)}
          >
            Remove
          </button>
        </div>
      </div>
    `;
  }

  private cachedTitles = new Map<string, string>();
  private cachedTitleRevision = -1;
  private cachedTitleProcessor?: MessageProcessor<any>;

  private buildSurfaceTitles(orderedIds: readonly string[]): Map<string, string> {
    if (!this.manageableSurfaces) return new Map();
    if (
      this.cachedTitleProcessor !== this.processor ||
      this.cachedTitleRevision !== this.titleRevision
    ) {
      this.cachedTitles = new Map();
      this.cachedTitleProcessor = this.processor;
      this.cachedTitleRevision = this.titleRevision;
    }
    const titles = new Map<string, string>();
    for (const id of orderedIds) {
      let title = this.cachedTitles.get(id);
      if (title === undefined) {
        title = deriveSurfaceTitle(this.processor?.getSurface(id), id);
        this.cachedTitles.set(id, title);
      }
      titles.set(id, title);
    }
    return titles;
  }

  override render() {
    // Reference `titleRevision` so Lit re-derives titles after in-place surface updates.
    void this.titleRevision;

    const visibleIds = this.getVisibleSurfaceIds();
    const failed = Array.from(this.failedSurfaces ?? []).filter(
      ([id]) => !this.dismissedSurfaces.has(id) && !visibleIds.includes(id),
    );

    if (!this.processor || (visibleIds.length === 0 && failed.length === 0)) {
      return html`
        <slot name="empty">
          <div class="a2ui-empty-state">No surfaces rendered. Waiting for A2UI messages...</div>
        </slot>
      `;
    }

    const layout = this.effectiveLayout();
    const orderedIds = this.manageableSurfaces ? orderSurfaceIds(visibleIds, layout) : visibleIds;
    const pinnedSet = new Set(layout.pinned);
    const collapsedSet = new Set(layout.collapsed);
    const isTabsMode = this.manageableSurfaces && layout.viewMode === 'tabs';
    const activeId = isTabsMode
      ? resolveActiveSurfaceId(orderedIds, layout.activeSurfaceId)
      : undefined;
    const titles = this.buildSurfaceTitles(orderedIds);

    const pendingList = this.pendingComponents ? Array.from(this.pendingComponents) : [];
    const isBusy = pendingList.length > 0;

    return html`
      ${isTabsMode && orderedIds.length > 0
        ? this.renderDeckTabs(orderedIds, activeId, pinnedSet, titles)
        : nothing}
      <div
        class="a2ui-surfaces"
        ?data-busy=${isBusy}
        data-pending-components=${isBusy ? pendingList.join(',') : nothing}
      >
        ${repeat(
          orderedIds,
          id => id,
          id =>
            this.renderSurfaceEntry(
              id,
              this.processor?.getSurface(id),
              orderedIds,
              pinnedSet,
              collapsedSet,
              isTabsMode,
              activeId,
              titles.get(id) ?? id,
            ),
        )}
        ${failed.map(([id, error]) => this.renderFailedSurface(id, error))}
      </div>
    `;
  }
}

if (!customElements.get('sideshow-view')) {
  customElements.define('sideshow-view', SideshowView);
}

declare global {
  interface HTMLElementTagNameMap {
    'sideshow-view': SideshowView;
  }
}
