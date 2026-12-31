export type ViewerOpenRequest =
  | {
      kind: 'gallery';
      id: string;
      history?: 'push' | 'replace' | 'none';
      /** Reuse the original gallery response already fetched by the direct viewer. */
      source?: Blob;
      isCurrent?: () => boolean;
      expectedAtoms?: number;
      maxAtoms?: number;
      includeScience?: boolean;
    }
  | { kind: 'url'; url: string; title?: string; history?: 'push' | 'replace' | 'none'; strictRemote?: boolean }
  | { kind: 'saved-view'; slug: string };

export type ViewerOpenResult =
  | { ok: true; fileName: string; atomCount: number }
  | { ok: false; message: string };
