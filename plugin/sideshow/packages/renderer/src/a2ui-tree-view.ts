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

import {html, css, nothing, type PropertyValues, type TemplateResult} from 'lit';
import {A2uiLitElement} from '@a2ui/web_core/universal';
import {createStyledShadowRoot} from './styled-shadow-root.js';
import {
  applyHostWeight,
  normalizeStatusTone,
  syncRowItemMarker,
  type StatusTone,
} from './a2ui-badge.js';
import {resolveIconSvgPath} from './icon-paths.js';

/** Recursive node rendered by `A2uiTreeViewElement`. */
export interface TreeNode {
  id: string;
  label: string;
  icon?: string;
  badge?: string;
  tone?: StatusTone | string;
  meta?: string;
  children?: TreeNode[];
}

/** Resolved runtime properties passed to `A2uiTreeViewElement` by `GenericBinder`. */
export interface TreeViewResolvedProps {
  nodes?: TreeNode[];
  selectable?: boolean;
  selected?: string[];
  setSelected?: (value: string[]) => void;
  expanded?: string[];
  setExpanded?: (value: string[]) => void;
  maxDepth?: number;
  weight?: number;
  accessibility?: {label?: string; description?: string};
}

/**
 * Collapsible hierarchical tree Web Component (`<a2ui-tree-view>`).
 */
export class A2uiTreeViewElement extends A2uiLitElement<any, TreeViewResolvedProps> {
  static tagName = 'a2ui-tree-view';

  private localExpanded = new Set<string>();
  private localSelected = new Set<string>();
  private lastPropExpanded?: readonly string[];
  private lastPropSelected?: readonly string[];
  private hasLocalExpanded = false;
  private hasLocalSelected = false;

  protected override createRenderRoot(): HTMLElement | DocumentFragment {
    return createStyledShadowRoot(this);
  }

  static override styles = css`
    :host {
      display: block;
      min-width: 0;
      align-self: stretch;
    }

    :host([data-a2ui-row-item]) {
      flex: 1 1 0%;
    }

    .tree {
      font-size: 13px;
      line-height: 1.45;
    }

    .node-row {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 3px 4px;
      border-radius: 5px;
    }

    .node-row:hover {
      background: var(--a2ui-tone-neutral-bg, rgba(128, 128, 128, 0.08));
    }

    .toggle {
      width: 18px;
      border: none;
      background: transparent;
      color: inherit;
      cursor: pointer;
      padding: 0;
      font-size: 11px;
      opacity: 0.7;
    }

    .spacer {
      width: 18px;
      display: inline-block;
    }

    .label {
      font-weight: 500;
    }

    .meta {
      font-size: 11.5px;
      opacity: 0.65;
    }

    .badge {
      padding: 1px 7px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 600;
      background: var(--a2ui-tone-neutral-bg, rgba(128, 128, 128, 0.12));
    }

    .badge[data-tone='danger'] {
      background: var(--a2ui-tone-danger-bg, rgba(239, 68, 68, 0.14));
      color: var(--a2ui-tone-danger-fg, #dc2626);
    }

    .badge[data-tone='info'],
    .badge[data-tone='active'] {
      background: var(--a2ui-tone-info-bg, rgba(59, 130, 246, 0.14));
      color: var(--a2ui-tone-info-fg, #1d4ed8);
    }

    .badge[data-tone='warning'] {
      background: var(--a2ui-tone-warning-bg, rgba(234, 179, 8, 0.14));
      color: var(--a2ui-tone-warning-fg, #b45309);
    }

    .badge[data-tone='success'] {
      background: var(--a2ui-tone-success-bg, rgba(34, 197, 94, 0.14));
      color: var(--a2ui-tone-success-fg, #15803d);
    }

    .node-icon {
      width: 14px;
      height: 14px;
      flex: 0 0 auto;
      fill: currentColor;
      opacity: 0.75;
    }

    .children {
      padding-left: 18px;
    }
  `;

  override willUpdate(changedProperties: PropertyValues): void {
    super.willUpdate(changedProperties);
    applyHostWeight(this, this.controller?.props?.weight);
    syncRowItemMarker(this);
  }

  private getExpandedSet(): Set<string> {
    const prop = this.controller?.props?.expanded;
    if (prop !== this.lastPropExpanded) {
      this.lastPropExpanded = prop;
      this.hasLocalExpanded = false;
    }
    if (this.hasLocalExpanded) {
      return this.localExpanded;
    }
    return Array.isArray(prop) ? new Set(prop) : this.localExpanded;
  }

  private getSelectedSet(): Set<string> {
    const prop = this.controller?.props?.selected;
    if (prop !== this.lastPropSelected) {
      this.lastPropSelected = prop;
      this.hasLocalSelected = false;
    }
    if (this.hasLocalSelected) {
      return this.localSelected;
    }
    return Array.isArray(prop) ? new Set(prop) : this.localSelected;
  }

  private toggleExpand(id: string): void {
    const current = new Set(this.getExpandedSet());
    if (current.has(id)) {
      current.delete(id);
    } else {
      current.add(id);
    }
    this.localExpanded = current;
    this.hasLocalExpanded = true;
    this.controller?.props?.setExpanded?.(Array.from(current));
    this.requestUpdate();
  }

  private toggleSelect(id: string): void {
    const current = new Set(this.getSelectedSet());
    if (current.has(id)) {
      current.delete(id);
    } else {
      current.add(id);
    }
    this.localSelected = current;
    this.hasLocalSelected = true;
    this.controller?.props?.setSelected?.(Array.from(current));
    this.requestUpdate();
  }

  private renderIcon(name?: unknown): TemplateResult | typeof nothing {
    if (typeof name !== 'string' || !name) return nothing;
    const svgPath = resolveIconSvgPath(name);
    if (!svgPath) return nothing;
    return html`<svg class="node-icon" data-icon=${name} viewBox="0 0 24 24" aria-hidden="true">
      <path d=${svgPath}></path>
    </svg>`;
  }

  private renderTreeNode(
    node: TreeNode,
    depth: number,
    maxDepth: number,
    expanded: Set<string>,
    selected: Set<string>,
    ancestors: Set<string>,
  ): TemplateResult | typeof nothing {
    if (!node || typeof node !== 'object') return nothing;
    const hasChildren = Array.isArray(node.children) && node.children.length > 0;
    const hitLimit = hasChildren && (depth >= maxDepth || ancestors.has(node.id));
    const isOpen = hasChildren && !hitLimit && expanded.has(node.id);
    const nextAncestors = new Set(ancestors);
    nextAncestors.add(node.id);

    return html`
      <div class="node" role="treeitem" aria-expanded=${hasChildren ? String(isOpen) : nothing}>
        <div class="node-row">
          ${hasChildren && !hitLimit
            ? html`<button type="button" class="toggle" @click=${() => this.toggleExpand(node.id)}>
                ${isOpen ? '▾' : '▸'}
              </button>`
            : html`<span class="spacer"></span>`}
          ${this.controller?.props?.selectable
            ? html`<input
                type="checkbox"
                .checked=${selected.has(node.id)}
                @change=${() => this.toggleSelect(node.id)}
              />`
            : nothing}
          ${this.renderIcon(node.icon)}
          <span class="label">${node.label}</span>
          ${node.badge
            ? html`<span class="badge" data-tone=${normalizeStatusTone(node.tone)}
                >${node.badge}</span
              >`
            : nothing}
          ${hitLimit
            ? html`<span class="badge" data-tone="warning">+${node.children!.length} nested</span>`
            : nothing}
          ${node.meta ? html`<span class="meta">${node.meta}</span>` : nothing}
        </div>
        ${isOpen
          ? html`<div class="children">
              ${node.children!.map(child =>
                this.renderTreeNode(child, depth + 1, maxDepth, expanded, selected, nextAncestors),
              )}
            </div>`
          : nothing}
      </div>
    `;
  }

  override render() {
    const props = this.controller?.props ?? {};
    const nodes = Array.isArray(props.nodes) ? props.nodes : [];
    const maxDepth = typeof props.maxDepth === 'number' && props.maxDepth > 0 ? props.maxDepth : 6;
    const expanded = this.getExpandedSet();
    const selected = this.getSelectedSet();

    return html`
      <div class="tree" role="tree" aria-label=${props.accessibility?.label || 'Tree view'}>
        ${nodes.map(node => this.renderTreeNode(node, 1, maxDepth, expanded, selected, new Set()))}
      </div>
    `;
  }
}
