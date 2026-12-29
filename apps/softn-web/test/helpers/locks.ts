/** The browser's locks (`navigator.locks`), as much as the runtime uses: shared and exclusive, waited for in order, given up by a signal. */
interface Asked { name: string; mode: 'shared' | 'exclusive'; start: () => void }

export function memoryLocks(): LockManager {
  let held: Asked[] = [];
  let pending: Asked[] = [];
  const next = (): void => {
    for (const one of [...pending]) {
      const before = pending.slice(0, pending.indexOf(one)).some(({ name }) => name === one.name);
      const others = held.filter(({ name }) => name === one.name);
      if (before || (others.length > 0 && (one.mode === 'exclusive' || others.some(({ mode }) => mode === 'exclusive')))) continue;
      pending = pending.filter((each) => each !== one);
      held.push(one);
      one.start();
    }
  };
  return {
    request(name: string, options: LockOptions | ((lock: unknown) => unknown), work?: (lock: unknown) => unknown) {
      const { mode = 'exclusive', signal } = typeof options === 'function' ? {} as LockOptions : options;
      const run = typeof options === 'function' ? options : work!;
      return new Promise((resolve, reject) => {
        const one: Asked = {
          name, mode,
          start: () => {
            void Promise.resolve().then(() => run({ name, mode })).then(resolve, reject).finally(() => {
              held = held.filter((each) => each !== one);
              next();
            });
          },
        };
        signal?.addEventListener('abort', () => {
          if (!pending.includes(one)) return;
          pending = pending.filter((each) => each !== one);
          reject(signal.reason);
          next();
        });
        pending.push(one);
        next();
      });
    },
    query: async () => ({ held: held.map(({ name, mode }) => ({ name, mode })), pending: pending.map(({ name, mode }) => ({ name, mode })) }),
  } as unknown as LockManager;
}
