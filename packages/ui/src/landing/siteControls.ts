/** Native controls shared by the built page and the mounted app. React's
 * callback ref can adopt an already-open menu without closing it. */
const bindings = new WeakMap<HTMLElement, AbortController>();

export function siteMenu(menu: HTMLDivElement) {
  bindings.get(menu)?.abort();
  const binding = new AbortController();
  bindings.set(menu, binding);
  const options = { signal: binding.signal };
  const trigger = menu.querySelector<HTMLButtonElement>('button[aria-controls="site-links"]')!;
  const links = menu.querySelector<HTMLElement>('#site-links')!;
  let listeners: AbortController | undefined;
  const dialogOpen = () => menu.querySelector('[aria-expanded="true"][aria-haspopup]');
  function outside(event: Event) {
    if (!menu.contains(event.target as Node) && !dialogOpen()) expand(false);
  }
  function expand(open: boolean) {
    trigger.setAttribute('aria-expanded', String(open));
    links.dataset.expanded = String(open);
    listeners?.abort();
    if (!open) return;
    listeners = new AbortController();
    const { signal } = listeners;
    document.addEventListener('pointerdown', outside, { signal });
    document.addEventListener('focusin', outside, { signal });
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || dialogOpen()) return;
      expand(false);
      trigger.focus();
    }, { signal });
  }
  binding.signal.addEventListener('abort', () => listeners?.abort());
  if (links.dataset.expanded === 'true') expand(true);
  trigger.addEventListener('click', () => expand(links.dataset.expanded !== 'true'), options);
  links.querySelector('nav')!.addEventListener('click', () => expand(false), options);
  return () => binding.abort();
}

export function copyEndpoint(button: HTMLButtonElement) {
  bindings.get(button)?.abort();
  const binding = new AbortController();
  bindings.set(button, binding);
  const { signal } = binding;
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(button.previousElementSibling!.textContent!);
      button.textContent = 'Copied';
    } catch {
      button.textContent = 'Select the URL to copy';
    }
  }, { signal });
  button.addEventListener('blur', () => { button.textContent = 'Copy URL'; }, { signal });
  return () => binding.abort();
}
