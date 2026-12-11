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
 * Deterministic mock dataset and agent-side catalog for the demo's agent functions.
 *
 * Runs directly in the browser via `RendererToAgentMessageProcessor`, so
 * `callAgentFunction` messages from sandboxed embedded web apps execute the same A2UI
 * v1.0 protocol round-trip without a backend server.
 */

import {RendererToAgentMessageProcessor} from '@a2ui/agent';
import {AgentFunction, Catalog, basicCatalog, type CatalogApi} from '@a2ui/web_core/v1_0';

import {DEMO_CATALOG_ID} from '../a2ui/demo_catalog_id';

/** The regions `querySales` knows, as the prompt lists them. */
export const SALES_REGIONS = ['North America', 'EMEA', 'APAC', 'LATAM'] as const;

export type SalesRegion = (typeof SALES_REGIONS)[number];

/** The most rows one `querySales` call returns; a whole year of every region fits. */
export const MAX_SALES_ROWS = 1000;

const SALES_YEAR = 2025;
const DEFAULT_FUNCTION_DELAY_MS = 120;
const ALL_REGIONS = '*';

export interface SalesOrder {
  readonly id: string;
  readonly date: string;
  readonly region: string;
  readonly customer: string;
  readonly product: string;
  readonly amount: number;
}

export interface CompanySummary {
  readonly name: string;
  readonly region: string;
  readonly industry: string;
  readonly headquarters: string;
  readonly tier: string;
  readonly orderCount: number;
  readonly totalSpend: number;
  readonly latestOrderDate: string;
  readonly topProduct: string;
}

export interface CompanyOrder extends SalesOrder {
  readonly status: 'Delivered' | 'In Transit';
}

export interface CompanyDetails {
  readonly name: string;
  readonly region: string;
  readonly industry: string;
  readonly headquarters: string;
  readonly tier: string;
  readonly orderCount: number;
  readonly totalSpend: number;
  readonly latestOrderDate: string;
  readonly orders: CompanyOrder[];
}

export interface OrderDetails {
  readonly id: string;
  readonly date: string;
  readonly customer: string;
  readonly region: string;
  readonly product: string;
  readonly amount: number;
  readonly quantity: number;
  readonly unitPrice: number;
  readonly status: 'Delivered' | 'In Transit';
  readonly shippingAddress: string;
  readonly trackingNumber: string;
}

const REGION_ALIASES: Readonly<Record<string, SalesRegion>> = {
  'na': 'North America',
  'north america': 'North America',
  'americas': 'North America',
  'us': 'North America',
  'emea': 'EMEA',
  'europe': 'EMEA',
  'apac': 'APAC',
  'asia': 'APAC',
  'asia pacific': 'APAC',
  'latam': 'LATAM',
  'latin america': 'LATAM',
  'south america': 'LATAM',
};

const CUSTOMERS = [
  'Atelier Nord',
  'Bramble & Co',
  'Cobalt Freight',
  'Dunmore Labs',
  'Elmwood Studio',
  'Fennel Foods',
  'Granite Health',
  'Harbor Lane',
  'Indigo Works',
  'Juniper Retail',
  'Kestrel Air',
  'Lumen Print',
  'Marlow Textiles',
  'Northwind',
  'Orchard Supply',
  'Pine & Pixel',
] as const;

const PRODUCTS = [
  'Starter plan',
  'Team plan',
  'Enterprise plan',
  'Add-on seats',
  'Support',
] as const;

/** Approximate coordinates (latitude, longitude) of places a Paris trip names. */
const PLACES: Readonly<Record<string, readonly [number, number]>> = {
  'louvre': [48.8606, 2.3376],
  'montmartre': [48.8867, 2.3431],
  'sacre coeur': [48.8867, 2.3431],
  'eiffel': [48.8584, 2.2945],
  'notre dame': [48.853, 2.3499],
  'notre-dame': [48.853, 2.3499],
  'orsay': [48.86, 2.3266],
  'arc de triomphe': [48.8738, 2.295],
  'pantheon': [48.8462, 2.3464],
  'marais': [48.859, 2.3622],
  'luxembourg': [48.8462, 2.3372],
  'sainte chapelle': [48.8554, 2.345],
  'pompidou': [48.8606, 2.3522],
  'opera': [48.872, 2.3316],
  'trocadero': [48.8616, 2.2893],
};

const PARIS_CENTER: readonly [number, number] = [48.8566, 2.3522];
const MINUTES_PER_KM = 4.0;
const MINUTES_PER_HOP = 6.0;

interface CompanyMeta {
  readonly industry: string;
  readonly hq: string;
  readonly tier: string;
  readonly region: SalesRegion;
}

const COMPANY_METADATA: Readonly<Record<string, CompanyMeta>> = {
  'Atelier Nord': {
    industry: 'Architecture & Design',
    hq: 'Oslo, Norway',
    tier: 'Enterprise',
    region: 'EMEA',
  },
  'Bramble & Co': {
    industry: 'Artisan Goods & Gifts',
    hq: 'London, UK',
    tier: 'Growth',
    region: 'EMEA',
  },
  'Cobalt Freight': {
    industry: 'Global Freight Logistics',
    hq: 'Rotterdam, Netherlands',
    tier: 'Enterprise',
    region: 'EMEA',
  },
  'Dunmore Labs': {
    industry: 'Biotechnology Research',
    hq: 'Boston, USA',
    tier: 'Enterprise',
    region: 'North America',
  },
  'Elmwood Studio': {
    industry: 'Creative Media & UX',
    hq: 'Toronto, Canada',
    tier: 'Standard',
    region: 'North America',
  },
  'Fennel Foods': {
    industry: 'Organic Food Supply',
    hq: 'Bologna, Italy',
    tier: 'Growth',
    region: 'EMEA',
  },
  'Granite Health': {
    industry: 'Medical Diagnostics',
    hq: 'Zurich, Switzerland',
    tier: 'Enterprise',
    region: 'EMEA',
  },
  'Harbor Lane': {
    industry: 'Maritime Supply & Marine',
    hq: 'Singapore',
    tier: 'Enterprise',
    region: 'APAC',
  },
  'Indigo Works': {
    industry: 'Robotics & Automation',
    hq: 'Tokyo, Japan',
    tier: 'Enterprise',
    region: 'APAC',
  },
  'Juniper Retail': {
    industry: 'Omnichannel Retail',
    hq: 'Austin, USA',
    tier: 'Enterprise',
    region: 'North America',
  },
  'Kestrel Air': {
    industry: 'Regional Aviation',
    hq: 'Sydney, Australia',
    tier: 'Growth',
    region: 'APAC',
  },
  'Lumen Print': {
    industry: 'Precision Publishing',
    hq: 'Munich, Germany',
    tier: 'Standard',
    region: 'EMEA',
  },
  'Marlow Textiles': {
    industry: 'Sustainable Fabrics',
    hq: 'Manchester, UK',
    tier: 'Growth',
    region: 'EMEA',
  },
  'Northwind': {
    industry: 'Wind & Renewable Energy',
    hq: 'Copenhagen, Denmark',
    tier: 'Enterprise',
    region: 'EMEA',
  },
  'Orchard Supply': {
    industry: 'AgriTech Equipment',
    hq: 'São Paulo, Brazil',
    tier: 'Growth',
    region: 'LATAM',
  },
  'Pine & Pixel': {
    industry: 'Video Game Development',
    hq: 'Stockholm, Sweden',
    tier: 'Standard',
    region: 'EMEA',
  },
};

/** Deterministic FNV-1a 32-bit string hash for PRNG seeding and stable fallbacks. */
function hashString(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Deterministic 10-character uppercase hex digest for tracking numbers. */
function trackingDigest(input: string): string {
  const hi = hashString(input).toString(16).padStart(8, '0');
  const lo = hashString(`${input}#2`).toString(16).padStart(8, '0');
  return (hi + lo).slice(0, 10).toUpperCase();
}

/** Deterministic Mulberry32 PRNG producing floats in `[0, 1)`. */
function createRng(seed: string): () => number {
  let state = hashString(seed) || 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(next: () => number, min: number, max: number): number {
  return min + Math.floor(next() * (max - min + 1));
}

function stopName(stop: unknown): string {
  if (stop && typeof stop === 'object' && !Array.isArray(stop)) {
    const record = stop as Record<string, unknown>;
    for (const key of ['name', 'title', 'label', 'id']) {
      const value = record[key];
      if (typeof value === 'string' && value) {
        return value;
      }
    }
    return JSON.stringify(Object.entries(record).sort(([a], [b]) => a.localeCompare(b)));
  }
  return String(stop);
}

function coordinates(name: string): readonly [number, number] {
  const key = name.toLowerCase().replaceAll('_', ' ').replaceAll('’', "'");
  for (const [place, coords] of Object.entries(PLACES)) {
    if (key.includes(place)) {
      return coords;
    }
  }
  const digest = hashString(key);
  const b0 = digest & 0xff;
  const b1 = (digest >>> 8) & 0xff;
  return [PARIS_CENTER[0] + ((b0 - 128) / 128) * 0.03, PARIS_CENTER[1] + ((b1 - 128) / 128) * 0.05];
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function distanceKm(a: readonly [number, number], b: readonly [number, number]): number {
  const lat1 = toRadians(a[0]);
  const lon1 = toRadians(a[1]);
  const lat2 = toRadians(b[0]);
  const lon2 = toRadians(b[1]);
  const h =
    Math.sin((lat2 - lat1) / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin((lon2 - lon1) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** Total travel minutes between the stops in visiting order; 0 for fewer than two stops. */
export function estimateTravelTime(stops: readonly unknown[]): number {
  const points = stops.map(stop => coordinates(stopName(stop)));
  let minutes = 0;
  for (let i = 0; i < points.length - 1; i++) {
    minutes += distanceKm(points[i], points[i + 1]) * MINUTES_PER_KM + MINUTES_PER_HOP;
  }
  return Math.round(minutes);
}

function normalizeRegion(region: unknown): SalesRegion | typeof ALL_REGIONS | null {
  let value = region;
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return ALL_REGIONS;
    }
    value = value[0];
  }
  if (typeof value !== 'string') {
    return ALL_REGIONS;
  }
  const key = value.trim().toLowerCase();
  if (key === '' || key === 'all' || key === '*') {
    return ALL_REGIONS;
  }
  if (Object.hasOwn(REGION_ALIASES, key)) {
    return REGION_ALIASES[key];
  }
  return SALES_REGIONS.find(name => name.toLowerCase() === key) ?? null;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function parseDate(value: unknown, end: boolean): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return null;
    }
    return date.toISOString().slice(0, 10);
  }
  if (typeof value !== 'string' || !value) {
    return null;
  }
  const text = value.trim().slice(0, 10);
  const monthMatch = /^(\d{4})-(\d{2})$/.exec(text);
  if (monthMatch) {
    const year = Number(monthMatch[1]);
    const month = Number(monthMatch[2]);
    if (month < 1 || month > 12) {
      return null;
    }
    const day = end ? daysInMonth(year, month) : 1;
    return `${monthMatch[1]}-${monthMatch[2]}-${pad2(day)}`;
  }
  const dayMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!dayMatch) {
    return null;
  }
  const year = Number(dayMatch[1]);
  const month = Number(dayMatch[2]);
  const day = Number(dayMatch[3]);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    return null;
  }
  return text;
}

const REGION_BASE_AMOUNT: Readonly<Record<string, number>> = {
  'North America': 9000,
  'EMEA': 7000,
  'APAC': 6000,
  'LATAM': 3500,
};

const ordersCache = new Map<string, readonly SalesOrder[]>();

function ordersForRegion(region: string): readonly SalesOrder[] {
  const cached = ordersCache.get(region);
  if (cached) {
    return cached;
  }
  const next = createRng(`${region}-${SALES_YEAR}`);
  const base = REGION_BASE_AMOUNT[region] ?? 4000;
  const rows: SalesOrder[] = [];
  for (let month = 1; month <= 12; month++) {
    const season = 1 + 0.25 * Math.sin(((month - 3) / 12) * 2 * Math.PI);
    const count = randInt(next, 14, 22);
    for (let index = 0; index < count; index++) {
      const day = randInt(next, 1, 28);
      const rawAmount = base * season * (0.3 + next() * 1.6);
      const amount = Math.round(rawAmount / 10) * 10;
      rows.push({
        id: `${region.slice(0, 2).toUpperCase()}-${pad2(month)}${pad2(index)}`,
        date: `${SALES_YEAR}-${pad2(month)}-${pad2(day)}`,
        region,
        customer: CUSTOMERS[Math.floor(next() * CUSTOMERS.length)],
        product: PRODUCTS[Math.floor(next() * PRODUCTS.length)],
        amount,
      });
    }
  }
  ordersCache.set(region, rows);
  return rows;
}

/** Orders of a region between two dates (inclusive), oldest first. */
export function querySales(region: unknown, start: unknown, end: unknown): SalesOrder[] {
  const wanted = normalizeRegion(region);
  if (wanted === null) {
    return [];
  }
  const regions: readonly string[] = wanted === ALL_REGIONS ? SALES_REGIONS : [wanted];
  let first = parseDate(start, false) ?? `${SALES_YEAR}-01-01`;
  let last = parseDate(end, true) ?? `${SALES_YEAR}-12-31`;
  if (first > last) {
    [first, last] = [last, first];
  }
  const rows: SalesOrder[] = [];
  for (const name of regions) {
    for (const order of ordersForRegion(name)) {
      if (order.date >= first && order.date <= last) {
        rows.push(order);
      }
    }
  }
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  return rows.slice(0, MAX_SALES_ROWS);
}

export interface QueryCompaniesOptions {
  readonly region?: unknown;
  readonly sortBy?: string;
  readonly sortOrder?: string;
  readonly limit?: number;
}

const VALID_COMPANY_SORTS = new Set([
  'totalSpend',
  'orderCount',
  'latestOrderDate',
  'name',
  'region',
  'industry',
] as const);

type CompanySortField =
  | 'totalSpend'
  | 'orderCount'
  | 'latestOrderDate'
  | 'name'
  | 'region'
  | 'industry';

/** Aggregated company accounts with total spend, order count, and latest activity. */
export function queryCompanies(options: QueryCompaniesOptions = {}): CompanySummary[] {
  const wantedRegion = normalizeRegion(options.region);
  if (wantedRegion === null) {
    return [];
  }
  const byCustomer = new Map<string, SalesOrder[]>();
  for (const region of SALES_REGIONS) {
    for (const order of ordersForRegion(region)) {
      const list = byCustomer.get(order.customer);
      if (list) {
        list.push(order);
      } else {
        byCustomer.set(order.customer, [order]);
      }
    }
  }

  const companies: CompanySummary[] = [];
  for (const [name, meta] of Object.entries(COMPANY_METADATA)) {
    if (wantedRegion !== ALL_REGIONS && meta.region !== wantedRegion) {
      continue;
    }
    const customerOrders = byCustomer.get(name) ?? [];
    let totalSpend = 0;
    let latestOrderDate = `${SALES_YEAR}-01-01`;
    const productCounts = new Map<string, number>();
    for (const order of customerOrders) {
      totalSpend += order.amount;
      if (order.date > latestOrderDate) {
        latestOrderDate = order.date;
      }
      productCounts.set(order.product, (productCounts.get(order.product) ?? 0) + 1);
    }
    let topProduct = 'Enterprise plan';
    let topCount = -1;
    for (const [product, count] of productCounts) {
      if (count > topCount) {
        topProduct = product;
        topCount = count;
      }
    }
    companies.push({
      name,
      region: meta.region,
      industry: meta.industry,
      headquarters: meta.hq,
      tier: meta.tier,
      orderCount: customerOrders.length,
      totalSpend,
      latestOrderDate,
      topProduct,
    });
  }

  const sortOrder = (options.sortOrder ?? 'desc').toLowerCase();
  const reverse = sortOrder === 'desc' || sortOrder === 'descending';
  const rawField = options.sortBy ?? 'totalSpend';
  const field: CompanySortField = VALID_COMPANY_SORTS.has(rawField as CompanySortField)
    ? (rawField as CompanySortField)
    : 'totalSpend';

  companies.sort((a, b) => {
    const left = a[field];
    const right = b[field];
    const cmp =
      typeof left === 'number' && typeof right === 'number'
        ? left - right
        : String(left).localeCompare(String(right));
    return reverse ? -cmp : cmp;
  });

  const rawLimit = options.limit ?? 50;
  const limit = Number.isFinite(rawLimit) ? Math.max(0, Math.floor(rawLimit)) : 50;
  return companies.slice(0, limit);
}

/** Full profile and reverse-chronological order history for a company. */
export function getCompanyDetails(company: string): CompanyDetails | null {
  if (typeof company !== 'string' || !company.trim()) {
    return null;
  }
  const target = company.trim().toLowerCase();
  const matched = Object.keys(COMPANY_METADATA).find(
    name => name.toLowerCase() === target || name.toLowerCase().includes(target),
  );
  if (!matched) {
    return null;
  }
  const meta = COMPANY_METADATA[matched];
  const orders: CompanyOrder[] = [];
  for (const region of SALES_REGIONS) {
    for (const order of ordersForRegion(region)) {
      if (order.customer === matched) {
        orders.push({
          ...order,
          status: order.date < '2025-11-01' ? 'Delivered' : 'In Transit',
        });
      }
    }
  }
  orders.sort((a, b) => b.date.localeCompare(a.date));
  const totalSpend = orders.reduce((sum, order) => sum + order.amount, 0);
  return {
    name: matched,
    region: meta.region,
    industry: meta.industry,
    headquarters: meta.hq,
    tier: meta.tier,
    orderCount: orders.length,
    totalSpend,
    latestOrderDate: orders[0]?.date ?? `${SALES_YEAR}-01-01`,
    orders,
  };
}

/** Detailed line item breakdown, status, and shipping tracking for an order. */
export function getOrderDetails(orderId: string): OrderDetails | null {
  if (typeof orderId !== 'string' || !orderId.trim()) {
    return null;
  }
  const target = orderId.trim().toUpperCase();
  for (const region of SALES_REGIONS) {
    for (const order of ordersForRegion(region)) {
      if (order.id.toUpperCase() === target) {
        const meta = COMPANY_METADATA[order.customer];
        const hq = meta?.hq ?? 'Metropolis';
        const status = order.date < '2025-11-01' ? 'Delivered' : 'In Transit';
        const quantity = Math.max(1, Math.round(order.amount / 1200));
        const unitPrice = Math.round((order.amount / quantity) * 100) / 100;
        return {
          id: order.id,
          date: order.date,
          customer: order.customer,
          region: order.region,
          product: order.product,
          amount: order.amount,
          quantity,
          unitPrice,
          status,
          shippingAddress: `100 Enterprise Way, ${hq}`,
          trackingNumber: `TRK-${trackingDigest(order.id)}`,
        };
      }
    }
  }
  return null;
}

function delay(ms: number): Promise<void> {
  return ms > 0 ? new Promise(resolve => setTimeout(resolve, ms)) : Promise.resolve();
}

export interface DemoAgentCatalogOptions {
  /** Simulated latency for agent function handlers so loading states are visible (default 120 ms). */
  readonly delayMs?: number;
}

/** Returns the agent-side catalog declaring and handling the five demo agent functions. */
export function createDemoAgentCatalog(options: DemoAgentCatalogOptions = {}): CatalogApi {
  const delayMs = options.delayMs ?? DEFAULT_FUNCTION_DELAY_MS;
  const regionsList = SALES_REGIONS.map(r => `'${r}'`).join(', ');

  return new Catalog(
    DEMO_CATALOG_ID,
    '1.0',
    [],
    [
      new AgentFunction({
        name: 'estimateTravelTime',
        returnType: 'number',
        schema: {
          type: 'object',
          properties: {
            stops: {
              type: 'array',
              description: 'The stops in visiting order: names, or objects with a `name`.',
            },
          },
          required: ['stops'],
        },
        description:
          'Agent function. Total travel minutes between the stops, in order. Answers in about 120 ms.',
        handler: async args => {
          await delay(delayMs);
          return estimateTravelTime(Array.isArray(args['stops']) ? args['stops'] : []);
        },
      }),
      new AgentFunction({
        name: 'querySales',
        returnType: 'array',
        schema: {
          type: 'object',
          properties: {
            region: {
              anyOf: [{type: 'string'}, {type: 'array', items: {type: 'string'}}],
              description: `One of ${regionsList}, or 'All'.`,
            },
            from: {
              type: 'string',
              description: 'First day, ISO date such as 2025-03-01.',
            },
            to: {
              type: 'string',
              description: 'Last day, ISO date such as 2025-05-31.',
            },
          },
          required: ['region', 'from', 'to'],
        },
        description:
          'Agent function. The 2025 orders of a region between two dates, oldest first, at most 1000 (a whole year of every region fits). An unknown region has none. Each order is {id, date, region, customer, product, amount}.',
        handler: async args => {
          await delay(delayMs);
          return querySales(args['region'], args['from'], args['to']);
        },
      }),
      new AgentFunction({
        name: 'queryCompanies',
        returnType: 'array',
        schema: {
          type: 'object',
          properties: {
            region: {
              anyOf: [{type: 'string'}, {type: 'array', items: {type: 'string'}}],
              description: `Filter by region: ${regionsList}, or 'All'.`,
            },
            sortBy: {
              type: 'string',
              description: "Sort key: 'totalSpend', 'orderCount', 'latestOrderDate', 'name'.",
            },
            sortOrder: {
              type: 'string',
              description: "'desc' or 'asc'.",
            },
            limit: {
              type: 'number',
              description: 'Maximum companies to return (default 50).',
            },
          },
        },
        description:
          'Agent function. Returns aggregated company accounts: {name, region, industry, headquarters, tier, orderCount, totalSpend, latestOrderDate, topProduct}.',
        handler: async args => {
          await delay(delayMs);
          return queryCompanies({
            region: args['region'],
            sortBy: typeof args['sortBy'] === 'string' ? args['sortBy'] : 'totalSpend',
            sortOrder: typeof args['sortOrder'] === 'string' ? args['sortOrder'] : 'desc',
            limit: typeof args['limit'] === 'number' ? args['limit'] : 50,
          });
        },
      }),
      new AgentFunction({
        name: 'getCompanyDetails',
        returnType: 'object',
        schema: {
          type: 'object',
          properties: {
            company: {
              type: 'string',
              description: 'The exact or partial company name.',
            },
          },
          required: ['company'],
        },
        description:
          'Agent function. Full profile and recent orders for a company: {name, region, industry, headquarters, tier, orderCount, totalSpend, latestOrderDate, orders}.',
        handler: async args => {
          await delay(delayMs);
          const company = typeof args['company'] === 'string' ? args['company'] : '';
          return getCompanyDetails(company) as unknown as Record<string, unknown>;
        },
      }),
      new AgentFunction({
        name: 'getOrderDetails',
        returnType: 'object',
        schema: {
          type: 'object',
          properties: {
            orderId: {
              type: 'string',
              description: "The order ID such as 'NO-0412'.",
            },
          },
          required: ['orderId'],
        },
        description:
          'Agent function. Detailed line item breakdown, tracking number and shipping info for an order: {id, date, customer, region, product, amount, quantity, unitPrice, status, shippingAddress, trackingNumber}.',
        handler: async args => {
          await delay(delayMs);
          const orderId = typeof args['orderId'] === 'string' ? args['orderId'] : '';
          return getOrderDetails(orderId) as unknown as Record<string, unknown>;
        },
      }),
    ],
  );
}

/** Builds the in-browser `RendererToAgentMessageProcessor` answering `callAgentFunction` messages. */
export function createDemoRendererMessageProcessor(
  options: DemoAgentCatalogOptions = {},
): RendererToAgentMessageProcessor {
  return new RendererToAgentMessageProcessor({
    catalogs: [basicCatalog, createDemoAgentCatalog(options)],
  });
}
