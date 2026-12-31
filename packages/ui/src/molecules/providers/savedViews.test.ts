import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDocs } from 'firebase/firestore';
import { savedViewsProvider } from './savedViews';

vi.mock('../../auth/firebase', () => ({
  firebaseAuth: { currentUser: { uid: 'viewer' } },
  firebaseConfigured: true,
}));

vi.mock('../../auth/firebaseClient', () => ({ firebaseApp: {} }));

vi.mock('firebase/firestore', () => {
  const docs = Array.from({ length: 60 }, (_, i) => ({
    id: `view-${i}`,
    get: (key: string) => key === 'title' ? (i === 49 ? 'Copper' : 'Water') : undefined,
  }));
  return {
    initializeFirestore: () => ({}),
    collection: (_db: unknown, name: string) => name,
    where: (...predicate: unknown[]) => predicate,
    limit: (count: number) => count,
    query: (name: string, predicate: unknown[], count: number) => ({ name, predicate, count }),
    getDocs: vi.fn(async ({ count }: { count: number }) => ({ docs: docs.slice(0, count) })),
  };
});

describe('saved view search', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([20, 24, 30, undefined, 200])('bounds a blank browse with limit %s', async (limit) => {
    const hits = await savedViewsProvider.search({ text: '  ', limit });
    const count = Math.min(limit ?? 25, 50);
    expect(getDocs).toHaveBeenCalledExactlyOnceWith({
      name: 'lupiViews', predicate: ['ownerId', '==', 'viewer'], count,
    });
    expect(hits.map((hit) => hit.id)).toEqual(Array.from({ length: count }, (_, i) => `view-${i}`));
  });

  it('finds a late title match before limiting the results', async () => {
    const hits = await savedViewsProvider.search({ text: ' copper ', limit: 1 });
    expect(hits.map((hit) => hit.id)).toEqual(['view-49']);
  });

  it.each([0, -1, 2.5, NaN])('keeps the original read window for invalid limit %s', async (limit) => {
    await savedViewsProvider.search({ text: '', limit });
    expect(getDocs).toHaveBeenCalledWith(expect.objectContaining({ count: 50 }));
  });
});
