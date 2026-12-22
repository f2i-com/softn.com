import type { ReactNode } from 'react';
import { BUILDER_HREF, GAME_HREF, STUDIO_HREF, WEB_HREF } from '../../lib/appUrls';
import { PERMISSIONS_GUIDE_HREF, PUBLISHING_GUIDE_HREF } from '../../lib/guides';

/** The headline's three promises, in the order they happen. */
const STEPS: Array<{ name: string; copy: ReactNode }> = [
  {
    name: 'Open an app',
    copy: <>Play one from <a href="/apps">Apps</a>, or open a .softn file somebody sent you in <a href={WEB_HREF}>Runtime</a>. Nothing is installed.</>,
  },
  {
    name: 'Change it',
    copy: <>Work on your own copy. Tell <a href={STUDIO_HREF}>Agent</a> what to change, edit screens and data in <a href={BUILDER_HREF}>Builder</a>, or move a game’s scene in <a href={GAME_HREF}>Game Studio</a>.</>,
  },
  {
    name: 'Share it as one file',
    copy: <>Download it as a .softn file and send it, or <a href="/publish">publish</a> it for others to find. There is no account: publishing gives you <a href={PUBLISHING_GUIDE_HREF}>an edit key</a>.</>,
  },
];

/** What the sandbox does for the person, in terms of what they have on their machine. */
const SANDBOX = [
  'An app cannot read your files, your other tabs or another app’s data.',
  'It gets no camera, microphone or internet unless it says it wants them and is allowed.',
  'You can open a .softn file in Builder and read what it does before you run it.',
];

export function HowItWorks() {
  return (
    <section className="band" id="how" aria-labelledby="how-heading">
      <div className="wrap">
        <h2 className="band-title" id="how-heading">How it works</h2>
        <ol className="how-steps">
          {STEPS.map(({ name, copy }) => (
            <li key={name}>
              <h3>{name}</h3>
              <p>{copy}</p>
            </li>
          ))}
        </ol>
        <div className="how-sandbox" id="why">
          <h3>What the sandbox does for you</h3>
          <ul>
            {SANDBOX.map((line) => <li key={line}>{line}</li>)}
          </ul>
          <a className="quiet-link" href={PERMISSIONS_GUIDE_HREF}>How permissions work</a>
        </div>
      </div>
    </section>
  );
}
