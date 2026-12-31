import { createContext, type RefObject } from 'react';

/** A renderer recovery screen replaces the opening surface without
 * claiming a successful first frame or running a pending command. */
export type OpeningSurface = { id: string; close: () => void };
export const RendererFallbackContext = createContext<RefObject<OpeningSurface | null> | null>(null);
