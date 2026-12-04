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

/**
 * The renderer's catalogs: the v1.0 basic catalog, `embeddedWebAppCatalog` from
 * `@a2ui-labs/embedded-web-app`, and the demo catalog declaring the five agent
 * functions without client implementations so calls route to the in-page
 * `RendererToAgentMessageProcessor` as `callAgentFunction`.
 */

import type {ThemeFontFace} from '@a2ui-labs/app-bridge/host';
import {configureEmbeddedWebApp, embeddedWebAppCatalog} from '@a2ui-labs/embedded-web-app';
import type {ReactCatalogComponent} from '@a2ui/react';
import {Catalog, basicCatalog, type FunctionApi} from '@a2ui/web_core/v1_0';
import frauncesUrl from '@fontsource-variable/fraunces/files/fraunces-latin-opsz-normal.woff2?inline';
import plex400Url from '@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-400-normal.woff2?inline';
import plex500Url from '@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-500-normal.woff2?inline';
import plex600Url from '@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-600-normal.woff2?inline';
import {z} from 'zod';

import {DEMO_CATALOG_ID} from './demo_catalog_id';

export {DEMO_CATALOG_ID};

const estimateTravelTime: FunctionApi = {
  name: 'estimateTravelTime',
  returnType: 'number',
  schema: z.object({stops: z.array(z.unknown())}),
};

const regionSchema = z.union([z.string(), z.array(z.string())]);

const querySales: FunctionApi = {
  name: 'querySales',
  returnType: 'array',
  schema: z.object({region: regionSchema, from: z.string(), to: z.string()}),
};

const queryCompanies: FunctionApi = {
  name: 'queryCompanies',
  returnType: 'array',
  schema: z.object({
    region: regionSchema.optional(),
    sortBy: z.string().optional(),
    sortOrder: z.string().optional(),
    limit: z.number().optional(),
  }),
};

const getCompanyDetails: FunctionApi = {
  name: 'getCompanyDetails',
  returnType: 'object',
  schema: z.object({company: z.string()}),
};

const getOrderDetails: FunctionApi = {
  name: 'getOrderDetails',
  returnType: 'object',
  schema: z.object({orderId: z.string()}),
};

const demoRendererCatalog = new Catalog(
  DEMO_CATALOG_ID,
  '1.0',
  [],
  [estimateTravelTime, querySales, queryCompanies, getCompanyDetails, getOrderDetails],
);

/**
 * The page's fonts, sent as `data:` URLs in the theme so sandboxed inner frames
 * (opaque origin) match the native components' typography.
 */
const woff2 = (url: string) => `url(${url}) format("woff2")`;
const fontFaces: ThemeFontFace[] = [
  {family: 'IBM Plex Sans', src: woff2(plex400Url), weight: '400'},
  {family: 'IBM Plex Sans', src: woff2(plex500Url), weight: '500'},
  {family: 'IBM Plex Sans', src: woff2(plex600Url), weight: '600'},
  {family: 'Fraunces Variable', src: woff2(frauncesUrl), weight: '100 900'},
];

configureEmbeddedWebApp({
  // The runtime handler sets CORS + CORP headers at the default
  // `/a2ui-sandbox/embedded-web-app/v1/` path so the inner frame loads hashed
  // ES modules directly, keeping browser cache hits and short error stack traces.
  inlineDataUrls: false,
  fontFaces,
});

/** The catalogs registered on `MessageProcessor`, matching the agent's order. */
export const rendererCatalogs = [
  basicCatalog,
  demoRendererCatalog,
  embeddedWebAppCatalog,
] as unknown as Array<Catalog<ReactCatalogComponent>>;
