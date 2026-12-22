import type { AppHosting } from './api';
import { describeCapability } from './capabilities';

type Hosted = Pick<AppHosting, 'mode' | 'serverHosted' | 'customBackendUrl'> & Partial<Pick<AppHosting, 'backendUrl'>>;

/** What the lines below are told from: a listing, or a file about to become one. */
export interface Reach {
  capabilities: string[];
  external?: { host: string } | null;
  hosting?: Hosted;
  trusted?: boolean;
}

const BACKENDS: Record<string, string> = { php: 'PHP', python: 'Python', rust: 'Rust', js: 'JavaScript', javascript: 'JavaScript', ts: 'TypeScript', typescript: 'TypeScript' };

/** The name of the language an app's backend is written in. */
export function backendName(runtime: string): string {
  return BACKENDS[runtime.toLowerCase()] ?? runtime.toUpperCase();
}

/** The server a publisher pointed the app at, when it is not one of SoftN's. */
export function ownServer(hosting: Hosted | undefined): string | null {
  // Where the app is pointed: a path is this site's, also when its publisher wrote it out.
  const address = hosting?.backendUrl ?? hosting?.customBackendUrl;
  if (!hosting?.serverHosted || !address || address.startsWith('/')) return null;
  try {
    return new URL(address).host;
  } catch {
    return address;
  }
}

/** Storage on this site, sync and hosted AI are asked for by name, and each of them goes out over the network. */
export function usesHostedService(capabilities: string[]): boolean {
  return capabilities.some((c) => c === 'storage' || c === 'sync' || c === 'ai');
}

/** A label inside a sentence: "camera", and "QR codes" as it is. */
function inSentence(label: string): string {
  return /^[A-Z][a-z]/.test(label) ? label.charAt(0).toLowerCase() + label.slice(1) : label;
}

/**
 * What to know before pressing Play, in one line: where the app runs, what it
 * asks for, and that it does not ask for the internet when that is so. An app
 * that uses a hosted service is not called one that does not: the service is in
 * the list, and the line says no more than that.
 */
export function trustLine({ capabilities, external, hosting, trusted }: Reach): string {
  if (external) return `Plays on ${external.host}, in a new tab. That site runs it, not SoftN.`;
  const own = ownServer(hosting);
  const where = own
    ? `Part of it runs on ${own}, a server its publisher chose.`
    : hosting?.mode === 'hybrid'
      ? 'Runs partly on a SoftN server, or all on your device.'
      : hosting?.serverHosted
        ? 'Part of it runs on a SoftN server, where its data is kept.'
        : 'Runs in a sandbox on your device.';
  if (capabilities.length === 0) return `${where} Asks for no permissions.`;
  const list = capabilities.map((c) => inSentence(describeCapability(c).label)).join(', ');
  const asks = trusted ? `Allowed by the site owner: ${list}.` : `Asks for: ${list}.`;
  const offline = !capabilities.includes('net') && !usesHostedService(capabilities) && !hosting?.serverHosted;
  return `${where} ${asks}${offline ? ' Does not ask for the internet.' : ''}`;
}
