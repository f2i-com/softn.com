/** Something said, and where in the app when that is known. */
export interface LogText {
  text: string;
  line?: number;
  file?: string;
}

export interface LogEntry extends LogText {
  id: number;
  level: 'log' | 'warn' | 'error';
  /** How often it was printed in a row. */
  count: number;
}
const maxEntries = 200, maxText = 4000;

/** What an app printed. A script can print in every frame, so keep the last
 * lines only and tell the page once per frame. */
export class AppLog {
  private last: LogEntry[] = [];
  private shown: readonly LogEntry[] = [];
  private listeners = new Set<() => void>();
  private frame?: number;
  private next = 1;

  add(level: string, { text, line, file }: LogText) {
    const kind = level === 'error' || level === 'warn' ? level : 'log';
    if (text.length > maxText) text = text.slice(0, maxText) + '…';
    const previous = this.last[this.last.length - 1];
    if (previous && previous.text === text && previous.level === kind && previous.line === line && previous.file === file) {
      this.last[this.last.length - 1] = { ...previous, count: previous.count + 1 };
    } else {
      this.last.push({ id: this.next++, level: kind, text, line, file, count: 1 });
      if (this.last.length > maxEntries) this.last.shift();
    }
    this.changed();
  }
  clear() {
    this.last = [];
    this.changed();
  }
  private changed() {
    this.frame ??= requestAnimationFrame(() => {
      this.frame = undefined;
      this.shown = [...this.last];
      for (const listener of this.listeners) listener();
    });
  }
  entries = () => this.shown;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
}
