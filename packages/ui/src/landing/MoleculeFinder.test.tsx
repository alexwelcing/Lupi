import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseXyzText } from '@atlas/parsers';
import { captureMeasurement, resolveMolecularMeasurement } from '../measurements';
import { ALL_EXAMPLES } from './shared';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { openMolecule, openPubChemMolecule } = vi.hoisted(() => ({
  openMolecule: vi.fn(async () => ({ ok: true as const })),
  openPubChemMolecule: vi.fn(async () => ({ name: 'x', atomCount: 1, cid: 1 })),
}));
vi.mock('../viewer/openMolecule', () => ({ openMolecule }));
vi.mock('../molecules/pubchemLoad', () => ({ openPubChemMolecule }));

import { MoleculeFinder, mergeFinderResults } from './MoleculeFinder';
import { MoleculeWall } from './MoleculeWall';
import { LOCAL_MOLECULES, searchLocalMolecules } from './moleculeIndex';

describe('MoleculeFinder', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    openMolecule.mockClear();
    openPubChemMolecule.mockClear();
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ dictionary_terms: { compound: ['caffeine citrate', 'caffeic acid'] } }),
    });
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shows local matches on the first keystrokes and PubChem names after', async () => {
    render(<MoleculeFinder />);
    const input = screen.getByRole('combobox', { name: 'Type a molecule' });
    fireEvent.change(input, { target: { value: 'caf' } });
    expect(screen.getByRole('option', { name: /Caffeine/ })).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('option', { name: /caffeic acid/ })).toBeTruthy());
    expect(fetchMock.mock.calls.map((call) => String(call[0]))).toContainEqual(
      expect.stringContaining('/rest/autocomplete/compound/caf/json'),
    );
    const options = screen.getAllByRole('option');
    expect(options[0].textContent).toContain('Caffeine');
    expect(options[options.length - 1].textContent).toContain('Look up on PubChem');
  });

  it('only requests a gallery drawing when its row is reached', () => {
    render(<MoleculeFinder />);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'C₂H₆S' } });
    const rows = screen.getAllByRole('option');
    expect(rows).toHaveLength(2);
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.pointerEnter(within(rows[1]).getByRole('link'));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(
      rows.map(row => within(row).getByRole('link').getAttribute('href')).map(path => `/og${path}-ink.json`),
    );
  });

  it('opens the top local result on Enter through the code-split gallery loader', async () => {
    render(<MoleculeFinder />);
    const input = screen.getByRole('combobox', { name: 'Type a molecule' });
    fireEvent.change(input, { target: { value: 'wat' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(openMolecule).toHaveBeenCalledTimes(1));
    expect(openMolecule.mock.calls[0][0]).toEqual({ kind: 'gallery', id: 'water', history: 'push' });
    expect(openPubChemMolecule).not.toHaveBeenCalled();
  });

  it('sends names with no local match straight to PubChem', async () => {
    render(<MoleculeFinder />);
    const input = screen.getByRole('combobox', { name: 'Type a molecule' });
    fireEvent.change(input, { target: { value: 'ibuprofen' } });
    expect(searchLocalMolecules('ibuprofen')).toEqual([]);
    fireEvent.click(within(screen.getByRole('option', { name: /Look up on PubChem/ })).getByRole('button'));
    await waitFor(() => expect(openPubChemMolecule).toHaveBeenCalledWith({ name: 'ibuprofen' }));
    expect(openMolecule).not.toHaveBeenCalled();
  });

  it('waits for an explicit choice of isomers, including a pasted formula with subscripts', async () => {
    render(<MoleculeFinder />);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'C₂H₆S' } });
    expect(screen.getByRole('option', { name: /Dimethyl Sulfide/ })).toBeTruthy();
    expect(screen.getByRole('option', { name: /Ethanethiol/ })).toBeTruthy();
    expect(screen.getAllByRole('option')).toHaveLength(2);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(openMolecule).not.toHaveBeenCalled();
    expect(openPubChemMolecule).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(openMolecule).toHaveBeenCalledTimes(1));
  });

  it('opens the exact gallery CID locally and sends other IDs to the PubChem CID endpoint', async () => {
    render(<MoleculeFinder />);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'CID 5484387' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search molecules' }));
    await waitFor(() => expect(openMolecule).toHaveBeenCalledWith({ kind: 'gallery', id: 'alanine_dipeptide', history: 'push' }));
    fireEvent.change(input, { target: { value: '548' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(openPubChemMolecule).toHaveBeenCalledWith({ cid: 548 }));
  });

  it('uses reviewed filters across the whole gallery and clears the choices on Escape', () => {
    render(<MoleculeFinder />);
    const input = screen.getByRole('combobox');
    fireEvent.click(screen.getByRole('button', { name: 'Pure carbon' }));
    expect(screen.getAllByRole('option')).toHaveLength(5);
    expect(screen.queryByRole('option', { name: /Graphene Nanoribbon/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Amino acids & peptides' }));
    expect(screen.getAllByRole('option')).toHaveLength(3);
    expect(screen.getByRole('option', { name: /Alanine Dipeptide/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Can float on water' }));
    expect(screen.getAllByRole('option')).toHaveLength(10);
    expect(screen.queryByRole('option', { name: /Ethanol/ })).toBeNull();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByRole('button', { name: 'Can float on water' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('merges local and remote hits without duplicates', () => {
    const local = searchLocalMolecules('caff', 3);
    const merged = mergeFinderResults('caff', local, ['Caffeine', 'caffeine citrate']);
    expect(merged.filter((r) => r.title.toLowerCase() === 'caffeine')).toHaveLength(1);
    expect(merged.map((r) => r.kind)).toEqual(['local', 'pubchem', 'pubchem']);
  });

  it('places up to three OMol25 picks after the gallery and before PubChem', () => {
    const local = searchLocalMolecules('Br', 6);
    expect(local.length).toBeGreaterThan(0);
    const merged = mergeFinderResults('Br', local, ['Bromine']);
    const kinds = merged.map((r) => r.kind);
    const omol = kinds.flatMap((kind, i) => (kind === 'omol' ? [i] : []));
    expect(omol.length).toBeGreaterThan(0);
    expect(omol.length).toBeLessThanOrEqual(3);
    expect(Math.min(...omol)).toBeGreaterThan(kinds.lastIndexOf('local'));
    expect(Math.max(...omol)).toBeLessThan(kinds.indexOf('pubchem'));
    const first = merged[omol[0]];
    expect(first.title).toMatch(/ \(OMol25\)$/);
    expect(first.detail).toMatch(/^OMol25 · .+ · \d+ atoms$/);
  });

  it('never makes a pick that merely contains the formula the top result', () => {
    expect(searchLocalMolecules('C15H17', 6)).toEqual([]);
    const merged = mergeFinderResults('C15H17', [], []);
    expect(merged[0]).toMatchObject({ kind: 'pubchem', detail: 'Look up on PubChem' });
    expect(merged.slice(1).every((r) => r.kind === 'omol')).toBe(true);
    expect(merged.length).toBeGreaterThan(1);
    expect(mergeFinderResults('CH4', [], [])[0]).toMatchObject({ kind: 'pubchem', name: 'CH4' });
  });

  it('opens an OMol25 pick from its same-origin file and offers the formula handoff', async () => {
    render(<MoleculeFinder />);
    const input = screen.getByRole('combobox', { name: 'Type a molecule' });
    fireEvent.change(input, { target: { value: 'C15H17IO2S' } });
    const handoff = screen.getByRole('link', { name: /Find C15H17IO2S in OMol25’s 27,697-structure index/ });
    expect(handoff.getAttribute('href')).toBe('/library/omol25?view=facets&q=C15H17IO2S');
    const option = screen.getAllByRole('option').find((o) => o.textContent?.includes('C15H17IO2S (OMol25)'))!;
    const row = within(option).getByRole('link');
    expect(row.getAttribute('href')).toMatch(/^\/\?load=\/datasets\/omol25\/featured\/omol25_nv_\d+\.xyz$/);
    fireEvent.click(row);
    await waitFor(() => expect(openMolecule).toHaveBeenCalledTimes(1));
    expect(openMolecule.mock.calls[0][0]).toEqual({
      kind: 'url',
      url: row.getAttribute('href')!.replace('/?load=', ''),
      title: 'C15H17IO2S (OMol25)',
      history: 'push',
    });
  });

  it('offers no OMol25 formula handoff for a word', () => {
    render(<MoleculeFinder />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Type a molecule' }), { target: { value: 'HI' } });
    expect(screen.queryByRole('link', { name: /in OMol25’s/ })).toBeNull();
  });
});

describe('MoleculeWall', () => {
  afterEach(cleanup);
  it('renders a plain link per molecule and expands to the whole set', () => {
    render(<MoleculeWall />);
    expect(screen.queryByRole('region', { name: 'Compare structures' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Open Caffeine' }).getAttribute('href')).toBe('/m/caffeine');
    const cards = within(screen.getByRole('list'));
    expect(screen.getByRole('link', { name: 'Full gallery' }).getAttribute('href')).toBe('/library/gallery');
    expect(cards.getAllByRole('link').length).toBeLessThan(LOCAL_MOLECULES.length);
    fireEvent.click(screen.getByRole('button', { name: /Show all/ }));
    const links = cards.getAllByRole('link');
    expect(links.map(link => link.querySelector('strong')?.textContent)).toEqual(LOCAL_MOLECULES.map(m => m.title));
    const cage = cards.getByRole('link', { name: 'Open Buckminsterfullerene' }).querySelector('strong')!;
    expect(cage.querySelector('wbr')?.previousSibling?.textContent).toBe('Buckminster');
  });
});

describe('paired structures', () => {
  beforeEach(() => { openMolecule.mockClear(); });
  afterEach(() => {
    cleanup();
    window.history.replaceState(null, '', '/');
    vi.restoreAllMocks();
  });

  it('changes both illustrations and their sources together, without a quiz', () => {
    window.history.replaceState(null, '', '/#pair-scent');
    render(<MoleculeWall />);
    const pair = within(screen.getByRole('region', { name: 'Compare structures' }));
    expect(pair.getByRole('link', { name: 'Scent' }).getAttribute('aria-current')).toBe('location');
    expect(pair.getByRole('link', { name: 'Spice' }).getAttribute('href')).toBe('#pair-spice');
    expect(pair.queryByText('Reveal answer')).toBeNull();
    act(() => {
      window.history.replaceState(null, '', '/#pair-spice');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(pair.getByText('Ring positions')).toBeTruthy();
    expect(pair.queryByText('Geraniol')).toBeNull();
    for (const [id, name, cid] of [['gingerol', 'Gingerol', 442793], ['curcumin', 'Curcumin', 969516]]) {
      const link = pair.getByRole('link', { name: `Open ${name} in 3D` });
      expect(link.getAttribute('href')).toBe('/m/' + id);
      expect(link.querySelector('img')?.getAttribute('src')).toBe('/og/m/' + id + '-ink.svg');
      expect(pair.getByRole('link', { name: 'PubChem CID ' + cid }).getAttribute('href'))
        .toBe('https://pubchem.ncbi.nlm.nih.gov/compound/' + cid);
    }
    expect(openMolecule).not.toHaveBeenCalled();
  });

  it('opens a shared model in place only on ordinary clicks and keeps constructed geometry distinct', async () => {
    window.history.replaceState({ keep: true }, '', '/#pair-carbon');
    render(<MoleculeWall />);
    const pair = within(screen.getByRole('region', { name: 'Compare structures' }));
    const link = pair.getByRole('link', { name: 'Open Carbon Nanotube in 3D' });
    expect(pair.getByText(/constructed models/i)).toBeTruthy();
    expect(pair.queryByText(/PubChem/)).toBeNull();
    expect(pair.getByRole('link', { name: /Nanotube XYZ/ }).getAttribute('href')).toBe('/gallery/curated/carbon_nanotube.xyz');
    expect(window.history.state).toEqual({ keep: true });
    for (const modifier of ['ctrlKey', 'metaKey', 'shiftKey', 'altKey']) {
      const event = new MouseEvent('click', { bubbles: true, cancelable: true, [modifier]: true });
      let handled = true;
      document.addEventListener('click', e => { handled = e.defaultPrevented; e.preventDefault(); }, { once: true });
      fireEvent(link, event);
      expect(handled).toBe(false);
    }
    expect(openMolecule).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(link); });
    await waitFor(() => expect(openMolecule).toHaveBeenCalledWith({ kind: 'gallery', id: 'cnt_6_6', history: 'push' }));
    expect(openMolecule).toHaveBeenCalledTimes(1);
  });

  it('matches the distance comparison to measurements of the packaged conformers in the stated row order', () => {
    window.history.replaceState(null, '', '/#pair-rings');
    render(<MoleculeWall />);
    const section = screen.getByRole('region', { name: 'Compare structures' });
    const answer = section.querySelector('.pair-prompt p')!.textContent!;
    expect(section.textContent).toContain('oxygen in row 1');
    expect(section.textContent).toContain('carbons in rows 2 and 3');
    const distances = ['ethylene_oxide', 'acetaldehyde'].map(id => {
      const file = ALL_EXAMPLES.find(item => item.id === id)!.file;
      const frame = parseXyzText(readFileSync(resolve('../../apps/web/public', file), 'utf8')).frames[0];
      expect(Array.from(frame.types.slice(0, 3))).toEqual([8, 6, 6]);
      return [1, 2].map(carbon => {
        const ruler = captureMeasurement(frame, 0, 'distance', [0, carbon]);
        const result = resolveMolecularMeasurement(frame, 0, ruler)!;
        expect(result.unit).toBe('angstrom');
        return result.value!.toFixed(3);
      });
    });
    const [[first, second], [secondRow, lastRow]] = distances;
    expect(first).toBe(second);
    expect(secondRow).not.toBe(lastRow);
    expect(answer).toContain(first + ' Å');
    expect(answer).toContain(secondRow + ' Å and ' + lastRow + ' Å');
  });

  it('leaves unrelated or malformed fragments alone', () => {
    for (const hash of ['#learn', '#pair-scent/../../', '#pair-missing']) {
      window.history.replaceState(null, '', '/' + hash);
      const { unmount } = render(<MoleculeWall />);
      expect(screen.queryByRole('region', { name: 'Compare structures' })).toBeNull();
      expect(screen.getByRole('link', { name: /Compare structures/ }).getAttribute('href')).toBe('#pair-scent');
      expect(location.hash).toBe(hash);
      unmount();
    }
  });
});
