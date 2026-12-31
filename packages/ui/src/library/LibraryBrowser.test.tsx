import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MoleculeHit, MoleculeProvider } from '../molecules/types';
import { LibraryBrowser } from './LibraryBrowser';
import { ResearchCollection } from './ResearchCollection';

const session = vi.hoisted(() => ({ user: null as { uid: string } | null }));
vi.mock('../auth/useFirebaseAuth', () => ({ useFirebaseAuth: () => session }));

const providers = testProviders();

function testProviders() {
  const hit = (over: Partial<MoleculeHit> & { id: string; title: string; source: MoleculeHit['source'] }): MoleculeHit => ({
    load: { kind: 'url', url: `/${over.id}.xyz` },
    ...over,
  });
  const matches = (h: MoleculeHit, q: { text: string; elements?: string[] }) =>
    (!q.text || h.title.toLowerCase().includes(q.text.toLowerCase())) && (q.elements ?? []).every((e) => h.elements?.includes(e));
  const gallery: MoleculeProvider = {
    id: 'gallery',
    label: 'Gallery',
    isAvailable: () => true,
    async search(q) {
      const all = [hit({ id: 'water', title: 'Water', source: 'gallery', elements: ['H', 'O'] }), hit({ id: 'benzene', title: 'Benzene', source: 'gallery', elements: ['C', 'H'] })];
      return all.filter((h) => matches(h, q));
    },
  };
  const research: MoleculeProvider = {
    id: 'research',
    label: 'Research',
    isAvailable: () => true,
    async search(q) {
      return [hit({ id: 'gst', title: 'Ge-Sb-Te phase-change start', source: 'research', elements: ['Ge', 'Sb', 'Te'] })].filter((h) => matches(h, q));
    },
  };
  const saved: MoleculeProvider = { id: 'saved', label: 'Saved', isAvailable: () => false, async search() { return []; } };
  return [gallery, research, saved];
}

describe('LibraryBrowser', () => {
  beforeEach(() => {
    session.user = null;
    window.history.replaceState({}, '', '/library');
  });
  afterEach(cleanup);

  it('keeps a research link scoped to the cited catalog even with a different source in the URL', async () => {
    window.history.replaceState({}, '', '/library/research?source=saved');
    render(<ResearchCollection />);
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/^8 results from 1 source$/));
    expect(screen.getAllByText('Zenodo research')).toHaveLength(8);
    expect(screen.queryByRole('group', { name: 'Source' })).toBeNull();
  });

  it('browses every available source with an empty query and names the source on each card', async () => {
    render(<LibraryBrowser providers={providers} />);
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/^3 results from 2 sources$/));
    expect(screen.getByText('Ge-Sb-Te phase-change start')).toBeTruthy();
    const badges = document.querySelectorAll('.library-badge');
    expect([...badges].map((badge) => badge.textContent)).toEqual(['Lupi gallery', 'Lupi gallery', 'Zenodo research']);
  });

  it('narrows by source chip and element chip through the URL', async () => {
    render(<LibraryBrowser providers={providers} />);
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/3 results/));
    fireEvent.click(screen.getByRole('button', { name: 'Zenodo research' }));
    expect(window.location.search).toBe('?source=research');
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/^1 result from 1 source$/));
    fireEvent.click(screen.getByRole('button', { name: 'All sources' }));
    fireEvent.click(screen.getByRole('button', { name: 'O' }));
    expect(window.location.search).toBe('?elements=O');
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/^1 result from 2 sources$/));
    expect(screen.getByText('Water')).toBeTruthy();
  });

  it.each(['/library', '/library?source=saved'])('resumes saved views on %s and clears them on account switch', async path => {
    window.history.replaceState({}, '', path);
    const saved: MoleculeProvider = {
      id: 'saved',
      label: 'Saved',
      isAvailable: () => Boolean(session.user),
      async search() {
        return [{ source: 'saved', id: 'view', title: `Saved by ${session.user?.uid}`, load: { kind: 'savedView', slug: 'view' } }];
      },
    };
    const sources = [saved];
    const { rerender } = render(<LibraryBrowser providers={sources} />);
    await screen.findByText('No matching structures');
    session.user = { uid: 'Alice' };
    rerender(<LibraryBrowser providers={sources} />);
    await screen.findByText('Saved by Alice');
    session.user = { uid: 'Bob' };
    rerender(<LibraryBrowser providers={sources} />);
    expect(screen.queryByText('Saved by Alice')).toBeNull();
    await screen.findByText('Saved by Bob');
  });

  it('prefills from ?q= and recovers from no matches', async () => {
    window.history.replaceState({}, '', '/library?q=benzene');
    render(<LibraryBrowser providers={providers} />);
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('benzene');
    await waitFor(() => expect(screen.getByText('Benzene')).toBeTruthy());
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'unobtainium' } });
    await waitFor(() => expect(screen.getByText('No matching structures')).toBeTruthy(), { timeout: 3000 });
    expect(window.location.search).toBe('?q=unobtainium');
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/3 results/));
    expect(window.location.search).toBe('');
  });
});
