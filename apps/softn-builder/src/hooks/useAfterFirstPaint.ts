import { useEffect, useState } from 'react';

/** Kept for the page's life: what waited for the first drawing does not wait again. */
let painted = false;

/**
 * False until the page has been drawn once. A running app beside the code
 * loads an engine, and that is not to hold up the first sight of the project.
 * A tab opened in the background has not been drawn, and loads none.
 */
export function useAfterFirstPaint(): boolean {
  const [ready, setReady] = useState(painted);
  useEffect(() => {
    if (ready) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(() => {
        painted = true;
        setReady(true);
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [ready]);
  return ready;
}
