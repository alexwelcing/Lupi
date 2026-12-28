import { webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseXyzText, summarizeFrames } from '@atlas/parsers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { waitFor } from '@testing-library/react';
import { captureMeasurement } from '../measurements';
import { createMeasurementRecord, measurementSource } from '../measurementRecord';
import { useStore, type LoadedFile } from '../store';
import { resetStore } from '../test-utils';
import { writeMoleculeUrl } from './browseHistory';
import { watchMeasurementLinks } from './measurementLinks';

const id = 'water';
const sourceUrl = '/gallery/curated/popular/water.xyz';
function water(): LoadedFile {
  const { frames } = parseXyzText(readFileSync(resolve('../../apps/web/public' + sourceUrl), 'utf8'));
  return {
    name: 'Water', sourceUrl, thermo: null, size: 0,
    trajectory: { frames, totalFrames: frames.length, ...summarizeFrames(frames) },
  };
}

async function urlForWater() {
  const source = measurementSource(water(), id)!;
  const angle = captureMeasurement(source.frame, 0, 'angle', [1, 0, 2]);
  return (await createMeasurementRecord(source, angle, window.location.origin))!.url;
}

let stop: (() => void) | undefined;
beforeEach(() => {
  resetStore();
  vi.stubGlobal('crypto', webcrypto);
});
afterEach(() => {
  stop?.();
  stop = undefined;
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('measurement link intake', () => {
  it('waits for the loaded frame, opens Data and drops the link when the measurement is cleared', async () => {
    const url = await urlForWater();
    window.history.replaceState({ lupiPicks: 2 }, '', url);
    stop = watchMeasurementLinks();
    useStore.getState().setLoading(true, 0);
    useStore.getState().setActiveCardId(id);
    useStore.getState().setFile(water());
    await waitFor(() => expect(useStore.getState().activePanel).toBe('telemetry'));
    expect(useStore.getState().measurement).toEqual(
      captureMeasurement(useStore.getState().file!.trajectory.frames[0]!, 0, 'angle', [1, 0, 2]),
    );
    expect(window.location.href).toBe(url);
    useStore.getState().setMeasurement(null);
    expect(window.location.search).toBe('?sim=water');
    expect(window.history.state.lupiPicks).toBe(2);
  });

  it('discards a late verification after manual picking or navigation', async () => {
    const url = await urlForWater();
    window.history.replaceState(null, '', url);
    const file = water();
    const gate = Promise.withResolvers<void>();
    const digest = webcrypto.subtle.digest.bind(webcrypto.subtle);
    const spy = vi.spyOn(webcrypto.subtle, 'digest').mockImplementationOnce(async (...args) => {
      await gate.promise;
      return digest(...args);
    });
    useStore.setState({ file, activeCardId: id, activePanel: null });
    stop = watchMeasurementLinks();
    const manual = captureMeasurement(file.trajectory.frames[0]!, 0, 'distance', [1, 2]);
    useStore.getState().setMeasurement(manual);
    expect(window.location.search).toBe('?sim=water');
    gate.resolve();
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
    await spy.mock.results[1].value;
    expect(useStore.getState().measurement).toBe(manual);
    expect(useStore.getState().activePanel).toBeNull();
    const next = new URL(url);
    next.searchParams.set('sim', 'diamond_crystal');
    writeMoleculeUrl(next, 'replace');
    expect(window.location.search).toBe('?sim=diamond_crystal');
  });

  it('switches between two links, a bad token and a plain link on the same molecule', async () => {
    const source = measurementSource(water(), id)!;
    const length = captureMeasurement(source.frame, 0, 'distance', [1, 2]);
    const second = await createMeasurementRecord(source, length, window.location.origin);
    useStore.setState({ file: water(), activeCardId: id });
    window.history.replaceState(null, '', await urlForWater());
    stop = watchMeasurementLinks();
    await waitFor(() => expect(useStore.getState().measurement?.kind).toBe('angle'));
    const navigate = (href: string) => {
      window.history.replaceState(null, '', href);
      window.dispatchEvent(new PopStateEvent('popstate'));
    };
    navigate(second!.url);
    await waitFor(() => expect(useStore.getState().measurement).toEqual(length));
    navigate('?sim=water');
    expect(useStore.getState().measurement).toBeNull();
    navigate('?sim=water&measure=invalid');
    await waitFor(() => expect(useStore.getState().measurementLinkError).toBe(true));
    navigate('?sim=water');
    expect(useStore.getState().measurementLinkError).toBe(false);
    useStore.getState().setMeasurement(length);
    navigate('?sim=water&measure=invalid');
    expect(useStore.getState().measurement).toBe(length);
  });

  it('shows a verification failure for changed coordinates without creating a ruler', async () => {
    window.history.replaceState(null, '', await urlForWater());
    const file = water();
    file.trajectory.frames[0]!.positions[0] += 0.01;
    useStore.setState({ file, activeCardId: id });
    stop = watchMeasurementLinks();
    await waitFor(() => expect(useStore.getState().measurementLinkError).toBe(true));
    expect(useStore.getState().measurement).toBeNull();
    useStore.getState().clearFile();
    expect(useStore.getState().measurementLinkError).toBe(false);
  });
});
