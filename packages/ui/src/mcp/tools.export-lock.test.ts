// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMockTrajectory } from '@atlas/core/test-utils';
import { bindAssetExport, handleExportAsset } from './tools';
import { useStore } from '../store';
import { runStoreExport } from './exportAsset';

afterEach(() => {
  vi.useRealTimers();
  useStore.getState().clearExportRequest();
});

describe('MCP export request ownership', () => {
  it('rejects a molecule change while the export code loads', async () => {
    const module = await import('./exportAsset');
    let release!: (value: typeof module) => void;
    const loading = new Promise<typeof module>((resolve) => { release = resolve; });
    bindAssetExport(() => loading);
    const file = { name: 'first.xyz', size: 1, trajectory: createMockTrajectory(1, 4) };
    const exportViewerAsset = vi.fn();
    const previous = useStore.getState().file;
    try {
      useStore.setState({ file });
      const pending = handleExportAsset({ id: 'pending', tool: 'lupi.export_asset', arguments: {} });
      useStore.setState({ file: { ...file, name: 'second.xyz' } });
      release({ ...module, exportViewerAsset });
      await expect(pending).rejects.toThrow('loaded molecule changed');
      expect(exportViewerAsset).not.toHaveBeenCalled();
    } finally {
      useStore.setState({ file: previous });
    }
  });

  it('removes an unclaimed request when no mounted exporter starts it', async () => {
    vi.useFakeTimers();
    const pending = runStoreExport({ type: 'image', format: 'png' }, 1_000);
    const rejection = expect(pending).rejects.toThrow('Timed out waiting for viewer export');

    await vi.advanceTimersByTimeAsync(1_000);
    await rejection;

    expect(useStore.getState().exportRequest.type).toBeNull();
  });

  it('retains the lock after timeout while an async encoder still owns it', async () => {
    vi.useFakeTimers();
    const pending = runStoreExport({ type: 'usdz', format: 'usdz' }, 1_000);
    const ownedRequest = useStore.getState().exportRequest;
    ownedRequest.onStart?.();
    const rejection = expect(pending).rejects.toThrow('Timed out waiting for viewer export');

    await vi.advanceTimersByTimeAsync(1_000);
    await rejection;

    expect(useStore.getState().exportRequest).toBe(ownedRequest);
    // A late encoder callback is ignored by the timed-out promise; the mounted
    // ExportManager remains responsible for clearing its own request in finally.
    ownedRequest.onComplete?.(false);
    expect(useStore.getState().exportRequest).toBe(ownedRequest);
  });
});
