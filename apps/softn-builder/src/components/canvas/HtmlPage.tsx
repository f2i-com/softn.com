/**
 * An HTML page on the canvas: a sheet as wide as a window, drawn to fit.
 *
 * A page's own stylesheet lays it out for the width it has, so it has the
 * width of a desktop here whatever room the panels leave, and is drawn
 * smaller to fit. At the canvas's own width a page made for a desktop would
 * be drawn as it is on a tablet, beside a preview that shows it on a desktop.
 */

import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useCanvasStore } from '../../stores/canvasStore';
import { useFilesStore } from '../../stores/filesStore';
import { ARTBOARD, type PageSize } from '../../utils/pageStyles';
import { drawnAttributes } from '../../utils/nativeDrawing';
import { parse } from '@softn/core/authoring';
import { hasSingleAppRoot } from '../../utils/sourceFrame';
import { cachedByText } from '../../utils/cachedByText';
import { HtmlRegion, SurroundingsContext } from './HtmlElements';
import { useHtmlSurroundings } from './htmlSurroundings';
import { usePageOfApp } from './DrawnComponent';

const WIDTHS = {
  // The narrowest most stylesheets still lay out as a desktop: the wider, the smaller its words are drawn.
  desktop: { label: 'Desktop', width: 1024, height: 720 },
  tablet: { label: 'Tablet', width: 768, height: 1024 },
  phone: { label: 'Phone', width: 390, height: 844 },
} as const;
type Width = keyof typeof WIDTHS;
const ALL = Object.keys(WIDTHS) as Width[];

/** The width a page is first shown at: the desktop's, until drawing that to fit would leave its words too small to read. Not measured yet (0), it is the desktop's. */
const firstWidth = (room: number): Width => (room === 0 || room >= 620 ? 'desktop' : room >= 460 ? 'tablet' : 'phone');

/** Whether the page has an `<App>` of its own: the canvas has one for every page, and the running app has not. */
const writesApp = cachedByText((source: string): boolean => {
  try {
    return hasSingleAppRoot(parse(source));
  } catch {
    return true;
  }
}, 20);

interface HtmlPageProps {
  ids: readonly string[];
  drawComponent: (id: string, depth: number) => React.ReactNode;
  focusedElementId: string | null;
  onTreeFocusChange: (id: string) => void;
  /** The width chosen, and how it is chosen, which the canvas keeps so that it outlasts the page. */
  view: PageView;
}

export interface PageView {
  width: Width | null;
  /** At its own size, and not drawn to fit. */
  full: boolean;
  /** The room there is for the page, as last measured. */
  room: number;
}

const widthOf = (view: PageView): Width => view.width ?? firstWidth(view.room);
function sizeOf(view: PageView): PageSize & { scale: number } {
  const chosen = WIDTHS[widthOf(view)];
  // On a wide screen the desktop is as wide as the room: its words are then the size they are.
  const width = widthOf(view) === 'desktop' ? Math.max(chosen.width, view.full ? 0 : Math.floor(view.room)) : chosen.width;
  return { width, height: chosen.height, scale: view.full || view.room === 0 ? 1 : Math.min(1, view.room / width) };
}

export function HtmlPage({ ids, drawComponent, focusedElementId, onTreeFocusChange, view }: HtmlPageProps) {
  const { width, height, scale } = sizeOf(view);
  const { surroundings, css } = useHtmlSurroundings({ width, height });
  const app = usePageOfApp();
  const rootId = useCanvasStore((s) => s.rootId);
  const root = useCanvasStore((s) => s.elements.get(s.rootId));
  const elements = useCanvasStore((s) => s.elements);
  const hasApp = useFilesStore((s) => {
    const source = s.activeFileId ? s.uiFiles.get(s.activeFileId)?.originalSource : undefined;
    return source === undefined || writesApp(source);
  });
  const own = useMemo(() => (root ? drawnAttributes(root, surroundings.values, surroundings.around) : {}), [root, surroundings]);

  // The page is as long as what is on it, and never shorter than a window.
  const page = useRef<HTMLDivElement>(null);
  const [length, setLength] = useState<number>(height);
  useLayoutEffect(() => {
    const node = page.current;
    if (!node) return;
    const measure = () => setLength(Math.max(height, node.scrollHeight));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const sized = new ResizeObserver(measure);
    for (const child of node.children) sized.observe(child);
    return () => sized.disconnect();
  }, [height, width, css, elements]);

  // An App is a window high and scrolls what is longer. Here all of it is laid out, so all of it can be worked on.
  const appStyle = { ...app?.style, ...(own.style as React.CSSProperties | undefined), height, overflow: 'visible' };
  return (
    <SurroundingsContext.Provider value={surroundings}>
      <div data-html-sheet="" style={{ width: width * scale, height: length * scale }}>
        <style data-html-page-style="">{css}</style>
        <HtmlRegion
          ids={ids}
          depth={0}
          pageId={rootId}
          drawComponent={drawComponent}
          focusedElementId={focusedElementId}
          onTreeFocusChange={onTreeFocusChange}
          frame={(drawn) => (
            <div data-html-page="" style={{ width, height: length, transform: scale === 1 ? undefined : `scale(${scale})`, colorScheme: app?.side, background: 'var(--color-bg)' }}>
              <div data-softn-app={ARTBOARD} style={{ display: 'contents' }}>
                {hasApp ? (
                  <div>
                    <div ref={page} className={[app?.className, own.className].filter(Boolean).join(' ')} data-theme={app?.side} style={appStyle}>
                      {drawn}
                    </div>
                  </div>
                ) : (
                  <div ref={page} className={`softn-theme-${app?.side ?? 'light'}`} style={{ minHeight: height }}>
                    {drawn}
                  </div>
                )}
              </div>
            </div>
          )}
        />
      </div>
    </SurroundingsContext.Provider>
  );
}

/** How wide the page is drawn: over the canvas, as Preview has it over the preview. */
export function PageWidth({ view, onChange }: { view: PageView; onChange: (view: PageView) => void }) {
  const now = widthOf(view);
  const { scale } = sizeOf({ ...view, full: false });
  return (
    <div className="bl-preview-header" data-html-width="">
      <div className="wb-tabs" role="group" aria-label="Page width">
        {ALL.map((width) => (
          <button key={width} type="button" aria-pressed={width === now} title={`${WIDTHS[width].width} pixels wide`} onClick={() => onChange({ ...view, width })}>
            {WIDTHS[width].label}
          </button>
        ))}
      </div>
      {scale < 0.995 && (
        <div className="wb-tabs">
          <button
            type="button"
            aria-pressed={view.full}
            aria-label="Actual size"
            title={view.full ? 'Drawn at its own size. Press to fit it to the canvas.' : `Drawn at ${Math.round(scale * 100)} % to fit. Press for its own size.`}
            style={{ whiteSpace: 'nowrap' }}
            onClick={() => onChange({ ...view, full: !view.full })}
          >
            100 %
          </button>
        </div>
      )}
    </div>
  );
}
