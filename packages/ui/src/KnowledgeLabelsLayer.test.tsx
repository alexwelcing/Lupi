import ReactThreeTestRenderer from '@react-three/test-renderer/webgpu';
import { PerspectiveCamera } from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { KnowledgeLabelsLayer } from './KnowledgeLabelsLayer';
import { useStore, type KnowledgeLabel } from './store';

vi.mock('./labels/LupiText', () => ({ LupiText: () => <group name="glyph" /> }));

const labels: KnowledgeLabel[] = [{ id: 'a', kind: 'sphere', text: 'A', position: [0, 0, 0] }];
const kinds = new Set(['sphere']);
const layer = <KnowledgeLabelsLayer labels={labels} visibleKinds={kinds} style="glyph" />;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('skips camera and hover work for inactive labels, then resumes culling at the current camera', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const atlas: { labelPerf?: { renderedLabels: number } } = {};
  vi.stubGlobal('__atlas', atlas);
  const camera = new PerspectiveCamera();
  const previous = useStore.getState();
  const empty = <KnowledgeLabelsLayer labels={[]} visibleKinds={kinds} />;
  const root = await ReactThreeTestRenderer.create(empty, { camera });
  const read = vi.spyOn(camera, 'getWorldPosition');
  const tick = () => ReactThreeTestRenderer.act(async () => { await root.advanceFrames(3, 1 / 60); });
  try {
    for (const inactive of [
      empty,
      <KnowledgeLabelsLayer labels={labels} visibleKinds={kinds} visible={false} />,
      <KnowledgeLabelsLayer labels={labels} visibleKinds={new Set()} />,
    ]) {
      await root.update(inactive);
      camera.position.z++;
      await ReactThreeTestRenderer.act(() => useStore.getState().setHoveredAtom(camera.position.z));
      await tick();
      expect(read).not.toHaveBeenCalled();
      expect(atlas.labelPerf).toBeUndefined();

      await root.update(layer);
      expect(read).toHaveBeenCalled();
      expect(atlas.labelPerf?.renderedLabels).toBe(1);
      expect(root.scene.instance.getObjectByName('glyph')).toBeDefined();
      read.mockClear();
    }
    camera.position.z = previous.knowledgeLabelCullDistance + 1;
    await tick();
    expect(atlas.labelPerf?.renderedLabels).toBe(0);
    expect(root.scene.instance.getObjectByName('glyph')).toBeUndefined();
  } finally {
    await root.unmount();
    useStore.setState(previous, true);
  }
  expect(atlas.labelPerf).toBeUndefined();
});

it('preserves a newer viewer’s report during teardown', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const atlas: { labelPerf?: { renderedLabels: number } } = {};
  vi.stubGlobal('__atlas', atlas);
  const root = await ReactThreeTestRenderer.create(layer);
  const newer = { renderedLabels: 2 };
  atlas.labelPerf = newer;
  await root.unmount();
  expect(atlas.labelPerf).toBe(newer);
});
