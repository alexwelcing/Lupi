import { describe, expect, it, vi } from 'vitest';
import { audienceScriptPlugin, fiberCataloguePlugin, homeMarkupPlugin, reactPerformanceTrackGuardPlugin, resolveLupiBrowserBuildSha } from './vite.config';

const HEAD_SHA = '0123456789abcdef0123456789abcdef01234567';
const OTHER_SHA = '89abcdef0123456789abcdef0123456789abcdef';

describe('Home markup', () => {
  it('ships a string with the live shell’s hydration boundaries and no browser imports', async () => {
    const plugin = homeMarkupPlugin('build');
    const id = plugin.resolveId('virtual:lupi-home')!;
    expect(plugin.resolveId('@atlas/ui/LandingShell')).toBeUndefined();
    expect(await homeMarkupPlugin('serve').load(id)).toBe('export default "";');
    const code = (await plugin.load(id))!;
    const html = JSON.parse(code.slice('export default '.length, -1));
    expect(html).toContain('<main id="main"');
    expect(html).toContain('id="dropzone"');
    expect(html).toContain('<!--&-->');
    expect(html).toContain('<!--/&-->');
    expect(html).not.toContain('<script');
  }, 15_000);
});

describe('Fiber catalogue', () => {
  it('narrows only the renderer support namespace and never the catalogue’s own imports', () => {
    const { resolveId } = fiberCataloguePlugin();
    const support = '/node_modules/@react-three/fiber/dist/chunks/webgpu.mjs';
    const catalogue = resolveId('three/webgpu', support);
    expect(catalogue).toMatch(/fiberCatalogue\.ts$/);
    expect(resolveId('three/webgpu', catalogue)).toBeUndefined();
    expect(resolveId('three/webgpu', '/src/viewer/createLupiRenderer.ts')).toBeUndefined();
    expect(resolveId('three/webgpu', '/node_modules/@react-three/drei/webgpu/index.mjs')).toBeUndefined();
    expect(resolveId('three/tsl', support)).toBeUndefined();
  });
});

describe('browser build SHA injection', () => {
  it('pins production builds to the checked-out exact SHA', () => {
    expect(resolveLupiBrowserBuildSha(
      'build',
      { VITE_LUPI_BUILD_SHA: HEAD_SHA.toUpperCase() },
      () => HEAD_SHA,
    )).toBe(HEAD_SHA);
    expect(resolveLupiBrowserBuildSha('build', {}, () => HEAD_SHA)).toBe(HEAD_SHA);
  });

  it('rejects malformed, mismatched, and unavailable production identity', () => {
    expect(() => resolveLupiBrowserBuildSha(
      'build',
      { VITE_LUPI_BUILD_SHA: 'main' },
      () => HEAD_SHA,
    )).toThrow(/exact 40-hex Git SHA/);
    expect(() => resolveLupiBrowserBuildSha(
      'build',
      { VITE_LUPI_BUILD_SHA: OTHER_SHA },
      () => HEAD_SHA,
    )).toThrow(/does not match the checked-out Git HEAD/);
    expect(() => resolveLupiBrowserBuildSha('build', {}, () => undefined)).toThrow(
      /Production web builds require VITE_LUPI_BUILD_SHA/,
    );
  });

  it('leaves ordinary development explicitly unpinned unless the caller pins it', () => {
    const readHead = vi.fn(() => HEAD_SHA);
    expect(resolveLupiBrowserBuildSha('serve', {}, readHead)).toBeUndefined();
    expect(readHead).not.toHaveBeenCalled();
    expect(resolveLupiBrowserBuildSha(
      'serve',
      { VITE_LUPI_BUILD_SHA: HEAD_SHA },
      readHead,
    )).toBe(HEAD_SHA);
  });
});

describe('development React performance-track guard', () => {
  it('runs before React and preserves an explicit profiling opt-in', () => {
    const plugin = reactPerformanceTrackGuardPlugin();
    const tags = plugin.transformIndexHtml.handler();
    expect(plugin.apply).toBe('serve');
    expect(plugin.transformIndexHtml.order).toBe('pre');
    expect(tags[0]).toMatchObject({ tag: 'script', injectTo: 'head-prepend' });
    expect(tags[0].children).toContain("get('reactProfile') === '1'");
    expect(tags[0].children).toContain("console, 'timeStamp'");
    expect(tags[0].children).toContain('__lupiReactPerformanceTracksDisabled');
  });
});

describe('first-party audience script', () => {
  it('keeps the first-party tracker off the startup path', () => {
    const plugin = audienceScriptPlugin();
    expect(plugin.apply).toBe('build');
    expect(plugin.transformIndexHtml.order).toBe('post');
    const tags = plugin.transformIndexHtml.handler();
    expect(tags).toEqual([{
      tag: 'script',
      injectTo: 'head-prepend',
      attrs: {
        async: true,
        src: '/audience.js',
        'data-site': 'lupi',
        'data-endpoint': '/api/audience/events',
      },
    }]);
    expect(tags[0]).not.toHaveProperty('children');
    expect(tags[0].attrs.src).not.toMatch(/^\/\//);
    expect(tags[0].attrs['data-endpoint']).not.toMatch(/^\/\//);
  });
});
