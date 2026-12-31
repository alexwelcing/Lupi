import { useContext, useRef, useState } from 'react';
import { InkImage } from './InkImage';
import type { InkModel } from '../moleculePage/ink';
import { moleculePagePath } from '../moleculePage/pages';
import { cancelHomeGuide, HOME_QUESTIONS, startHomeGuide } from '../viewer/homeGuide';
import { LandingIntentContext } from './landingIntent';
import { openLocalMolecule, previewRectIn } from './MoleculeFinder';
import { primeInkModels } from './inkTiles';
import { QUICK_PICK_IDS } from './moleculeIndex';

declare const __LUPI_QUESTION_MODELS__: [string, InkModel][];
if (typeof __LUPI_QUESTION_MODELS__ !== 'undefined') primeInkModels(__LUPI_QUESTION_MODELS__);

const QUESTIONS = [
  { id: 'water', title: 'Water' },
  { id: 'caffeine', title: 'Caffeine' },
  { id: 'alanine_dipeptide', title: 'Alanine dipeptide' },
] as const;

const surprises = QUICK_PICK_IDS.filter(id => !QUESTIONS.some(question => question.id === id));

export function ExploreQuestions() {
  const intent = useContext(LandingIntentContext);
  const [opening, setOpening] = useState<string | null>(null);
  const lastRoll = useRef<string | null>(null);

  function open(id: string, fromRect: DOMRect | null) {
    setOpening(id);
    intent.prefetchViewer();
    void openLocalMolecule(id, { source: 'tile', fromRect, ink: true })
      .catch(() => cancelHomeGuide())
      .finally(() => setOpening(null));
  }

  function surprise() {
    const pool = surprises.filter(id => id !== lastRoll.current);
    const id = pool[Math.floor(Math.random() * pool.length)];
    lastRoll.current = id;
    open(id, null);
  }

  return (
    <section className="student-width questions" aria-labelledby="questions-title">
      <div className="questions-heading">
        <h2 id="questions-title">Start with a question</h2>
        <button type="button" className="surprise" onClick={surprise} disabled={Boolean(opening)}>
          <svg viewBox="0 0 24 24" width="21" height="21" fill="currentColor" aria-hidden="true">
            <rect x="3" y="3" width="18" height="18" rx="4.5" fill="none" stroke="currentColor" strokeWidth="1.7" />
            <circle cx="8" cy="8" r="1.55"/><circle cx="16" cy="8" r="1.55"/><circle cx="12" cy="12" r="1.55"/>
            <circle cx="8" cy="16" r="1.55"/><circle cx="16" cy="16" r="1.55"/>
          </svg>
          Surprise me
        </button>
      </div>
      <div className="question-list">
        {QUESTIONS.map(({ id, title }) => (
          <a
            key={id}
            className="question"
            data-model={id}
            href={moleculePagePath(id)}
            aria-busy={opening === id}
            onClick={event => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
              event.preventDefault();
              if (opening) return;
              startHomeGuide(id);
              open(id, previewRectIn(event.currentTarget));
            }}
          >
            <span>{title}</span>
            <h3>{HOME_QUESTIONS[id]}</h3>
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
              <path d="M3 12h17m-7-7 7 7-7 7" />
            </svg>
            <InkImage id={id} size={180} eager />
          </a>
        ))}
      </div>
    </section>
  );
}
