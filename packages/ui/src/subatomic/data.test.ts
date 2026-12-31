// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockFrame } from '@atlas/core/test-utils';
import { MAX_FIELD_ATOMS } from '@atlas/core/subatomic';
import { interpolate, regionFor, type Grid, type Vec3 } from './data';
import { alignSlice, cluster, initialView, pickSite, probe, probeReadout, project, rotate } from './projection';
import { fieldColor, FIELD_STYLES } from './paint';
import { calculate, decodeFields, fieldRequest, orbitalCount, rhizoAvailable, spinFits, suggestedSpin } from './rhizo';
import { measure } from './profile';

function frame(natoms = 2) {
  const frame = createMockFrame({ natoms, types: Array(natoms).fill(1) });
  frame.typeSemantics = { kind: 'atomic-number', provenance: 'xyz-element-token' };
  frame.distanceSemantics = { kind: 'angstrom', provenance: 'format-convention' };
  for (let i = 0; i < natoms; i++) frame.positions.set([i,0,0], 3*i);
  return frame;
}

describe('subatomic view', () => {
  it('suggests ground terms for isolated atoms and triplet dioxygen only when neutral', () => {
    const atom = frame(1);
    atom.types[0] = 24;
    expect(suggestedSpin(regionFor(atom, 0), 0, 24).value).toBe(7);
    const gas = frame(2);
    gas.types.fill(8);
    expect(suggestedSpin(regionFor(gas, 0), 0, 16).value).toBe(3);
    expect(suggestedSpin(regionFor(gas, 0), -1, 17).value).toBe(2);
    expect(suggestedSpin(regionFor(frame(), 0), 0, 2).value).toBe(1);
  });

  it('bounds the neighbourhood without allocating a second molecular frame or altering it', () => {
    const molecule = frame(10_000);
    const region = regionFor(molecule, 9999)!;
    expect(region.sites).toHaveLength(MAX_FIELD_ATOMS);
    expect(region.sites[0].index).toBe(9999);
    expect(region.sites.at(-1)?.index).toBe(10_000 - MAX_FIELD_ATOMS);
    expect(molecule.positions[0]).toBe(0);
    expect(() => fieldRequest(region, 0, 1)).toThrow();
  });

  it('never submits anonymous, periodic or unscaled positions', () => {
    const molecule = frame();
    molecule.periodic = true;
    expect(() => fieldRequest(regionFor(molecule, 0)!, 0, 1)).toThrow();
    molecule.periodic = false;
    delete molecule.distanceSemantics;
    expect(() => fieldRequest(regionFor(molecule, 0)!, 0, 1)).toThrow();
    delete molecule.typeSemantics;
    expect(regionFor(molecule, 0)).toBeNull();
  });

  it('checks orbital capacity and excludes unverified MLIP cells', () => {
    const iodide = frame(1);
    iodide.types[0] = 53;
    const region = regionFor(iodide, 0)!;
    expect(orbitalCount(region)).toBe(27);
    expect(spinFits(54, 1, 27)).toBe(true);
    expect(spinFits(54, 3, 27)).toBe(false);
    expect(spinFits(3, 2, 1)).toBe(false);
    iodide.typeSemantics = { kind: 'atomic-number', provenance: 'mlip-symbol' };
    expect(() => fieldRequest(regionFor(iodide, 0)!, -1, 1)).toThrow();
  });

  it('aligns a section through the selected atom and its two closest independent directions', () => {
    const molecule = frame(3);
    molecule.positions = new Float32Array([0,0,0, 0,0,1, 1,1,0]);
    const region = regionFor(molecule, 0)!;
    const view = initialView([0,0,10],[0,0,0]);
    alignSlice(region, region.sites[0], view);
    const { anchor, sites } = project(region, region.sites[0], view, 1, 900, 600);
    for (const { depth } of sites) expect(depth).toBeCloseTo(anchor.depth);
  });

  it('excludes off-plane markers and hits, then aligns the probe axis and nearest independent site', () => {
    const molecule = frame(4);
    molecule.positions = new Float32Array([0,0,0, 1,0,.09, 0,1,.11, 2,0,2]);
    const region = regionFor(molecule, 0)!;
    const view = initialView([0,0,10],[0,0,0]);
    const draw = () => project(region, region.sites[0], view, 1.25, 900, 600);
    const projection = draw();
    expect(projection.section.map(p => p.site.index)).toEqual([0,1]);
    const { x, y } = projection.screen(region.sites[2].at);
    expect(pickSite(projection, 'deformation', x, y)).toBe(-1);
    expect(pickSite(projection, 'potential', x, y)).toBe(-1);
    expect(pickSite(projection, 'cloud', x, y)).toBe(2);
    alignSlice(region, region.sites[0], view, region.sites[3]);
    const aligned = draw();
    expect(aligned.section.map(p => p.site.index).sort()).toEqual([0,1,3]);
    expect(aligned.inPlane(aligned.screen([3,0,3]))).toBe(true);
  });

  it('withholds near-core potential readouts including unresolved off-plane nuclei', () => {
    const molecule = frame();
    molecule.positions[5] = .2;
    const region = regionFor(molecule, 0)!;
    const view = initialView([0,0,10],[0,0,0]);
    const projection = project(region, region.sites[0], view, 1, 800, 600);
    const potential = new Float32Array(11*11*11).fill(4);
    const grid: Grid = { shape: [11,11,11], origin: [0,0,0], step: .2, potential, deformation: potential };
    const fields = { method: 'test', grid, points: new Float32Array() };
    const read = (u: number, layer: 'potential' | 'deformation' = 'potential') => {
      const { x, y } = projection.screen([u,0,0]);
      return probeReadout(projection, fields, layer, x, y);
    };
    expect(read(0)).toContain('unresolved');
    expect(read(.99)).toContain('unresolved');
    expect(read(.5)).toBe('Grid ≈ 4 V');
    expect(read(0, 'deformation')).toBe('Grid ≈ 4 e/Å³');
    expect(read(3)).toContain('no data');
  });

  it('uses the legend colors and clipping for both fields and distinguishes zero from no data', () => {
    for (const style of Object.values(FIELD_STYLES)) {
      const { colors, limit, contours } = style;
      const middle = (colors.length - 1)/2;
      expect(fieldColor(style, NaN)).toBe(0);
      expect(fieldColor(style, 0)).toBe(colors[middle]);
      expect(colors[middle]).not.toBe(0);
      for (const sign of [-1,1]) {
        const full = fieldColor(style, sign*limit);
        expect(full).toBe(colors[middle + sign*middle]);
        expect(fieldColor(style, sign*limit*100)).toBe(full);
        for (const level of contours) {
          const tick = Math.log1p(level/style.scale) / Math.log1p(limit/style.scale);
          expect(fieldColor(style, sign*level)).toBe(colors[middle + sign*Math.round(middle*tick)]);
        }
      }
    }
  });

  it('packs exactly the requested nucleons', () => {
    for (const [z, n] of [[1,0], [6,7], [92,146], [118,176]]) {
      const group = cluster(z,n);
      expect(group.points).toHaveLength(z+n);
      expect(group.points.filter(p => p.proton)).toHaveLength(z);
    }
  });

  it('samples a section through the selected nucleus, including after a rotation', () => {
    const region = regionFor(frame(), 0)!;
    const potential = new Float32Array([0,1,2,3,4,5,6,7]);
    const grid: Grid = { shape: [2,2,2], origin: [0,0,0], step: 1, potential };
    expect(interpolate(grid, potential, .5,.5,.5)).toBeCloseTo(3.5);
    expect(interpolate(grid, potential, 1,1,1)).toBe(7);
    expect(interpolate(grid, potential, 2,0,0)).toBeNaN();
    const view = initialView([0,0,10],[0,0,0]);
    rotate(view, .2, -.8);
    const projection = project(region, region.sites[1], view, 1.2, 900, 600);
    const value = probe(projection, { method: 'test', grid, points: new Float32Array() },
      'potential', projection.anchor.x, projection.anchor.y);
    expect(value).toBe(4);
  });
});

describe('Rhizo response binding', () => {
  afterEach(() => vi.unstubAllGlobals());
  const input = fieldRequest(regionFor(frame(), 0)!, 0, 1);
  const calculationId = 'ab'.repeat(16);
  const signal = new AbortController().signal;
  function response(extra = {}, tail = new Uint8Array()) {
    const header = new TextEncoder().encode(JSON.stringify({
      schema: input.schema, input, method: 'test', energyHartree: -1, origin: [-1,-1,-1],
      step: 1, shape: [2,2,2], pointCount: 1, cached: true, ...extra,
    }));
    const bytes = new ArrayBuffer(4 + header.length + (3 + 8 + 8) * 4 + tail.byteLength);
    const data = new DataView(bytes);
    data.setUint32(0, header.length, true);
    new Uint8Array(bytes, 4).set(header);
    for (let i = 0; i < 19; i++) data.setFloat32(4 + header.length + 4*i, i, true);
    new Uint8Array(bytes, bytes.byteLength - tail.length).set(tail);
    return bytes;
  }
  it('separates unaligned point and grid buffers, including cached calculations', () => {
    const fields = decodeFields(response(), input);
    expect(fields.cached).toBe(true);
    expect(Array.from(fields.points)).toEqual([0,1,2]);
    expect(fields.grid?.potential[0]).toBe(3);
    expect(fields.grid?.deformation?.[7]).toBe(18);
  });
  it('rejects stale geometry or state, bad data and truncated replies', () => {
    const bytes = response();
    for (const changes of [{ charge: 1 }, { multiplicity: 3 }, { positions: [...input.positions].reverse() }]) {
      expect(() => decodeFields(bytes, { ...input, ...changes })).toThrow();
    }
    expect(() => decodeFields(bytes.slice(0, -1), input)).toThrow();
    new DataView(bytes).setFloat32(bytes.byteLength - 4, NaN, true);
    expect(() => decodeFields(bytes, input)).toThrow();
  });

  it('rejects invalid, unbound, local or mis-sized continuations', () => {
    const tail = new Uint8Array(3);
    for (const continuationBytes of [null, 0, -1, 2, 4, 2.5, '3']) {
      const bytes = response({ calculationId, continuationBytes }, tail);
      expect(() => decodeFields(bytes, input, 'hosted')).toThrow();
    }
    const oversized = response({ calculationId, continuationBytes: 1_505_601 }, new Uint8Array(1_505_601));
    expect(() => decodeFields(oversized, input, 'hosted')).toThrow();
    expect(() => decodeFields(response({ continuationBytes: 3 }, tail), input, 'hosted')).toThrow();
    expect(() => decodeFields(response({ calculationId, continuationBytes: 3 }, tail), input)).toThrow();
    expect(() => decodeFields(response({ calculationId }, tail), input, 'hosted')).toThrow();
    expect(() => decodeFields(new ArrayBuffer(5_000_001), input, 'hosted')).toThrow();
  });

  it('uses the real Firebase token only for a hosted solve and sends the opaque state only with its probes', async () => {
    const tail = new Uint8Array(1_505_600).fill(255);
    tail[0] = 251;
    const continuation = Buffer.from(tail).toString('base64url');
    const bytes = response({ calculationId, continuationBytes: tail.length }, tail);
    const probes: Vec3[] = [[.5,0,0]];
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ schema: input.schema, hosted: true }))
      .mockResolvedValueOnce(new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream' } }))
      .mockResolvedValueOnce(Response.json({ schema: 'lupine.probes.v1', calculationId, probes, potential: [1], deformation: [2] }));
    vi.stubGlobal('fetch', fetch);
    const service = await rhizoAvailable(signal);
    expect(service).toBe('hosted');
    if (!service) throw new Error('Service unavailable');
    const user = { getIdToken: vi.fn(async () => 'fresh') };
    const fields = await calculate(input, signal, service, { user, isOverride: false });
    expect(fields.grid?.deformation).toHaveLength(8);
    expect(fields.grid?.deformation?.[7]).toBe(18);
    expect(JSON.stringify(fields)).not.toContain('continuation');
    const readings = await measure(fields, probes, signal);
    expect(readings.potential).toEqual([1]);
    const [status, solve, profile] = fetch.mock.calls.map(call => call[1]!);
    expect(new Headers(status.headers).has('authorization')).toBe(false);
    expect(new Headers(solve.headers).get('authorization')).toBe('Bearer fresh');
    expect(new Headers(profile.headers).has('authorization')).toBe(false);
    expect(JSON.parse(profile.body as string)).toEqual({ schema: 'lupine.probes.v1', calculationId, probes, continuation });
    fields.calculationId = 'cd'.repeat(16);
    await expect(measure(fields, probes, signal)).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('keeps local solves and probes anonymous and never sends override tokens', async () => {
    const probes: Vec3[] = [[.5,0,0]];
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ schema: input.schema }))
      .mockResolvedValueOnce(new Response(response({ calculationId }), { headers: { 'Content-Type': 'application/octet-stream' } }))
      .mockResolvedValueOnce(Response.json({ schema: 'lupine.probes.v1', calculationId, probes, potential: [1], deformation: [2] }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    vi.stubGlobal('fetch', fetch);
    const user = { getIdToken: vi.fn(async () => 'private') };
    expect(await rhizoAvailable(signal)).toBe('local');
    const fields = await calculate(input, signal, 'local', { user, isOverride: false });
    await measure(fields, probes, signal);
    expect(JSON.parse(fetch.mock.calls[2][1]!.body as string)).toEqual({ schema: 'lupine.probes.v1', calculationId, probes });
    await expect(calculate(input, signal, 'hosted', { user, isOverride: true })).rejects.toThrow(/sign in under Account/);
    await expect(calculate(input, signal, 'hosted', { user: null, isOverride: false })).rejects.toThrow(/sign in under Account/);
    expect(user.getIdToken).not.toHaveBeenCalled();
    for (const [, init] of fetch.mock.calls) expect(new Headers(init?.headers).has('authorization')).toBe(false);
  });
});
