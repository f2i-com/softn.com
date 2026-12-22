/**
 * The consent bar's styles, and the colours the dialog behind it uses too.
 *
 * Runtime chrome, so every colour is a literal. A var(--color-*) here would
 * resolve from whichever theme the bundle picked, and even the brand's own
 * --ink/--paper are custom properties an app's stylesheet could redefine; the
 * bar would then read as the app's own UI, or be repainted by it, which is the
 * one thing a consent surface must never do.
 *
 * The literals are the brand's (packages/@softn/brand/src/tokens.css), in both
 * of its themes. The light set is chosen by the host's own `data-theme` on
 * <html>, which the runtime stamps and a bundle cannot reach, so the bar
 * matches the frame bar above it instead of being a dark strip on a light
 * page. The focus ring is mint, as it is on every SoftN surface.
 */
export const CONSENT_BAR_STYLES = `
  @keyframes softn-consent-fade-in { from { opacity: 0; } to { opacity: 1; } }

  .softn-consent-bar, .softn-consent-chip-strip, .softn-consent-overlay {
    --softn-consent-bg: #161a20;
    --softn-consent-bg-2: #1d222a;
    --softn-consent-ground: #101317;
    --softn-consent-line: #262c36;
    --softn-consent-line-strong: #333b47;
    --softn-consent-text: #f2f0ec;
    --softn-consent-dim: #8b94a2;
    --softn-consent-focus: #35e0c0;
    --softn-consent-inset: rgba(255, 255, 255, 0.03);
    --softn-consent-shadow: 0 18px 40px rgba(0, 0, 0, 0.35);
    font-family: "IBM Plex Sans", system-ui, -apple-system, sans-serif;
  }
  :root[data-theme='light'] .softn-consent-bar,
  :root[data-theme='light'] .softn-consent-chip-strip,
  :root[data-theme='light'] .softn-consent-overlay {
    --softn-consent-bg: #ffffff;
    --softn-consent-bg-2: #eef1f6;
    --softn-consent-ground: #f4f6f9;
    --softn-consent-line: #d5dce5;
    --softn-consent-line-strong: #bcc6d2;
    --softn-consent-text: #14181d;
    --softn-consent-dim: #5a6472;
    --softn-consent-focus: #0f766e;
    --softn-consent-inset: rgba(20, 24, 29, 0.03);
    --softn-consent-shadow: 0 20px 40px rgba(20, 24, 29, 0.08);
  }

  .softn-consent-bar {
    box-sizing: border-box;
    flex-shrink: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.75rem;
    min-height: 48px;
    padding: 0.5rem clamp(1.25rem, 4vw, 3.5rem);
    background: var(--softn-consent-bg);
    border-bottom: 1px solid var(--softn-consent-line);
    color: var(--softn-consent-text);
    font-size: 0.8125rem;
    user-select: none;
  }
  .softn-consent-icon { display: flex; flex-shrink: 0; color: var(--softn-consent-dim); }
  /* What is asked is never cut: a long list of sites is scrolled to, and the
     buttons stay in sight beside it. */
  .softn-consent-msg {
    flex: 1 1 11rem;
    min-width: 0;
    max-height: 40vh;
    overflow: auto;
    overflow-wrap: anywhere;
    line-height: 1.4;
  }
  /* The app's own words (its name, a site) between the host's. */
  .softn-consent-msg bdi, .softn-consent-msg b { color: var(--softn-consent-text); font-weight: 600; }
  .softn-consent-items {
    display: flex; flex-wrap: wrap; gap: 0 1.5rem;
    margin: 0.125rem 0 0; padding: 0 0 0 1rem;
  }
  .softn-consent-actions { display: flex; align-items: center; gap: 0.5rem; flex-shrink: 0; margin-left: auto; }

  /* Yes and no are one look: neither is drawn as the one to press. */
  .softn-consent-btn {
    box-sizing: border-box;
    height: 32px;
    min-width: 4.5rem;
    padding: 0 0.75rem;
    border-radius: 8px;
    border: 1px solid var(--softn-consent-line-strong);
    background: var(--softn-consent-bg-2);
    color: var(--softn-consent-text);
    font: inherit;
    font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
    transition: border-color 180ms cubic-bezier(0.16, 1, 0.3, 1), color 180ms cubic-bezier(0.16, 1, 0.3, 1);
  }
  .softn-consent-btn:hover:not(:disabled) { border-color: var(--softn-consent-dim); }
  /* The app's own focus styles do not reach out here — the bar sits outside
     the app root on purpose — so it draws its own ring. */
  .softn-consent-btn:focus-visible,
  .softn-consent-chip:focus-visible { outline: 2px solid var(--softn-consent-focus); outline-offset: 2px; }

  .softn-consent-more {
    padding: 0; border: 0; background: none; color: inherit; font: inherit; cursor: pointer;
    text-decoration: underline; text-decoration-color: var(--softn-consent-dim); text-underline-offset: 3px;
  }
  .softn-consent-more:hover { text-decoration-color: var(--softn-consent-text); }
  .softn-consent-more:focus-visible { outline: 2px solid var(--softn-consent-focus); outline-offset: 2px; border-radius: 2px; }

  /* The dismissed state is a strip in the same flex column as the bar, not a
     button floating over the app: a corner button covered the app's own
     top-right control (measured on Glamour Studio's Settings), and in flow it
     is measured by the same observer, so the app is sized around it. It says
     what it is — an icon alone read as decoration — and that the app is
     running with what it asked for switched off. */
  .softn-consent-chip-strip {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 0.5rem;
    padding: 3px clamp(1.25rem, 4vw, 3.5rem);
    background: var(--softn-consent-bg);
    border-bottom: 1px solid var(--softn-consent-line);
    color: var(--softn-consent-dim);
    font-size: 0.75rem;
  }
  .softn-consent-chip-note { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .softn-consent-chip {
    display: inline-flex; align-items: center; gap: 0.375rem;
    height: 28px;
    padding: 0 0.625rem;
    border-radius: 8px;
    background: transparent;
    border: 1px solid var(--softn-consent-line-strong);
    color: var(--softn-consent-text);
    font: inherit;
    font-size: 0.75rem;
    font-weight: 500;
    cursor: pointer;
    animation: softn-consent-fade-in 250ms cubic-bezier(0.16, 1, 0.3, 1) both;
    transition: border-color 180ms cubic-bezier(0.16, 1, 0.3, 1);
  }
  .softn-consent-chip svg { color: var(--softn-consent-dim); }
  .softn-consent-chip:hover { border-color: var(--softn-consent-dim); }

  /* A finger needs 44px. Both queries: pointer:coarse does not match a desktop
     browser under touch emulation, which is how the bar was once measured at
     32px on a 375px viewport. */
  @media (pointer: coarse), (max-width: 560px) {
    .softn-consent-btn { height: 44px; }
    /* The chip is the only way back to the bar once it has been dismissed, so
       it is the one target here that must not be the smallest. */
    .softn-consent-chip { height: 44px; padding: 0 0.875rem; }
    .softn-consent-more { padding: 0.75rem 0.5rem; margin: -0.75rem -0.5rem; }
  }
  /* The question has a row of its own at every width, and the app's box is
     shorter by it until it is answered: laid over a phone's lower edge, it hid
     the app's own buttons there and put Allow in the place of one. */
  @media (max-width: 560px) {
    .softn-consent-bar { padding-inline: 0.75rem; }
    .softn-consent-bar .softn-consent-icon { display: none; }
  }

  @media (prefers-reduced-motion: reduce) {
    .softn-consent-bar *, .softn-consent-chip { transition: none !important; animation: none !important; }
  }
`;
