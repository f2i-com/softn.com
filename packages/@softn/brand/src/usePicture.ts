import { useCallback, useRef, useState } from 'react';

/**
 * Whether the picture at `src` is still on its way, for the wheel in its frame
 * (picture.css), and what its `img` needs for that to be known. A picture may be
 * there before React is: the front page arrives drawn. One far down the page is
 * not asked for until it is scrolled to, and a wheel nobody sees would keep a
 * phone awake, so it turns near the screen only. `first` is for a picture that
 * is on the screen from the start.
 */
export function usePicture(
  src: string | undefined,
  first = false
): {
  waiting: boolean;
  img: { ref: (img: HTMLImageElement | null) => void; onLoad: () => void; onError: () => void };
} {
  const [done, setDone] = useState<string>();
  const [near, setNear] = useState(first);
  const watch = useRef<IntersectionObserver | undefined>(undefined);
  // Here, or not to be had.
  const over = useCallback(() => {
    watch.current?.disconnect();
    setDone(src);
  }, [src]);
  const ref = useCallback(
    (img: HTMLImageElement | null) => {
      watch.current?.disconnect();
      if (!img) return;
      if (img.complete && img.naturalWidth > 0) setDone(src);
      else if (typeof IntersectionObserver === 'undefined') setNear(true);
      else {
        watch.current = new IntersectionObserver((seen) => setNear(seen[seen.length - 1].isIntersecting), {
          rootMargin: '200px',
        });
        watch.current.observe(img);
      }
    },
    [src]
  );
  return { waiting: near && src !== undefined && done !== src, img: { ref, onLoad: over, onError: over } };
}
