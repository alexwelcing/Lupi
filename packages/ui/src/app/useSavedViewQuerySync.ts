import { useQuery } from '@tanstack/react-query';
import { useStore } from '../store';
import { loadSavedMolecularView } from '../savedViews';
import { assertViewerLoadCurrent, beginViewerLoad, type ViewerLoadGuard } from '../viewer/loadGuard';

export function useSavedViewQuerySync(savedViewSlug: string | null, route?: ViewerLoadGuard) {
  const setLoading = useStore(s => s.setLoading);
  const setError = useStore(s => s.setError);

  return useQuery({
    queryKey: ['savedView', savedViewSlug],
    queryFn: async ({ signal }) => {
      // Automatic retries must never take ownership back from a newer file.
      // Reading the signal also cancels the query when the route unmounts.
      const current = route ?? beginViewerLoad();
      const isCurrent = () => !signal.aborted && current();
      assertViewerLoadCurrent(isCurrent);
      // Each attempt, including refetch, gets a clean visible loading state.
      // setError clears loading, so this ordering is intentional.
      setError(null);
      setLoading(true, 0);
      try {
        const data = await loadSavedMolecularView(savedViewSlug!, { isCurrent });
        assertViewerLoadCurrent(isCurrent);
        document.title = `${data.title} - Lupi`;
        setLoading(false);
        return data;
      } catch (err) {
        if (!isCurrent()) throw err;
        setLoading(false);
        setError(safeSavedViewStoreMessage(err, savedViewSlug!));
        throw err;
      }
    },
    enabled: !!savedViewSlug,
    // Loading a saved view restores molecule + viewer state, so a cached data
    // object alone is insufficient when the user leaves and revisits a slug.
    // Keep route entry fetchable while avoiding focus-driven scene resets.
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
}

function safeSavedViewStoreMessage(error: unknown, slug: string): string {
  const safeSlug = slug.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80)
    || 'requested-view';
  if (typeof error === 'object' && error !== null && 'code' in error
    && (error as { code?: unknown }).code === 'permission-denied') {
    return 'Lupi was not permitted to read this saved view.';
  }
  if (error instanceof Error && /^No Lupi view found for "[^"]+"\.$/.test(error.message)) {
    return `No Lupi view found for "${safeSlug}".`;
  }
  return 'This saved Lupi view could not be loaded.';
}
