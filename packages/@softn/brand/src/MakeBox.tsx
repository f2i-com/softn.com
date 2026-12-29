import React, { useEffect, useRef, useState } from 'react';

export type MakeKind = 'app' | 'game';
/** What somebody wants to make, in their own words, and which of the two it is. */
export interface MakeIdea {
  text: string;
  kind: MakeKind;
}

/** Things somebody could ask for. Pressing one writes it in the box, where it can be changed before it is used. */
export const IDEAS: ReadonlyArray<MakeIdea & { label: string }> = [
  {
    label: 'Packing list',
    text: 'A packing list for a weekend away, with a box to tick for each thing and a way to start again for the next trip',
    kind: 'app',
  },
  {
    label: 'Invoice maker',
    text: 'An invoice maker: add lines with hours and a rate, see the total with tax, and print it',
    kind: 'app',
  },
  {
    label: 'Lantern game',
    text: 'A 3D game where a fox collects lanterns in a forest before it gets dark',
    kind: 'game',
  },
];

const KINDS: ReadonlyArray<{ id: MakeKind; label: string }> = [
  { id: 'app', label: 'App' },
  { id: 'game', label: 'Game' },
];

export interface MakeBoxProps {
  /** The field's id, for the label and for links to the box. */
  id: string;
  /** The question is the page's own heading, or with 2 that of a section of it. */
  heading?: boolean | 2;
  /**
   * What the box holds, where the page keeps it. Left out, the field and the choice belong to the
   * browser: a page that is sent as HTML must still have, after its script arrives, what somebody
   * typed before it.
   */
  idea?: MakeIdea;
  /** Told of every change; and, where the browser keeps the box, of what is in it when the page starts or comes back. */
  onIdea: (idea: MakeIdea) => void;
  /** Where "Build it" leads, when it is a link to another page. It is followed only with something written. */
  href?: string;
  /** What "Build it" does, when it is a button. Only ever called because the person pressed for it. */
  onBuild?: (idea: MakeIdea) => void;
  /** Ask for more first: a second, quiet button. */
  onMore?: (idea: MakeIdea) => void;
  /** False where only apps can be made: there is nothing to choose. */
  kinds?: boolean;
  maxLength?: number;
  busy?: boolean;
  /** Why it could not be started. */
  error?: string;
  fieldRef?: React.RefObject<HTMLTextAreaElement>;
  /** A last line of the page's own, such as which AI will do the work. */
  children?: React.ReactNode;
}

/** One of the two brackets of the SoftN mark, as tall as the field it holds. */
function Bracket({ side }: { side: 'left' | 'right' }) {
  return (
    <svg className={`softn-make-bracket softn-make-bracket-${side}`} viewBox="0 0 16 100" preserveAspectRatio="none" aria-hidden="true">
      <path d={side === 'left' ? 'M13 3 3 50 13 97' : 'M3 3 13 50 3 97'} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/**
 * Where a person says what they want to make: the front page's box and the one Agent starts with.
 *
 * Enter is a line break, as in any field of this height; Ctrl or Command with it presses the button.
 */
export function MakeBox({ id, heading = false, idea, onIdea, href, onBuild, onMore, kinds = true, maxLength, busy = false, error, fieldRef, children }: MakeBoxProps): React.ReactElement {
  const ownField = useRef<HTMLTextAreaElement>(null);
  const field = fieldRef ?? ownField;
  const choice = useRef<HTMLFieldSetElement>(null);
  const link = useRef<HTMLAnchorElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [empty, setEmpty] = useState(false);
  const kept = idea !== undefined;

  const read = (): MakeIdea => ({
    text: field.current?.value ?? '',
    kind: choice.current
      ? choice.current.querySelector<HTMLInputElement>('input[value="game"]')?.checked ? 'game' : 'app'
      : idea?.kind ?? 'app',
  });
  const tell = (): void => {
    const now = read();
    if (now.text.trim()) setEmpty(false);
    onIdea(now);
  };
  const newest = useRef(tell);
  newest.current = tell;

  // Typed before the page's script ran, or put back by the browser on the way back to this page.
  useEffect(() => {
    if (kept) return;
    const look = (): void => newest.current();
    look();
    window.addEventListener('pageshow', look);
    return () => window.removeEventListener('pageshow', look);
  }, [kept]);

  const write = (example: MakeIdea): void => {
    const box = field.current;
    if (!box) return;
    box.focus();
    box.select();
    // Typed rather than set, where the browser can: Undo then brings back what was there.
    if (!document.execCommand?.('insertText', false, example.text)) box.value = example.text;
    const radio = choice.current?.querySelector<HTMLInputElement>(`input[value="${example.kind}"]`);
    if (radio) radio.checked = true;
    setEmpty(false);
    onIdea({ text: example.text, kind: example.kind });
  };

  const press = (event: React.SyntheticEvent): void => {
    if (busy) {
      event.preventDefault();
      return;
    }
    const now = idea ?? read();
    if (!now.text.trim()) {
      event.preventDefault();
      setEmpty(true);
      field.current?.focus();
      return;
    }
    // A link is followed by the browser, which can then also open it in another tab.
    if (href !== undefined) return;
    event.preventDefault();
    onBuild?.({ ...now, text: now.text.trim() });
  };

  const question = <label htmlFor={id}>What do you want to make?</label>;
  const said = empty ? 'Write a few words first, or pick an idea below.' : error;
  // With a button, Enter on the choice builds as well. A link needs no form, and one would send the
  // page to itself if it were used before the script is there.
  const Box = href === undefined ? 'form' : 'div';
  const Heading = heading === 2 ? 'h2' : 'h1';

  return (
    <Box className="softn-make" onSubmit={href === undefined ? press : undefined}>
      {heading ? <Heading className="softn-make-heading">{question}</Heading> : <p className="softn-make-label">{question}</p>}
      <div className="softn-make-field">
        <Bracket side="left" />
        <textarea
          id={id}
          ref={field}
          rows={3}
          maxLength={maxLength}
          value={idea?.text}
          onChange={tell}
          placeholder="A booking page for a bike shop, with a list of jobs and their status"
          aria-describedby={said ? `${id}-said` : undefined}
          // Reached with Tab, a browser is content to show the line to type on. Show the whole box, and the button under it.
          onKeyUp={(event) => { if (event.key === 'Tab') event.currentTarget.scrollIntoView({ block: 'nearest' }); }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.nativeEvent.isComposing) return;
            event.preventDefault();
            (link.current ?? button.current)?.click();
          }}
        />
        <Bracket side="right" />
      </div>
      <div className="softn-make-row">
        {kinds && (
          <fieldset className="softn-make-kinds" ref={choice}>
            <legend>What kind</legend>
            {KINDS.map(({ id: kind, label }) => (
              <label key={kind}>
                <input type="radio" name="make-kind" value={kind} onChange={tell}
                  checked={idea ? idea.kind === kind : undefined} defaultChecked={idea ? undefined : kind === 'app'} />
                <span>{label}</span>
              </label>
            ))}
          </fieldset>
        )}
        <div className="softn-make-go">
          {onMore && <button id={`${id}-more`} type="button" className="softn-make-more" onClick={() => onMore(idea ?? read())}>More choices</button>}
          {href === undefined
            ? <button ref={button} type="submit" className="softn-make-build" aria-busy={busy || undefined}>{busy ? 'Starting…' : 'Build it'}</button>
            : <a ref={link} className="softn-make-build" href={href} onClick={press}>Build it</a>}
        </div>
      </div>
      <p className="softn-make-said" id={`${id}-said`} role="status" data-kind={error && !empty ? 'error' : undefined}>{said}</p>
      <p className="softn-make-ideas">
        <span>For example</span>
        {IDEAS.map((example) => (
          <button key={example.label} type="button" onClick={() => write(example)}>{example.label}</button>
        ))}
      </p>
      {children}
    </Box>
  );
}
