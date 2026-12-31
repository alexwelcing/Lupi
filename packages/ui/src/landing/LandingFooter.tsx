export function LandingFooter() {
  return (
    <footer className="student-footer student-width">
      <div>
        <a className="student-wordmark" href="/">
          Lupi
        </a>
        <p>Free, open-source molecular visualization.</p>
      </div>
      <nav aria-label="Footer">
        <a href="#gallery">Find a structure</a>
        <a href="/m/">Molecules A–Z</a>
        <a href="/library/omol25">OMol25 structures</a>
        <a href="/library">Library</a>
        <a href="/daily/">Lupi Daily</a>
        <a href="https://github.com/alexwelcing/Lupi">Source code →</a>
        <a href="/privacy/">Privacy</a>
      </nav>
    </footer>
  );
}
