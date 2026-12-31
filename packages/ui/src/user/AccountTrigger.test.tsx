import { createRef } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AccountTrigger } from './AccountTrigger';

afterEach(cleanup);

it('keeps a fixed phone target through lazy loading and signed-in state', () => {
  const open = vi.fn();
  const trigger = createRef<HTMLButtonElement>();
  const button = () => screen.getByRole('button', { name: 'Account' });
  const { rerender } = render(<AccountTrigger compact onClick={open} />);
  expect(button().style.width).toBe('40px');
  expect(button().style.minHeight).toBe('40px');
  expect(button().textContent).toBe('');
  fireEvent.click(button());
  expect(open).toHaveBeenCalledOnce();

  rerender(<AccountTrigger compact loading />);
  expect(screen.getByRole('status', { name: 'Loading account…' }).style.width).toBe('40px');
  rerender(<AccountTrigger compact expanded ref={trigger} signedInColor="#63b879" onClick={open} />);
  expect(button().style.width).toBe('40px');
  expect(trigger.current).toBe(button());
  expect(button().getAttribute('aria-expanded')).toBe('true');
  expect(button().getAttribute('aria-controls')).toBe('lupi-account-panel');
});

it('keeps the visible Account label on desktop', () => {
  render(<AccountTrigger compact={false} />);
  expect(screen.getByRole('button', { name: 'Account' }).textContent).toBe('Account');
});
