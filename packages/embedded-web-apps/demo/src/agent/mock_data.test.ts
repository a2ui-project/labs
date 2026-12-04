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

import {describe, expect, it} from 'vitest';

import {
  MAX_SALES_ROWS,
  SALES_REGIONS,
  createDemoRendererMessageProcessor,
  estimateTravelTime,
  getCompanyDetails,
  getOrderDetails,
  queryCompanies,
  querySales,
} from './mock_data';

describe('estimateTravelTime', () => {
  it('depends on visiting order and accepts stop objects', () => {
    const stops = ['Louvre', 'Montmartre', 'Eiffel Tower', 'Notre-Dame'];
    const reordered = ['Louvre', 'Notre-Dame', 'Montmartre', 'Eiffel Tower'];

    const minutes = estimateTravelTime(stops);

    expect(minutes).toBeGreaterThan(0);
    expect(minutes).not.toBe(estimateTravelTime(reordered));
    expect(minutes).toBe(estimateTravelTime(stops.map(name => ({name}))));
  });

  it('returns zero for fewer than two stops', () => {
    expect(estimateTravelTime([])).toBe(0);
    expect(estimateTravelTime(['Louvre'])).toBe(0);
  });

  it('is deterministic for unknown landmarks', () => {
    const first = estimateTravelTime(['Secret Cafe A', 'Secret Cafe B']);
    const second = estimateTravelTime(['Secret Cafe A', 'Secret Cafe B']);
    expect(first).toBeGreaterThan(0);
    expect(first).toBe(second);
  });
});

describe('querySales', () => {
  it('filters by region and date range, oldest first', () => {
    const rows = querySales('emea', '2025-03-01', '2025-05-31');

    expect(rows.length).toBeGreaterThan(0);
    expect(new Set(rows.map(row => row.region))).toEqual(new Set(['EMEA']));
    expect(rows.every(row => row.date >= '2025-03-01' && row.date <= '2025-05-31')).toBe(true);
    const sorted = [...rows].sort(
      (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
    );
    expect(rows).toEqual(sorted);
    expect(rows).toEqual(querySales('EMEA', '2025-03-01', '2025-05-31'));
  });

  it('accepts YYYY-MM month bounds and All regions', () => {
    const rows = querySales('All', '2025-02', '2025-02');

    expect(new Set(rows.map(row => row.region))).toEqual(new Set(SALES_REGIONS));
    expect(rows.every(row => row.date.startsWith('2025-02'))).toBe(true);
  });

  it('covers the whole year across every region within MAX_SALES_ROWS', () => {
    const rows = querySales('All', '2025-01-01', '2025-12-31');

    expect(rows.length).toBeLessThanOrEqual(MAX_SALES_ROWS);
    const months = new Set(rows.map(row => row.date.slice(0, 7)));
    expect(months).toEqual(
      new Set(Array.from({length: 12}, (_, i) => `2025-${String(i + 1).padStart(2, '0')}`)),
    );
    expect(new Set(rows.map(row => row.region))).toEqual(new Set(SALES_REGIONS));
  });

  it('accepts ChoicePicker string array values', () => {
    const rows = querySales(['North America'], '2025-01-01', '2025-12-31');

    expect(rows.length).toBeGreaterThan(0);
    expect(new Set(rows.map(row => row.region))).toEqual(new Set(['North America']));
    expect(rows).toEqual(querySales('North America', '2025-01-01', '2025-12-31'));
  });

  it('returns empty list for an unknown region', () => {
    expect(querySales('Mars', '2025-01-01', '2025-12-31')).toEqual([]);
  });

  it('normalizes reversed date ranges, epoch ms bounds, and invalid dates cleanly', () => {
    expect(querySales('All', '2025-06-01', '2025-03-01')).toEqual(
      querySales('All', '2025-03-01', '2025-06-01'),
    );

    const janByEpoch = querySales('EMEA', Date.UTC(2025, 0, 1), Date.UTC(2025, 0, 31));
    const janByIso = querySales('EMEA', '2025-01-01', '2025-01-31');
    expect(janByEpoch).toEqual(janByIso);

    const invalidBounds = querySales('EMEA', 'not-a-date', 'also-bad');
    expect(invalidBounds.length).toBeGreaterThan(0);
    expect(new Set(invalidBounds.map(row => row.region))).toEqual(new Set(['EMEA']));
  });
});

describe('queryCompanies and detail lookups', () => {
  it('returns sorted company aggregations', () => {
    const companies = queryCompanies({sortBy: 'totalSpend', limit: 10});

    expect(companies).toHaveLength(10);
    expect(companies.every(c => c.totalSpend > 0)).toBe(true);
    expect(companies.every(c => c.orderCount > 0)).toBe(true);
    expect(companies.every(c => c.latestOrderDate.startsWith('2025-'))).toBe(true);
    const spends = companies.map(c => c.totalSpend);
    expect(spends).toEqual([...spends].sort((a, b) => b - a));
  });

  it('filters companies by region and handles unknown region or non-finite limit', () => {
    const apac = queryCompanies({region: 'APAC'});

    expect(apac.length).toBeGreaterThan(0);
    expect(apac.every(c => c.region === 'APAC')).toBe(true);
    expect(queryCompanies({region: 'Mars'})).toEqual([]);
    expect(queryCompanies({limit: Number.NaN}).length).toBeGreaterThan(0);
  });

  it('returns company details and matching order details, or null for unknown records', () => {
    const company = getCompanyDetails('Atelier Nord');
    expect(company).not.toBeNull();
    expect(company!.name).toBe('Atelier Nord');
    expect(company!.orders.length).toBeGreaterThan(0);

    const firstOrderId = company!.orders[0].id;
    const order = getOrderDetails(firstOrderId);
    expect(order).not.toBeNull();
    expect(order!.id).toBe(firstOrderId);
    expect(order!.customer).toBe('Atelier Nord');
    expect(order!.trackingNumber).toMatch(/^TRK-[0-9A-F]{10}$/);
    expect(order!.amount).toBeGreaterThan(0);

    expect(getCompanyDetails('Unknown Corp')).toBeNull();
    expect(getOrderDetails('ORD-999999')).toBeNull();
  });
});

describe('RendererToAgentMessageProcessor integration', () => {
  it('answers callAgentFunction messages for all five demo agent functions', async () => {
    const processor = createDemoRendererMessageProcessor({delayMs: 0});

    const invoke = async <T>(callId: string, fn: string, args: Record<string, unknown>) => {
      const result = await processor.processMessage({
        version: '1.0',
        callAgentFunction: {
          surfaceId: 's1',
          functionCallId: callId,
          callFunction: {'@call': fn, args},
        },
      });
      expect(result.handled).toBe(true);
      expect(result.replies).toHaveLength(1);
      const reply = result.replies[0] as unknown as {
        agentFunctionResponse: {functionCallId: string; value: T};
      };
      expect(reply.agentFunctionResponse.functionCallId).toBe(callId);
      return reply.agentFunctionResponse.value;
    };

    const minutes = await invoke<number>('call-1', 'estimateTravelTime', {
      stops: ['Louvre', 'Eiffel Tower'],
    });
    expect(minutes).toBe(estimateTravelTime(['Louvre', 'Eiffel Tower']));

    const salesByArray = await invoke<unknown[]>('call-2', 'querySales', {
      region: ['EMEA'],
      from: '2025-01-01',
      to: '2025-01-31',
    });
    const salesByString = await invoke<unknown[]>('call-3', 'querySales', {
      region: 'EMEA',
      from: '2025-01-01',
      to: '2025-01-31',
    });
    expect(salesByArray.length).toBeGreaterThan(0);
    expect(salesByArray).toEqual(salesByString);

    const companies = await invoke<Array<{name: string}>>('call-4', 'queryCompanies', {
      region: 'EMEA',
      limit: 5,
    });
    expect(companies).toHaveLength(5);

    const company = await invoke<{name: string; orders: Array<{id: string}>}>(
      'call-5',
      'getCompanyDetails',
      {company: companies[0].name},
    );
    expect(company.name).toBe(companies[0].name);
    expect(company.orders.length).toBeGreaterThan(0);

    const order = await invoke<{id: string; customer: string}>('call-6', 'getOrderDetails', {
      orderId: company.orders[0].id,
    });
    expect(order.id).toBe(company.orders[0].id);
    expect(order.customer).toBe(company.name);
  });
});
