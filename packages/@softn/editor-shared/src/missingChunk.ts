/** Whether `import()` failed because the file could not be fetched, in each browser's words. */
export function isMissingChunk(cause: unknown): boolean {
  return cause instanceof TypeError && /dynamically imported module|importing a module script failed/i.test(cause.message);
}
