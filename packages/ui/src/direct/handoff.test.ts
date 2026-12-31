// @vitest-environment node
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useStore } from '../store';
import { markFirstFrame } from '../relay/firstFrame';
import {
  adoptDirectPose, clearDirectView, isDirectPose, isDirectSelection, onDirectCommand, prepareDirectView,
  type DirectPose,
} from './handoff';

const xyz = readFileSync(new URL('../../../../apps/web/public/gallery/curated/popular/water.xyz', import.meta.url), 'utf8');
const source = new Blob([xyz]);
const pose = (): DirectPose => ({
  cameraPosition: [3.25, -5, 2], cameraTarget: [0.25, 0.5, 1],
  cameraFov: 50, cameraViewportAspect: 1.6,
});

beforeEach(() => {
  useStore.getState().reset();
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  clearDirectView();
  vi.unstubAllGlobals();
});

it('adopts the latest panned pose and pick from the original XYZ bytes without refetching', async () => {
  const current = pose();
  const opening = prepareDirectView({ id: 'water', source, pose: () => current, command: { atom: 0 } });
  current.cameraTarget = [1, -2, 0.5];
  const trajectory = await opening;
  expect(fetch).not.toHaveBeenCalled();
  expect(trajectory?.frames[0]?.natoms).toBe(3);
  const state = useStore.getState();
  expect(state.file?.sourceUrl).toMatch(/\/water\.xyz$/);
  expect(state.file?.size).toBe(source.size);
  expect(state).toMatchObject({ ...current, cameraPreset: 'free', selectedAtoms: [0], activeCardId: 'water' });
  expect(isDirectPose(state.cameraPosition)).toBe(true);
  expect(isDirectSelection(state.selectedAtoms)).toBe(true);
  expect(isDirectPose([...state.cameraPosition])).toBe(false);
  expect(isDirectSelection([0])).toBe(false);

  const run = vi.fn();
  const stop = onDirectCommand(trajectory!, run);
  markFirstFrame({});
  expect(run).not.toHaveBeenCalled();
  markFirstFrame(trajectory!);
  stop?.();
  onDirectCommand(trajectory!, run);
  expect(run).toHaveBeenCalledExactlyOnceWith({ atom: 0 });
});

it('delivers a command once if the first frame beats the React effect', async () => {
  const trajectory = await prepareDirectView({
    id: 'water', source, pose: () => ({ ...pose(), selectedAtom: 1 }), command: 'save',
  });
  const { selectedAtoms } = useStore.getState();
  expect(selectedAtoms).toEqual([1]);
  expect(isDirectSelection(selectedAtoms)).toBe(true);
  markFirstFrame(trajectory!);
  const run = vi.fn();
  onDirectCommand(trajectory!, run);
  onDirectCommand(trajectory!, run);
  expect(run).toHaveBeenCalledExactlyOnceWith('save');
});

it('allows a same-id retry to win without clearing the new file or replaying the old pick', async () => {
  const first = prepareDirectView({ id: 'water', source, pose, command: { atom: 0 } });
  const next = prepareDirectView({ id: 'water', source, pose, command: { atom: 3 } });
  expect(await first).toBeNull();
  const trajectory = await next;
  expect(trajectory).toBeTruthy();
  expect(useStore.getState().file?.trajectory).toBe(trajectory);
  expect(useStore.getState().selectedAtoms).toEqual([]);
  const run = vi.fn();
  markFirstFrame(trajectory!);
  onDirectCommand(trajectory!, run);
  expect(run).not.toHaveBeenCalled();
});

it('does not install a stale file or replay a canceled command', async () => {
  const opening = prepareDirectView({ id: 'water', source, pose, command: 'save' });
  clearDirectView();
  expect(await opening).toBeNull();
  expect(useStore.getState()).toMatchObject({ file: null, loading: false, activeCardId: null });

  const trajectory = await prepareDirectView({ id: 'water', source, pose, command: 'share' });
  const run = vi.fn();
  const stop = onDirectCommand(trajectory!, run);
  clearDirectView();
  markFirstFrame(trajectory!);
  stop?.();
  expect(run).not.toHaveBeenCalled();
});

it.each([undefined, 'visuals'] as const)('restores the active field once alongside a %s request', async command => {
  const trajectory = await prepareDirectView({
    id: 'water', source, command, pose: () => ({ ...pose(), selectedAtom: 2, fieldLayer: 'potential' }),
  });
  const run = vi.fn(), restore = vi.fn();
  onDirectCommand(trajectory!, run, restore);
  expect(restore).not.toHaveBeenCalled();
  markFirstFrame(trajectory!);
  onDirectCommand(trajectory!, run, restore);
  expect(restore).toHaveBeenCalledExactlyOnceWith('potential');
  expect(useStore.getState().selectedAtoms).toEqual([2]);
  if (command) expect(run).toHaveBeenCalledExactlyOnceWith(command);
  else expect(run).not.toHaveBeenCalled();
});

it('keeps a parsed file and refuses to transfer its pose to a later file', async () => {
  const original = await prepareDirectView({ id: 'water', source, pose });
  const file = useStore.getState().file!;
  const latest = { ...pose(), cameraTarget: [1, 2, 3] as [number, number, number] };
  const sample = vi.fn(() => latest);
  expect(adoptDirectPose(original!, sample, 'camera')).toBe(original);
  expect(useStore.getState().file).toBe(file);
  expect(useStore.getState().cameraTarget).toBe(latest.cameraTarget);
  const run = vi.fn();
  onDirectCommand(original!, run);
  markFirstFrame(original!);
  expect(run).toHaveBeenCalledExactlyOnceWith('camera');

  useStore.getState().clearFile();
  expect(adoptDirectPose(original!, sample, 'save')).toBeNull();
  expect(sample).toHaveBeenCalledOnce();
});
