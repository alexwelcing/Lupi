import { createBuckyStage, type BuckyStage } from './buckyStage';

type Open = (stage: BuckyStage, host: HTMLElement) => void;
const heroes = new WeakMap<HTMLElement, ReturnType<typeof mount>>();

/** The static page and React take turns owning one live drawing. Keep pointer
 * capture, the current spin and the face announcement through hydration. */
export function preview(figure: HTMLElement, open: Open): () => void {
  const hero = heroes.get(figure) ?? mount(figure, open);
  hero.open = open;
  heroes.set(figure, hero);
  return () => {
    if (hero.open !== open || heroes.get(figure) !== hero) return;
    heroes.delete(figure);
    hero.destroy();
  };
}

function mount(figure: HTMLElement, open: Open) {
  const host = figure.querySelector<HTMLElement>('.bucky-hero__stage')!;
  const live = figure.querySelector<HTMLElement>('.bucky-hero__live')!;
  const toss = figure.querySelector<HTMLButtonElement>('.bucky-hero__toss')!;
  const button = figure.querySelector<HTMLButtonElement>('.bucky-hero__open')!;
  let timer: number | undefined;
  let count = 0;

  function clearFace() {
    if (timer === undefined) return;
    window.clearTimeout(timer);
    timer = undefined;
    delete host.dataset.face;
  }

  function showFace(face: string) {
    if (face !== 'Hexagon' && face !== 'Pentagon') return;
    clearFace();
    host.dataset.face = face;
    live.textContent = `${face}, one of ${face === 'Pentagon' ? 12 : 20}${++count % 2 ? '' : '\u00a0'}`;
    timer = window.setTimeout(clearFace, 3600);
  }

  const stage = createBuckyStage(host, {
    size: 300, interactive: true, onTap: activate, onDetent: showFace, onSpinDegrees: clearFace,
  });
  function activate() {
    if (!button.disabled) hero.open(stage, host);
  }
  // Pointer taps and drags are handled by the stage. Assistive technology
  // can issue a click without any preceding pointer events.
  function click(event: MouseEvent) {
    if (event.detail === 0) activate();
  }
  function spin() {
    clearFace();
    stage.spin();
  }
  host.addEventListener('click', click);
  toss.addEventListener('click', spin);
  button.addEventListener('click', activate);
  const hero = {
    open,
    destroy() {
      clearFace();
      live.textContent = '';
      host.removeEventListener('click', click);
      toss.removeEventListener('click', spin);
      button.removeEventListener('click', activate);
      stage.destroy();
    },
  };
  return hero;
}
