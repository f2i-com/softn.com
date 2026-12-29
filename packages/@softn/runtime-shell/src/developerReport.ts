/**
 * What somebody who builds an app takes out of the developer panel: the parts they chose, and
 * nothing else, with what may be somebody's taken out of the texts. Rows of a database are not
 * among the parts.
 */
import type { ContainerDiagnostics, RequestTrace } from '@softn/container';
import type { LogEntry } from './appLog';

export const REPORT_PARTS = {
  versions: 'What runs it',
  requests: 'Requests, with their SQL without its values',
  databases: 'Databases: their size, and whether they are saved',
  schema: 'The tables of its databases',
  console: 'Console. The app wrote it, and it may name people.',
  permissions: 'What the app may do',
} as const;
export type ReportPart = keyof typeof REPORT_PARTS;

export interface DeveloperReport {
  format: 'softn-developer-report';
  formatVersion: 1;
  app: string;
  madeAt: string;
  /** What was chosen. What is not here was left out, and not found empty. */
  parts: ReportPart[];
  versions?: ContainerDiagnostics['versions'];
  requests?: RequestTrace[];
  databases?: Array<{ name: string; state: string; code?: string; revision?: number; byteLength?: number }>;
  schema?: Record<string, unknown>;
  console?: Array<{ level: string; text: string; count: number; line?: number; file?: string }>;
  permissions?: ReturnType<ContainerDiagnostics['permissions']>;
}

/** The beginnings of what lets somebody in, as those who give them out write them. */
const SECRET = /\b(?:Bearer|Basic)\s+[\w+/=.~-]{8,}|\beyJ[\w-]{8,}(?:\.[\w-]+){0,2}|\b(?:sk|pk|rk|gh[opsu]|xox[abp]|AKIA)[-_]?[\w-]{12,}/g;
/** What is called one, with all that follows on its line: a passphrase has spaces in it. */
const NAMED_SECRET = /((?:pass(?:word|wd|phrase|code|key)?|pwd|\bpin|\botp|secret|token|credentials?|(?:api|access|private|secret)[-_ ]?key|authori[sz]ation|cookie|session(?:[-_ ]?id)?)["']?\s*[:=]\s*)(?:"[^"\n]*"?|'[^'\n]*'?|[^\n,;&}]+)/gi;
/** A telephone number, a card or an account. A number with one point in it is a measurement. */
const LONG_NUMBER = /(?<!\d|\d\.)\+?\d(?:[ ().-]{0,2}\d){8,}/g;

/** A text without mail addresses, keys, long numbers and codes, and what an address asks for. */
export function redactText(text: string): string {
  return text
    .replace(SECRET, '…')
    .replace(NAMED_SECRET, '$1…')
    .replace(/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu, '…')
    .replace(/(\bhttps?:\/\/[^\s?#"'<>]*)[?#][^\s"'<>]*/g, '$1?…')
    .replace(/\b(?=[\w-]*\d)[\w-]{24,}\b/g, '…')
    .replace(LONG_NUMBER, (number) => (/^\d+\.\d+$/.test(number) ? number : '…'));
}

export async function developerReport(
  app: string,
  parts: readonly ReportPart[],
  from: { app: ContainerDiagnostics | null; log: readonly LogEntry[] }
): Promise<DeveloperReport> {
  const chosen = (Object.keys(REPORT_PARTS) as ReportPart[]).filter((part) => parts.includes(part));
  const look = from.app;
  const report: DeveloperReport = { format: 'softn-developer-report', formatVersion: 1, app, madeAt: new Date().toISOString(), parts: chosen };
  for (const part of chosen) {
    if (part === 'console') {
      report.console = from.log.map(({ level, text, count, line, file }) => ({ level, text: redactText(text), count, ...(line === undefined ? {} : { line }), ...(file ? { file } : {}) }));
    } else if (!look) continue;
    else if (part === 'versions') report.versions = look.versions;
    else if (part === 'requests') report.requests = [...look.requests()];
    else if (part === 'permissions') report.permissions = look.permissions();
    else {
      const databases = look.databases();
      if (part === 'databases') {
        report.databases = Object.entries(databases).map(([name, { state, code, revision, byteLength }]) => ({ name, state, code, revision, byteLength }));
      } else {
        const schemas: Array<readonly [string, unknown]> = [];
        // A default in a table's definition is a value somebody wrote, so of a table its names only.
        for (const name of Object.keys(databases)) {
          schemas.push([name, await look.schema(name).then(
            ({ tables }) => tables.map((table) => ({ name: table.name, columns: table.columns.map(({ name: column, type, notNull, primaryKey }) => ({ name: column, type, notNull, primaryKey })) })),
            () => 'could not be read'
          )]);
        }
        report.schema = Object.fromEntries(schemas);
      }
    }
  }
  return report;
}
