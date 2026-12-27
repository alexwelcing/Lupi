/** A question follows one gallery pick into the viewer. Ordinary search results,
 * shared links and later loads of the same structure stay unprompted. */
export const HOME_QUESTIONS = {
  water: 'Is water straight or bent?',
  caffeine: 'How many nitrogen atoms can you find?',
  alanine_dipeptide: 'Where are the two amide bonds?',
} as const;
export type HomeGuideId = keyof typeof HOME_QUESTIONS;

let pending: HomeGuideId | null = null;

export function startHomeGuide(id: HomeGuideId) {
  pending = id;
}

export function cancelHomeGuide() {
  pending = null;
}

export function takeHomeGuide(activeCardId: string | null) {
  const id = pending;
  pending = null;
  return id === activeCardId ? id : null;
}
