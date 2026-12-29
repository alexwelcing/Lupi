import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { omol25Collection } from '@atlas/core/omol25';
import { OmolSearch } from './OmolSearch';
import { exactOmolTerm } from './omolLookup';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState({}, '', '/library/omol25?view=search');
});

it('respects case, repeated atoms and subscripts without converting charges or rounding source IDs', () => {
  expect(exactOmolTerm('  H₁₄C₄N₄OS₃ ')).toBe('C4H14N4OS3');
  expect(exactOmolTerm('CH₃COOH')).toBe('C2H4O2');
  expect(exactOmolTerm('Co')).toBe('Co');
  expect(exactOmolTerm('CO')).toBe('CO');
  expect(exactOmolTerm('po_1055695705807699439959167')).toBe('PO_1055695705807699439959167');
  for (const input of ['Ca(OH)2', 'Fe²⁺', 'Na+', 'H0', 'Caffeine', 'Xx', 'CO_1.5']) {
    expect(exactOmolTerm(input)).toBeNull();
  }
});

it('shows exact local hits before unavailable indexes, cancels the old queue and keeps partial misses distinct', async () => {
  const pending: { resolve: (response: Response) => void; signal: AbortSignal }[] = [];
  const records = Array(omol25Collection('neutral-validation').sourceRows).fill(['C4H14N4OS3P', 27]);
  records[1008] = ['C4H14N4OS3', 26];
  const id = 'CO_2436443309593284359689318';
  const requests: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
    requests.push(path);
    if (path.endsWith('neutral-validation.v4.json')) return Response.json({ records });
    const url = new URL(path, location.href);
    const dataset = url.pathname.split('/')[4];
    if (url.searchParams.has('formula')) {
      return new Promise<Response>((resolve) => pending.push({ resolve, signal: init!.signal! }));
    }
    if (dataset === 'neutral-train') return Response.json({ status: 'slow' }, { status: 504 });
    const rows = dataset === 'neutral-validation' ? [{
      rowIndex: 1008, formula: 'C4H14N4OS3', atomCount: 26, configurationId: id,
      loadUrl: '/v1/datasets/omol25/neutral-validation/structures/1008.xyz',
    }] : [];
    return Response.json({ dataset, offset: 0, matchedRows: rows.length, rows, partial: !rows.length });
  }));
  render(<OmolSearch describeError={() => 'Timeout'} />);
  const input = screen.getByRole('searchbox');
  fireEvent.change(input, { target: { value: 'H₁₄C₄N₄OS₃' } });
  expect(requests).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await screen.findByText('1 match · Complete local index');
  expect(screen.getByRole('link', { name: /Download XYZ/ }).getAttribute('href')).toBe(
    '/v1/datasets/omol25/neutral-validation/structures/1008.xyz',
  );
  expect(pending).toHaveLength(2);
  expect(requests.filter((path) => path.includes('formula=C4H14N4OS3'))).toHaveLength(2);

  fireEvent.change(input, { target: { value: id.toLowerCase() } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await screen.findByText(/5 of 5 collections checked/);
  expect(pending.every(({ signal }) => signal.aborted)).toBe(true);
  await act(async () => {
    pending.forEach(({ resolve }) => resolve(Response.json({ rows: [] })));
  });
  expect(requests).toHaveLength(8);
  expect(requests.filter((path) => path.includes('query=' + id))).toHaveLength(5);
  expect(screen.getAllByText('0 matches · Partial provider index')).toHaveLength(3);
  expect(within(screen.getByRole('region', { name: 'Neutral train' })).getByText(/Timeout/)).toBeTruthy();
  expect(screen.getByText('1 match · Provider index')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Open Neutral validation row 1008' })).toBeTruthy();
});
