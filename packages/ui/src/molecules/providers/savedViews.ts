import { firebaseAuth, firebaseConfigured } from '../../auth/firebase';
import type { MoleculeHit, MoleculeProvider, MoleculeQuery } from '../types';

const COLLECTION = 'lupiViews';

function currentUid(): string | null {
  return firebaseAuth?.currentUser?.uid ?? null;
}

/** The signed-in user's own saved molecular views (Firestore). */
export const savedViewsProvider: MoleculeProvider = {
  id: 'saved',
  label: 'Saved views',
  // Only available to a signed-in user (the rules allow owner reads).
  isAvailable: () => Boolean(firebaseConfigured && currentUid()),
  async search(q: MoleculeQuery): Promise<MoleculeHit[]> {
    const uid = currentUid();
    if (!firebaseConfigured || !uid) return [];
    const { firebaseDb, collection, getDocs, limit, query, where } = await import('../../auth/firestore');

    const text = q.text.toLowerCase().trim();
    const resultLimit = q.limit ?? 25;
    // Text matches can occur anywhere in the first 50 views. Browsing only needs the requested prefix.
    const readLimit = !text && Number.isInteger(resultLimit) && resultLimit > 0 ? Math.min(resultLimit, 50) : 50;
    const snap = await getDocs(
      query(collection(firebaseDb, COLLECTION), where('ownerId', '==', uid), limit(readLimit)),
    );

    return snap.docs
      .map((d) => ({
        slug: String(d.get('slug') ?? d.id),
        title: String(d.get('title') ?? 'Saved view'),
      }))
      .filter((v) => !text || v.title.toLowerCase().includes(text) || v.slug.toLowerCase().includes(text))
      .slice(0, resultLimit)
      .map((v) => ({
        id: v.slug,
        source: 'saved',
        title: v.title,
        subtitle: 'Your saved view',
        tags: ['saved'],
        load: { kind: 'savedView', slug: v.slug },
        score: 0.7,
      }));
  },
};
