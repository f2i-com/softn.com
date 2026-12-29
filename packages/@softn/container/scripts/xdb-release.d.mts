export interface XdbPin { release: string; version: string; sumsSha256: string }
export function xdbPin(env?: Record<string, string | undefined>): XdbPin;
