/**
 * How the service worker (pwa-sw.js) asks for a file while it installs.
 *
 * An install is some two hundred files, and one that does not arrive undoes all of it until the
 * person's next visit: a moment without a connection, a connection cut in the middle of a file,
 * or a host that is busy. So a file is asked for again, after a pause, before that is accepted.
 */
const PAUSES_MS = [500, 2000, 5000];

export function patientFetch(ask, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))) {
  return async (request, options) => {
    for (let turn = 0; ; turn++) {
      const last = turn === PAUSES_MS.length;
      try {
        const response = await ask(request, options);
        if (last || !(response.status === 429 || response.status >= 500)) {
          // To its end: what is cut short is found out here, and not as it is put in the cache.
          if (response.ok) await response.clone().arrayBuffer();
          return response;
        }
      } catch (error) {
        if (last) throw error;
      }
      await wait(PAUSES_MS[turn]);
    }
  };
}
