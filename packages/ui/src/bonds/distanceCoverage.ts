import { DISTANCE_RECIPE_ID, type BondRecipeId } from '@atlas/core/bonds';
import type { BondsUpdateDetail } from '@atlas/scene';
import type { AppState } from '../store';

type DistanceState = Pick<AppState,
  'frame' | 'bondTolerance' | 'showBonds' | 'lastBondDetail' | 'hiddenAtomTypes'>;

const UPDATING = { status: 'updating', reason: 'frame', limit: 0 } as const;

/** Also covers the interval between a store change and the next scene commit. */
export function distanceCoverage(
  state: DistanceState,
  recipe: BondRecipeId | 'source' | null,
): BondsUpdateDetail['coverage'] {
  if (!state.showBonds || recipe !== DISTANCE_RECIPE_ID) return undefined;
  const detail = state.lastBondDetail;
  if (detail?.recipe !== recipe || detail.tolerance !== state.bondTolerance) return UPDATING;
  const snapshot = detail.distance;
  if (snapshot && (snapshot.frame !== state.frame ||
    snapshot.hidden !== Array.from(state.hiddenAtomTypes).sort((a, b) => a - b).join(','))) return UPDATING;
  return detail.coverage;
}

export function distanceWarning(coverage: BondsUpdateDetail['coverage']): string | null {
  if (!coverage || coverage.status === 'recovered') return null;
  if (coverage.status === 'partial') {
    return `Partial distance links. Only the first ${coverage.limit.toLocaleString()} pairs are included before filtering. Some neighbors are missing.`;
  }
  if (coverage.status === 'retrying' || coverage.status === 'updating') {
    return 'Distance links are updating. Wait for the current frame to finish.';
  }
  if (coverage.reason === 'gpu-unavailable') {
    return 'Distance links are unavailable. GPU detection could not start or finish for this frame.';
  }
  if (coverage.reason === 'work-limit') {
    return 'Distance links are unavailable. This frame exceeded the neighbor search budget.';
  }
  if (coverage.reason === 'worker') {
    return 'Distance links are unavailable. The CPU calculation failed.';
  }
  return 'Distance links are unavailable. The GPU could not supply a complete result and CPU recovery is unavailable.';
}
