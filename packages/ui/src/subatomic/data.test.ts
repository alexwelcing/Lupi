// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createMockFrame } from '@atlas/core/test-utils';
import { MAX_FIELD_ATOMS } from '@atlas/core/subatomic';
import { interpolate, regionFor, type Grid } from './data';
import { alignSlice, cluster, initialView, probe, project, rotate } from './projection';
import { decodeFields, fieldRequest, orbitalCount, spinFits, suggestedSpin } from './rhizo';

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
  const input = fieldRequest(regionFor(frame(), 0)!, 0, 1);
  function response() {
    const header = new TextEncoder().encode(JSON.stringify({
      schema: input.schema, input, method: 'test', energyHartree: -1, origin: [-1,-1,-1],
      step: 1, shape: [2,2,2], pointCount: 1, cached: true,
    }));
    const bytes = new ArrayBuffer(4 + header.length + (3 + 8 + 8) * 4);
    const data = new DataView(bytes);
    data.setUint32(0, header.length, true);
    new Uint8Array(bytes, 4).set(header);
    for (let i = 0; i < 19; i++) data.setFloat32(4 + header.length + 4*i, i, true);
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
});
