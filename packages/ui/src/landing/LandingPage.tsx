import { useEffect, useRef } from 'react';
import { pairFromHash } from './StructurePairs';
import { DailyCard } from './DailyCard';
import { DropZoneSection } from './DropZoneSection';
import { ExploreQuestions } from './ExploreQuestions';
import { GallerySection } from './GallerySection';
import { LandingFooter } from './LandingFooter';
import { MoleculeFinder } from './MoleculeFinder';
import { ResearchSamples } from './ResearchSamples';
import { OmolShelf } from './OmolShelf';
import { MoleculeWall } from './MoleculeWall';
import { BuckyHero } from './hero/BuckyHero';
import { HOME_SEO, useSeo } from '../seo';
import './student-home.css';
import './explore.css';

export function LandingPage() {
  useSeo(HOME_SEO);
  const firstVisit = useRef(true);
  useEffect(() => {
    // Deep links can arrive before the landing chunk. An explicit pair
    // fragment wins over a sample query left behind by an earlier visit.
    // Activity restarts effects on return from 3D; let the shell restore scroll.
    if (!firstVisit.current) return;
    firstVisit.current = false;
    const alloy = new URLSearchParams(window.location.search).get('sample') === 'fcc-alloy-01';
    const target = pairFromHash() ? 'molecules' : alloy ? 'research-samples' : null;
    if (target) document.getElementById(target)?.scrollIntoView?.({ block: 'start' });
  }, []);
  return (
    <main id="main" className="student-home explore">
      <section className="student-width explore-hero" aria-labelledby="home-title">
        <h1 id="home-title">
          See what things<br />
          <em>are made of.</em>
        </h1>
        <BuckyHero />
        <MoleculeFinder />
      </section>
      <ExploreQuestions />
      <MoleculeWall />
      <OmolShelf />
      <DailyCard />
      <GallerySection />
      <section id="learn" className="student-tips student-width" aria-labelledby="guide-title">
        <h2 id="guide-title">In the viewer</h2>
        <ul>
          <li>Drag to rotate, scroll or pinch to zoom.</li>
          <li>Learn shows composition and source notes.</li>
          <li>Export a picture, or sign in to save a view link.</li>
        </ul>
        <a href="/study/organic-functional-groups">Functional groups guide ↗</a>
      </section>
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
