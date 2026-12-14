import { bundleGame, parseGameProject } from '../../../shared/gameStudio';

/**
 * Generate the same content-addressed archive as Export. The player never
 * imports a project's hooks or backend. Normal bundle validation, permissions,
 * storage isolation and the ZIPP workers apply on first open and every reopen.
 */
export function packGameProject(bytes: Uint8Array): Uint8Array {
  return bundleGame(parseGameProject(bytes));
}
