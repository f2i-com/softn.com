import React, { useState } from 'react';
import { copyText } from '../../lib/share';

/**
 * Publishing without this form: one request from a script, or an agent in the
 * browser. Closed, because neither is what most people came for; `agent` is
 * left out where an agent cannot be let in, and `open` is an address that asks
 * for it by name.
 */
export function OtherWays({ open, agent }: { open: boolean; agent: React.ReactNode }): React.ReactElement {
  const [copied, setCopied] = useState(false);
  const origin = window.location.origin;
  const command = `curl -X POST ${origin}/api/apps \\\n  -F bundle=@my-app.softn \\\n  -F category=games -F author="A robot" -F "tags=arcade,ai-made"`;
  return (
    <details className="publish-more publish-ways" open={open}>
      <summary className="publish-more-summary">
        <span className="publish-more-title">Other ways to publish</span>
      </summary>
      <div className="publish-more-body">
        <section>
          <div className="publish-way-head">
            <h2 className="side-title">From a script</h2>
            <button
              type="button"
              className="cta cta-small"
              onClick={async () => {
                if (!(await copyText(command))) return;
                setCopied(true);
                setTimeout(() => setCopied(false), 1600);
              }}
            >
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <p>One request publishes an app. The answer has the address of its page and its edit key.</p>
          <pre className="source-code source-plain" tabIndex={0} role="region" aria-label="Publishing with curl">
            <code>{command}</code>
          </pre>
          <p className="muted">
            It also takes JSON, with the file as <code>bundleBase64</code>. <a href="/api">All the routes</a>
          </p>
        </section>
        {agent}
      </div>
    </details>
  );
}
