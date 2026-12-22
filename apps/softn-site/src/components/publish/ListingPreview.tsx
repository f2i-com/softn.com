import React, { useId, useRef } from 'react';
import type { Category, HostingMode } from '../../lib/api';
import { trustLine } from '../../lib/trust';
import { PlayGlyph } from '../glyphs';
import { Thumb } from '../directory/AppCard';
import type { ChosenThumbnail } from './shared';
import type { Inspection } from '../../lib/inspectBundle';

/**
 * The listing as it will be: the directory's own card, drawn from the form and
 * with nothing in it to press, the line about where the app runs, and the
 * picture, which is chosen here because this is where it is seen.
 */
export function ListingPreview({
  info,
  name,
  description,
  author,
  category,
  subcategory,
  categories,
  remixOf,
  hosting,
  backendUrl,
  thumb,
  preparing,
  pictureFrom,
  pictureError,
  onPicture,
  onRemovePicture,
}: {
  info: Inspection | null;
  name: string;
  description: string;
  author: string;
  category: string;
  subcategory: string;
  categories: Category[];
  /** The name of the app this one is a copy of. */
  remixOf: string | null;
  hosting: HostingMode;
  backendUrl: string | null;
  thumb: ChosenThumbnail | null;
  preparing: boolean;
  /** The editor the chosen picture came from, when it came with the app. */
  pictureFrom: string | null;
  pictureError: string | null;
  onPicture: (file: File) => void;
  onRemovePicture: () => void;
}): React.ReactElement {
  const input = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const hint = useId();
  const title = name.trim() || info?.name || 'Your app';
  const own = thumb?.url ?? info?.thumbnailDataUrl;
  const picture = own ?? info?.iconDataUrl ?? '';
  const filed = categories.find((c) => c.id === category);
  const part = filed?.subcategories?.find((s) => s.slug === subcategory);
  return (
    <section className="publish-preview" aria-label="How it will look in the directory">
      <h2 className="side-title">How it will look</h2>
      <div className="app-card">
        <div className="app-card-media">
          <Thumb app={{ name: title, thumbnail: picture, thumbnailKind: own ? 'image' : picture ? 'icon' : 'placeholder', primary: null }} loading="eager" />
        </div>
        <div className="app-card-body">
          <span className="app-card-name">{title}</span>
          <p className="app-card-desc">{description.trim() || info?.description || 'No description yet.'}</p>
        </div>
        <span className="app-card-play" aria-hidden="true">
          <PlayGlyph size={12} />
          <span className="app-card-play-label">Play</span>
        </span>
        <div className="app-card-meta">
          <div className="app-card-facts">
            <span className="app-card-stat app-card-author">{author.trim() || info?.manifestAuthor || 'Anonymous'}</span>
            {remixOf && <span className="app-card-stat app-card-remix">remix of {remixOf}</span>}
            {filed && (
              <span className="app-card-stat app-card-cat">
                {filed.name}
                {part ? ` · ${part.name}` : ''}
              </span>
            )}
          </div>
        </div>
      </div>
      {info && !info.problem && <p className="publish-trust">{trustLine({ capabilities: info.capabilities, hosting: { mode: hosting, serverHosted: hosting !== 'browser', customBackendUrl: backendUrl } })}</p>}
      <div className="publish-picture">
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          hidden
          aria-label="Picture file"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onPicture(f);
            e.target.value = '';
          }}
        />
        <button ref={button} type="button" className="cta cta-small" aria-describedby={hint} disabled={preparing} onClick={() => input.current?.click()}>
          {preparing ? 'Preparing…' : own ? 'Change picture' : 'Choose a picture'}
        </button>
        {thumb && (
          <button
            type="button"
            className="link-btn"
            onClick={() => {
              onRemovePicture();
              button.current?.focus();
            }}
          >
            Remove picture
          </button>
        )}
        <p className="muted" id={hint}>
          {thumb && pictureFrom ? `This picture came with the app from ${pictureFrom}.` : own ? 'Shown on the card and on the app’s page.' : 'A screenshot, 16:10, shows people what they are opening.'}
        </p>
        {pictureError && (
          <p className="form-error" role="alert">
            {pictureError}
          </p>
        )}
      </div>
    </section>
  );
}
