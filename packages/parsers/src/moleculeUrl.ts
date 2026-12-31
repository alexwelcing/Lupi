import type { StreamingLoaderFetchOptions } from './StreamingLoader';

/** Check if a URL points to a .glimbin file */
export function isGlimbinUrl(url: string): boolean {
  try {
    const pathname = new URL(url, 'http://localhost').pathname;
    return pathname.endsWith('.glimbin');
  } catch {
    return url.endsWith('.glimbin');
  }
}

/** Check if a URL points to a known monolithic text molecule format. */
export function isKnownLegacyMoleculeUrl(url: string): boolean {
  const legacyExt = /\.(?:xyz|extxyz|dump|lammpstrj|lammps|data|lmp|log)(?:$|[?#])/i;
  try {
    const parsed = new URL(url, 'http://localhost');
    return legacyExt.test(parsed.pathname);
  } catch {
    return legacyExt.test(url);
  }
}

/**
 * Auto-detect whether a URL is a .glimbin (streaming) or a raw text file
 * (legacy monolithic parse). Returns the appropriate loader.
 */
export async function autoDetectLoader(
  url: string,
  fetchOptions: StreamingLoaderFetchOptions = {},
): Promise<'streaming' | 'legacy'> {
  if (isGlimbinUrl(url)) return 'streaming';
  if (isKnownLegacyMoleculeUrl(url)) return 'legacy';

  // Probe the first 4 bytes to check for GLIM magic
  try {
    const resp = await fetch(url, {
      headers: { Range: 'bytes=0-3' },
      ...fetchOptions,
    });
    if (fetchOptions.redirect === 'error' && resp.redirected) {
      throw new Error('Remote molecule redirects are not allowed.');
    }
    if (resp.ok || resp.status === 206) {
      const buffer = await resp.arrayBuffer();
      const magic = new Uint8Array(buffer);
      if (magic[0] === 0x47 && magic[1] === 0x4C && magic[2] === 0x49 && magic[3] === 0x4D) {
        return 'streaming';
      }
    }
  } catch (error) {
    if (fetchOptions.redirect === 'error') throw error;
    // Can't probe — fall back to legacy
  }

  return 'legacy';
}
