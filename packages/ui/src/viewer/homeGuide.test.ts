import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Group } from 'three';
import { beginCaptureRender, beginRecording } from '@atlas/scene';
import { parseXyzText } from '@atlas/parsers';
import { describe, expect, it } from 'vitest';
import { EXAMPLES } from '../gallery/catalog';
import { resolveMeasurementAtomIndices } from '../measurements';
import { registerGuideHighlights } from './guideCapture';
import { guideTargets } from './guideTargets';
import { cancelHomeGuide, startHomeGuide, takeHomeGuide, type HomeGuideId } from './homeGuide';

function load(id: HomeGuideId) {
  const entry = EXAMPLES.find(item => item.id === id)!;
  return parseXyzText(readFileSync(resolve('../../apps/web/public', entry.file), 'utf8')).frames[0];
}

describe('homepage questions', () => {
  it('only hands off once, to the requested gallery pick', () => {
    startHomeGuide('water');
    expect(takeHomeGuide('water')).toBe('water');
    expect(takeHomeGuide('water')).toBeNull();
    startHomeGuide('water');
    expect(takeHomeGuide('caffeine')).toBeNull();
    expect(takeHomeGuide('water')).toBeNull();
    startHomeGuide('water');
    cancelHomeGuide();
    expect(takeHomeGuide('water')).toBeNull();
  });

  it('measures the gallery H–O–H angle at the oxygen', () => {
    const frame = load('water');
    const guide = guideTargets('water', frame)!;
    expect(resolveMeasurementAtomIndices(frame, 0, guide.paths[0])).toEqual([1, 0, 2]);
    expect(guide.answer).toContain('104.0°');
  });

  it('marks exactly the four nitrogen atoms in caffeine', () => {
    expect(guideTargets('caffeine', load('caffeine'))?.atoms).toEqual([2, 3, 4, 5]);
  });

  it('marks only the two amide C–N pairs in capped L-alanine', () => {
    const frame = load('alanine_dipeptide');
    const guide = guideTargets('alanine_dipeptide', frame)!;
    expect(guide.paths.map(path => resolveMeasurementAtomIndices(frame, 0, path))).toEqual([[2, 7], [3, 6]]);
    expect(guideTargets('alanine_dipeptide', load('caffeine'))).toBeNull();
  });
});

describe('temporary guide highlights', () => {
  it.each(['still', 'video'])('stays hidden when the %s finishes first, including a remount', (first) => {
    const old = new Group();
    const current = new Group();
    const off = registerGuideHighlights(old);
    const video = beginRecording();
    const still = beginCaptureRender();
    expect(old.visible).toBe(false);
    off();
    const unmount = registerGuideHighlights(current);
    try {
      expect(current.visible).toBe(false);
      const [finish, last] = first === 'still' ? [still, video] : [video, still];
      finish();
      finish();
      expect(current.visible).toBe(false);
      last();
      expect(current.visible).toBe(true);
    } finally {
      still();
      video();
      unmount();
    }
  });

  it('leaves illustrative playback alone and preserves an already hidden group', () => {
    const group = new Group();
    const off = registerGuideHighlights(group);
    const stop = beginRecording({ illustrative: true });
    try {
      expect(group.visible).toBe(true);
      group.visible = false;
      beginCaptureRender()();
      expect(group.visible).toBe(false);
    } finally {
      stop();
      off();
    }
  });
});
