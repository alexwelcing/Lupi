// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { parseXyzText } from '@atlas/parsers';
import { initialView, project, sectionPoint } from './projection';
import { sectionColor, FIELD_STYLES, fieldColor } from './paint';
import { projectDensity } from './projectDensity';
import { fieldRequest } from './rhizo';
import { snapshot, volumeRegion, type Section, type VolumeReply, type VolumeRequest } from './volume';

const replies: VolumeReply[] = [];
beforeAll(async () => {
  vi.stubGlobal('self', {
    postMessage: (message: VolumeReply, options?: StructuredSerializeOptions) => {
      replies.push(structuredClone(message, options));
    },
  });
  await import('./volume.worker');
});
afterAll(() => vi.unstubAllGlobals());

function request(data: VolumeRequest) {
  replies.length = 0;
  const payload = data.kind === 'build' ? structuredClone(data, {
    transfer: [data.frame.positions.buffer, data.frame.types.buffer],
  }) : data;
  self.onmessage!(new MessageEvent('message', { data: payload }));
  return replies[0];
}

function source() {
  // The remote terminal O would be absent from a 128-neighbour crop.
  const carbon = Array.from({ length: 200 }, (_,i) => 'C ' + (i%10) + ' ' + Math.floor(i/10) + ' 0');
  return parseXyzText(['201', 'charge=1', ...carbon, 'O 40 0 0'].join('\n')).frames[0];
}

describe('whole-frame transport and display', () => {
  it('preserves the source buffers, includes a far atom, and exposes only a neutral reference', () => {
    const frame = source();
    const result = request({ kind: 'build', frame: snapshot(frame)! });
    if (result?.kind !== 'volume') throw new Error('Missing grid');
    expect(frame.positions.length).toBe(603);
    expect(frame.types[200]).toBe(8);
    const { grid, totals } = result.info;
    expect(totals.electrons).toBe(1207);
    expect(grid.electronCount).toBe(1208);
    expect(grid.atomCount).toBe(201);
    const region = volumeRegion(frame, grid, 0)!;
    expect(() => fieldRequest(region, 0, 1)).toThrow();
    const view = project(region, region.sites[0], initialView([.4,.7,1],[0,0,0]), 1, 900, 660);
    expect(sectionPoint(view, view.anchor.x, view.anchor.y)).toEqual([0,0,0]);
    const { bins, pixelArea } = projectDensity(grid, view, false);
    expect(bins.reduce((a,b) => a+b,0)*pixelArea).toBeCloseTo(1208, 2);
    const measured = request({ kind: 'probe', id: 6, at: [40.5,0,0] });
    if (measured?.kind !== 'reading' || !measured.reading) throw new Error('Missing measurement');
    expect(measured.reading.nearest).toBe(200);
    expect(measured.reading.density).toBeGreaterThan(.01);
    expect(request({ kind: 'probe', id: 8, at: [Number.MAX_VALUE,0,0] }))
      .toEqual({ kind: 'reading', id: 8, reading: null });
    const detail = request({ kind: 'section', id: 7, plane: {
      center: [40.5,0,0], right: [1,0,0], up: [0,1,0], width: 5, height: 5, step: .1,
    } });
    if (detail?.kind !== 'section') throw new Error('Missing section');
    expect(detail.section?.potential[12]).toBeCloseTo(measured.reading.potential, 5);
    expect(detail.section?.density[12]).toBeCloseTo(measured.reading.density, 5);
  });

  it('rejects an incomplete frame even when the bad atom lies beyond the old crop', () => {
    const frame = source();
    frame.types[200] = 500;
    expect(request({ kind: 'build', frame: snapshot(frame)! })?.kind).toBe('error');
    expect(request({ kind: 'probe', id: 1, at: [0,0,0] })).toBeUndefined();
    frame.types[200] = 8;
    frame.positions[600] = NaN;
    expect(request({ kind: 'build', frame: snapshot(frame)! })?.kind).toBe('error');
    delete frame.distanceSemantics;
    expect(snapshot(frame)).toBeNull();
  });
});

it('interpolates direct values before contouring, including grid edges and a singularity', () => {
  const section: Section = {
    width: 2, height: 2, step: .2, center: [0,0,0], right: [1,0,0], up: [0,1,0],
    density: Float32Array.of(0, 1, 2, 3), potential: Float32Array.of(Infinity, 5, 1, 50),
  };
  expect(sectionColor(section, 'density', .5, .5)).toBe(fieldColor(FIELD_STYLES.density, 1.5));
  expect(sectionColor(section, 'density', -.25, 1.4)).toBe(fieldColor(FIELD_STYLES.density, 2));
  expect(sectionColor(section, 'potential', 0, 0)).toBe(fieldColor(FIELD_STYLES.screened, 240));
  expect(sectionColor(section, 'potential', 1, 1)).toBe(fieldColor(FIELD_STYLES.screened, 50));
  expect(section.potential[0]).toBe(Infinity);
});
