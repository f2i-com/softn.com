import { BUILDER_HREF, GAME_HREF, STUDIO_HREF, WEB_HREF } from '../../lib/appUrls';
import { FIELDNOTES_BUNDLE, FIELDNOTES_STARTER, fieldnotesInRuntime } from '../../lib/examples';
import { Arrow } from '../glyphs';

const workspaces = [
  {
    name: 'Agent',
    href: STUDIO_HREF,
    description: 'Describe an app or game. Connect a model to build and test it with AI.',
    icon: <path d="M10 3c.9 5.7 2.3 7.1 8 8-5.7.9-7.1 2.3-8 8-.9-5.7-2.3-7.1-8-8 5.7-.9 7.1-2.3 8-8ZM19 2v5m-2.5-2.5h5M19 16v5m-2.5-2.5h5" />,
  },
  {
    name: 'Builder',
    href: BUILDER_HREF,
    description: 'Design screens, edit code and manage your app’s data side by side.',
    icon: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M10 9v11" /></>,
  },
  {
    name: 'Game Studio',
    href: GAME_HREF,
    description: 'Shape a 3D scene, script the gameplay and try it as you go.',
    icon: <path d="m12 2 9 5v10l-9 5-9-5V7l9-5Zm-9 5 9 5 9-5m-9 5v10" />,
  },
  {
    name: 'Runtime',
    href: WEB_HREF,
    description: 'Play games and run apps from a file or your library in the universal player.',
    icon: <><rect x="2" y="4" width="20" height="16" rx="3" /><path d="m10 9 5 3-5 3Z" /></>,
  },
];

export function StartWays() {
  return (
    <section className="band band-start" id="create" aria-labelledby="workspace-heading">
      <div className="wrap">
        <div className="band-head band-head-row">
          <div>
            <p className="eyebrow">Get started</p>
            <h2 className="band-title" id="workspace-heading">Choose a workspace</h2>
          </div>
          <div className="start-actions">
            <a className="start-link" href="#offline-examples">Web starters</a>
            <a className="start-link" href="#games">3D game examples</a>
          </div>
        </div>
        <div className="start-grid">
          {workspaces.map(({ name, description, href, icon }) => (
            <a className="start-tool" key={name} href={href}>
              <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icon}</svg>
              <strong>{name}</strong>
              <span>{description}</span>
              <Arrow />
            </a>
          ))}
        </div>
        <article id="try-it" className="start-example">
          <div>
            <h3>Start with a working example</h3>
            <p>Try Fieldnotes, a simple task app. Open it in Builder to edit a field or change how a button works.</p>
          </div>
          <div className="start-actions">
            <a className="cta cta-primary" href={FIELDNOTES_STARTER}>
              Open the example <Arrow />
            </a>
            <a className="start-link" href={fieldnotesInRuntime('/#try-it')}>Try it first</a>
            <a className="start-link" href={FIELDNOTES_BUNDLE} download="Fieldnotes.softn">Download the .softn app</a>
          </div>
        </article>
      </div>
    </section>
  );
}
