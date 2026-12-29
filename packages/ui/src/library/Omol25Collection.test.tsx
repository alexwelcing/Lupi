import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FacetedValidation, OMOL_SLOW_COPY, OmolMasthead, RemoteBrowser, compactCount } from './Omol25Collection';

function jsonResponse(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}

const row = {
  rowIndex: 0,
  id: 'CO_1',
  configurationId: 'CO_1',
  propertyId: null,
  formula: 'C6H6',
  reducedFormula: 'CH',
  elements: ['C', 'H'],
  atomCount: 12,
  multiplicity: 1,
  method: 'ωB97M-V',
  software: 'ORCA',
  energy: -1,
  maxForceNorm: 0.1,
  name: null,
  loadUrl: '/v1/datasets/omol25/neutral-train/structures/0.xyz',
  coordinateProvenance: 'source',
  bondTopology: 'not-provided',
};

describe('OMol25 remote browser', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    window.history.replaceState({}, '', '/library/omol25');
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('renders source rows with the no-bonds truth line and the coverage label', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      String(url).endsWith('/v1/datasets/omol25')
        ? jsonResponse(200, { collections: [] })
        : jsonResponse(200, {
            dataset: 'neutral-train',
            repository: 'colabfit/OMol25_train_neutral',
            coverage: 'complete',
            indexedRows: 34_335_828,
            estimatedRows: 34_335_828,
            offset: 0,
            limit: 24,
            returnedRows: 1,
            matchedRows: 34_335_828,
            partial: false,
            query: null,
            formula: null,
            rows: [row],
          }),
    );
    render(<RemoteBrowser />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Open C6H6' })).toBeTruthy());
    expect(screen.getByText(/OMol25 supplies no bonds/)).toBeTruthy();
    expect(screen.getByText(/Complete split/)).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('1–1 of 34,335,828');
  });

  it('shows the warming state honestly instead of an empty grid', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      String(url).endsWith('/v1/datasets/omol25')
        ? jsonResponse(200, { collections: [] })
        : jsonResponse(202, { status: 'warming', error: 'Index warming.', retryAfterSeconds: 15 }),
    );
    render(<RemoteBrowser />);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/warming.*15 seconds/));
    expect(screen.queryByText('No exact match in this collection')).toBeNull();
  });

  it('browses each indexed window, filters locally and jumps straight to the last accessible row', async () => {
    const requests: string[] = [];
    fetchMock.mockImplementation(async (path: string) => {
      if (path.endsWith('/v1/datasets/omol25')) return jsonResponse(200, { collections: [] });
      requests.push(path);
      const url = new URL(path, window.location.href);
      const dataset = url.pathname.split('/')[4];
      const offset = Number(url.searchParams.get('offset'));
      const loadUrl = `/v1/datasets/omol25/${dataset}/structures/${offset}.xyz`;
      return jsonResponse(200, { dataset, offset, rows: [{ ...row, loadUrl, rowIndex: offset }], returnedRows: 1 });
    });
    render(<RemoteBrowser />);
    const controls = screen.getByRole('group', { name: 'OMol25 collection' });
    expect(within(controls).getAllByRole('button')).toHaveLength(5);
    expect(within(controls).getByRole('button', { name: /Neutral validation/ })).toBeTruthy();
    await screen.findByText('Neutral train · Row 0');
    fireEvent.click(within(controls).getByRole('button', { name: /All train 842K preview/ }));
    await screen.findByText('All train · Row 0');
    expect(screen.getByText(/841,736 of 101,666,280 rows/)).toBeTruthy();

    const input = screen.getByRole('searchbox');
    fireEvent.change(input, { target: { value: 'CO_1' } });
    expect(screen.getByText('All train · Row 0')).toBeTruthy();
    fireEvent.change(input, { target: { value: 'CO_other' } });
    expect(screen.queryByText('All train · Row 0')).toBeNull();
    fireEvent.change(input, { target: { value: '841736' } });
    expect(screen.getByRole('button', { name: 'Go to row' }).hasAttribute('disabled')).toBe(true);
    expect(requests).toHaveLength(2);
    fireEvent.change(input, { target: { value: '#841,735' } });
    fireEvent.click(screen.getByRole('button', { name: 'Go to row' }));
    const download = await screen.findByRole('link', { name: /Download XYZ for C6H6, All train row 841735/ });
    expect(download.getAttribute('href')).toBe('/v1/datasets/omol25/all-train-preview/structures/841735.xyz');
    expect(location.search).toContain('offset=841735');
    expect(requests[2]).toBe('/v1/datasets/omol25/all-train-preview/rows?offset=841735&limit=24');
    fireEvent.click(screen.getByRole('button', { name: 'Browse from start' }));
    await screen.findByText('All train · Row 0');
    expect(requests).toHaveLength(3);
  });

  it('discards late results from another collection and never presents a timeout as a miss', async () => {
    let finish!: (value: Response) => void;
    const delayed = new Promise<Response>((resolve) => { finish = resolve; });
    fetchMock.mockImplementation(async (path: string) => {
      if (path.endsWith('/v1/datasets/omol25')) return jsonResponse(200, { collections: [] });
      if (path.includes('neutral-train')) return delayed;
      return jsonResponse(504, { status: 'slow' });
    });
    render(<RemoteBrowser />);
    fireEvent.click(screen.getByRole('button', { name: /Neutral validation/ }));
    await screen.findByText(OMOL_SLOW_COPY);
    await act(async () => {
      finish(jsonResponse(200, { dataset: 'neutral-train', offset: 0, rows: [row], returnedRows: 1 }));
      await delayed;
    });
    expect(screen.getByRole('alert').textContent).toBe(OMOL_SLOW_COPY);
    expect(screen.queryByText('No matching rows here')).toBeNull();
    expect(screen.queryByRole('link', { name: /Download XYZ/ })).toBeNull();
  });

  it('retries an unavailable validation index without caching a false zero', async () => {
    let available = false;
    fetchMock.mockImplementation(async (path: string) => {
      if (path.endsWith('.facets.json') || !available) return jsonResponse(503, {});
      return jsonResponse(200, { records: [['C4H14N4OS3', 26, 0]] });
    });
    render(<FacetedValidation />);
    await screen.findByRole('alert');
    expect(screen.queryByText('No structures match')).toBeNull();
    available = true;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByRole('button', { name: 'Open C4H14N4OS3' });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('formats counts compactly', () => {
    expect(compactCount(34_335_828)).toBe('34.3M');
    expect(compactCount(27_697)).toBe('27.7K');
    expect(compactCount(841_736)).toBe('842K');
  });
});

describe('OMol25 masthead', () => {
  afterEach(cleanup);

  it('keeps the no-bond-topology sentence and says which rows Lupi keeps', () => {
    render(<OmolMasthead />);
    const text = screen.getByRole('banner').textContent ?? '';
    expect(text).toMatch(/OMol25 supplies no bond topology/);
    expect(text).toContain('Lupi pages rows on demand and keeps 24 hand-picked rows, credited, for its shelves.');
    expect(text).toContain('Nearly all OMol25 geometries are snapshots away from a minimum.');
    expect(text).not.toMatch(/copies no rows/);
  });
});

describe('OMol25 remote browser failures', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    window.history.replaceState({}, '', '/library/omol25');
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('names a slow host in plain words', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      String(url).endsWith('/v1/datasets/omol25')
        ? jsonResponse(200, { collections: [] })
        : jsonResponse(504, { status: 'slow', error: 'upstream timed out after 9 s' }),
    );
    render(<RemoteBrowser />);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(OMOL_SLOW_COPY));
  });

  it('never shows raw abort text', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith('/v1/datasets/omol25')) return jsonResponse(200, { collections: [] });
      throw new DOMException('signal is aborted without reason', 'AbortError');
    });
    render(<RemoteBrowser />);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('OMol25’s host is slow to answer. Try again in a moment.'));
    expect(screen.getByRole('alert').textContent).not.toMatch(/abort/i);
  });
});
