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
  MessageProcessor,
  basicCatalog,
  registerUniversalElement,
  type WebComponentImplementation,
} from '@a2ui/web_core/v1_0';
import {afterEach, describe, expect, it} from 'vitest';
import {z} from 'zod';

import {
  EMBEDDED_WEB_APP_CATALOG_ID,
  createEmbeddedWebAppCatalog,
  embeddedWebAppCatalog,
} from './catalog.js';
import {
  A2uiEmbeddedWebApp,
  EmbeddedWebAppApi,
  EmbeddedWebAppElement,
  createEmbeddedWebAppComponent,
} from './embedded_web_app.js';

describe('embeddedWebAppCatalog', () => {
  const processors: Array<MessageProcessor<WebComponentImplementation>> = [];

  afterEach(() => {
    while (processors.length > 0) {
      processors.pop()!.model.dispose();
    }
  });

  it('registers A2uiEmbeddedWebApp under the default v1.0 catalog id', () => {
    expect(EMBEDDED_WEB_APP_CATALOG_ID).toBe(
      'https://a2ui.org/labs/embedded_web_app/v1/catalog.json',
    );
    expect(embeddedWebAppCatalog.id).toBe(EMBEDDED_WEB_APP_CATALOG_ID);
    expect(embeddedWebAppCatalog.components.get('EmbeddedWebApp')).toBe(A2uiEmbeddedWebApp);
    expect(A2uiEmbeddedWebApp.tagName).toBe('a2ui-embedded-web-app');
    expect(A2uiEmbeddedWebApp.element).toBe(EmbeddedWebAppElement);
  });

  it('declares a strict schema with the expected component properties', () => {
    expect(Object.keys(EmbeddedWebAppApi.schema.shape).sort()).toEqual([
      'actions',
      'compiled',
      'dataPaths',
      'functions',
      'height',
      'source',
      'title',
    ]);

    expect(
      EmbeddedWebAppApi.schema.safeParse({
        source: 'export default () => null;',
        title: 'Demo',
        height: 420,
        dataPaths: ['/items'],
        functions: ['formatCurrency'],
        actions: ['save'],
        compiled: 'export default () => null;',
      }).success,
    ).toBe(true);

    expect(EmbeddedWebAppApi.schema.safeParse({}).success).toBe(false);
    expect(
      EmbeddedWebAppApi.schema.safeParse({
        source: 'export default () => null;',
        unexpected: true,
      }).success,
    ).toBe(false);
  });

  it('processes v1.0 EmbeddedWebApp surface messages without errors', () => {
    const errors: unknown[] = [];
    const processor = new MessageProcessor([basicCatalog, embeddedWebAppCatalog], undefined, {
      errorHandler: error => errors.push(error),
    });
    processors.push(processor);

    processor.processMessages([
      {
        version: '1.0',
        createSurface: {surfaceId: 's1', catalogId: EMBEDDED_WEB_APP_CATALOG_ID},
      },
      {
        version: '1.0',
        updateComponents: {
          surfaceId: 's1',
          components: [
            {
              id: 'root',
              component: 'EmbeddedWebApp',
              source: 'export default function App() {}',
              title: 'Interactive View',
              height: 400,
              dataPaths: ['/state'],
              functions: ['formatNumber'],
              actions: ['submit'],
            },
          ],
        },
      },
    ]);

    expect(errors).toEqual([]);
    const model = processor.model.getSurface('s1')?.componentsModel.get('root');
    expect(model?.type).toBe('EmbeddedWebApp');
    expect(model?.properties['title']).toBe('Interactive View');
  });
});

describe('createEmbeddedWebAppComponent and createEmbeddedWebAppCatalog', () => {
  const processors: Array<MessageProcessor<WebComponentImplementation>> = [];

  afterEach(() => {
    while (processors.length > 0) {
      processors.pop()!.model.dispose();
    }
  });

  it('returns A2uiEmbeddedWebApp when createEmbeddedWebAppComponent is called with no options', () => {
    expect(createEmbeddedWebAppComponent()).toBe(A2uiEmbeddedWebApp);
    expect(createEmbeddedWebAppComponent({})).toBe(A2uiEmbeddedWebApp);
  });

  it('defaults catalogId to EMBEDDED_WEB_APP_CATALOG_ID when omitted', () => {
    const defaultCatalog = createEmbeddedWebAppCatalog();
    expect(defaultCatalog.id).toBe(EMBEDDED_WEB_APP_CATALOG_ID);
    expect(defaultCatalog.components.get('EmbeddedWebApp')).toBe(A2uiEmbeddedWebApp);

    const customRuntimeCatalog = createEmbeddedWebAppCatalog({
      runtimeBaseUrl: '/a2ui-sandbox/custom-runtime/v1/',
    });
    expect(customRuntimeCatalog.id).toBe(EMBEDDED_WEB_APP_CATALOG_ID);
    const component = customRuntimeCatalog.components.get('EmbeddedWebApp');
    expect(component?.tagName).toBe('a2ui-embedded-web-app');
    expect(component?.element).toBe(EmbeddedWebAppElement);
  });

  it('reuses constructors per tagName so repeated calls never collide in customElements', () => {
    const defaultTagCustom = createEmbeddedWebAppComponent({
      runtimeBaseUrl: '/a2ui-sandbox/custom-default/v1/',
    });
    expect(defaultTagCustom.tagName).toBe('a2ui-embedded-web-app');
    expect(defaultTagCustom.element).toBe(EmbeddedWebAppElement);
    registerUniversalElement(A2uiEmbeddedWebApp);
    expect(() => registerUniversalElement(defaultTagCustom)).not.toThrow();

    const first = createEmbeddedWebAppComponent({
      componentName: 'ReusableWidget',
      runtimeBaseUrl: '/a2ui-sandbox/widget-a/v1/',
    });
    const second = createEmbeddedWebAppComponent({
      componentName: 'ReusableWidget',
      runtimeBaseUrl: '/a2ui-sandbox/widget-b/v1/',
    });
    expect(first.tagName).toBe('a2ui-reusable-widget');
    expect(second.element).toBe(first.element);
    registerUniversalElement(first);
    expect(() => registerUniversalElement(second)).not.toThrow();
  });

  it('binds a custom catalogId, componentName, derived tagName, and sourceDescription', () => {
    const catalogId = 'https://example.com/custom_widget/v1/catalog.json';
    const sourceDescription = 'Single-file widget source exporting default mount().';
    const catalog = createEmbeddedWebAppCatalog({
      catalogId: `  ${catalogId}  `,
      componentName: '  CustomWidget  ',
      runtimeBaseUrl: '/a2ui-sandbox/custom-widget/v1/',
      sourceDescription,
      errorCode: 'WIDGET_ERROR',
      componentLabel: 'CustomWidget',
    });

    expect(catalog.id).toBe(catalogId);
    const component = catalog.components.get('CustomWidget');
    expect(component).toBeDefined();
    expect(component!.name).toBe('CustomWidget');
    expect(component!.tagName).toBe('a2ui-custom-widget');
    expect(component!.element).not.toBe(EmbeddedWebAppElement);
    expect(Object.getPrototypeOf(component!.element)).toBe(EmbeddedWebAppElement);
    expect(component!.schema).toBeInstanceOf(z.ZodObject);
    if (component!.schema instanceof z.ZodObject) {
      expect(component!.schema.shape['source'].description).toBe(sourceDescription);
    }

    // Acronym handling in derived tag names and explicit tagName override.
    const acronymComponent = createEmbeddedWebAppComponent({componentName: 'HTMLCanvas'});
    expect(acronymComponent.tagName).toBe('a2ui-html-canvas');

    const explicitTagComponent = createEmbeddedWebAppComponent({
      componentName: 'CustomWidget',
      tagName: 'my-widget-frame',
    });
    expect(explicitTagComponent.tagName).toBe('my-widget-frame');

    const errors: unknown[] = [];
    const processor = new MessageProcessor([basicCatalog, catalog], undefined, {
      errorHandler: error => errors.push(error),
    });
    processors.push(processor);
    processor.processMessages([
      {version: '1.0', createSurface: {surfaceId: 's2', catalogId}},
      {
        version: '1.0',
        updateComponents: {
          surfaceId: 's2',
          components: [
            {
              id: 'widget',
              component: 'CustomWidget',
              source: 'export default function mount() {}',
              dataPaths: ['/metrics'],
            },
          ],
        },
      },
    ]);
    expect(errors).toEqual([]);
    expect(processor.model.getSurface('s2')?.componentsModel.get('widget')?.type).toBe(
      'CustomWidget',
    );
  });

  it('validates catalogId, componentName, and tagName inputs including reserved HTML names', () => {
    expect(() => createEmbeddedWebAppCatalog({catalogId: '   '})).toThrow(
      'catalogId must be a non-empty string',
    );
    expect(() => createEmbeddedWebAppComponent({componentName: '  '})).toThrow(
      'componentName must be a non-empty string',
    );
    expect(() => createEmbeddedWebAppComponent({componentName: '---'})).toThrow(
      'Cannot derive a valid custom element tag name',
    );
    expect(() =>
      createEmbeddedWebAppComponent({componentName: 'CustomWidget', tagName: 'nohyphen'}),
    ).toThrow('Invalid custom element tag name');
    expect(() =>
      createEmbeddedWebAppComponent({componentName: 'CustomWidget', tagName: 'Upper-Case'}),
    ).toThrow('Invalid custom element tag name');
    expect(() =>
      createEmbeddedWebAppComponent({componentName: 'CustomWidget', tagName: 'font-face'}),
    ).toThrow('Invalid custom element tag name');
    expect(() =>
      createEmbeddedWebAppComponent({componentName: 'CustomWidget', tagName: 'annotation-xml'}),
    ).toThrow('Invalid custom element tag name');
  });
});
