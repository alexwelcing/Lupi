import { useEffect, useRef } from 'react';
import { pairFromHash } from './StructurePairs';
import { Features } from './Features';
import { DropZoneSection } from './DropZoneSection';
import { LandingFooter } from './LandingFooter';
import { MoleculeFinder } from './MoleculeFinder';
import { ResearchSamples } from './ResearchSamples';
import { OmolShelf } from './OmolShelf';
import { MoleculeWall } from './MoleculeWall';
import { BuckyHero } from './hero/BuckyHero';
import { HOME_SEO, useSeo } from '../seo';
import './student-home.css';
import './explore.css';

export function LandingPage({ onReady }: { onReady?: () => void } = {}) {
  useSeo(HOME_SEO);
  const firstVisit = useRef(true);
  useEffect(() => {
    // Deep links can arrive before the landing chunk. An explicit pair
    // fragment wins over a sample query left behind by an earlier visit.
    // Activity restarts effects on return from 3D; let the shell restore scroll.
    if (!firstVisit.current) return;
    firstVisit.current = false;
    // The built page already handled section links. Preserve scroll on activation.
    if (onReady) return onReady();
    const alloy = new URLSearchParams(window.location.search).get('sample') === 'fcc-alloy-01';
    const anchor = window.location.hash.slice(1);
    const target = pairFromHash() ? 'molecules' : alloy ? 'research-samples'
      : anchor === 'learn' ? 'features' : anchor;
    if (target) document.getElementById(target)?.scrollIntoView?.({ block: 'start' });
  }, [onReady]);
  return (
    <main id="main" className="student-home explore">
      <section className="student-width explore-hero" aria-labelledby="home-title">
        <div className="product-intro">
          <a className="product-source" href="https://github.com/alexwelcing/Lupi">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <circle cx="6" cy="5" r="2.5"/><circle cx="6" cy="19" r="2.5"/><circle cx="18" cy="5" r="2.5"/>
              <path d="M6 7.5v9m12-9v1a4 4 0 0 1-4 4H9a3 3 0 0 0-3 3"/>
            </svg>
            Free and open source →
          </a>
          <h1 id="home-title">Molecules in <span>3D</span></h1>
          <p>Inspect atoms, measure bond angles and map electron density in your browser. No installation required.</p>
          <div className="product-actions">
            <a href="/?sim=caffeine">Open viewer <span aria-hidden="true">→</span></a>
            <a href="https://github.com/alexwelcing/Lupi/archive/refs/heads/main.zip">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                <path d="M12 3v12m-5-5 5 5 5-5M3 16v5h18v-5"/>
              </svg>
              Download source
            </a>
          </div>
        </div>
        <BuckyHero />
      </section>
      <Features />
      <section id="gallery" className="student-width product-search" aria-labelledby="search-title">
        <h2 id="search-title">Find a structure</h2>
        <MoleculeFinder />
      </section>
      <MoleculeWall />
      <OmolShelf />
      <div className="student-width research-files">
        <section aria-labelledby="file-title">
          <h2 id="file-title">Open your own file</h2>
          <DropZoneSection />
        </section>
        <ResearchSamples />
      </div>
      <LandingFooter />
    </main>
  );
}
