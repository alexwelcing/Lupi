import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ResearchSamples } from './ResearchSamples';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('keeps a late preview for one sample out of the next sample’s download and viewer links', async () => {
  let respond!: (response: Response) => void;
  const first = new Promise<Response>((resolve) => { respond = resolve; });
  const fetch = vi.fn().mockReturnValueOnce(first);
  vi.stubGlobal('fetch', fetch);
  render(<ResearchSamples />);
  expect(fetch).not.toHaveBeenCalled();
  expect(screen.getByRole('img', { name: /GPAW energies/ })).toBeTruthy();
  const open = screen.getByRole('link', { name: 'Open in viewer' });
  const download = screen.getByRole('link', { name: 'Download' });
  expect(open.getAttribute('href')).toBe('/?sim=z1_science_path_27');
  const preview = screen.getByText(/Preview file/).closest('details')!;
  preview.open = true;
  fireEvent(preview, new Event('toggle'));
  expect(fetch).toHaveBeenCalledWith('/gallery/research/z1/z1-path-27.extxyz', { headers: { Range: 'bytes=0-1023' } });
  fireEvent.click(screen.getByRole('button', { name: 'OMol25' }));
  await act(async () => respond(new Response('87\nLithium path')));
  expect(screen.queryByText(/Lithium path/)).toBeNull();
  expect(screen.queryByRole('img', { name: /GPAW energies/ })).toBeNull();
  expect(screen.getByText('26 atoms · Å')).toBeTruthy();
  expect(download.getAttribute('href')).toBe('/datasets/omol25/featured/omol25_nv_1008.xyz');
  expect(open.getAttribute('href')).toBe('/?load=' + download.getAttribute('href'));
  expect(fetch).toHaveBeenCalledTimes(1);
});
