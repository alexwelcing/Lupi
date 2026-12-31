import { afterEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, Quaternion, Vector3 } from 'three';
import type { LupiIntent } from '@atlas/scene';
import { RigController, type RigHost, type RigStorePatch } from './rigController';
import type { CoastModel, Vec3 } from './rigApi';
import { createIsotropicCoast } from './isotropicCoast';
import { createGestureMachine, wheelZoomFactor } from './gestureArbiter';
import { GESTURE } from './gestureTokens';
import { IDENTITY_FRAMING, liveClientPoint, reportViewFraming } from './viewInset';

function makeRig({ coast = true, glides = true }: { coast?: boolean; glides?: boolean } = {}) {
  const store = { position: [0, 0, 10] as Vec3, target: [0, 0, 0] as Vec3, preset: 'iso' };
  const writes: RigStorePatch[] = [];
  const intents: LupiIntent[] = [];
  const host: RigHost = {
    readStore: () => ({ position: [...store.position] as Vec3, target: [...store.target] as Vec3, preset: store.preset }),
    writeStore: (patch) => {
      writes.push(patch);
      store.position = patch.cameraPosition;
      store.target = patch.cameraTarget;
      if (patch.cameraPreset) store.preset = patch.cameraPreset;
    },
    emit: (intent) => intents.push(intent),
    coastEnabled: () => coast,
    glidesAnimate: () => glides,
    viewport: () => ({ left: 0, top: 0, width: 800, height: 600 }),
  };
  const camera = new PerspectiveCamera(50, 800 / 600, 0.1, 1000);
  camera.position.set(0, 0, 10);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const rig = new RigController(camera, host, { target: [0, 0, 0] });
  rig.setLimits(2, 60);
  return { rig, camera, store, writes, intents, host };
}

/** Step frames of `dt` until the rig is at rest; returns the seconds it took. */
function runToRest(rig: RigController, dt: number, maxS = 10): number {
  let t = 0;
  while (rig.isBusy() && t < maxS) {
    rig.frame(dt);
    t += dt;
  }
  return t;
}

function upDotY(camera: PerspectiveCamera): number {
  return new Vector3(0, 1, 0).applyQuaternion(camera.quaternion).y;
}

/** Level: the camera's right vector is horizontal and its up points up. */
function isLevel(camera: PerspectiveCamera): boolean {
  const right = new Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
  return Math.abs(right.y) < 1e-3 && upDotY(camera) > 0;
}

describe('RigController', () => {
  it('sleeps during a stationary press or drag and resumes on the next pan', () => {
    const { rig, writes } = makeRig();
    rig.beginGesture();
    expect(rig.isBusy()).toBe(true);
    expect(rig.needsFrame()).toBe(false);
    rig.startDrag();
    for (const dx of [20, 30]) {
      rig.panBy(dx, 0);
      expect(rig.needsFrame()).toBe(true);
      rig.frame(1/60);
      expect(rig.needsFrame()).toBe(false);
      expect(rig.isBusy()).toBe(true);
      expect(writes).toHaveLength(0);
    }
    rig.endDrag(null);
    rig.endGesture();
    runToRest(rig, 1/60);
    expect(writes).toHaveLength(1);
    expect(rig.needsFrame()).toBe(false);
  });

  it('wakes for the final drag pose and wheel input without redrawing a stationary press', () => {
    const { rig, host, camera } = makeRig();
    let wakes = 0;
    host.wake = () => { wakes++; };
    rig.setEnabled(true);
    rig.setCoastModel(null);
    expect(wakes).toBe(0);
    rig.beginGesture();
    expect(wakes).toBe(0);
    rig.startDrag();
    rig.panBy(40, 0);
    rig.endDrag(null);
    rig.endGesture();
    expect(wakes).toBe(1);
    rig.frame(1 / 60);
    const atRelease = camera.position.clone();
    expect(atRelease.x).not.toBe(0);
    rig.wheelZoom(0.8, 400, 300);
    expect(wakes).toBe(2);
    rig.frame(1 / 60);
    expect(camera.position.z).toBeLessThan(atRelease.z);
  });

  it('coasts the same at 30, 60 and 120 Hz', () => {
    const runs = [1 / 30, 1 / 60, 1 / 120].map((dt) => {
      const { rig, camera } = makeRig();
      rig.fling([0.8, 3, 0.4]);
      const seconds = runToRest(rig, dt);
      return { seconds, dt, q: camera.quaternion.clone(), p: camera.position.clone() };
    });
    for (const run of runs) {
      expect(run.seconds).toBeLessThan(4);
      const angle = (2 * Math.acos(Math.min(1, Math.abs(run.q.dot(runs[2].q)))) * 180) / Math.PI;
      expect(angle).toBeLessThan(0.5);
      expect(Math.abs(run.seconds - runs[2].seconds)).toBeLessThanOrEqual(1 / 30 + 1e-9);
    }
  });

  it('writes the store once per gesture, at rest, and not at release', () => {
    const { rig, writes, intents } = makeRig();
    rig.beginGesture();
    rig.startDrag();
    for (let i = 0; i < 6; i += 1) {
      rig.orbitBy(20, 0);
      rig.frame(1 / 60);
    }
    rig.endDrag({ vx: 1500, vy: 0 });
    rig.endGesture();
    rig.frame(1 / 60);
    expect(rig.isMoving()).toBe(true);
    expect(writes).toHaveLength(0);
    runToRest(rig, 1 / 60);
    expect(writes).toHaveLength(1);
    expect(writes[0].cameraPreset).toBe('free');
    expect(rig.restCount()).toBe(1);
    expect(intents.filter((i) => i.type === 'camera.rest')).toHaveLength(1);
  });

  it('adopts an external camera write and drops its own coast', () => {
    const { rig, camera, writes } = makeRig();
    rig.fling([0, 4, 0]);
    rig.frame(1 / 60);
    rig.frame(1 / 60);
    camera.position.set(5, 5, 5);
    rig.frame(1 / 60);
    expect(rig.isMoving()).toBe(false);
    expect(rig.isBusy()).toBe(false);
    expect(camera.position.toArray()).toEqual([5, 5, 5]);
    const forward = new Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    expect(forward.dot(new Vector3(-5, -5, -5).normalize())).toBeCloseTo(1, 9);
    // A target-only move (AnomalyTracker) turns the camera to face it.
    rig.target.set(1, 0, 0);
    rig.frame(1 / 60);
    const facing = new Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    expect(facing.dot(new Vector3(1, 0, 0).sub(camera.position).normalize())).toBeCloseTo(1, 9);
    expect(writes).toHaveLength(0);
  });

  it('glides to a store pose within 0.8 s and lands on exactly the snap pose', () => {
    const { rig, camera, writes, store } = makeRig();
    // A UI preset writes the store first; CameraManager then asks for the glide.
    store.position = [10, 0, 0];
    rig.glideTo({ position: [10, 0, 0], target: [0, 0, 0] });
    rig.frame(1 / 60);
    expect(camera.position.x).toBeLessThan(10);
    const seconds = runToRest(rig, 1 / 60);
    expect(seconds).toBeLessThanOrEqual(0.8);
    expect(camera.position.toArray()).toEqual([10, 0, 0]);
    const snap = new PerspectiveCamera();
    snap.position.set(10, 0, 0);
    snap.lookAt(0, 0, 0);
    expect(camera.quaternion.equals(snap.quaternion)).toBe(true);
    // The store already holds that pose: no second write.
    expect(writes).toHaveLength(0);
  });

  it('cuts glides under Still and survives the top preset', () => {
    const { rig, camera } = makeRig({ glides: false });
    rig.glideTo({ position: [0, 12, 0], target: [0, 0, 0] });
    expect(camera.position.toArray()).toEqual([0, 12, 0]);
    for (const v of [...camera.position.toArray(), ...camera.quaternion.toArray()]) expect(Number.isFinite(v)).toBe(true);
    const animated = makeRig();
    animated.rig.glideTo({ position: [0, 12, 0], target: [0, 0, 0] });
    runToRest(animated.rig, 1 / 60);
    for (const v of animated.camera.quaternion.toArray()) expect(Number.isFinite(v)).toBe(true);
  });

  it('comes to rest level after a coast that tumbles over the pole', () => {
    const { rig, camera, writes } = makeRig();
    rig.fling([5, 0, 0]);
    let minUp = 1;
    for (let t = 0; t < 1.5; t += 1 / 60) {
      rig.frame(1 / 60);
      minUp = Math.min(minUp, upDotY(camera));
    }
    expect(minUp).toBeLessThan(0); // it really went upside down
    runToRest(rig, 1 / 60);
    expect(isLevel(camera)).toBe(true);
    expect(writes).toHaveLength(1);
    const q = new Quaternion();
    const snap = new PerspectiveCamera();
    snap.position.fromArray(writes[0].cameraPosition);
    snap.lookAt(new Vector3().fromArray(writes[0].cameraTarget));
    q.copy(snap.quaternion);
    expect(camera.quaternion.equals(q)).toBe(true);
  });

  it('rests inside the pole cap on the pose a store snap reproduces', () => {
    const { rig, camera, writes } = makeRig();
    camera.rotateZ(0.5); // rolled, then tumbled up onto the pole
    camera.updateMatrixWorld();
    rig.frame(1 / 60); // adopted
    rig.fling([3.2, 0, 0]);
    for (let i = 0; i < 2000 && Math.abs(rig.viewDir().y) <= 0.999; i += 1) rig.frame(1 / 240);
    expect(Math.abs(rig.viewDir().y)).toBeGreaterThan(0.999);
    const before = camera.quaternion.clone();
    rig.settleNow();
    expect(writes).toHaveLength(1);
    const snap = new PerspectiveCamera();
    snap.position.fromArray(writes[0].cameraPosition);
    snap.lookAt(new Vector3().fromArray(writes[0].cameraTarget));
    expect(camera.quaternion.angleTo(snap.quaternion)).toBeLessThan(1e-6);
    expect(camera.quaternion.angleTo(before)).toBeLessThan(0.1); // a tilt, not a spin
  });

  it('catches a coast and announces the catch', () => {
    const { rig, intents } = makeRig();
    rig.fling([0, 4, 0]);
    rig.frame(1 / 60);
    expect(rig.isMoving()).toBe(true);
    rig.catch();
    expect(rig.isMoving()).toBe(false);
    expect(intents.some((i) => i.type === 'camera.catch')).toBe(true);
  });

  it('hands a coast in flight to a model registered mid-coast', () => {
    const { rig } = makeRig();
    rig.fling([0, 4, 0]);
    for (let i = 0; i < 6; i += 1) rig.frame(1 / 60);
    const inner = createIsotropicCoast();
    const begun: Vec3[] = [];
    const model: CoastModel = { ...inner, begin: (w) => { begun.push(w); inner.begin(w); } };
    rig.setCoastModel(model);
    expect(begun).toHaveLength(1);
    expect(begun[0][0]).toBeCloseTo(0, 6);
    expect(begun[0][1]).toBeGreaterThan(3);
    expect(begun[0][2]).toBeCloseTo(0, 6);
    expect(rig.isMoving()).toBe(true);
  });
});

// A point on the target plane of the initial camera at (0,0,10).
function atPixel(camera: PerspectiveCamera, x: number, y: number) {
  const point = new Vector3(x / 400 - 1, 1 - y / 300, 0.5).unproject(camera);
  const factor = 10 / (10 - point.z);
  return point.sub(camera.position).multiplyScalar(factor).add(camera.position);
}

function expectPixel(camera: PerspectiveCamera, point: Vector3, x: number, y: number) {
  const projected = point.clone().project(camera);
  expect((1 + projected.x) * 400).toBeCloseTo(x, 5);
  expect((1 - projected.y) * 300).toBeCloseTo(y, 5);
}

describe('zoom demand', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('sleeps between wheel ticks and commits once after the last visible tick', () => {
    vi.useFakeTimers();
    const { rig, host, writes, camera } = makeRig();
    const wake = vi.fn();
    host.wake = wake;
    const point = atPixel(camera, 520, 190);
    for (let tick = 0; tick < 13; tick++) {
      rig.wheelZoom(0.95, 520, 190);
      expect(rig.needsFrame()).toBe(true);
      rig.frame(tick ? 0.125 : 1);
      expect(rig.isBusy()).toBe(true);
      expect(rig.needsFrame()).toBe(false);
      vi.advanceTimersByTime(125);
      expect(wake).toHaveBeenCalledTimes(tick + 1);
    }
    expect(writes).toHaveLength(0);
    vi.advanceTimersByTime(25);
    expect(wake).toHaveBeenCalledTimes(14);
    // A shared scheduler can supply only the last frame's delta.
    rig.frame(1 / 60);
    expect(rig.isBusy()).toBe(false);
    expect(writes).toHaveLength(1);
    expect(camera.position.distanceTo(rig.target)).toBeCloseTo(10 * 0.95 ** 13, 8);
    expectPixel(camera, point, 520, 190);
  });

  it('cancels a pending wake on capture, external writes and disposal', () => {
    vi.useFakeTimers();
    const { rig, host, writes, camera } = makeRig();
    const wake = vi.fn();
    host.wake = wake;
    for (const action of ['capture', 'external', 'dispose']) {
      rig.wheelZoom(0.9, 400, 300);
      rig.frame(1 / 60);
      expect(rig.needsFrame()).toBe(false);
      if (action === 'capture') rig.settleNow();
      else if (action === 'external') {
        camera.position.z = 15;
        rig.controls.update();
      } else rig.dispose();
      wake.mockClear();
      vi.advanceTimersByTime(200);
      expect(wake).not.toHaveBeenCalled();
      expect(writes).toHaveLength(1);
    }
  });

  it('continues drawing for a soft-limit rebound', () => {
    vi.useFakeTimers();
    const { rig, host, camera, writes } = makeRig();
    host.wake = vi.fn();
    rig.beginGesture();
    rig.startDrag();
    rig.zoomBy(Math.log(0.1), 630, 230);
    rig.frame(1 / 60);
    rig.endDrag(null);
    rig.endGesture();
    rig.frame(1 / 60);
    expect(rig.needsFrame()).toBe(true);
    runToRest(rig, 1 / 60);
    expect(camera.position.distanceTo(rig.target)).toBeCloseTo(2, 8);
    expect(writes).toHaveLength(1);
  });

  it('wakes immediately if a changed limit requires a rebound during the quiet period', () => {
    vi.useFakeTimers();
    const { rig, host, camera } = makeRig();
    host.wake = vi.fn();
    rig.wheelZoom(0.5, 400, 300);
    rig.frame(1 / 60);
    expect(rig.needsFrame()).toBe(false);
    rig.setLimits(6, 60);
    expect(host.wake).toHaveBeenCalledTimes(2);
    expect(rig.needsFrame()).toBe(true);
    runToRest(rig, 1 / 60);
    expect(camera.position.distanceTo(rig.target)).toBeCloseTo(6, 8);
  });
});

describe('screen-anchored navigation', () => {
  it('counts wheel quiet time from the first draw after an idle gap', () => {
    const { rig, camera, writes } = makeRig();
    rig.wheelZoom(0.9, 520, 190);
    rig.frame(1);
    expect(writes).toHaveLength(0);
    rig.wheelZoom(0.9, 520, 190);
    runToRest(rig, 1 / 60);
    expect(writes).toHaveLength(1);
    expect(camera.position.distanceTo(rig.target)).toBeCloseTo(8.1, 8);
  });

  it('takes over from an animated zoom at the displayed scale when a drag starts', () => {
    const { rig, camera } = makeRig();
    const point = atPixel(camera, 600, 120);
    rig.zoomToward(600, 120, 0.5);
    rig.frame(1 / 60);
    const caught = camera.position.distanceTo(rig.target);
    expect(caught).toBeGreaterThan(5);
    expect(caught).toBeLessThan(10);
    rig.beginGesture();
    rig.startDrag();
    rig.panBy(30, -20);
    rig.frame(0.3);
    rig.endDrag(null);
    rig.endGesture();
    runToRest(rig, 1 / 60);
    expectPixel(camera, point, 630, 100);
    expect(camera.position.distanceTo(rig.target)).toBeCloseTo(caught, 8);
  });

  it('anchors on the eventual screen position while a phone sheet is opening', () => {
    const { host, camera, rig } = makeRig();
    host.liveClientPoint = liveClientPoint;
    reportViewFraming(IDENTITY_FRAMING, { x: 0, y: 100, scale: 2 / 3 });
    try {
      const point = atPixel(camera, 325, 225);
      rig.wheelZoom(0.75, 350, 350);
      camera.setViewOffset(800, 600, -200, -300, 1200, 900);
      runToRest(rig, 1 / 60);
      expectPixel(camera, point, 350, 350);
    } finally {
      reportViewFraming(IDENTITY_FRAMING, IDENTITY_FRAMING);
    }
  });

  it('responds on the first draw and reverses exactly without a trailing zoom', () => {
    const { rig, camera, writes } = makeRig();
    const point = atPixel(camera, 650, 150);
    const factor = wheelZoomFactor(-100, 0, false, 600);
    rig.wheelZoom(factor, 650, 150);
    rig.frame(1 / 120);
    expect(camera.position.distanceTo(rig.target)).toBeCloseTo(10 * factor, 8);
    expectPixel(camera, point, 650, 150);
    rig.wheelZoom(1 / factor, 650, 150);
    rig.frame(1 / 60);
    expect(camera.position.distanceTo(rig.target)).toBeCloseTo(10, 8);
    expectPixel(camera, point, 650, 150);
    expect(writes).toHaveLength(0);
    runToRest(rig, 1 / 60);
    expect(writes).toHaveLength(1);
    expect(camera.position.distanceTo(new Vector3(0, 0, 10))).toBeLessThan(1e-8);
  });

  it('keeps the anchor of each wheel tick when the cursor moves between draws', () => {
    const replay = (batched: boolean) => {
      const { rig, camera } = makeRig();
      rig.wheelZoom(0.5, 200, 300);
      if (!batched) rig.frame(0.15);
      rig.wheelZoom(2, 400, 300);
      rig.frame(0.3);
      runToRest(rig, 1 / 60);
      // Zooming out around the centre preserves the first shift.
      expectPixel(camera, new Vector3(), 500, 300);
      return rig.pose();
    };
    expect(replay(true)).toEqual(replay(false));
  });

  it('holds the pointer at a zoom limit and immediately frees a reverse tick', () => {
    const { rig, camera } = makeRig();
    const point = atPixel(camera, 700, 110);
    for (let tick = 0; tick < 40; tick++) rig.wheelZoom(0.7, 700, 110);
    rig.frame(0.3);
    expect(camera.position.distanceTo(rig.target)).toBeCloseTo(2, 8);
    rig.wheelZoom(1.1, 700, 110);
    rig.frame(1 / 90);
    expect(camera.position.distanceTo(rig.target)).toBeCloseTo(2.2, 8);
    runToRest(rig, 1 / 60);
    expectPixel(camera, point, 700, 110);
  });

  it.each([true, false])('tracks a moving two-finger midpoint through a phone inset (batched %s)', batched => {
    const { rig, camera, writes } = makeRig();
    camera.zoom = 1.4;
    camera.setViewOffset(800, 600, -200, -250, 1200, 900);
    const point = atPixel(camera, 350, 250);
    const machine = createGestureMachine(GESTURE, {
      emit: () => {}, verb: () => 'orbit', canManipulate: () => true,
      isMoving: () => false, isIdle: () => !rig.isBusy(), catchMotion: () => rig.catch(),
      beginGesture: () => rig.beginGesture(), endGesture: () => rig.endGesture(),
      startDrag: () => rig.startDrag(), endDrag: v => rig.endDrag(v),
      panBy: (x, y) => rig.panBy(x, y), zoomBy: (f, x, y) => rig.zoomBy(f, x, y),
      orbitBy: (x, y) => rig.orbitBy(x, y), dollyBy: y => rig.dollyBy(y),
    });
    const touch = (id: number, x: number, y: number, t: number) =>
      ({ id, x, y, t, pointerType: 'touch' as const, button: 0, shiftKey: false });
    machine.down(touch(1, 300, 250, 0));
    machine.down(touch(2, 400, 250, 1));
    machine.move(touch(2, 460, 300, 10));
    if (!batched) rig.frame(1 / 60);
    machine.move(touch(1, 290, 300, 22));
    if (!batched) rig.frame(1 / 30);
    // A slow frame can put the final displacement on pointerup itself.
    machine.up(touch(2, 490, 300, 34));
    machine.up(touch(1, 290, 300, 40));
    runToRest(rig, 0.25);
    expect(camera.position.distanceTo(rig.target)).toBeCloseTo(5, 8);
    expectPixel(camera, point, 390, 300);
    expect(writes).toHaveLength(1);
  });

  it.each([true, false])('keeps an off-centre pinch anchored on return from the soft limit (capture %s)', capture => {
    const { rig, camera } = makeRig();
    const point = atPixel(camera, 630, 230);
    rig.beginGesture();
    rig.startDrag();
    rig.zoomBy(Math.log(0.1), 630, 230);
    rig.frame(1 / 60);
    rig.endDrag(null);
    rig.endGesture();
    if (capture) rig.settleNow();
    else runToRest(rig, 1 / 30);
    expect(camera.position.distanceTo(rig.target)).toBeCloseTo(2, 8);
    expectPixel(camera, point, 630, 230);
  });
});
