import type React from 'react';
import { usePicture } from '@softn/brand';

/** One of the site's own pictures, in a frame that shows a wheel until it is there. */
export function Picture({ src, width, height }: { src: string; width: number; height: number }): React.ReactElement {
  const { waiting, img } = usePicture(src);
  return (
    <div className="picture" data-waiting={waiting ? '' : undefined}>
      <img {...img} src={src} alt="" width={width} height={height} loading="lazy" decoding="async" />
    </div>
  );
}
