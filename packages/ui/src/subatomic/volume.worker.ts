import { createNeutralGrid, neutralSection, neutralValuesAt, particleTotals } from '@atlas/core/subatomic';
import { centerOf, nearest, type VolumeReply, type VolumeRequest } from './volume';

let sources: { positions: Float32Array; numbers: Uint8Array } | undefined;

function reply(message: VolumeReply, transfer: Transferable[] = []) {
  self.postMessage(message, { transfer });
}

self.onmessage = ({ data }: MessageEvent<VolumeRequest>) => {
  if (data.kind === 'section') {
    const { center, right, up, width, height, step } = data.plane;
    const result = sources && neutralSection(sources.positions, sources.numbers, center, right, up, width, height, step);
    reply({ kind: 'section', id: data.id, section: result ? { ...data.plane, ...result } : null },
      result ? [result.density.buffer, result.potential.buffer] : []);
    return;
  }
  if (data.kind === 'probe') {
    if (!sources) return;
    const { positions, numbers } = sources;
    const values = neutralValuesAt(positions, numbers, ...data.at);
    reply({ kind: 'reading', id: data.id, reading: values ? {
      ...values, at: data.at, nearest: nearest(positions, data.at),
    } : null });
    return;
  }
  sources = undefined;
  const { types, positions, chemistry, typeSemantics, isotope } = data.frame;
  const numbers = new Uint8Array(types.length);
  const totals = particleTotals({
    natoms: types.length, types, chemistry, typeSemantics,
    properties: isotope ? new Map([['isotope', isotope]]) : new Map(),
  }, numbers);
  if (!totals) return reply({ kind: 'error', message: 'Check element identities, isotope labels and total charge.' });
  const grid = createNeutralGrid(positions, numbers);
  if (!grid || grid.atomCount !== types.length || grid.electronCount !== totals.protons) {
    return reply({ kind: 'error', message: 'Unable to resolve a finite grid for the whole frame. Check coordinates and elements.' });
  }
  sources = { positions, numbers };
  const middle = nearest(positions, centerOf(grid));
  reply({ kind: 'volume', info: { grid, totals, middle } }, [grid.density.buffer, grid.potential.buffer]);
};
