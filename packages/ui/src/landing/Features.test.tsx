import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Features } from './Features';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('keeps setup inline and distinguishes the two server addresses', async () => {
  const writeText = vi.fn(async () => {});
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  render(<Features />);
  expect(screen.getByRole('link', { name: /Local setup/ }).getAttribute('href')).toMatch(/docs\/development.md$/);
  for (const [action, path] of [['Connect via MCP', 'mcp'], ['Connect ChatGPT', 'chatgpt/mcp']]) {
    const summary = screen.getByText(action);
    const panel = summary.closest('details')!;
    expect(panel.open).toBe(false);
    fireEvent.click(summary);
    const body = within(panel);
    fireEvent.click(body.getByRole('button', { name: 'Copy URL' }));
    expect(await body.findByText('Copied')).toBeTruthy();
    expect(writeText).toHaveBeenLastCalledWith('https://lupi.live/' + path);
  }
});

it('retains a selectable endpoint when clipboard permission is unavailable', async () => {
  render(<Features />);
  vi.stubGlobal('navigator', { clipboard: undefined });
  const summary = screen.getByText('Connect ChatGPT');
  fireEvent.click(summary);
  fireEvent.click(within(summary.closest('details')!).getByRole('button', { name: 'Copy URL' }));
  expect(await screen.findByText('Select the URL to copy')).toBeTruthy();
  expect(screen.getByText('https://lupi.live/chatgpt/mcp')).toBeTruthy();
});
