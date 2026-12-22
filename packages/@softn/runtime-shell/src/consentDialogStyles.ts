/** The detail dialog's styles. With the dialog and not with the bar's (./consentStyles), whose colours they use: a page that asks fetches these when Details is pressed. */
export const CONSENT_DIALOG_STYLES = `
  .softn-consent-overlay {
    position: absolute;
    inset: 0;
    z-index: 20;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    overflow-y: auto;
    padding: 1rem;
    background: var(--softn-consent-ground);
    color: var(--softn-consent-text);
  }
  .softn-consent-dialog {
    font-size: 0.875rem;
    letter-spacing: -0.01em;
    max-width: 440px;
    width: 100%;
    margin: auto 0;
    background: var(--softn-consent-bg);
    border: 1px solid var(--softn-consent-line);
    border-radius: 14px;
    box-shadow: var(--softn-consent-shadow);
    padding: clamp(1.25rem, 5vw, 2rem);
    animation: softn-consent-fade-in 200ms cubic-bezier(0.16, 1, 0.3, 1) both;
  }
  .softn-consent-dialog-head { display: flex; align-items: center; gap: 0.75rem; margin-bottom: 1.25rem; }
  .softn-consent-dialog-icon {
    width: 40px; height: 40px; flex-shrink: 0;
    border-radius: 10px; object-fit: cover;
    border: 1px solid var(--softn-consent-line);
  }
  .softn-consent-dialog-icon--blank {
    display: flex; align-items: center; justify-content: center;
    background: var(--softn-consent-bg-2); color: var(--softn-consent-dim);
  }
  .softn-consent-dialog-title {
    font-family: "Bricolage Grotesque Variable", "Bricolage Grotesque", system-ui, sans-serif;
    font-weight: 700; font-size: 1.125rem; letter-spacing: -0.02em;
  }
  .softn-consent-dialog-sub { color: var(--softn-consent-dim); font-size: 0.8125rem; margin-top: 2px; line-height: 1.45; }
  .softn-consent-list { list-style: none; margin: 0 0 1.25rem; padding: 0; display: flex; flex-direction: column; gap: 0.5rem; }
  .softn-consent-row {
    display: flex; align-items: flex-start; gap: 0.75rem;
    padding: 0.75rem 0.875rem;
    background: var(--softn-consent-inset);
    border: 1px solid var(--softn-consent-line);
    border-radius: 10px;
  }
  .softn-consent-row--empty { justify-content: center; color: var(--softn-consent-dim); font-size: 0.8125rem; }
  .softn-consent-row-icon {
    width: 32px; height: 32px; flex-shrink: 0; margin-top: 1px;
    display: flex; align-items: center; justify-content: center;
    border-radius: 8px; background: var(--softn-consent-bg-2); color: var(--softn-consent-dim);
  }
  .softn-consent-row-text { flex: 1; min-width: 0; }
  .softn-consent-row-label { font-size: 0.875rem; font-weight: 600; letter-spacing: -0.01em; }
  .softn-consent-row-desc { color: var(--softn-consent-dim); font-size: 0.8125rem; line-height: 1.5; margin-top: 2px; }
  .softn-consent-row-detail {
    color: var(--softn-consent-dim); font-size: 0.75rem; line-height: 1.5; margin-top: 4px; overflow-wrap: anywhere;
  }
  /* A host name is the one detail written as the machine reads it. */
  .softn-consent-host {
    font-family: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  .softn-consent-note { color: var(--softn-consent-dim); font-size: 0.75rem; line-height: 1.5; margin: -0.5rem 0 1.25rem; }
  .softn-consent-dialog-actions { display: flex; gap: 0.625rem; justify-content: flex-end; }
  .softn-consent-dialog-actions .softn-consent-btn { height: 40px; padding: 0 1.125rem; }
  .softn-consent-overlay .softn-consent-btn:focus-visible { outline: 2px solid var(--softn-consent-focus); outline-offset: 2px; }

  @media (prefers-reduced-motion: reduce) {
    .softn-consent-dialog { transition: none !important; animation: none !important; }
  }
`;
