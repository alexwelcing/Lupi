import { useState } from 'react';

const repo = 'https://github.com/alexwelcing/Lupi';

/** An MCP URL is a server address for a client, not a page to visit. */
function Endpoint({ path }: { path: string }) {
  const address = 'https://lupi.live/' + path;
  const [label, setLabel] = useState('Copy URL');
  return <div className="server-address">
    <code>{address}</code>
    <button type="button" aria-live="polite" onClick={async () => {
      try {
        await navigator.clipboard.writeText(address);
        setLabel('Copied');
      } catch {
        setLabel('Select the URL to copy');
      }
    }} onBlur={() => setLabel('Copy URL')}>{label}</button>
  </div>;
}

export function Features() {
  return (
    <section id="features" className="student-width product-features" aria-label="Features">
      <div>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="2" y="5" width="14" height="14" rx="2" /><path d="m16 10 6-3v10l-6-3M2 16l5-5 3 3 2-2 4 4" />
          <circle cx="11.5" cy="8.5" r=".7" />
        </svg>
        <h2>Images and video</h2>
        <p>Export a transparent PNG, a rotating molecule or a camera flythrough.</p>
        <details>
          <summary>Export options</summary>
          <p>Open a structure and select <b>Export</b>. Set a custom image size, or choose <b>3D models and video</b> for MP4 or WebM, depending on your browser.</p>
          <a href="/?sim=alanine_dipeptide">Open alanine dipeptide →</a>
        </details>
      </div>
      <div>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="2" y="4" width="20" height="16" rx="2" /><path d="m6 9 3 3-3 3m6 0h5" />
        </svg>
        <h2>Run locally</h2>
        <p>Run the viewer on your machine with the MIT-licensed source code.</p>
        <a href={repo + '/blob/main/docs/development.md'}>Local setup →</a>
      </div>
      <div>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 7v5m-7 4v-4h14v4"/><rect x="9" y="2" width="6" height="5" rx="1"/>
          <rect x="2" y="16" width="6" height="5" rx="1"/><rect x="16" y="16" width="6" height="5" rx="1"/>
        </svg>
        <h2>MCP server</h2>
        <p>Find molecules and create 3D view links from your AI client.</p>
        <details>
          <summary>Connect via MCP</summary>
          <p>Add a remote server in your client. Select Streamable HTTP and paste this URL.</p>
          <Endpoint path="mcp" />
          <a href="/mcp-manifest.json">Tool manifest →</a>
        </details>
      </div>
      <div>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 4h14q2 0 2 2v10q0 2-2 2h-9l-6 4v-4q-2-.5-2-2V7q0-3 3-3Z" />
          <path d="M7 9h9m-9 4h5"/>
        </svg>
        <h2>Lupi in ChatGPT</h2>
        <p>View PubChem and OMol25 structures directly in a chat.</p>
        <details>
          <summary>Connect ChatGPT</summary>
          <p>In <a href="https://chatgpt.com/plugins">ChatGPT plugins →</a>, add a custom MCP server named <b>Lupi Live</b> with no authentication.</p>
          <Endpoint path="chatgpt/mcp" />
          <p>Install the plugin, then choose <b>@Lupi Live</b> in a new chat. Custom servers depend on your plan and workspace settings.</p>
        </details>
      </div>
    </section>
  );
}
