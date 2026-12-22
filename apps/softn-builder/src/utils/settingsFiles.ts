/**
 * manifest.json and permission.json: the app's settings, as files.
 *
 * Every other file of a project is one of its own; these two are written by
 * the Builder, from what is set in the Download window, each time it writes the bundle. They
 * are listed with the files all the same, as they are in Agent, and are read
 * from the bundle itself: what is shown is what a download has.
 */

import { strFromU8, unzipSync } from 'fflate';
import { SETTINGS_FILES } from '@softn/editor-shared/Workbench';
import { buildProjectBundle } from './buildProjectBundle';
import { buildPermissionJson, type PermissionDeclaration } from './permissions';

export const isSettingsFile = (path: string): boolean => SETTINGS_FILES.includes(path);

/** Those of the two the project's bundle has: an app that asks for nothing has no permission.json. */
export function settingsFilesOf(permissions: PermissionDeclaration): string[] {
  return SETTINGS_FILES.filter((path) => path !== 'permission.json' || buildPermissionJson(permissions) !== null);
}

/** One of them as the bundle has it now, or null when the bundle has none. Rejects, as Download does, where no bundle can be written. */
export async function readSettingsFile(path: string): Promise<string | null> {
  const found = unzipSync(await buildProjectBundle(), { filter: (file) => file.name === path })[path];
  return found ? strFromU8(found) : null;
}
