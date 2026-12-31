import { createContext } from 'react';

/** Only an in-app handoff has a list to return to. Deep links start fresh. */
export const BrowseReturn = createContext<{ label: string; goBack(): void } | null>(null);

export { moleculeDepth, writeMoleculeUrl } from './moleculeHistory';
