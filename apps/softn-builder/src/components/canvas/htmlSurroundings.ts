/**
 * What the elements of an HTML page are drawn among: the page's stylesheet
 * as the canvas applies it, the files it names, what its logic starts with
 * and the records its lists would show.
 */

import { useEffect, useMemo, useState } from 'react';
import { parse } from '@softn/core/authoring';
import { useFilesStore } from '../../stores/filesStore';
import { useProjectStore } from '../../stores/projectStore';
import { useSchemaStore } from '../../stores/schemaStore';
import { useCanvasStore } from '../../stores/canvasStore';
import { artboardCss, type PageSize } from '../../utils/pageStyles';
import { assetPath, useCurrentAssets } from '../../utils/projectAssets';
import { createPreviewAssets } from '../../utils/previewBundle';
import { dockLogicFile, entryFileId, logicLanguageOf } from '../../utils/logicFiles';
import { startingValues, type Values } from '../../utils/writtenValues';
import { isDrawnTag, isShape } from '../../utils/nativeDrawing';
import { cachedByText } from '../../utils/cachedByText';
import type { HtmlSurroundings } from './HtmlElements';
import type { AssetFile, CanvasElement } from '../../types/builder';

const styleBlock = cachedByText((source: string): string => {
  try {
    return parse(source).style?.content ?? '';
  } catch {
    // A page that cannot be read has no canvas either.
    return '';
  }
}, 20);

/**
 * What a page of the runtime starts with before its own rules: the browser's
 * margins and padding, which the editor clears for its chrome, and the few
 * rules of the ThemeProvider. At no more weight than they have there.
 */
const BEFORE_THE_PAGE = `
:where([data-html-page] *) { margin: revert; padding: revert; box-sizing: border-box; }
:where([data-html-page]) a { color: var(--color-primary-600); text-decoration: none; }
:where([data-html-page]) :is(button, input, select, textarea) { font-family: inherit; font-size: inherit; }
`;

/** The style block of the page on the canvas, after the entry page's when it is not that one: they run in one document. */
function usePageStyle(): string {
  const source = useProjectStore((s) => s.source);
  return useFilesStore((s) => {
    const entryId = entryFileId(s.uiFiles, source);
    const files = [entryId, s.activeFileId].filter((id, at, all): id is string => id !== null && all.indexOf(id) === at);
    return files.map((id) => styleBlock(s.uiFiles.get(id)?.originalSource ?? '')).join('\n');
  });
}

/** Addresses for the project's own files, given back when the files change. */
function useFileUrl(): (path: string) => string {
  const assets = useCurrentAssets();
  const [files, setFiles] = useState(() => createPreviewAssets(new Map<string, AssetFile>()));
  useEffect(() => {
    const named = createPreviewAssets(new Map(assets.map((asset) => [assetPath(asset), asset])));
    setFiles(() => named);
    return () => named.dispose?.();
  }, [assets]);
  return useMemo(() => {
    // A page names a file from its own folder or from the project's: `assets/a.png`, `../assets/a.png`, `a.png`.
    return (path: string) => {
      const plain = path.split(/[?#]/)[0].replace(/^(?:\.{0,2}\/)+/, '');
      return files(plain) || files(`assets/${plain}`);
    };
  }, [files]);
}

function useValuesAndRecords(): Pick<HtmlSurroundings, 'values' | 'records'> {
  const retained = useProjectStore((s) => s.source);
  const logic = useFilesStore((s) => dockLogicFile(s.activeFileId, s.uiFiles, s.logicFiles, entryFileId(s.uiFiles, retained)));
  const entities = useSchemaStore((s) => s.entities);
  const seedData = useSchemaStore((s) => s.seedData);
  return useMemo(() => {
    const starts: Values = logic ? startingValues(logic.content, logicLanguageOf(logic.path)) : {};
    const lists: Record<string, unknown> = {};
    const records: { names: string[]; record: Record<string, unknown> }[] = [];
    for (const entity of entities) {
      const rows = seedData.get(entity.id) ?? [];
      if (rows.length === 0) continue;
      const names = [entity.alias, entity.name].filter((name): name is string => Boolean(name));
      // As the database gives a record, and with its fields at hand as a page's `<collection>` does.
      const given = rows.map((row, index) => ({ id: String(index + 1), ...row, data: row }));
      if (entity.alias) lists[entity.alias] = given;
      records.push({ names, record: given[0] });
    }
    return { values: Object.assign(Object.create(null) as Record<string, unknown>, lists, starts), records };
  }, [logic, entities, seedData]);
}

/** {@link HtmlSurroundings} for a page of this size, and the text of its style element. */
export function useHtmlSurroundings({ width, height }: PageSize): { surroundings: HtmlSurroundings; css: string } {
  const style = usePageStyle();
  const fileUrl = useFileUrl();
  const { values, records } = useValuesAndRecords();
  const scoped = useMemo(() => artboardCss(style, { width, height }, fileUrl), [style, width, height, fileUrl]);
  const surroundings = useMemo<HtmlSurroundings>(
    () => ({ around: { size: { width, height }, fileUrl, names: scoped.names }, values, records }),
    [width, height, fileUrl, scoped, values, records]
  );
  return { surroundings, css: `${BEFORE_THE_PAGE}${scoped.css}` };
}

/**
 * Whether a page is an HTML page or one made of components: what it has more
 * of. It stays what it is until it is mostly the other, so that adding a
 * component to it, or taking a paragraph away, does not turn the canvas over.
 */
export function isHtmlPage(elements: ReadonlyMap<string, CanvasElement>, was: boolean): boolean {
  let html = 0;
  let all = 0;
  for (const { block, componentType: type } of elements.values()) {
    if (block || type === '#text' || type === 'App' || isShape(type)) continue;
    all++;
    if (isDrawnTag(type)) html++;
  }
  return html > all * (was ? 0.25 : 0.5);
}

/** {@link isHtmlPage} for the page on the canvas, followed as it is edited; and whether it has any HTML in it. */
export function usePageKind(): { html: boolean; someHtml: boolean } {
  const elements = useCanvasStore((s) => s.elements);
  const page = useCanvasStore((s) => `${s.pageId}/${s.rootId}`);
  const [before, setBefore] = useState({ page, html: false });
  const kind = useMemo(() => {
    const html = isHtmlPage(elements, before.page === page && before.html);
    return { html, someHtml: html || [...elements.values()].some((element) => !element.block && isDrawnTag(element.componentType)) };
  }, [elements, page, before]);
  if (before.page !== page || before.html !== kind.html) setBefore({ page, html: kind.html });
  return kind;
}
