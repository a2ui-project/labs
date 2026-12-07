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
import {applyHostWeight, normalizeStatusTone, syncRowItemMarker, type StatusTone} from './a2ui-badge.js';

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

    .badge[data-tone='warning'] {
      background: var(--a2ui-tone-warning-bg, rgba(234, 179, 8, 0.14));
      color: var(--a2ui-tone-warning-fg, #b45309);
    }

    .badge[data-tone='success'] {
      background: var(--a2ui-tone-success-bg, rgba(34, 197, 94, 0.14));
      color: var(--a2ui-tone-success-fg, #15803d);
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
    if (Array.isArray(this.controller?.props?.expanded)) {
      return new Set(this.controller?.props.expanded);
    }
    return this.localExpanded;
  }

  private toggleExpand(id: string): void {
    const current = new Set(this.getExpandedSet());
    if (current.has(id)) {
      current.delete(id);
    } else {
      current.add(id);
    }
    this.localExpanded = current;
    this.controller?.props?.setExpanded?.(Array.from(current));
    this.requestUpdate();
  }

  private toggleSelect(id: string): void {
    const current = new Set(Array.isArray(this.controller?.props?.selected) ? this.controller?.props.selected : []);
    if (current.has(id)) {
      current.delete(id);
    } else {
      current.add(id);
    }
    this.controller?.props?.setSelected?.(Array.from(current));
    this.requestUpdate();
  }

  private renderTreeNode(
    node: TreeNode,
    depth: number,
    maxDepth: number,
    expanded: Set<string>,
    selected: Set<string>,
    ancestors: Set<string>,
  ): TemplateResult {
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
          <span class="label">${node.label}</span>
          ${node.badge
            ? html`<span class="badge" data-tone=${normalizeStatusTone(node.tone)}>${node.badge}</span>`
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
    const selected = new Set(Array.isArray(props.selected) ? props.selected : []);

    return html`
      <div class="tree" role="tree" aria-label=${props.accessibility?.label || 'Tree view'}>
        ${nodes.map(node => this.renderTreeNode(node, 1, maxDepth, expanded, selected, new Set()))}
      </div>
    `;
  }
}
