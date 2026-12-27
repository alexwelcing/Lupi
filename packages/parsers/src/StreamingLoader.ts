// ═══════════════════════════════════════════════════════════════════
// glimPSE — Streaming Dataset Loader
//
// Fetches .glimbin files from a remote URL using HTTP Range Requests.
// Three-phase loading:
//   1. Fetch 256-byte header → instant metadata
//   2. Fetch frame index     → timeline is ready
//   3. Fetch frames on-demand → only what the camera needs
//
// Designed for GCS + Cloudflare CDN with Bandwidth Alliance.
// A 2GB file might result in only 30MB of actual network transfer
// per user session.
// ═══════════════════════════════════════════════════════════════════

import type { Frame } from '@atlas/core/types';
import {
  HEADER_SIZE,
  FRAME_ENTRY_SIZE,
  parseHeader,
  parseFrameIndex,
  parseFrameData,
  type GlimbinHeader,
  type GlimbinIndex,
  type DatasetMeta,
  FLAG_HAS_BONDS,
} from '@atlas/core/glimbin';
import { decompressGlimbinFrame } from './decompressGlimbinFrame';

// ─── Cache & state ──────────────────────────────────────────────────

/** LRU frame cache with configurable max entries */
class FrameCache {
  private cache = new Map<number, Frame>();
  private accessOrder: number[] = [];

  constructor(private maxSize: number = 20) {}

  get(frameIndex: number): Frame | undefined {
    const frame = this.cache.get(frameIndex);
    if (frame) {
      // Move to end (most recently used)
      this.accessOrder = this.accessOrder.filter(i => i !== frameIndex);
      this.accessOrder.push(frameIndex);
    }
    return frame;
  }

  set(frameIndex: number, frame: Frame): void {
    if (this.cache.has(frameIndex)) {
      this.cache.set(frameIndex, frame);
      this.accessOrder = this.accessOrder.filter(i => i !== frameIndex);
      this.accessOrder.push(frameIndex);
      return;
    }

    // Evict oldest if at capacity
    while (this.cache.size >= this.maxSize && this.accessOrder.length > 0) {
      const evict = this.accessOrder.shift()!;
      this.cache.delete(evict);
    }

    this.cache.set(frameIndex, frame);
    this.accessOrder.push(frameIndex);
  }

  has(frameIndex: number): boolean {
    return this.cache.has(frameIndex);
  }

  delete(frameIndex: number): void {
    this.cache.delete(frameIndex);
    this.accessOrder = this.accessOrder.filter(i => i !== frameIndex);
  }

  clear(): void {
    this.cache.clear();
    this.accessOrder = [];
  }

  get size(): number {
    return this.cache.size;
  }

  /** Get all cached frame indices */
  keys(): number[] {
    return Array.from(this.cache.keys());
  }
}

// ─── Streaming Loader ───────────────────────────────────────────────

export interface StreamingLoaderEvents {
  onMetadata?: (meta: DatasetMeta) => void;
  onFrame?: (frameIndex: number, frame: Frame) => void;
  onProgress?: (phase: 'header' | 'index' | 'frame', progress: number) => void;
  onError?: (error: Error) => void;
  onTelemetry?: (stats: { bytesTransferred: number; cacheHits: number; cacheMisses: number; cacheSize: number }) => void;
}

export type StreamingLoaderFetchOptions = Pick<RequestInit, 'redirect'>;

export const DEFAULT_MAX_NON_RANGE_FALLBACK_BYTES = 64 * 1024 * 1024;

export class StreamingLoader {
  private url: string;
  private header: GlimbinHeader | null = null;
  private index: GlimbinIndex | null = null;
  private frameCache: FrameCache;
  private events: StreamingLoaderEvents;

  /** In-flight fetch requests (prevents duplicate fetches for same frame) */
  private inflight = new Map<number, Promise<Frame>>();

  /** AbortController for cancelling prefetch requests */
  private prefetchController: AbortController | null = null;

  /** Total file size, or zero when the host doesn't expose it. */
  private fileSize = 0;

  /** Fallback for static hosts that ignore Range and return the full file. */
  private fullFileBuffer: ArrayBuffer | null = null;

  // Telemetry stats
  private totalBytesTransferred = 0;
  private cacheHits = 0;
  private cacheMisses = 0;

  private fetchOptions: StreamingLoaderFetchOptions;
  private maxNonRangeFallbackBytes: number;

  constructor(
    url: string,
    events: StreamingLoaderEvents = {},
    maxCachedFrames = 20,
    fetchOptions: StreamingLoaderFetchOptions = {},
    maxNonRangeFallbackBytes = DEFAULT_MAX_NON_RANGE_FALLBACK_BYTES,
  ) {
    this.url = url;
    this.events = events;
    this.frameCache = new FrameCache(maxCachedFrames);
    this.fetchOptions = fetchOptions;
    if (!Number.isSafeInteger(maxNonRangeFallbackBytes) || maxNonRangeFallbackBytes < HEADER_SIZE) {
      throw new Error(`Invalid non-Range fallback byte budget: ${maxNonRangeFallbackBytes}`);
    }
    this.maxNonRangeFallbackBytes = maxNonRangeFallbackBytes;
  }

  private emitTelemetry() {
    this.events.onTelemetry?.({
      bytesTransferred: this.totalBytesTransferred,
      cacheHits: this.cacheHits,
      cacheMisses: this.cacheMisses,
      cacheSize: this.frameCache.size,
    });
  }

  private async fetchByteRange(start: number, end: number, signal?: AbortSignal): Promise<ArrayBuffer> {
    const expectedLength = end - start + 1;
    if (this.fullFileBuffer && this.fullFileBuffer.byteLength >= end + 1) {
      return this.fullFileBuffer.slice(start, end + 1);
    }

    const resp = await fetch(this.url, {
      headers: { Range: `bytes=${start}-${end}` },
      signal,
      ...this.fetchOptions,
    });

    if (this.fetchOptions.redirect === 'error' && resp.redirected) {
      throw new Error('Remote molecule redirects are not allowed.');
    }

    if (!resp.ok && resp.status !== 206) {
      throw new Error(`Failed to fetch glimbin bytes ${start}-${end}: ${resp.status} ${resp.statusText}`);
    }

    if (resp.status === 206) {
      const buffer = await resp.arrayBuffer();
      this.totalBytesTransferred += buffer.byteLength;
      if (buffer.byteLength !== expectedLength) {
        throw new Error(
          `Failed to fetch glimbin bytes ${start}-${end}: HTTP 206 returned ${buffer.byteLength} bytes; expected ${expectedLength}.`,
        );
      }
      if (start === 0 && end === HEADER_SIZE - 1 && this.fetchOptions.redirect !== 'error') {
        // Content-Length on a 206 describes just the slice.
        const range = /^bytes 0-(\d+)\/(\d+)$/i.exec(resp.headers?.get('Content-Range') ?? '');
        const total = Number(range?.[2]);
        if (Number(range?.[1]) === end && Number.isSafeInteger(total) && total > end) {
          this.fileSize = total;
        }
      }
      return buffer;
    }

    const contentLengthText = resp.headers?.get?.('Content-Length');
    const parsedContentLength = contentLengthText === null || contentLengthText === undefined
      ? null
      : Number(contentLengthText);
    const contentLength = parsedContentLength !== null &&
      Number.isFinite(parsedContentLength) && parsedContentLength >= 0
      ? parsedContentLength
      : null;
    const acceptRanges = resp.headers?.get?.('Accept-Ranges') ?? 'missing';
    if (
      resp.status === 200 &&
      contentLength !== null &&
      contentLength > this.maxNonRangeFallbackBytes
    ) {
      throw new Error(this.nonRangeBudgetError(contentLength, acceptRanges));
    }

    const buffer = await this.readBoundedResponse(
      resp,
      this.maxNonRangeFallbackBytes,
      contentLength,
      acceptRanges,
    );
    this.totalBytesTransferred += buffer.byteLength;

    if (buffer.byteLength === expectedLength) return buffer;

    // Some local/static hosts ignore Range and return 200 + full file. Treat
    // that as a non-streaming fallback instead of parsing/decompressing the
    // wrong bytes. This preserves correctness on simple static servers while
    // real Range-capable CDNs still use the cheap path above.
    if (resp.status === 200 && buffer.byteLength >= end + 1) {
      this.fullFileBuffer = buffer;
      return buffer.slice(start, end + 1);
    }

    throw new Error(
      `Failed to fetch glimbin bytes ${start}-${end}: received ${buffer.byteLength} bytes`,
    );
  }

  private nonRangeBudgetError(receivedBytes: number | null, acceptRanges: string): string {
    const received = receivedBytes === null
      ? 'more than the configured budget'
      : `${receivedBytes} bytes`;
    return (
      `Remote GLIMBIN hosting returned HTTP 200 without a usable byte range ` +
      `(Content-Length=${received}; Accept-Ranges=${acceptRanges}). ` +
      `The non-Range fallback is capped at ${this.maxNonRangeFallbackBytes} bytes. ` +
      `Enable HTTP Range requests or host an object no larger than that cap.`
    );
  }

  private async readBoundedResponse(
    resp: Response,
    maxBytes: number,
    contentLength: number | null,
    acceptRanges: string,
  ): Promise<ArrayBuffer> {
    if (!resp.body) {
      if (contentLength === null) {
        throw new Error(this.nonRangeBudgetError(null, acceptRanges));
      }
      const buffer = await resp.arrayBuffer();
      if (buffer.byteLength > maxBytes) {
        throw new Error(this.nonRangeBudgetError(buffer.byteLength, acceptRanges));
      }
      return buffer;
    }

    const reader = resp.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          try { await reader.cancel(); } catch { /* best effort */ }
          throw new Error(this.nonRangeBudgetError(total, acceptRanges));
        }
        chunks.push(value);
      }
    } finally {
      try { reader.releaseLock(); } catch { /* already released */ }
    }

    const joined = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      joined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return joined.buffer;
  }

  // ── Phase 1: Header ─────────────────────────────────────────────

  private async fetchFileSize(): Promise<void> {
    try {
      const headResp = await fetch(this.url, { method: 'HEAD', ...this.fetchOptions });
      if (this.fetchOptions.redirect === 'error' && headResp.redirected) {
        throw new Error('Remote molecule redirects are not allowed.');
      }
      const contentLength = headResp.headers.get('Content-Length');
      if (contentLength) this.fileSize = parseInt(contentLength, 10);
    } catch (error) {
      if (this.fetchOptions.redirect === 'error') throw error;
      // Non-fatal: we can work without knowing file size
    }
  }

  /** Fetch the 256-byte header, normally in one request. */
  async fetchHeader(): Promise<GlimbinHeader> {
    this.events.onProgress?.('header', 0);

    // Strict loads must still reject a redirect on HEAD before fetching bytes.
    const strict = this.fetchOptions.redirect === 'error';
    this.fileSize = 0;
    if (strict) await this.fetchFileSize();
    const buffer = await this.fetchByteRange(0, HEADER_SIZE - 1);
    if (!strict && !this.fileSize) {
      // A host may ignore Range or hide Content-Range behind CORS.
      if (this.fullFileBuffer) this.fileSize = this.fullFileBuffer.byteLength;
      else await this.fetchFileSize();
    }
    this.header = parseHeader(buffer);
    this.events.onProgress?.('header', 1);
    this.emitTelemetry();

    return this.header;
  }

  // ── Phase 2: Frame Index ────────────────────────────────────────

  /**
   * Fetch the frame index. Requires header to be loaded first.
   * Cost: 1 HTTP request, ~24 bytes × totalFrames transferred.
   * For 1000 frames: 24KB.
   */
  async fetchIndex(): Promise<GlimbinIndex> {
    if (!this.header) {
      throw new Error('Must call fetchHeader() before fetchIndex()');
    }

    this.events.onProgress?.('index', 0);

    const indexStart = Number(this.header.frameIndexOffset);
    const indexSize = this.header.totalFrames * FRAME_ENTRY_SIZE;
    const indexEnd = indexStart + indexSize - 1;

    const buffer = await this.fetchByteRange(indexStart, indexEnd);
    this.index = parseFrameIndex(buffer, this.header.totalFrames);
    this.events.onProgress?.('index', 1);
    this.emitTelemetry();

    // Emit full metadata now that we have header + index
    const meta = this.getMetadata();
    if (meta) this.events.onMetadata?.(meta);

    return this.index;
  }

  // ── Phase 3: Individual Frames ──────────────────────────────────

  /**
   * Fetch a single frame by index. Uses LRU cache.
   * Cost: 1 HTTP request if not cached, ~12 bytes × natoms × 3 transferred.
   */
  async fetchFrame(frameIndex: number, signal?: AbortSignal): Promise<Frame> {
    // Check cache first
    const cached = this.frameCache.get(frameIndex);
    if (cached) {
      this.cacheHits++;
      this.emitTelemetry();
      return cached;
    }
    
    this.cacheMisses++;
    this.emitTelemetry();

    // Check if already in flight
    const existing = this.inflight.get(frameIndex);
    if (existing) return existing;

    // Validate
    if (!this.header || !this.index) {
      throw new Error('Must call fetchHeader() and fetchIndex() before fetchFrame()');
    }

    if (frameIndex < 0 || frameIndex >= this.index.entries.length) {
      throw new Error(`Frame index ${frameIndex} out of range [0, ${this.index.entries.length})`);
    }

    const promise = this._doFetchFrame(frameIndex, signal);
    this.inflight.set(frameIndex, promise);

    try {
      const frame = await promise;
      this.inflight.delete(frameIndex);
      return frame;
    } catch (err) {
      this.inflight.delete(frameIndex);
      throw err;
    }
  }

  private async _doFetchFrame(frameIndex: number, signal?: AbortSignal): Promise<Frame> {
    try {
      const entry = this.index!.entries[frameIndex];
      const start = Number(entry.offset);
      const end = start + entry.compressedSize - 1;

      this.events.onProgress?.('frame', frameIndex / this.index!.entries.length);

      let buffer = await this.fetchByteRange(start, end, signal);
      this.emitTelemetry();

      // The header declares compression. Equal encoded/raw lengths do not
      // prove that the record is already raw and must not bypass decoding.
      if (this.header!.compressed) {
        buffer = await decompressGlimbinFrame(buffer, entry.rawSize);
      }

      const parsed = parseFrameData(buffer, entry.natoms, this.header!.flags);
      const frame: Frame = {
        timestep: entry.timestep,
        natoms: entry.natoms,
        // v2 records carry their own box (exact for NPT/deforming cells).
        // Legacy records fall back to the file-level frame-0 box.
        boxBounds: parsed.boxBounds ?? this.header!.boxBounds,
        boxTilt: parsed.boxTilt ?? this.header!.boxTilt,
        triclinic: parsed.triclinic ?? this.header!.triclinic,
        columns: ['id', 'type', 'x', 'y', 'z', ...parsed.properties.keys()],
        ids: parsed.ids,
        types: new Int32Array(parsed.types),
        positions: parsed.positions,
        bonds: (this.header!.flags & FLAG_HAS_BONDS) !== 0 ? parsed.bonds : new Int32Array(0),
        properties: parsed.properties,
        identity: parsed.identity,
        // GLIMBIN v2 has no type/unit semantics block. Never infer chemistry
        // or Angstrom units from the numeric buffers at the hydration seam.
        typeSemantics: { kind: 'opaque', provenance: 'legacy-unknown' },
        distanceSemantics: { kind: 'unknown', provenance: 'legacy-unknown' },
      };

      if (signal?.aborted) throw new DOMException('The operation was aborted', 'AbortError');
      this.frameCache.set(frameIndex, frame);
      this.events.onFrame?.(frameIndex, frame);
      return frame;
    } catch (error) {
      const normalized = error instanceof Error ? error : new Error(String(error));
      // Abort is caller intent, not corrupt input. Preserve cancellation and
      // keep it off the data-error channel.
      if (signal?.aborted || normalized.name === 'AbortError') throw normalized;
      this.events.onError?.(normalized);
      throw normalized;
    }
  }

  // ── Prefetch ────────────────────────────────────────────────────

  /**
   * Prefetch frames around a target index. Call this when the user
   * scrubs the timeline or when playback advances.
   *
   * @param currentFrame - The frame currently being displayed
   * @param direction - 1 for forward playback, -1 for reverse, 0 for static
   * @param lookahead - Number of frames to prefetch ahead
   */
  prefetch(currentFrame: number, direction: number = 1, lookahead: number = 5): void {
    // Cancel previous prefetch batch
    this.prefetchController?.abort();
    this.prefetchController = new AbortController();

    if (!this.index) return;

    const total = this.index.entries.length;
    const targets: number[] = [];

    if (direction >= 0) {
      // Forward: prefetch next N frames
      for (let i = 1; i <= lookahead; i++) {
        const idx = currentFrame + i;
        if (idx < total && !this.frameCache.has(idx)) {
          targets.push(idx);
        }
      }
    } else {
      // Reverse: prefetch previous N frames
      for (let i = 1; i <= lookahead; i++) {
        const idx = currentFrame - i;
        if (idx >= 0 && !this.frameCache.has(idx)) {
          targets.push(idx);
        }
      }
    }

    // Fire prefetches with low priority (background)
    const signal = this.prefetchController.signal;
    for (const target of targets) {
      this.fetchFrame(target, signal).catch(() => {
        // Prefetch failures are non-fatal (likely aborted)
      });
    }
  }

  // ── Metadata ────────────────────────────────────────────────────

  getMetadata(): DatasetMeta | null {
    if (!this.header || !this.index) return null;

    return {
      totalFrames: this.header.totalFrames,
      atomsPerFrame: this.header.atomsPerFrame,
      atomTypes: this.header.atomTypes,
      globalBounds: this.header.globalBounds,
      boxBounds: this.header.boxBounds,
      boxTilt: this.header.boxTilt,
      triclinic: this.header.triclinic,
      compressed: this.header.compressed,
      hasBonds: this.header.hasBonds,
      hasProperties: this.header.hasProperties,
      fileSize: this.fileSize,
      timesteps: this.index.entries.map(e => e.timestep),
    };
  }

  /** Check if a frame is already cached */
  isCached(frameIndex: number): boolean {
    return this.frameCache.has(frameIndex);
  }

  /** Get all cached frame indices */
  getCachedFrames(): number[] {
    return this.frameCache.keys();
  }

  /** Release a UI-evicted frame so source and resident-window ownership align. */
  releaseFrame(frameIndex: number): void {
    this.frameCache.delete(frameIndex);
  }

  /** Clear all cached frames and cancel in-flight requests */
  dispose(): void {
    this.prefetchController?.abort();
    this.frameCache.clear();
    this.inflight.clear();
    this.fullFileBuffer = null;
    this.header = null;
    this.index = null;
  }
}

// ─── URL detection ──────────────────────────────────────────────────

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
