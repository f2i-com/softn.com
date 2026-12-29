import { useEffect, useRef } from 'react';
import { CHANGE_WAYS, type ChangeWay } from '@softn/runtime-shell/changeWays';

/**
 * "Change it" on a card of the front page: the ways Runtime offers for an open app, as links, so
 * they work in the page as the build draws it, before any script has run. Under them the files to keep.
 */
export function ChangeMenu({ name, links, files = [] }: {
  name: string;
  links: ReadonlyArray<readonly [ChangeWay, string]>;
  files?: ReadonlyArray<{ label: string; note: string; href: string }>;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const outside = (event: Event) => {
      const at = event.target as Node;
      // Safari does not focus a link or a button that is pressed, but what is around it that can be: that is no leaving.
      if (menu.current?.open && !menu.current.contains(at) && !(event.type === 'focusin' && at.contains(menu.current))) menu.current.open = false;
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, []);
  return (
    <details className="change-menu" ref={menu} onKeyDown={(event) => {
      if (event.key !== 'Escape' || !event.currentTarget.open) return;
      event.currentTarget.open = false;
      event.currentTarget.querySelector('summary')?.focus();
    }}>
      <summary aria-label={'Change it: ' + name}>Change it</summary>
      <ul onClick={() => { if (menu.current) menu.current.open = false; }}>
        {links.map(([way, href]) => (
          <li key={way}><a href={href}>{CHANGE_WAYS[way].label}<small>{CHANGE_WAYS[way].note}</small></a></li>
        ))}
        {files.map(({ label, note, href }) => (
          <li key={href}><a href={href} download={href.slice(href.lastIndexOf('/') + 1)}>{label}<small>{note}</small></a></li>
        ))}
      </ul>
    </details>
  );
}
