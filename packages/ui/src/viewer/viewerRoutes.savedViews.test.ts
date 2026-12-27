import { expect, it, vi } from 'vitest';
import { savedViewSlugFromRoute } from './viewerRoutes';

vi.mock('../auth/firebase', () => {
  throw new Error('Parsing routes must not initialize Firebase.');
});

it('parses saved-view routes before loading account services', () => {
  expect(savedViewSlugFromRoute('/view/Li%20Cell%27s%20View?frame=3')).toBe('li-cells-view');
  expect(savedViewSlugFromRoute('/view/%E0%A4')).toBeNull();
  expect(savedViewSlugFromRoute('/')).toBeNull();
});
