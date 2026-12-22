/**
 * PermissionBar — the non-blocking form of a permission request.
 *
 * The app is already on screen and already running when this appears, with the
 * capabilities it declared withheld until Allow. So it is not a gate, and
 * nothing here may be worded as though the app is waiting on it. A modal that
 * has to be answered before anything is visible asks people to trust a bundle
 * they have not been allowed to look at yet.
 *
 * One bar for every host that runs one bundle — the web runtime, the desktop
 * loader and the single-app shell — so a bundle is asked in the same words
 * wherever it is opened. What differs between hosts (a browser asks separately
 * for the camera; "on this site" means nothing on a desktop) is `wording`. The
 * question itself is @softn/bundle-format's (`permissionAsk`), which the
 * container's bar and the single-app shell's ask too.
 */

import React, { useCallback, useContext, useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ASK_GUARD_MS, askEffect, permissionAsk, type AskPart, type AskWords } from '@softn/bundle-format/capabilities';
import type { Capability, PermissionConfig } from '@softn/core';
import { diffCapabilities, type PreviousBuild } from './consent';
import { CONSENT_BAR_STYLES } from './consentStyles';
import type { PermissionPrompt } from './PermissionPrompt';
import { PermissionSlot } from './permissionSlot';

/**
 * The words that differ between hosts. Everything left out is the browser
 * host's wording, which is what the web runtime and the single-app shell use.
 */
export interface ConsentWording {
  /** Where the question says things are kept and run. */
  words?: AskWords;
  /** The detail dialog's label and description for a capability. */
  details?: Partial<Record<Capability, { label?: string; description?: string }>>;
  /**
   * The dialog's sentence about the device's own camera/microphone prompt.
   * Omitted: the browser's. `null`: say nothing, for a host that has no such
   * prompt to point to.
   */
  deviceNote?: string | null;
}

/** What a host needs to raise the bar. Absent once a grant exists. */
export interface ConsentRequest {
  /** The config the app will get on Allow — the declared one, not a rebuild. */
  config: PermissionConfig;
  /** requestedCapabilities(config): the list the grant is written from. */
  capabilities: string[];
  appName: string;
  appIcon?: string;
  /**
   * The build of this app opened before this one, when there was one: the
   * bar says what this build asks for that it did not, so an update cannot
   * add a capability under a familiar-looking request.
   */
  previous?: PreviousBuild;
  onAllow: () => void;
  /**
   * The bar was put away with "Not now" (false) or brought back with
   * "Review permissions" (true). For a host that runs the app with
   * `withheldPermissions(declared, { asking: true })`: it hands the app the
   * same config with `asking` as told here, so that what the app asks for
   * while the bar is away is refused at once and not kept for an answer
   * nobody is being asked for.
   */
  onAsking?: (asking: boolean) => void;
  /**
   * What the app has asked for and is being kept until the person answers
   * (the renderer's `onConsentStatus`): the bar says the app is waiting.
   */
  waiting?: readonly string[];
  /**
   * Allowing will start the app again (the renderer's `onConsentStatus`):
   * said beside the buttons, before it is pressed.
   */
  restartOnAllow?: boolean;
}

export interface PermissionBarProps extends ConsentRequest {
  /** Measured height, so the host can reserve room for the bar. */
  onHeightChange?: (px: number) => void;
  /**
   * The element the app renders in. Allow unmounts the bar with the focused
   * button in it; focus goes back to where it was in the app — the field
   * being typed in, caret and all — or to this element, never to <body>. It
   * must be focusable (tabIndex={-1} will do).
   */
  appRootRef?: RefObject<HTMLElement | null>;
  wording?: ConsentWording;
  /** Added to the bar's class, for a host that styles or finds it by its own name. */
  className?: string;
  /** The app is not the one under the host's own bar: nothing of its question goes there. */
  offScreen?: boolean;
}

/** The desktop loader's words: no browser, no site. */
export const DESKTOP_WORDING: ConsentWording = {
  words: { storedAt: 'online', runsIn: 'on this computer' },
  details: {
    ai: { description: 'Download and run machine-learning models on this computer.' },
    accel: {
      description:
        'Run the calculation code it generates (an emulator, a signal kernel) directly on this computer, on its own data only, so it runs many times faster.',
    },
    // Who may read and change the records is the declaration's, per
    // collection, and is listed under this (PermissionPrompt).
    storage: {
      description: 'Keep records in this app’s own database online, such as a scoreboard or notes.',
    },
  },
  deviceNote:
    'Your system may ask you separately before the camera or microphone turns on. This covers what the app’s own code may do with what it gets.',
};

/** The question's words: the host's as text, the app's each in an element of its own, whichever way it reads. */
function Words({ parts }: { parts: readonly AskPart[] }): React.ReactElement {
  return <>{parts.map((part, i) => (typeof part === 'string' ? part : <bdi key={i}>{part.own}</bdi>))}</>;
}

/** What several capabilities let the app do, one after another in a sentence. */
function effects(capabilities: readonly string[], effect: (capability: string) => AskPart[]): AskPart[] {
  return capabilities.flatMap((capability, i): AskPart[] => [
    i === 0 ? '' : i === capabilities.length - 1 ? ', and ' : ', ',
    ...effect(capability),
  ]);
}

const SHIELD = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
       strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 2l8 4v6c0 5-3.4 8.6-8 10-4.6-1.4-8-5-8-10V6z" />
  </svg>
);

/**
 * Only the text-shaped input types carry a selection. `selectionStart` on a
 * checkbox or a colour picker throws rather than answering null.
 */
function isTextEntry(el: Element | null): el is HTMLInputElement | HTMLTextAreaElement {
  if (el instanceof HTMLTextAreaElement) return true;
  if (!(el instanceof HTMLInputElement)) return false;
  return /^(?:text|search|url|tel|password|email|)$/i.test(el.type);
}

/**
 * Put focus and caret back where the app had them.
 *
 * Only the element is remembered, never the offsets: a browser keeps an
 * input's selection across a blur, so reading it here — after the person has
 * finished typing and pressed Allow — is the position they actually left.
 * Reading before `focus()` matters too, because focusing a text field can
 * collapse the selection to its end.
 *
 * False when there is nothing to restore or the element has gone. A grant
 * is taken by the running app where it stands, so the field is usually
 * there; an app that had been refused something is started again for it,
 * and a field it draws conditionally may not survive that.
 */
function restoreFocus(element: HTMLElement | null): boolean {
  if (!element || !element.isConnected) return false;
  const selection = isTextEntry(element)
    ? { start: element.selectionStart, end: element.selectionEnd, direction: element.selectionDirection ?? ('none' as const) }
    : null;
  element.focus({ preventScroll: true });
  if (selection && selection.start !== null && selection.end !== null && isTextEntry(element)) {
    try {
      element.setSelectionRange(selection.start, selection.end, selection.direction);
    } catch {
      // Still in the document but no longer takes a selection. Focus landed.
    }
  }
  return document.activeElement === element;
}

export function PermissionBar({
  appName,
  appIcon,
  config,
  capabilities,
  previous,
  onAllow,
  onAsking,
  waiting,
  restartOnAllow,
  onHeightChange,
  appRootRef,
  wording,
  className,
  offScreen,
}: PermissionBarProps): React.ReactElement | null {
  const place = useContext(PermissionSlot);
  const slot = offScreen ? null : place;
  const [collapsed, setCollapsed] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  // The dialog is most of what this bar weighs, and few people open it: it is fetched on the press.
  const [Prompt, setPrompt] = useState<typeof PermissionPrompt | null>(null);
  const [noDetails, setNoDetails] = useState(false);
  const openDetails = (): void => {
    setShowDetails(true);
    setNoDetails(false);
    import('./PermissionPrompt').then(
      (loaded) => setPrompt(() => loaded.PermissionPrompt),
      () => {
        setShowDetails(false);
        setNoDetails(true);
      },
    );
  };
  const barRef = useRef<HTMLDivElement>(null);
  const chipRef = useRef<HTMLButtonElement>(null);
  const laterRef = useRef<HTMLButtonElement>(null);
  const restoredRef = useRef(false);

  // The bar comes up where the app is, or was: a press on its way to the app
  // may put the question away, and may not answer yes to it.
  const [guarded, setGuarded] = useState(true);
  useEffect(() => {
    if (collapsed) return;
    setGuarded(true);
    const timer = setTimeout(() => setGuarded(false), ASK_GUARD_MS);
    return () => clearTimeout(timer);
  }, [collapsed]);

  // Measured, never assumed. The height feeds --softn-tab-bar-height, which is
  // how @softn/components sizes an app root; a CSS guess that is wrong by one
  // wrapped line puts the bundle's own footer that far below the fold, and the
  // copy wraps at a width that depends on how many capabilities were asked for.
  useEffect(() => {
    if (!onHeightChange) return;
    const el = barRef.current;
    if (!el) {
      onHeightChange(0);
      return;
    }
    const report = (): void => onHeightChange(el.offsetHeight);
    report();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, [collapsed, slot, onHeightChange]);

  // Both controls that change this state unmount themselves in doing so.
  // Without this, focus falls to <body> and a keyboard user is dropped at the
  // top of the document instead of on the control that replaced the one they
  // pressed. Skipped on first render: nothing here may steal focus on arrival,
  // which is the modal behaviour being removed.
  useEffect(() => {
    if (collapsed) chipRef.current?.focus();
    else if (restoredRef.current) laterRef.current?.focus();
  }, [collapsed]);

  // Where focus goes after Allow. The last thing inside the app to take focus
  // is tracked as it happens rather than read at Allow: by the time the click
  // handler runs, focus is already on the Allow button, and a keyboard user
  // tabbed away from the field before that. The bar's own controls and its
  // dialog are skipped — they disappear on Allow.
  const allowedRef = useRef(false);
  const lastAppFocusRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const root = appRootRef?.current;
    if (!root) return;
    const remember = (event: FocusEvent): void => {
      const target = event.target;
      if (!(target instanceof HTMLElement) || target === root) return;
      if (target.closest('[data-softn-consent]')) return;
      lastAppFocusRef.current = target;
    };
    root.addEventListener('focusin', remember);
    return () => root.removeEventListener('focusin', remember);
  }, [appRootRef]);
  // Allow unmounts the bar, taking the focused button with it. Only after an
  // Allow: an unmount for any other reason — the tab closing, StrictMode's
  // rehearsal on arrival — must not move focus anywhere.
  useEffect(
    () => () => {
      if (!allowedRef.current) return;
      if (!restoreFocus(lastAppFocusRef.current)) appRootRef?.current?.focus({ preventScroll: true });
    },
    [appRootRef],
  );
  const allow = useCallback(() => {
    allowedRef.current = true;
    onAllow();
  }, [onAllow]);
  // Stable: the dialog's focus effect depends on it, and a fresh function on
  // every render of the bar (each height report re-renders the host) re-ran
  // that effect and pulled focus back to Not now mid-Tab.
  const closeDetails = useCallback(() => setShowDetails(false), []);

  // A bundle that asks for nothing has nothing to consent to; the hosts already
  // withhold the bar in that case, and this is the second line of it.
  if (capabilities.length === 0) return null;

  const words = wording?.words;
  const ask = permissionAsk(appName, capabilities, config, words);
  // Against the build opened before this one, when there was one: what an
  // update adds is the part that must not slide past a familiar request.
  const change = previous ? diffCapabilities(capabilities, previous.capabilities) : null;
  // The same names are "the same" only when the declarations are: one that
  // dropped its host list asks for "the internet" too, and reaches any host.
  // Not known, nothing is said either way.
  const sameNames = !!change && change.added.length === 0 && change.removed.length === 0;
  const unchangedText = !previous || !sameNames || previous.sameDeclaration === undefined
    ? ''
    : previous.sameDeclaration
      ? `The same as v${previous.version}.`
      : `What it may reach has changed since v${previous.version}.`;
  const now = (names: readonly string[]): React.ReactElement => <Words parts={effects(names, (name) => askEffect(name, config, words))} />;
  // Which sites the build before named, and whose its records were, is not kept, so neither is said.
  const before = (names: readonly string[]): React.ReactElement => (
    <Words
      parts={effects(names, (name) =>
        name === 'net' ? ['connect to the internet'] : name === 'storage' ? [`save records ${words?.storedAt ?? 'on this site'}`] : askEffect(name, null, words),
      )}
    />
  );
  const review = (): void => {
    restoredRef.current = true;
    setCollapsed(false);
    onAsking?.(true);
  };

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: CONSENT_BAR_STYLES }} />
      {slot && createPortal(
        <button
          ref={chipRef}
          type="button"
          className="softn-frame-btn softn-frame-permission"
          data-softn-consent={collapsed ? '' : undefined}
          title={collapsed ? 'What this app asked for is off. Look at it again.' : 'This app is asking for something, in the row SoftN shows with it.'}
          aria-label={collapsed ? 'Review permissions' : 'Permission request'}
          onClick={() => (collapsed ? review() : laterRef.current?.focus())}
        >
          {SHIELD}
          {/* The question is written right under it: while that is up, the mark alone. */}
          {collapsed && <span className="softn-frame-mobile-label">Review permissions</span>}
        </button>,
        slot,
      )}
      {collapsed ? (
        !slot && (
          <div ref={barRef} className="softn-consent-chip-strip" data-softn-consent="">
            <span className="softn-consent-chip-note">Running with permissions off.</span>
            <button ref={chipRef} type="button" className="softn-consent-chip" onClick={review}>
              {SHIELD}
              Review permissions
            </button>
          </div>
        )
      ) : (
        // status, not alert: alert is assertive and would interrupt the screen
        // reader at the exact moment the app is announcing its own content, on
        // every launch. Nothing here is urgent — the app is running, and it is
        // running in the safe state, so a person who never reads the bar loses
        // nothing.
        <div
          ref={barRef}
          className={className ? `softn-consent-bar ${className}` : 'softn-consent-bar'}
          role="status"
          // "asking", and not only a bar of the host's: a game that holds the mouse lets go of it while this waits.
          data-softn-consent="asking"
        >
          <span className="softn-consent-icon">{SHIELD}</span>
          <div className="softn-consent-msg">
            <Words parts={ask.question} />
            {ask.items.length > 0 && (
              <ul className="softn-consent-items">
                {ask.items.map((item, i) => (
                  <li key={capabilities[i]}><Words parts={item} /></li>
                ))}
              </ul>
            )}
            {change && change.added.length > 0 && <> New since v{previous!.version}: {now(change.added)}.</>}
            {change && change.added.length === 0 && change.removed.length > 0 && <> It no longer asks to {before(change.removed)}, as v{previous!.version} did.</>}
            {sameNames && unchangedText && <> {unchangedText}</>}
            {/* The one time the app is waiting on the bar: it asked for
                something the person has just had it do, and that is kept
                until they answer. Said, or the press looks like it did
                nothing. */}
            {waiting && waiting.length > 0 && (
              <span data-softn-consent-waiting=""> It is waiting for your answer{ask.items.length > 0 && <> to {now(waiting)}</>}.</span>
            )}
            {restartOnAllow && <span data-softn-consent-restart=""> Allowing starts it again.</span>}{' '}
            <button type="button" className="softn-consent-more" onClick={openDetails}>
              Details
            </button>
            {noDetails && <> The details could not be loaded. Check your connection and try again.</>}
          </div>
          <span className="softn-consent-actions">
            {/* "Not now", not "Deny": nothing is refused and nothing aborts —
                the app carries on with its capabilities withheld, exactly as it
                already was, and the dismissal is not recorded anywhere. */}
            <button
              ref={laterRef}
              type="button"
              className="softn-consent-btn softn-consent-later"
              onClick={() => {
                restoredRef.current = false;
                setShowDetails(false);
                setCollapsed(true);
                // What the app asked for and was kept for this answer is
                // refused now, and so is what it asks for while the bar is away.
                onAsking?.(false);
              }}
            >
              Not now
            </button>
            <button type="button" className="softn-consent-btn softn-consent-allow" disabled={guarded} onClick={allow}>
              Allow
            </button>
          </span>
        </div>
      )}
      {showDetails && Prompt && (
        <Prompt
          appName={appName}
          appIcon={appIcon}
          permissions={config}
          wording={wording}
          onAllow={() => {
            setShowDetails(false);
            allow();
          }}
          onClose={closeDetails}
        />
      )}
    </>
  );
}
