import { useState } from 'react';
import { MakeBox } from '@softn/brand';
import { ideaUrl, MAX_IDEA_LENGTH } from '@softn/bundle-format/links';
import '@softn/brand/make-box.css';
import { STUDIO_HREF } from '../../lib/appUrls';

/**
 * The box with its way to Agent. What is typed goes there in the address's fragment, which is not
 * sent to a server, and Agent only fills its own box with it.
 */
export function HomeMakeBox() {
  const [href, setHref] = useState(STUDIO_HREF);
  return (
    <MakeBox
      id="idea"
      heading={2}
      href={href}
      maxLength={MAX_IDEA_LENGTH}
      onIdea={(idea) => setHref(idea.text.trim() ? ideaUrl(STUDIO_HREF, idea) : STUDIO_HREF)}
    >
      <p className="softn-make-note">Building it needs an AI key of your own, or an AI model on your computer.</p>
    </MakeBox>
  );
}
