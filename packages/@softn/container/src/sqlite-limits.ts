/**
 * Platform-level upper bounds on persisted per-container SQLite databases.
 *
 * Kept separate from `local-backend-transport.ts` so `@softn/container/mount`
 * does not eagerly pull backend transport code when clamping container limits.
 */

export const PLATFORM_MAX_PERSISTED_SQLITE_DBS = 32;
export const PLATFORM_MAX_SINGLE_SQLITE_BYTES = 256 * 1024 * 1024;
export const PLATFORM_MAX_TOTAL_PERSISTED_SQLITE_BYTES = 256 * 1024 * 1024;
