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
  AgentErrorReporter,
  AppBridge,
  AppFrameHost,
  createFrameTransport,
  readThemeTokens,
  type AppBridgeEvent,
  type AppError,
  type AppErrorTarget,
  type AppTimings,
} from '@a2ui-labs/app-bridge/host';
import type {SandboxMode, SandboxProtocol, SandboxResource} from '@a2ui/sandbox';
import {SandboxedFrameElement, frameHeightFromProp} from '@a2ui/sandbox/lit';
import {
  A2uiController,
  type ComponentApi,
  type WebComponentImplementation,
} from '@a2ui/web_core/v1_0';
import {css, type PropertyValues} from 'lit';
import {z} from 'zod';

import {buildAppDocument} from './app_document.js';
import {getEmbeddedWebAppConfig, loadRuntime, type LoadedRuntime} from './runtime_config.js';

/** Sandbox flags of the inner app frame: scripts only, in an opaque origin. */
export const EMBEDDED_WEB_APP_INNER_SANDBOX = 'allow-scripts';

/** Height of the frame in CSS pixels when the component sets none. */
export const DEFAULT_EMBEDDED_WEB_APP_HEIGHT = 360;

/** Accessible name of the frame when the component sets no `title`. */
export const DEFAULT_EMBEDDED_WEB_APP_TITLE = 'Custom component';

/** DOM event dispatched for every bridge event; `detail` is an `AppBridgeEvent`. */
export const EMBEDDED_WEB_APP_BRIDGE_EVENT = 'embedded-web-app-bridge';

/** DOM event dispatched for a `ui/error` or load/sandbox error; `detail` is an `AppError`. */
export const EMBEDDED_WEB_APP_ERROR_EVENT = 'embedded-web-app-error';

/** DOM event dispatched for `ui/rendered`; `detail` is an {@link EmbeddedWebAppRenderedDetail}. */
export const EMBEDDED_WEB_APP_RENDERED_EVENT = 'embedded-web-app-rendered';

/** Matches `@a2ui/sandbox`'s `a2ui-sandbox-error` event (activates automatically on `@a2ui/sandbox` >= 0.2.0). */
const SANDBOX_ERROR_EVENT = 'a2ui-sandbox-error';

interface SandboxErrorDetail {
  readonly message: string;
}

const DEFAULT_COMPONENT_NAME = 'EmbeddedWebApp';
const DEFAULT_TAG_NAME = 'a2ui-embedded-web-app';
const DEFAULT_SOURCE_DESCRIPTION =
  'The complete source of the embedded web app, in the format expected by the configured runtime.';
const VALID_CUSTOM_ELEMENT_TAG = /^[a-z][a-z0-9._-]*-[a-z0-9._-]*$/;

/** Hyphenated names forbidden by the HTML Custom Elements specification. */
const FORBIDDEN_CUSTOM_ELEMENT_TAGS: ReadonlySet<string> = new Set([
  'annotation-xml',
  'color-profile',
  'font-face',
  'font-face-src',
  'font-face-uri',
  'font-face-format',
  'font-face-name',
  'missing-glyph',
]);

function createEmbeddedWebAppSchema(sourceDescription: string = DEFAULT_SOURCE_DESCRIPTION) {
  return z
    .object({
      // Quoted keys preserve property names under advanced minification.
      'source': z.string().describe(sourceDescription),
      'title': z.string().optional().describe('A short title; the accessible name of the frame.'),
      'height': z.number().optional().describe('The height of the frame in CSS pixels.'),
      'dataPaths': z
        .array(z.string())
        .optional()
        .describe(
          'Allowlist of the data model paths the app may read and write. When absent, the app may use no path.',
        ),
      'functions': z
        .array(z.string())
        .optional()
        .describe(
          'Allowlist of the functions the app may call. When absent, the app may call no function.',
        ),
      'actions': z
        .array(z.string())
        .optional()
        .describe(
          'Allowlist of the actions the app may dispatch. When absent, the app may dispatch no action.',
        ),
      'compiled': z
        .string()
        .optional()
        .describe(
          'The app compiled to JavaScript by the agent server; skips in-browser compiling.',
        ),
    })
    .strict();
}

const defaultSchema = createEmbeddedWebAppSchema();

/** Default `EmbeddedWebApp` component API definition. */
export const EmbeddedWebAppApi = {
  name: DEFAULT_COMPONENT_NAME,
  schema: defaultSchema,
} satisfies ComponentApi<typeof defaultSchema>;

/** Properties of an embedded web app component, as declared in its catalog schema. */
export type EmbeddedWebAppProps = z.infer<typeof EmbeddedWebAppApi.schema>;

/** Detail payload of {@link EMBEDDED_WEB_APP_RENDERED_EVENT} and `lastRendered`. */
export interface EmbeddedWebAppRenderedDetail {
  readonly timings: AppTimings;
  readonly frameReadyToRenderedMs: number;
}

/** Options for {@link createEmbeddedWebAppComponent}. */
export interface EmbeddedWebAppComponentOptions {
  /** Component name registered in the A2UI catalog; defaults to `'EmbeddedWebApp'`. */
  readonly componentName?: string;
  /** Custom element tag name; defaults to `'a2ui-'` plus kebab-cased `componentName`. */
  readonly tagName?: string;
  /** Default runtime directory URL used when `configureEmbeddedWebApp` has not set `runtimeBaseUrl`. */
  readonly runtimeBaseUrl?: string;
  /** Description of the `source` property in the generated Zod schema. */
  readonly sourceDescription?: string;
  /** Error code reported to the agent via `AgentErrorReporter`; defaults to `APP_ERROR`. */
  readonly errorCode?: string;
  /** Component label included in agent error messages; defaults to `'embedded web app'`. */
  readonly componentLabel?: string;
}

interface ComponentBinding {
  readonly runtimeBaseUrl?: string;
  readonly errorCode?: string;
  readonly componentLabel?: string;
}

interface CachedResource {
  readonly runtime: LoadedRuntime;
  readonly source: string;
  readonly compiled: string | undefined;
  readonly title: string | undefined;
  readonly resource: SandboxResource;
}

/**
 * Per-implementation runtime/error bindings keyed by the `WebComponentImplementation` returned by
 * `createEmbeddedWebAppComponent`. Reading bindings via `resolveCatalogApi()` allows multiple catalogs
 * to reuse the same custom element class per tag name without colliding in `customElements`.
 */
const componentBindings = new WeakMap<ComponentApi, ComponentBinding>();

function stringList(value: unknown): string[] | undefined {
  // The binder types string arrays as possible child lists; the catalog declares plain strings.
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : undefined;
}

function deriveTagName(componentName: string): string {
  const slug = componentName
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  if (!slug) {
    throw new Error(`Cannot derive a valid custom element tag name from "${componentName}".`);
  }
  return `a2ui-${slug}`;
}

/**
 * Lit host element for an embedded web app: renders a double-iframe sandbox via
 * {@link SandboxedFrameElement} and connects it to the A2UI surface through {@link AppBridge},
 * {@link AppFrameHost}, {@link readThemeTokens}, and {@link AgentErrorReporter}.
 *
 * Dispatches bubbling, composed events: `embedded-web-app-bridge` for every bridge event,
 * `embedded-web-app-error` for app/load/sandbox errors, and `embedded-web-app-rendered` after
 * the app paints. Also forwards rate-limited app errors to the surface via `dispatchError`.
 *
 * @cssprop [--a2ui-embedded-web-app-border=none] - Border around the app frame.
 * @cssprop [--a2ui-embedded-web-app-background=transparent] - Background behind the app frame.
 */
export class EmbeddedWebAppElement extends SandboxedFrameElement<
  ComponentApi<typeof EmbeddedWebAppApi.schema>
> {
  /**
   * Apps are themed like the page, so the frame is borderless and transparent unless the host
   * sets `--a2ui-embedded-web-app-border` or `--a2ui-embedded-web-app-background`.
   * @nocollapse
   */
  static override styles = css`
    ${SandboxedFrameElement.styles}
    :host {
      border: var(--a2ui-embedded-web-app-border, none);
      background: var(--a2ui-embedded-web-app-background, transparent);
    }
  `;

  protected readonly sandboxMode: SandboxMode = 'html';
  protected readonly sandboxProtocol: SandboxProtocol = 'a2ui';
  protected readonly runtimeBaseUrl: string | undefined = undefined;
  protected readonly errorCode: string | undefined = undefined;
  protected readonly componentLabel: string | undefined = undefined;

  /** The `ui/rendered` timings of the current app, once it has rendered. */
  lastRendered: EmbeddedWebAppRenderedDetail | null = null;

  private runtime: LoadedRuntime | null = null;
  private runtimeLoadAttempted = false;
  private loadGeneration = 0;
  private loadedRuntimeBaseUrl: string | undefined = undefined;
  private cachedResource: CachedResource | null = null;
  private currentAppDocument = '';
  private bridge: AppBridge | null = null;
  private readonly agentErrors = new AgentErrorReporter(error => {
    void this.context?.dataContext.surface?.dispatchError(error);
  });

  constructor() {
    super();
    this.addEventListener(SANDBOX_ERROR_EVENT, event => {
      if (event.target !== this) {
        return;
      }
      const detail = (event as CustomEvent<SandboxErrorDetail>).detail;
      const appError: AppError = {phase: 'runtime', message: detail.message};
      this.dispatchAppEvent(EMBEDDED_WEB_APP_ERROR_EVENT, appError);
      this.agentErrors.report(appError, this.currentAppDocument, this.errorTarget());
    });
  }

  protected override createController() {
    const activeApi =
      this.api ??
      (this.resolveCatalogApi() as ComponentApi<typeof EmbeddedWebAppApi.schema> | undefined) ??
      EmbeddedWebAppApi;
    return new A2uiController(this, activeApi);
  }

  override connectedCallback() {
    super.connectedCallback();
    if (this.context || this.node || this.api !== undefined) {
      this.ensureRuntimeLoaded();
    }
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    // Invalidate any in-flight load and drop cached runtime so reconnecting after reconfiguration
    // picks up updated settings (while unchanged configs hit loadRuntime's cache immediately).
    this.loadGeneration++;
    this.runtimeLoadAttempted = false;
    this.runtime = null;
    this.loadedRuntimeBaseUrl = undefined;
    this.cachedResource = null;
    this.currentAppDocument = '';
  }

  protected override updated(changed: PropertyValues) {
    if (!this.isConnected) {
      return;
    }
    if (this.context || this.node) {
      this.ensureRuntimeLoaded();
    }
    super.updated(changed);
  }

  /** Sends the page's current theme tokens to the app, for hosts that change theme at runtime. */
  refreshTheme(): void {
    this.bridge?.sendTheme(readThemeTokens(this, getEmbeddedWebAppConfig()));
  }

  protected resolveResource(): SandboxResource | null {
    const {source, compiled, title} = this.controller.props;
    if (!this.runtime || typeof source !== 'string' || source.trim() === '') {
      this.cachedResource = null;
      return null;
    }
    const compiledStr = typeof compiled === 'string' ? compiled : undefined;
    const titleStr = typeof title === 'string' ? title : undefined;
    if (
      this.cachedResource &&
      this.cachedResource.runtime === this.runtime &&
      this.cachedResource.source === source &&
      this.cachedResource.compiled === compiledStr &&
      this.cachedResource.title === titleStr
    ) {
      return this.cachedResource.resource;
    }
    const origin = this.runtime.baseUrl.origin;
    const csp = origin && origin !== 'null' ? {resourceDomains: [origin]} : undefined;
    const resource: SandboxResource = {
      html: buildAppDocument(this.runtime, {
        source,
        ...(compiledStr !== undefined ? {compiled: compiledStr} : {}),
        ...(titleStr !== undefined ? {title: titleStr} : {}),
      }),
      sandbox: EMBEDDED_WEB_APP_INNER_SANDBOX,
      ...(csp ? {csp} : {}),
    };
    this.cachedResource = {
      runtime: this.runtime,
      source,
      compiled: compiledStr,
      title: titleStr,
      resource,
    };
    return resource;
  }

  protected resolveHeight(): number {
    return frameHeightFromProp(this.controller.props.height) ?? DEFAULT_EMBEDDED_WEB_APP_HEIGHT;
  }

  protected resolveTitle(): string {
    const {title} = this.controller.props;
    return typeof title === 'string' && title.trim() !== ''
      ? title
      : DEFAULT_EMBEDDED_WEB_APP_TITLE;
  }

  protected connectFrame(frame: HTMLIFrameElement, sandboxOrigin: string): () => void {
    this.lastRendered = null;
    const resource = this.resolveResource();
    if (!resource?.html) {
      this.currentAppDocument = '';
      return () => {};
    }
    const errorTarget = this.errorTarget();
    // Snapshot the document for this session so each document reports at most one error to the
    // agent, including when SANDBOX_ERROR_EVENT fires after disconnectBridge().
    const appDocument = resource.html;
    this.currentAppDocument = appDocument;
    const bridge = new AppBridge({
      transport: createFrameTransport(frame, sandboxOrigin),
      frameId: `${errorTarget.surfaceId}/${errorTarget.componentId}`,
      host: new AppFrameHost(this.context),
      getProps: () => {
        const {dataPaths, functions, actions} = this.controller.props;
        return {
          dataPaths: stringList(dataPaths),
          functions: stringList(functions),
          actions: stringList(actions),
        };
      },
      getTheme: () => readThemeTokens(this, getEmbeddedWebAppConfig()),
      getContainerSize: () => ({width: frame.clientWidth, height: frame.clientHeight}),
      onResize: height => {
        // The app can ask for more room than `height`, never less.
        this.requestFrameSize(undefined, Math.max(height, this.resolveHeight()));
      },
      onEvent: event => {
        this.handleBridgeEvent(event);
        if (event.type === 'error') {
          this.agentErrors.report(event.error, appDocument, errorTarget);
        }
      },
    });
    this.bridge = bridge;
    bridge.start();
    const colorScheme =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : null;
    const onSchemeChange = () => this.refreshTheme();
    colorScheme?.addEventListener('change', onSchemeChange);
    return () => {
      colorScheme?.removeEventListener('change', onSchemeChange);
      bridge.dispose();
      if (this.bridge === bridge) {
        this.bridge = null;
      }
    };
  }

  private resolveCatalogApi(): ComponentApi | undefined {
    if (this.node?.impl) {
      return this.node.impl;
    }
    const model = this.context?.componentModel;
    return model?.catalog.components.get(model.type);
  }

  private binding(): ComponentBinding | undefined {
    const activeApi = this.api ?? this.resolveCatalogApi();
    return activeApi ? componentBindings.get(activeApi) : undefined;
  }

  private resolvedRuntimeBaseUrl(): string | undefined {
    return this.runtimeBaseUrl ?? this.binding()?.runtimeBaseUrl;
  }

  private resolvedComponentName(): string {
    return (this.api ?? this.resolveCatalogApi())?.name ?? DEFAULT_COMPONENT_NAME;
  }

  private ensureRuntimeLoaded(): void {
    const targetBaseUrl = this.resolvedRuntimeBaseUrl();
    if (this.runtimeLoadAttempted && this.loadedRuntimeBaseUrl === targetBaseUrl) {
      return;
    }
    const generation = ++this.loadGeneration;
    this.runtime = null;
    this.cachedResource = null;
    this.runtimeLoadAttempted = true;
    this.loadedRuntimeBaseUrl = targetBaseUrl;
    loadRuntime({
      ...(targetBaseUrl !== undefined ? {defaultBaseUrl: targetBaseUrl} : {}),
    }).then(
      runtime => {
        if (generation !== this.loadGeneration) {
          return;
        }
        this.runtime = runtime;
        if (this.isConnected) {
          this.requestUpdate();
        }
      },
      (error: unknown) => {
        if (generation !== this.loadGeneration) {
          return;
        }
        console.error(`[${this.resolvedComponentName()}] Could not load the runtime:`, error);
        // Runtime manifest/asset failures are host deployment issues rather than agent source
        // errors, so surface them to the page without reporting them to the agent.
        if (this.isConnected) {
          this.dispatchAppEvent(EMBEDDED_WEB_APP_ERROR_EVENT, {
            phase: 'load',
            message: error instanceof Error ? error.message : String(error),
          } satisfies AppError);
        }
      },
    );
  }

  private errorTarget(): AppErrorTarget {
    const binding = this.binding();
    const code = this.errorCode ?? binding?.errorCode;
    const componentLabel = this.componentLabel ?? binding?.componentLabel;
    return {
      surfaceId: this.context?.dataContext.surface?.id ?? '',
      componentId: this.context?.componentModel.id ?? '',
      ...(code !== undefined ? {code} : {}),
      ...(componentLabel !== undefined ? {componentLabel} : {}),
    };
  }

  private handleBridgeEvent(event: AppBridgeEvent): void {
    this.dispatchAppEvent(EMBEDDED_WEB_APP_BRIDGE_EVENT, event);
    if (event.type === 'error') {
      this.dispatchAppEvent(EMBEDDED_WEB_APP_ERROR_EVENT, event.error);
    } else if (event.type === 'rendered') {
      this.lastRendered = {
        timings: event.timings,
        frameReadyToRenderedMs: event.frameReadyToRenderedMs,
      };
      this.dispatchAppEvent(EMBEDDED_WEB_APP_RENDERED_EVENT, this.lastRendered);
    }
  }

  private dispatchAppEvent(type: string, detail: unknown): void {
    this.dispatchEvent(new CustomEvent(type, {detail, bubbles: true, composed: true}));
  }
}

/**
 * One custom element constructor per tag name, so repeated calls to
 * `createEmbeddedWebAppComponent` with the same tag name remain idempotent under
 * `registerUniversalElement` while each tag still gets its own Light DOM style cache entry.
 */
const elementClassByTagName = new Map<string, typeof EmbeddedWebAppElement>([
  [DEFAULT_TAG_NAME, EmbeddedWebAppElement],
]);

function getOrCreateElementClass(tagName: string): typeof EmbeddedWebAppElement {
  const existing = elementClassByTagName.get(tagName);
  if (existing) {
    return existing;
  }
  class TaggedEmbeddedWebAppElement extends EmbeddedWebAppElement {}
  elementClassByTagName.set(tagName, TaggedEmbeddedWebAppElement);
  return TaggedEmbeddedWebAppElement;
}

/** Default registration entry of `EmbeddedWebApp` for an A2UI `Catalog`. */
export const A2uiEmbeddedWebApp: WebComponentImplementation<typeof EmbeddedWebAppApi.schema> = {
  ...EmbeddedWebAppApi,
  tagName: DEFAULT_TAG_NAME,
  element: EmbeddedWebAppElement,
};

/**
 * Creates a `WebComponentImplementation` backed by {@link EmbeddedWebAppElement}, optionally bound
 * to a custom component name, tag name, default runtime directory URL, `source` schema description,
 * and agent error metadata. Calling with no options returns {@link A2uiEmbeddedWebApp}.
 */
export function createEmbeddedWebAppComponent(
  options: EmbeddedWebAppComponentOptions = {},
): WebComponentImplementation<typeof EmbeddedWebAppApi.schema> {
  const {componentName, tagName, runtimeBaseUrl, sourceDescription, errorCode, componentLabel} =
    options;
  if (
    componentName === undefined &&
    tagName === undefined &&
    runtimeBaseUrl === undefined &&
    sourceDescription === undefined &&
    errorCode === undefined &&
    componentLabel === undefined
  ) {
    return A2uiEmbeddedWebApp;
  }

  const resolvedName = (componentName ?? DEFAULT_COMPONENT_NAME).trim();
  if (resolvedName === '') {
    throw new Error('componentName must be a non-empty string.');
  }
  const resolvedTagName = (tagName ?? deriveTagName(resolvedName)).trim();
  if (
    !VALID_CUSTOM_ELEMENT_TAG.test(resolvedTagName) ||
    FORBIDDEN_CUSTOM_ELEMENT_TAGS.has(resolvedTagName)
  ) {
    throw new Error(
      `Invalid custom element tag name "${resolvedTagName}": must start with a lowercase ASCII letter, contain a hyphen, and not be a reserved HTML name.`,
    );
  }

  const implementation: WebComponentImplementation<typeof EmbeddedWebAppApi.schema> = {
    name: resolvedName,
    schema: createEmbeddedWebAppSchema(sourceDescription),
    tagName: resolvedTagName,
    element: getOrCreateElementClass(resolvedTagName),
  };
  componentBindings.set(implementation, {runtimeBaseUrl, errorCode, componentLabel});
  return implementation;
}
