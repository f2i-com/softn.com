import type { ReactNode } from 'react';
import { BUILDER_HREF, GAME_HREF, STUDIO_HREF, WEB_HREF } from '../../lib/appUrls';
import { PERMISSIONS_GUIDE_HREF, PUBLISHING_GUIDE_HREF } from '../../lib/guides';

/** The headline's three promises, in the order they happen. */
const STEPS: Array<{ name: string; copy: ReactNode }> = [
  {
    name: 'Open an app',
    copy: <>Play one from <a href="/apps">Apps</a>, or open a .softn file somebody sent you in <a href={WEB_HREF}>Runtime</a>.</>,
  },
  {
    name: 'Change it',
    copy: <>In your own copy, with <a href={STUDIO_HREF}>Agent</a>, <a href={BUILDER_HREF}>Builder</a> or <a href={GAME_HREF}>Game Studio</a>.</>,
  },
  {
    name: 'Share it as one file',
    copy: <>Send the .softn file, or <a href="/publish">publish</a> it. There is no account: you get <a href={PUBLISHING_GUIDE_HREF}>an edit key</a>.</>,
  },
];

export function HowItWorks() {
  return (
    <section className="band" id="how" aria-labelledby="how-heading">
      <div className="wrap split">
        <h2 className="band-title" id="how-heading">How it works</h2>
        <div>
          <ol className="how-steps">
            {STEPS.map(({ name, copy }) => (
              <li key={name}>
                <h3>{name}</h3>
                <p>{copy}</p>
              </li>
            ))}
          </ol>
          {/* What the sandbox does for the person, in terms of what they have on their machine. */}
          <p className="how-sandbox" id="why">
            Every app runs in a sandbox. It cannot read your files, your other tabs or another app’s data, and it gets no
            camera, microphone or internet unless it asks for them and is allowed. <a href={PERMISSIONS_GUIDE_HREF}>How permissions work</a>
          </p>
        </div>
      </div>
    </section>
  );
}
