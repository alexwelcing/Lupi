import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { parseXyzText } from '@atlas/parsers';
import { AxisProfile } from './AxisProfile';
import { regionFor, type Fields } from './data';

const region = regionFor(parseXyzText('3\nWater\nO 0 0 0\nH 0 .96 0\nH .93 -.24 0').frames[0], 0)!;
function props() {
  const fields: Fields = {
    calculationId: 'a'.repeat(32), method: 'test', points: new Float32Array(),
    grid: { origin: [-1,-1,-1], shape: [3,3,3], step: 1, potential: new Float32Array(27), deformation: new Float32Array(27) },
  };
  return { region, selected: region.sites[0], fields, charge: 0, spin: 1, onPin: vi.fn(), onExpired: vi.fn() };
}
function reply(init: RequestInit) {
  const input = JSON.parse(String(init.body));
  expect(Object.keys(input).sort()).toEqual(['calculationId', 'probes', 'schema']);
  return Response.json({ ...input, deformation: input.probes.map(() => -.1), potential: input.probes.map(() => 1.2) });
}
const open = () => fireEvent.click(screen.getByRole('button', { name: /Measure axis/ }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('changes the pin, property and range without another request, and reuses a completed pair', async () => {
  const fetch = vi.fn(async (_url, init) => reply(init));
  vi.stubGlobal('fetch', fetch);
  const p = props();
  const view = render(<AxisProfile {...p} layer="deformation" />);
  open();
  await screen.findByText('−0.1000 e/Å³');
  expect(p.onPin).toHaveBeenLastCalledWith({ from: region.sites[1], at: [0, region.sites[1].at[1]/2, 0] });
  view.rerender(<AxisProfile {...p} layer="potential" />);
  fireEvent.click(screen.getByText('Beyond O 1'));
  expect(screen.getByText('1.8 Å beyond O 1')).toBeTruthy();
  expect(screen.getByText('+1.2000 V')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Probe position'), { target: { value: '42' } });
  expect(screen.getByText('3.5 Å beyond O 1')).toBeTruthy();
  fireEvent.click(screen.getByLabelText('Close profile'));
  open();
  expect(screen.getByText('+1.2000 V')).toBeTruthy();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('aborts a pending axis when its source changes and handles expiry without a silent solve', async () => {
  const fetch = vi.fn().mockImplementationOnce(() => new Promise(() => {}))
    .mockResolvedValueOnce(Response.json({}, { status: 410 }));
  vi.stubGlobal('fetch', fetch);
  const p = props();
  render(<AxisProfile {...p} layer="deformation" />);
  open();
  fireEvent.change(screen.getByLabelText('Measure from atom'), { target: { value: '2' } });
  expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
  await vi.waitFor(() => expect(p.onExpired).toHaveBeenCalledOnce());
  expect(screen.queryByLabelText('Direct reading')).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(2);
});
