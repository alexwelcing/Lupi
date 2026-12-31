import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { getStoreState, resetStore } from '../test-utils';
import { useSavedViewQuerySync } from './useSavedViewQuerySync';
import { loadSavedMolecularView, type SavedMolecularView } from '../savedViews';
import { beginViewerLoad } from '../viewer/loadGuard';
import { SavedViewEntry } from './SavedViewEntry';

vi.mock('../savedViews', () => ({ loadSavedMolecularView: vi.fn() }));
const mockedLoad = vi.mocked(loadSavedMolecularView);

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

describe('useSavedViewQuerySync', () => {
  beforeEach(() => {
    resetStore();
    mockedLoad.mockReset();
    document.title = '';
  });

  it('loads a valid slug and clears loading', async () => {
    mockedLoad.mockResolvedValueOnce({ title: 'My Molecule' } as SavedMolecularView);
    const { result } = renderHook(() => useSavedViewQuerySync('my-molecule'), { wrapper: wrapper() });
    expect(getStoreState().loading).toBe(true);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(getStoreState().loading).toBe(false);
    expect(getStoreState().error).toBeNull();
    expect(document.title).toBe('My Molecule - Lupi');
  });

  it('does not start a saved query if another file wins during the import', async () => {
    const view = render(<SavedViewEntry slug="slow" visible />);
    await act(async () => {
      beginViewerLoad();
      await import('./SavedViewLoadState');
    });
    expect(mockedLoad).not.toHaveBeenCalled();
    view.unmount();
  });

  it('restores a view once even when the old file remains visible and the layout changes', async () => {
    mockedLoad.mockResolvedValue({ title: 'Restored' } as SavedMolecularView);
    const view = render(<SavedViewEntry slug="restored" visible={false} />, { wrapper: wrapper() });
    await waitFor(() => expect(document.title).toBe('Restored - Lupi'));
    view.rerender(<SavedViewEntry slug="restored" visible />);
    view.rerender(<SavedViewEntry slug="restored" visible={false} />);
    expect(mockedLoad).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it('cannot reclaim the viewer on an automatic retry after a new file opens', async () => {
    const current = beginViewerLoad();
    const client = new QueryClient({ defaultOptions: { queries: { retry: 1, retryDelay: 0 } } });
    mockedLoad.mockImplementation(async () => {
      beginViewerLoad();
      document.title = 'Newer molecule';
      throw new Error('Old download failed');
    });
    const { result } = renderHook(() => useSavedViewQuerySync('old', current), {
      wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.failureCount).toBe(2);
    expect(mockedLoad).toHaveBeenCalledTimes(1);
    expect(document.title).toBe('Newer molecule');
    expect(getStoreState().error).toBeNull();
  });

  it('preserves the anchored missing-view error contract for visible classification', async () => {
    mockedLoad.mockRejectedValueOnce(new Error('No Lupi view found for "missing-slug".'));
    const { result } = renderHook(() => useSavedViewQuerySync('missing-slug'), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(getStoreState().loading).toBe(false);
    expect(getStoreState().error).toBe('No Lupi view found for "missing-slug".');
  });

  it('preserves the permission error object while mirroring a safe store message', async () => {
    const denied = Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
    mockedLoad.mockRejectedValueOnce(denied);
    const { result } = renderHook(() => useSavedViewQuerySync('private-slug'), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBe(denied);
    expect(getStoreState().loading).toBe(false);
    expect(getStoreState().error).toBe('Lupi was not permitted to read this saved view.');
  });

  it('does nothing without a slug', async () => {
    const { result } = renderHook(() => useSavedViewQuerySync(null), { wrapper: wrapper() });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(result.current.fetchStatus).toBe('idle');
    expect(mockedLoad).not.toHaveBeenCalled();
    expect(getStoreState().loading).toBe(false);
    expect(getStoreState().error).toBeNull();
  });

  it('does not mirror a raw generic provider error into the global store', async () => {
    mockedLoad.mockRejectedValueOnce(new Error('Firebase project secret-project-123 token=abcdef'));
    const { result } = renderHook(() => useSavedViewQuerySync('broken'), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(getStoreState().error).toBe('This saved Lupi view could not be loaded.');
    expect(getStoreState().error).not.toMatch(/secret-project|abcdef/i);
  });

  it('re-enters loading and clears the previous error on an explicit retry', async () => {
    let resolveRetry!: (view: SavedMolecularView) => void;
    mockedLoad
      .mockRejectedValueOnce(new Error('No Lupi view found for "retry-view".'))
      .mockImplementationOnce(() => new Promise(resolve => { resolveRetry = resolve; }));
    const { result } = renderHook(() => useSavedViewQuerySync('retry-view'), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.isError).toBe(true));
    void result.current.refetch();
    await waitFor(() => expect(getStoreState().loading).toBe(true));
    expect(getStoreState().error).toBeNull();
    resolveRetry({ title: 'Recovered' } as SavedMolecularView);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(getStoreState().loading).toBe(false);
  });

  it('reloads molecule state when the same saved-view route is revisited', async () => {
    mockedLoad.mockResolvedValue({ title: 'Repeat View' } as SavedMolecularView);
    const { result, rerender } = renderHook(
      ({ slug }: { slug: string | null }) => useSavedViewQuerySync(slug),
      { wrapper: wrapper(), initialProps: { slug: 'repeat-view' } },
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(mockedLoad).toHaveBeenCalledTimes(1);

    rerender({ slug: null });
    await waitFor(() => expect(result.current.fetchStatus).toBe('idle'));
    rerender({ slug: 'repeat-view' });

    await waitFor(() => expect(mockedLoad).toHaveBeenCalledTimes(2));
  });
});
