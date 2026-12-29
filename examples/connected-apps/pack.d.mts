export type ConnectedApp = 'customers' | 'inventory' | 'invoicing' | 'appointments';
export const APPS: ConnectedApp[];
export function filesOf(app: ConnectedApp): Record<string, string>;
export function pack(files: Record<string, string>): Uint8Array;
