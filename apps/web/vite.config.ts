import { directControls } from './directControls';
import { MOLECULE_PAGE_IDS } from '../../packages/ui/src/moleculePage/pages';
import { createServer, defineConfig, normalizePath, type Plugin } from 'vite';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { TRACKER_SOURCE } from '../mcp-worker/src/audience-tracker';
import { minify } from 'terser';
import { tsImport } from 'tsx/esm/api';
import react from '@vitejs/plugin-react';
import { wgslVitePlugin } from 'vgpu/client';
import wasm from 'vite-plugin-wasm';
import topLevelAwait from 'vite-plugin-top-level-await';
import path from 'path';
import fs from 'fs';
import { execFileSync } from 'node:child_process';

const FULL_GIT_SHA_PATTERN = /^[0-9a-f]{40}$/i;

const webResolve = {
  dedupe: ['three', '@react-three/fiber', '@react-three/drei', '@react-three/tsl', 'react', 'react-dom', 'zustand'],
  alias: {
    '@atlas/core': path.resolve(__dirname, '../../packages/core/src'),
    '@atlas/parsers': path.resolve(__dirname, '../../packages/parsers/src'),
    'atlas-parsers': path.resolve(__dirname, '../../packages/parsers/pkg'),
    '@atlas/renderer': path.resolve(__dirname, '../../packages/renderer/src'),
    '@atlas/scene': path.resolve(__dirname, '../../packages/scene/src'),
    '@atlas/ui': path.resolve(__dirname, '../../packages/ui/src'),
  },
};

/** Only Home requests this string. The same index.html also serves viewer links. */
export function homeMarkupPlugin(command: 'build' | 'serve') {
  const name = 'virtual:lupi-home';
  const resolved = '\0' + name;
  return {
    name: 'lupi-home-markup',
    resolveId(id: string) {
      if (id === name) return resolved;
    },
    async load(id: string) {
      if (id !== resolved) return;
      // Vite resolves imports in dead branches in dev. Keep HMR on the live tree.
      if (command === 'serve') return 'export default "";';
      // Use Vite's JSX, CSS and import.meta.env handling in memory, without
      // loading this config again, opening a port or starting a file watcher.
      const server = await createServer({
        configFile: false, root: __dirname, publicDir: false, appType: 'custom',
        resolve: webResolve, optimizeDeps: { noDiscovery: true },
        server: { middlewareMode: true, hmr: false, watch: null },
      });
      try {
        const { LandingShell } = await server.ssrLoadModule('@atlas/ui/LandingShell');
        const html = renderToString(createElement(LandingShell, { onEnterViewer() {} }));
        return `export default ${JSON.stringify(html)};`;
      } finally {
        await server.close();
      }
    },
  } satisfies Plugin;
}

/** Limit only Fiber's dynamic catalogue. Renderers, shaders, exporters and
 * the catalogue itself still import from the same unmodified Three module. */
export function fiberCataloguePlugin() {
  return {
    name: 'lupi-fiber-catalogue',
    apply: 'build' as const,
    enforce: 'pre' as const,
    resolveId(id: string, importer?: string) {
      if (id === 'three/webgpu' && importer?.endsWith('/@react-three/fiber/dist/chunks/webgpu.mjs')) {
        return path.resolve(__dirname, 'src/fiberCatalogue.ts');
      }
    },
  } satisfies Plugin;
}

function repositoryHeadSha(): string | undefined {
  try {
    return execFileSync('git', ['rev-parse', '--verify', 'HEAD'], {
      cwd: __dirname,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim().toLowerCase();
  } catch {
    return undefined;
  }
}

/**
 * React 19.2's development build emits a Performance "Components" measure for
 * every render and includes changed-prop details. Molecular frames contain
 * large typed arrays, so a playing trajectory can make Chromium clone and
 * retain hundreds of megabytes of diagnostic detail until the preview fails
 * with `DataCloneError: ... out of memory`.
 *
 * Disable those React-only development tracks before React initializes. The
 * real in-app telemetry and production bundle are unaffected, and developers
 * can explicitly opt back into a short profiling session with
 * `?reactProfile=1`.
 */
export function reactPerformanceTrackGuardPlugin() {
  return {
    name: 'lupi-react-performance-track-guard',
    apply: 'serve' as const,
    transformIndexHtml: {
      order: 'pre' as const,
      handler() {
        return [{
          tag: 'script',
          injectTo: 'head-prepend' as const,
          children: `(() => {
  if (new URLSearchParams(window.location.search).get('reactProfile') === '1') return;
  if (typeof console.timeStamp !== 'function') return;
  Object.defineProperty(console, 'timeStamp', {
    configurable: true,
    writable: true,
    value: undefined,
  });
  window.__lupiReactPerformanceTracksDisabled = true;
})();`,
        }];
      },
    },
  };
}

/** Attach the same cookieless, first-party tracker to every built HTML entry. */
export function audienceScriptPlugin() {
  return {
    name: 'lupi-cookieless-audience',
    apply: 'build' as const,
    async generateBundle() {
      const { code } = await minify(TRACKER_SOURCE, { ecma: 2015, compress: { passes: 2 } });
      if (!code) throw new Error('Could not bundle the audience script');
      this.emitFile({ type: 'asset', fileName: 'audience.js', source: code });
    },
    transformIndexHtml: {
      // Keep document.currentScript for the collector URL. A delayed request
      // must not hold up module execution or DOMContentLoaded.
      order: 'post' as const,
      handler() {
        return [{
          tag: 'script',
          injectTo: 'head-prepend' as const,
          attrs: {
            async: true,
            src: '/audience.js',
            'data-site': 'lupi',
            'data-endpoint': '/api/audience/events',
          },
        }];
      },
    },
  } satisfies Plugin;
}

/** Resolve the exact identity Vite will compile into browser renderer code. */
export function resolveLupiBrowserBuildSha(
  command: 'build' | 'serve',
  environment: NodeJS.ProcessEnv = process.env,
  readHead: () => string | undefined = repositoryHeadSha,
): string | undefined {
  const requested = environment.VITE_LUPI_BUILD_SHA?.trim().toLowerCase();
  if (requested && !FULL_GIT_SHA_PATTERN.test(requested)) {
    throw new Error('VITE_LUPI_BUILD_SHA must be an exact 40-hex Git SHA.');
  }
  if (command === 'serve') return requested || undefined;

  const head = readHead()?.trim().toLowerCase();
  if (head && !FULL_GIT_SHA_PATTERN.test(head)) {
    throw new Error('git rev-parse HEAD did not return an exact 40-hex Git SHA.');
  }
  if (requested && head && requested !== head) {
    throw new Error(
      `VITE_LUPI_BUILD_SHA ${requested} does not match the checked-out Git HEAD ${head}.`,
    );
  }
  const resolved = requested || head;
  if (!resolved) {
    throw new Error(
      'Production web builds require VITE_LUPI_BUILD_SHA or a readable exact Git HEAD.',
    );
  }
  return resolved;
}

/**
 * Gallery Asset Upload Plugin
 *
 * Provides a dev-server endpoint that receives exported image/GLB blobs
 * from the BatchAssetGenerator and writes them directly to the public
 * gallery directories. This avoids 300+ manual downloads.
 *
 * POST /api/gallery-assets/upload
 * Body: multipart/form-data with fields:
 *   - id: gallery example id
 *   - type: 'snapshot' | 'model'
 *   - file: Blob
 */
function galleryAssetUploadPlugin() {
  return {
    name: 'gallery-asset-upload',
    configureServer(server: any) {
      server.middlewares.use('/api/gallery-assets/upload', async (req: any, res: any) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('Method not allowed');
          return;
        }

        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', () => {
          try {
            const buffer = Buffer.concat(chunks);
            const contentType = req.headers['content-type'] || '';

            if (!contentType.includes('multipart/form-data')) {
              res.statusCode = 400;
              res.end('Expected multipart/form-data');
              return;
            }

            const boundary = contentType.split('boundary=')[1];
            if (!boundary) {
              res.statusCode = 400;
              res.end('Missing boundary');
              return;
            }

            const parts = parseMultipart(buffer, boundary);
            const idField = parts.find((p: any) => p.name === 'id');
            const typeField = parts.find((p: any) => p.name === 'type');
            const fileField = parts.find((p: any) => p.filename);

            if (!idField || !typeField || !fileField) {
              res.statusCode = 400;
              res.end('Missing required fields');
              return;
            }

            const id = idField.data.toString('utf-8').trim();
            const type = typeField.data.toString('utf-8').trim();
            const ext = type === 'snapshot' ? 'jpg' : 'glb';

            const outDir = path.resolve(
              __dirname,
              type === 'snapshot' ? '../../public/gallery/snapshots' : '../../public/gallery/models'
            );
            fs.mkdirSync(outDir, { recursive: true });

            const outPath = path.join(outDir, `${id}.${ext}`);
            fs.writeFileSync(outPath, fileField.data);

            console.log(`[gallery-assets] ${type === 'snapshot' ? '📸' : '📦'} ${id}.${ext} (${(fileField.data.length / 1024).toFixed(1)} KB)`);

            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ success: true, path: outPath, size: fileField.data.length }));
          } catch (err: any) {
            console.error('[gallery-assets] Upload error:', err.message);
            res.statusCode = 500;
            res.end(JSON.stringify({ success: false, error: err.message }));
          }
        });
      });
    },
  };
}

/**
 * External-Hosted Asset Pruning Plugin
 *
 * Some trajectory payloads are too large for Workers static assets (25 MiB per
 * file) or are intended to live in object storage. The dev server still serves
 * them from /public/ for offline work, but production builds must not ship them
 * in dist. The Cloudflare Worker proxies these paths from object storage.
 *
 * The explicit Cloudflare list lives next to this config so Wrangler dry-runs
 * stay deployable without removing local development fixtures.
 */
function pruneExternalHostedAssets() {
  const STASH_LISTS = [
    path.resolve(__dirname, 'public/gallery/open_data/.gcs-hosted.json'),
    path.resolve(__dirname, 'cloudflare-assets-exclude.json'),
  ];
  return {
    name: 'prune-external-hosted-assets',
    apply: 'build' as const,
    closeBundle() {
      const distDir = path.resolve(__dirname, 'dist');
      let removed = 0;
      for (const listPath of STASH_LISTS) {
        if (!fs.existsSync(listPath)) continue;
        const parsed: unknown = JSON.parse(fs.readFileSync(listPath, 'utf-8'));
        if (!Array.isArray(parsed) || !parsed.every((entry) => typeof entry === 'string')) {
          throw new Error(`${listPath} must contain an array of relative asset paths`);
        }
        const list = [...new Set(parsed)];
        if (list.length !== parsed.length) throw new Error(`${listPath} contains duplicate asset paths`);
        for (const rel of list) {
          if (
            rel.length === 0 || path.isAbsolute(rel) || rel.includes('\\') || rel.includes('?') || rel.includes('#') ||
            rel.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')
          ) {
            throw new Error(`${listPath} contains unsafe asset path: ${rel}`);
          }
          const p = path.resolve(distDir, ...rel.split('/'));
          const relativeToDist = path.relative(distDir, p);
          if (relativeToDist.startsWith('..') || path.isAbsolute(relativeToDist)) {
            throw new Error(`${listPath} asset path escapes dist: ${rel}`);
          }
          if (fs.existsSync(p)) {
            fs.unlinkSync(p);
            removed++;
          }
        }
      }
      if (removed > 0) {
        console.log(`[prune-external-hosted-assets] excluded ${removed} files from dist (served from object storage at runtime)`);
      }
    },
  };
}

// The three home filters are synchronous, including the first keystroke.
// Ship only their result lists. Development and tests use the live source.
function finderChipsPlugin(): Plugin {
  const file = path.resolve(__dirname, '../../packages/ui/src/landing/finderChips.ts');
  return {
    name: 'lupi-finder-chips',
    apply: 'build',
    async load(id) {
      if (id !== normalizePath(file)) return;
      const { CHIPS } = await tsImport(file, import.meta.url) as typeof import('../../packages/ui/src/landing/finderChips');
      return `export const CHIPS = ${JSON.stringify(CHIPS)};`;
    },
  };
}

// Use the actual workspace parser and bond graph in Node, outside the
// browser module graph. The same files are available under Vite dev.
function directModelsPlugin(): Plugin {
  const files = new Map<string, string>();
  return {
    name: 'lupi-direct-models',
    async config() {
      const script = path.resolve(__dirname, '../../scripts/direct-models.mts');
      const { directModels } = await tsImport(script, import.meta.url) as typeof import('../../scripts/direct-models.mts');
      const { models, elements, hash } = directModels(path.resolve(__dirname, 'public'));
      for (const [id, json] of models) files.set(`direct/${id}-${hash}.json`, json);
      const index = [hash, ...models.keys()].join(' ');
      return { define: {
        __LUPI_DIRECT_INDEX__: JSON.stringify(index),
        __LUPI_DIRECT_ELEMENTS__: JSON.stringify(elements),
      } };
    },
    generateBundle() {
      for (const [fileName, source] of files) this.emitFile({ type: 'asset', fileName, source });
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const source = files.get(req.url?.slice(1) ?? '');
        if (!source) return next();
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(source);
      });
    },
  };
}

/**
 * Molecule pages and gallery opening poses.
 *
 * The build writes the zero-canvas pages (/m/<id>), their cards and desk
 * models into dist after `vite build` (scripts/generate-molecule-pages.mts).
 * The dev server renders the same artifacts on request from the same modules,
 * so /m/caffeine works under `pnpm dev` too, with the page script hot from
 * src/molecule.ts.
 */
function moleculePagesPlugin() {
  const repoRoot = path.resolve(__dirname, '../..');
  const buildModule = path.resolve(repoRoot, 'scripts/molecule-pages/build.mts');
  return {
    name: 'lupi-molecule-pages',
    async config() {
      // An immediate keyboard pick needs the pose before any art has loaded.
      // Keep the full public manifest for the Worker and external clients.
      const mod = await tsImport(buildModule, import.meta.url) as typeof import('../../scripts/molecule-pages/build.mts');
      const site = mod.loadMoleculeSite(repoRoot);
      const { pages } = mod.moleculeManifest(site, false);
      if (pages.length !== MOLECULE_PAGE_IDS.length || pages.some((p, i) => p.id !== MOLECULE_PAGE_IDS[i])) {
        throw new Error('Molecule poses must match the gallery page order.');
      }
      const poses = pages.map(p => [...p.pose, p.inkRadius, p.fit]);
      return { define: {
        __LUPI_INK_TILES__: JSON.stringify(poses),
        __LUPI_PAGE_IDS__: JSON.stringify(MOLECULE_PAGE_IDS.join(' ')),
      } };
    },
    configureServer(server: any) {
      let site: any = null;
      const load = async () => {
        const mod = await server.ssrLoadModule(buildModule);
        site ??= mod.loadMoleculeSite(repoRoot);
        return { mod, site };
      };
      const send = (res: any, type: string, body: string | Uint8Array) => {
        res.statusCode = 200;
        res.setHeader('Content-Type', type);
        res.setHeader('Cache-Control', 'no-cache');
        res.end(body);
      };
      server.middlewares.use(async (req: any, res: any, next: any) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next();
        const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
        const page = pathname.match(/^\/m\/([a-z0-9_]+)\/?$/);
        const card = pathname.match(/^\/og\/m\/([a-z0-9_]+)(-ink\.svg|-ink\.json|\.png)$/);
        const desk = pathname.match(/^\/ar\/([a-z0-9_]+)\.(usdz|glb)$/);
        const index = pathname === '/m' || pathname === '/m/';
        const manifest = pathname === '/m/manifest.json';
        if (!page && !card && !desk && !index && !manifest) return next();
        try {
          const { mod, site: loaded } = await load();
          if (manifest) return send(res, 'application/json; charset=utf-8', JSON.stringify(mod.moleculeManifest(loaded, true), null, 2));
          if (page || index) {
            const raw = fs.readFileSync(path.resolve(__dirname, 'molecule.html'), 'utf8');
            const template = await server.transformIndexHtml('/molecule.html', raw);
            const ctx = mod.pageContext(loaded, { cards: true });
            const html = page ? mod.moleculePageHtml(loaded, template, page[1], ctx) : mod.moleculeIndexHtml(loaded, template, ctx);
            return html ? send(res, 'text/html; charset=utf-8', html) : next();
          }
          const record = loaded.byId.get((card ?? desk)![1]);
          if (!record) return next();
          if (card?.[2] === '-ink.svg') return send(res, 'image/svg+xml; charset=utf-8', mod.moleculeInkSvg(record));
          if (card?.[2] === '-ink.json') return send(res, 'application/json; charset=utf-8', mod.moleculeInkJson(record));
          if (card) {
            const png = await mod.moleculeCardPng(loaded, record);
            return png ? send(res, 'image/png', png) : next();
          }
          const deskModule = await server.ssrLoadModule(path.resolve(repoRoot, 'scripts/molecule-pages/desk.mts'));
          const models = await deskModule.buildDeskModels(record);
          return desk![2] === 'usdz'
            ? send(res, 'model/vnd.usdz+zip', models.usdz)
            : send(res, 'model/gltf-binary', models.glb);
        } catch (error: any) {
          server.config.logger.warn(`[molecule-pages] ${pathname}: ${error?.message ?? error}`);
          return next();
        }
      });
    },
  };
}

/**
 * Lupi Daily in development.
 *
 * The build writes /daily/, /daily/<date>, /daily/text, the puzzle files and
 * the share cards into dist after `vite build`
 * (scripts/generate-daily-pages.mts). The dev server renders the same
 * artifacts on request from the same modules, with the page script hot from
 * src/daily.ts. Date pages and cards answer for any date from No. 1 on.
 */
function dailyDevPlugin() {
  const repoRoot = path.resolve(__dirname, '../..');
  const buildModule = path.resolve(repoRoot, 'scripts/daily/build.mts');
  return {
    name: 'lupi-daily-dev',
    apply: 'serve' as const,
    configureServer(server: any) {
      let site: any = null;
      const load = async () => {
        const mod = await server.ssrLoadModule(buildModule);
        site ??= mod.loadDailySite(repoRoot);
        return { mod, site };
      };
      const send = (res: any, type: string, body: string | Uint8Array) => {
        res.statusCode = 200;
        res.setHeader('Content-Type', type);
        res.setHeader('Cache-Control', 'no-cache');
        res.end(body);
      };
      server.middlewares.use(async (req: any, res: any, next: any) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next();
        const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
        const home = pathname === '/daily' || pathname === '/daily/';
        const text = pathname === '/daily/text';
        const date = pathname.match(/^\/daily\/(\d{4}-\d{2}-\d{2})\/?$/);
        const puzzle = pathname.match(/^\/daily\/p\/([a-f0-9]+)\.json$/);
        const pool = pathname === '/daily/pool.json';
        const schedule = pathname === '/daily/schedule.json';
        const card = pathname.match(/^\/og\/daily(?:\/(\d{4}-\d{2}-\d{2}))?\.jpg$/);
        if (!home && !text && !date && !puzzle && !pool && !schedule && !card) return next();
        try {
          const { mod, site: loaded } = await load();
          if (pool) return send(res, 'application/json; charset=utf-8', mod.dailyPoolJson(loaded));
          if (schedule) return send(res, 'application/json; charset=utf-8', mod.dailyScheduleJson(loaded));
          if (puzzle) {
            const json = mod.dailyPuzzleJson(loaded, puzzle[1]);
            return json ? send(res, 'application/json; charset=utf-8', json) : next();
          }
          if (card) {
            const jpeg = await mod.dailyCardJpeg(loaded, card[1] ?? null);
            return jpeg ? send(res, 'image/jpeg', jpeg) : next();
          }
          const raw = fs.readFileSync(path.resolve(__dirname, 'daily.html'), 'utf8');
          const template = await server.transformIndexHtml('/daily.html', raw);
          const today = mod.buildToday();
          const span = mod.dailyWindow(today);
          const ctx = mod.dailyContext(loaded, { lastPage: span.lastPage, cards: new Set(span.cards), genericCard: true });
          const html = mod.dailyPageHtml(loaded, template, home ? 'home' : text ? 'text' : date![1], ctx);
          return html ? send(res, 'text/html; charset=utf-8', html) : next();
        } catch (error: any) {
          server.config.logger.warn(`[daily] ${pathname}: ${error?.message ?? error}`);
          return next();
        }
      });
    },
  };
}

function parseMultipart(buffer: Buffer, boundary: string): any[] {
  const parts: any[] = [];
  const boundaryBuffer = Buffer.from(`--${boundary}`);
  let start = buffer.indexOf(boundaryBuffer);
  while (start !== -1) {
    let end = buffer.indexOf(boundaryBuffer, start + boundaryBuffer.length);
    if (end === -1) break;
    const part = buffer.slice(start + boundaryBuffer.length, end);
    const headerEnd = part.indexOf('\r\n\r\n');
    if (headerEnd === -1) { start = end; continue; }
    const headers = part.slice(0, headerEnd).toString('utf-8');
    const data = part.slice(headerEnd + 4, part.length - 2); // strip trailing \r\n

    const nameMatch = headers.match(/name="([^"]+)"/);
    const filenameMatch = headers.match(/filename="([^"]+)"/);

    parts.push({
      name: nameMatch ? nameMatch[1] : undefined,
      filename: filenameMatch ? filenameMatch[1] : undefined,
      data,
    });
    start = end;
  }
  return parts;
}

export default defineConfig(({ command }) => ({
  define: {
    __LUPI_DIRECT_CONTROLS__: JSON.stringify(directControls()),
    // Never let an unpinned production bundle fall back to a mutable module
    // URL. Development intentionally receives an empty value unless pinned.
    'import.meta.env.VITE_LUPI_BUILD_SHA': JSON.stringify(
      resolveLupiBrowserBuildSha(command) ?? '',
    ),
    // URL-authored MCP commands are a localhost preview/debug affordance.
    // Enable the documented dev workflow without requiring an undiscoverable
    // shell variable; production builds remain fail-closed.
    'import.meta.env.VITE_MCP_URL_AUTORUN': JSON.stringify(
      command === 'serve' ? (process.env.VITE_MCP_URL_AUTORUN ?? 'true') : 'false',
    ),
  },
  // Clean public routes like /scenes/1m-copper-lattice need bundle assets to
  // resolve from the site root after the server falls back to index.html.
  base: '/',
  plugins: [
    homeMarkupPlugin(command),
    fiberCataloguePlugin(),
    reactPerformanceTrackGuardPlugin(),
    audienceScriptPlugin(),
    react(),
    wgslVitePlugin({ minify: true }),
    galleryAssetUploadPlugin(),
    directModelsPlugin(),
    finderChipsPlugin(),
    moleculePagesPlugin(),
    dailyDevPlugin(),
    pruneExternalHostedAssets(),
  ],
  // The WASM parsers live ONLY inside web workers (parse/transcode workers),
  // and vite-plugin-wasm needs top-level-await for the wasm glue. Scoping both
  // plugins to the worker build keeps top-level-await OFF the main graph — the
  // TLA transform was statically sequencing chunk init and dragging the
  // three/R3F vendor chunk onto the landing entry. The main thread imports no
  // .wasm and uses no top-level await, so it needs neither plugin.
  worker: {
    format: 'es',
    plugins: () => [wasm(), topLevelAwait()],
  },
  resolve: webResolve,
  optimizeDeps: {
    exclude: ['atlas-parsers'],
    // drei 11's `/webgpu` entry uses top-level await. Dependency pre-bundling
    // defaults to an older browser target, where esbuild rejects TLA and the
    // dev server cannot serve the viewer. Match the build target instead.
    esbuildOptions: {
      target: 'esnext',
    },
  },
  build: {
    target: 'esnext',
    // Modern browsers preload natively. Older ones still load every module
    // via its import without a page-wide MutationObserver emulating this hint.
    modulePreload: { polyfill: false },
    // Spend the extra minification time once on the build runner. This
    // shrinks both the first interactive view and the deferred WebGPU code.
    minify: 'terser',
    terserOptions: { compress: { passes: 2 } },
    sourcemap: false,
    // Kept tight on purpose: a chunk over this size is a signal to split, not
    // something to silence. (Was 3000, which hid the 2.6MB App chunk entirely.)
    chunkSizeWarningLimit: 800,
    rollupOptions: {
      // Three pages: the app (index.html) and the templates of the zero-canvas
      // molecule pages (molecule.html) and of Lupi Daily (daily.html), which
      // scripts/generate-molecule-pages.mts and generate-daily-pages.mts fill
      // once per page and then remove.
      input: {
        index: path.resolve(__dirname, 'index.html'),
        molecule: path.resolve(__dirname, 'molecule.html'),
        daily: path.resolve(__dirname, 'daily.html'),
      },
      output: {
        // Each dynamic import embeds its dependency filenames in the caller.
        // Keep the entry points and the molecule page's preload groups named.
        chunkFileNames: ({ name, isDynamicEntry }) =>
          isDynamicEntry || /^(vendor-|App$|openMolecule$|store$)/.test(name)
            ? 'assets/[name]-[hash].js' : 'assets/[hash].js',
        assetFileNames: asset => asset.names.some(name => name.endsWith('.css') && !/^(App|openMolecule|vendor-)/.test(name))
          ? 'assets/[hash][extname]' : 'assets/[name]-[hash][extname]',
        manualChunks(id) {
          // Vite's dynamic-import preload helper (__vitePreload) is imported by
          // the entry AND every dynamic chunk, so Rollup hoists it to a shared
          // chunk — and it was landing INSIDE vendor-react-three, which forced
          // the landing entry to static-import that chunk (dragging three onto
          // the marketing critical path) purely to get the helper. Pin it to a
          // tiny dedicated chunk so the entry imports ~nothing and three stays
          // an App-only dependency.
          // Shared startup helpers must not import the entry that loads
          // them. Otherwise every change to a lazy import invalidates
          // cached copies of all the modules that depend on the entry.
          if (id.includes('vite/preload-helper') ||
              /\/(camera\/fitSphere|hooks\/mobile|settingsStorage|relay\/baton|direct\/bridge)\.ts$/.test(id)) {
            return 'vendor-preload';
          }
          // The live tile relay needs preview URLs without React or routing.
          if (/\/relay\/(preview\.ts|firstFrame\.ts|relay\.css)$/.test(id)) return 'relay-preview';
          // These small controllers always run together on Home. Keep the
          // shared motion math separate for viewers that never visit Home.
          if (/\/landing\/(hero\/(preview|buckyStage|c60Hero\.data)|inkImages|siteControls)\.ts$/.test(id)) {
            return 'home-controls';
          }
          // Keep the React relay and routing helpers out of direct links.
          if (/\/(viewer\/viewerRoutes|relay\/(rendererFallback|RelayPlate))\.tsx?$/.test(id)) {
            return 'viewer-routing';
          }
          // Keep the reusable camera and raster code in one network request.
          // The broad city match below would also match releaseVelocity.ts.
          if (/\/(gestureArbiter|gestureTokens|releaseVelocity|isotropicCoast|moleculeRaster|scaleReading)\.ts$/.test(id)) {
            return 'navigation';
          }
          if (id.includes('music_room')) return 'env-music-room';
          if (id.includes('living_room')) return 'env-living-room';
          if (id.includes('city')) return 'env-city';
          if (id.includes('park')) return 'env-park';

          if (id.includes('node_modules')) {
            // The viewer renders through WebGPURenderer (with its WebGL2
            // fallback), so the node-material/WebGPU half of three is a viewer
            // dependency now. Keep it in its own chunk next to three's shared
            // core (three.core.js); neither may reach the landing entry.
            // Only the core builds go to vendor-three. The addons
            // (examples/jsm) go with the WebGPU half because some import
            // three/webgpu (drei's inspector runtime pulls in one that patches
            // WebGPURenderer.prototype.init). With an addon in vendor-three,
            // the two chunks imported each other and the viewer import threw a
            // TDZ ReferenceError. Chunk imports now only run webgpu → core.
            // Pure matrix and quaternion math for the standalone inspector.
            if (id.includes('/node_modules/three/src/')) return 'inspector-math';
            if (id.includes('/node_modules/three/')) {
              if (/\/build\/three\.(core|module)(\.min)?\.js$/.test(id)) return 'vendor-three';
              // Keep optional formats out of renderer startup. Three and drei
              // would otherwise each pull some decoders into their vendor chunks.
              if (id.endsWith('/loaders/EXRLoader.js')) return 'env-exr';
              if (id.endsWith('/objects/GroundedSkybox.js')) return 'env-ground';
              if (id.endsWith('/libs/fflate.module.js')) return 'model-compression';
              if (id.includes('/exporters/') || /\/(HDRCubeTexture|UltraHDR)Loader\.js$/.test(id)) return;
              return 'vendor-three-webgpu';
            }
            // Keep the whole @react-three family (fiber/drei/tsl) in one chunk:
            // they cross-reference, so splitting drei out creates a circular
            // chunk. The real win for this stack is route-level lazy loading
            // (deferred Phase 1), not finer vendor slicing.
            if (id.includes('/node_modules/@react-three/')) return 'vendor-react-three';
            if (id.includes('/node_modules/@tanstack/')) return 'vendor-query';
            if (id.includes('/node_modules/zustand/')) return 'vendor-state';
            if (id.includes('/node_modules/react/') || id.includes('/node_modules/react-dom/')) return 'vendor-react';
          }
        },
      },
    },
  },
  server: {
    // Port is overridable via VITE_DEV_PORT so parallel checkouts / preview
    // tools can each pin a distinct port. strictPort makes a conflict FAIL LOUDLY
    // instead of silently hopping to the next free port — silent hopping desyncs
    // any tool that expects the requested port (preview harness, screenshots).
    port: Number(process.env.VITE_DEV_PORT) || 3000,
    strictPort: true,
    proxy: {
      // Optional loopback Rhizo worker. Never proxy a structure to a public default.
      '/v1/subatomic': {
        target: 'http://127.0.0.1:7432',
        changeOrigin: true,
        configure(proxy) {
          proxy.on('proxyReq', (outgoing, _incoming, response) => {
            outgoing.removeHeader('cookie');
            outgoing.removeHeader('authorization');
            outgoing.removeHeader('referer');
            response.once('close', () => outgoing.destroy());
          });
        },
      },
      // The production app serves scientific catalog routes from the same
      // Cloudflare Worker. During Vite development, forward only that narrow
      // namespace to a local `wrangler dev` process so the UI exercises the
      // real edge contract instead of a browser-only mock.
      '/v1/switch': {
        target: process.env.VITE_DATA_EDGE_ORIGIN || 'http://127.0.0.1:8787',
        changeOrigin: true,
      },
      '/v1/viewer': {
        target: process.env.VITE_DATA_EDGE_ORIGIN || 'http://127.0.0.1:8787',
        changeOrigin: true,
      },
      '/v1/scan': {
        target: process.env.VITE_DATA_EDGE_ORIGIN || 'http://127.0.0.1:8787',
        changeOrigin: true,
      },
      '/v1/datasets': {
        target: process.env.VITE_DATA_EDGE_ORIGIN || 'http://127.0.0.1:8787',
        changeOrigin: true,
      },
      '/__lupi_gcs': {
        target: 'https://storage.googleapis.com',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/__lupi_gcs/, ''),
      },
    },
    headers: {
      // Firebase popup/redirect sign-in needs the opener relationship preserved,
      // so COOP must allow popups. We intentionally do NOT set
      // Cross-Origin-Embedder-Policy: require-corp here:
      //   - nothing in this app uses SharedArrayBuffer / cross-origin isolation
      //     (and with COOP=same-origin-allow-popups the page isn't isolated
      //     anyway, so require-corp bought zero benefit), and
      //   - require-corp forces Firebase's cross-origin auth iframe to be
      //     CORP-eligible, which it isn't — so it silently blocks the popup
      //     from returning the credential and sign-in "completes" but the app
      //     stays logged out.
      'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
    },
  },
}));
