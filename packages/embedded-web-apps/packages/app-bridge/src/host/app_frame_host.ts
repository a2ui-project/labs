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

import {
  ComponentContextFrameHost,
  type FrameHost,
  type FrameHostSubscription,
} from '@a2ui-labs/sandbox';
import {isSignal, peekValue} from '@a2ui/web_core/reactivity';
import type {ComponentContext} from '@a2ui/web_core/resolution';

/** The catalog shape the frame host needs: what it declares and how to invoke it. */
interface InvokableCatalog {
  readonly functions: ReadonlyMap<string, unknown>;
  readonly invoker: ComponentContext['dataContext']['functionInvoker'];
}

/**
 * {@link FrameHost} for an embedded web app: wraps `ComponentContextFrameHost` for data and
 * actions, with a function lookup that works on every surface.
 *
 * `ComponentContextFrameHost` calls the component's own catalog when it declares the function,
 * else the surface's default catalog. That fails in two cases embedded web apps meet often:
 *
 * 1. A surface with several catalogs and no default: the default invoker throws for every name
 *    the embedded app catalog does not declare, including basic catalog functions such as
 *    `formatCurrency`.
 * 2. A function declared in a third catalog (for example domain agent functions): the default
 *    catalog's invoker does not declare it, so it is sent to the agent under the wrong catalog.
 *
 * This host invokes the first catalog that declares the name, in this order: the component's
 * catalog, the surface default, then every catalog available to the surface. A name nobody
 * declares goes to the default catalog (or the component's, without a default), whose v1.0
 * invoker routes it to the agent.
 */
export class AppFrameHost implements FrameHost {
  private readonly base: ComponentContextFrameHost;

  constructor(private readonly context: ComponentContext) {
    this.base = new ComponentContextFrameHost(context);
  }

  getData(path: string): unknown {
    return this.base.getData(path);
  }

  setData(path: string, value: unknown): void {
    this.base.setData(path, value);
  }

  subscribeData(path: string, onChange: (value: unknown) => void): FrameHostSubscription {
    return this.base.subscribeData(path, onChange);
  }

  dispatchAction(name: string, context: Readonly<Record<string, unknown>>): Promise<void> {
    return this.base.dispatchAction(name, context);
  }

  invokeFunction(name: string, args: Readonly<Record<string, unknown>>): unknown {
    const catalog = this.resolveCatalog(name);
    if (!catalog) {
      throw new Error(`No catalog can run function '${name}'.`);
    }
    const result: unknown = catalog.invoker(name, {...args}, this.context.dataContext);
    return isSignal(result) ? peekValue(result) : result;
  }

  /** The catalog whose invoker runs `name`; see the class comment for the order. */
  resolveCatalog(name: string): InvokableCatalog | undefined {
    const own = this.context.componentModel.catalog as InvokableCatalog | undefined;
    const surface = this.context.dataContext.surface;
    const fallback = (surface?.defaultCatalog as InvokableCatalog | undefined) ?? own;
    const candidates: Array<InvokableCatalog | undefined> = [
      own,
      surface?.defaultCatalog as InvokableCatalog | undefined,
      ...((surface?.availableCatalogs?.values() ?? []) as Iterable<InvokableCatalog>),
    ];
    return candidates.find(catalog => catalog?.functions.has(name)) ?? fallback;
  }
}
