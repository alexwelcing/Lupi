import type { Trajectory } from '@atlas/core/types';
import type { FieldLayer } from '../subatomic/fieldSlice';
import type { ViewerCommand } from '../app/ViewerCommandDeck';
import { markArrivalSeen } from '../play/arrivalRules';
import { hasFirstFrame, onFirstFrame } from '../relay/firstFrame';
import { useStore } from '../store';
import { openMolecule } from '../viewer/openMolecule';

export type HeaderCommand = 'share' | 'save' | 'account';
export interface AtomAction { atom: number; annotate?: boolean; focus?: boolean }
export type DirectCommand = Exclude<ViewerCommand, 'science'> | HeaderCommand
  | 'subatomic' | 'play' | AtomAction
  | { key: string; metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean };

type Vec3 = [number, number, number];
export interface DirectPose {
  cameraPosition: Vec3;
  cameraTarget: Vec3;
  cameraFov: number;
  cameraViewportAspect: number;
  selectedAtom?: number | null;
  fieldLayer?: FieldLayer;
}

export interface DirectViewRequest {
  id: string;
  source: Blob;
  pose: () => DirectPose;
  command?: DirectCommand;
  isCurrent?: () => boolean;
}

// Store writes replace these arrays. Only the exact pose and selection
// handed over by the opening canvas bypass the usual refit and auto-focus.
const positions = new WeakSet<Vec3>();
const selections = new WeakSet<number[]>();
export const isDirectPose = (position: Vec3) => positions.has(position);
export const isDirectSelection = (selection: number[]) => selections.has(selection);

// The map doubles as the load token. A failed first frame must never keep
// the trajectory alive after the user opens another file.
let pending = new WeakMap<Trajectory, { command?: DirectCommand; fieldLayer?: FieldLayer }>();

export function clearDirectView() {
  pending = new WeakMap();
}

/** Load through the regular parser and apply the latest pose after setFile
 * has finished fitting the gallery molecule. ViewerApp adopts this file. */
export async function prepareDirectView(request: DirectViewRequest): Promise<Trajectory | null> {
  clearDirectView();
  const ticket = pending;
  const isCurrent = () => ticket === pending && (request.isCurrent?.() ?? true);
  if (!isCurrent()) return null;
  const { id, source, command } = request;
  const result = await openMolecule({ kind: 'gallery', id, source, history: 'none', isCurrent });
  const { activeCardId, file } = useStore.getState();
  if (!isCurrent()) return null;
  if (!result.ok) throw new Error(result.message);
  if (!file || activeCardId !== id) return null;

  markArrivalSeen(id);
  return adoptDirectPose(file.trajectory, request.pose, command);
}

/** A local file already belongs to the store. Only the controls and camera
 * change hands. Ignore stale callbacks without sampling or freezing a newer view. */
export function adoptDirectPose(trajectory: Trajectory, pose: DirectViewRequest['pose'], command?: DirectCommand) {
  if (useStore.getState().file?.trajectory !== trajectory) return null;
  const { cameraPosition, cameraTarget, cameraFov, cameraViewportAspect, selectedAtom, fieldLayer } = pose();
  const atomAction = typeof command === 'object' && 'atom' in command;
  const pick = atomAction ? command.atom : selectedAtom;
  const valid = pick != null && Number.isInteger(pick) && pick >= 0 && pick < (trajectory.frames[0]?.natoms ?? 0);
  const selectedAtoms = valid ? [pick] : [];
  positions.add(cameraPosition);
  if (valid) selections.add(selectedAtoms);
  useStore.setState({
    cameraPosition, cameraTarget, cameraFov, cameraViewportAspect, cameraPreset: 'free', selectedAtoms,
  });
  const action = valid || !atomAction ? command : undefined;
  if (action !== undefined || fieldLayer) pending.set(trajectory, { command: action, fieldLayer });
  return trajectory;
}

/** The frame can precede the React effect. Consume once in either order,
 * never against another file or a StrictMode remount. */
export function onDirectCommand(trajectory: Trajectory | undefined, run: (command: DirectCommand) => void,
  restoreField?: (layer: FieldLayer) => void) {
  if (!trajectory || !pending.has(trajectory)) return;
  let stop: (() => void) | undefined;
  const deliver = (key: object) => {
    if (key !== trajectory) return;
    stop?.();
    const request = pending.get(trajectory);
    if (!request) return;
    pending.delete(trajectory);
    if (useStore.getState().file?.trajectory !== trajectory) return;
    if (request.fieldLayer) restoreField?.(request.fieldLayer);
    if (request.command !== undefined) run(request.command);
  };
  if (hasFirstFrame(trajectory)) return deliver(trajectory);
  stop = onFirstFrame(deliver);
  return stop;
}
