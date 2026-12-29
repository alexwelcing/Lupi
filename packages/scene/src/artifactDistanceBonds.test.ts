import { describe, expect, it } from 'vitest';
import type { Frame } from '@atlas/core/types';
import { artifactDistanceBondSnapshot, sameArtifactBondPairs } from './artifactDistanceBonds';

function frame(positions: Float32Array): Frame {
  const natoms = positions.length / 3;
  return {
    timestep: 0, natoms, periodic: false,
    boxBounds: new Float64Array([0, 10, 0, 10, 0, 10]),
    boxTilt: new Float64Array(3), triclinic: false, columns: [],
    ids: Int32Array.from({length: natoms}, (_, i) => i + 1),
    types: new Int32Array(natoms).fill(6), positions,
    typeSemantics: {kind: 'atomic-number', provenance: 'xyz-element-token'},
    distanceSemantics: {kind: 'angstrom', provenance: 'format-convention'},
    bonds: new Int32Array(), properties: new Map(),
  };
}

describe('bounded artifact distance snapshots', () => {
  it('requires full undirected membership, rejecting duplicates or equal-count mismatches', () => {
    const p = new Int32Array([0,1,1,2]);
    expect(sameArtifactBondPairs(p,new Int32Array([2,1,1,0]),3)).toBe(true);
    expect(sameArtifactBondPairs(p,new Int32Array([0,1,0,2]),3)).toBe(false);
    expect(sameArtifactBondPairs(p,new Int32Array([0,1,1,0]),3)).toBe(false);
    expect(sameArtifactBondPairs(p,new Int32Array([0,1,1,3]),3)).toBe(false);
  });
  it('rejects periodic, source, unresolved, oversized and truncated graphs instead of pretending they are empty', () => {
    const f = frame(new Float32Array([0,0,0,1.25,0,0]));
    expect(artifactDistanceBondSnapshot(f,0.45)?.pairs).toEqual(new Int32Array([0,1]));
    expect(artifactDistanceBondSnapshot({...f,periodic:true},0.45)).toBeNull();
    expect(artifactDistanceBondSnapshot({...f,bonds:new Int32Array([0,1])},0.45)).toBeNull();
    expect(artifactDistanceBondSnapshot({...f,typeSemantics:undefined},0.45)).toBeNull();
    expect(artifactDistanceBondSnapshot(frame(new Float32Array(2001*3)),0.45)).toBeNull();
    // A compact cluster generates many more than the normal CPU output budget.
    const dense = Float32Array.from({length: 150*3},(_,i)=>i%3===0?Math.floor(i/3)*0.001:0);
    expect(artifactDistanceBondSnapshot(frame(dense),0.45)).toBeNull();
  });
  it('preserves a genuinely empty inferred graph', () => {
    expect(artifactDistanceBondSnapshot(frame(new Float32Array([0,0,0,8,0,0])),0.45)?.pairs.length).toBe(0);
  });
});
