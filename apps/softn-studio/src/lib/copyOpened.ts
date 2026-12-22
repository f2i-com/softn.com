/**
 * What every app opened as a copy begins with, whichever way it came (a file,
 * a remix, an example): the app running, a file somebody can read behind Code,
 * and a line in the chat that says whose copy it is and what can be asked.
 */

import { randomUUID } from '@softn/bundle-format/crypto';
import { isHostedEditor } from '@softn/editor-shared/hostedEditor';
import type { VFSFile } from '../types/studio';
import { useAIStore, useWorkspaceStore } from '../stores';
import { useCanvasView } from '../stores/canvasView';
import { pageScriptToEdit, projectContainerMode } from './sourceKinds';
import { getBundleEntryPath } from './studioProject';

/** A page with nothing in it, or a title over an empty element, that leaves the app to its script. */
function isShell(html: string): boolean {
  const body = html.replace(/<!--[\s\S]*?-->|<(head|script|style|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  if (!/\p{L}{2}/u.test(body.replace(/<[^>]*>/g, ' '))) return true;
  return /<(\w+)\b[^>]*\sid=[^>]*>\s*<\/\1\s*>/i.test(body) && !/<(?:button|input|select|textarea|a|li|td)\b/i.test(body);
}

/** Written by a person, and not packed by a tool into a few very long lines. */
const isWritten = (code: string): boolean => code.length / code.split('\n').length < 200;

/**
 * The file to read an app from: its page or, when that is an empty shell that
 * loads a script, the script. A remix of a finished app opened on seventeen
 * lines around `<div id="app"></div>`.
 */
export function fileToRead(files: Map<string, VFSFile>): string | null {
  const page = getBundleEntryPath(files);
  const html = page ? files.get(page)?.content : null;
  if (!page || typeof html !== 'string' || projectContainerMode(files) !== 'web' || !isShell(html)) return page;
  const script = pageScriptToEdit(page, html, files);
  const code = script ? files.get(script)?.content : null;
  return typeof code === 'string' && isWritten(code) ? script : page;
}

/** Show the app running, with `file`, or the one to read it from, behind Code. */
export function openOnReadableFile(files: Map<string, VFSFile>, file = fileToRead(files)): void {
  if (!file) return;
  useWorkspaceStore.getState().setActiveFilePath(file);
  useCanvasView.getState().show('preview', file);
}

export function greetCopy(name: string, game = false, how = ''): void {
  const asks = game ? 'move something in the scene, make the player faster, or keep a list of best scores' : 'change its name and colors, or add a page';
  // What a host opens here is the app itself, which goes back to it.
  const whose = isHostedEditor() ? '' : 'your copy of ';
  useAIStore.getState().addMessage({
    id: randomUUID(),
    role: 'assistant',
    content: `This is ${whose}${name}.${how} Say what to change, for example: ${asks}.`,
    timestamp: Date.now(),
    greeting: true,
  });
}
