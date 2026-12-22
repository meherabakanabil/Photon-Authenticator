// Reading and writing the browser's storage. "local" is on disk and must only ever get sealed
// data. "session" is in memory only, and the browser empties it when it closes.

export const localGet = (key) => area("local").get(key);
export const localSet = (values) => area("local").set(values);
export const localRemove = (key) => area("local").remove(key);
export const sessionGet = (key) => area("session").get(key);
export const sessionSet = (values) => area("session").set(values);
export const sessionRemove = (key) => area("session").remove(key);

const LOCK_NAME = "photon-storage";
let queue = Promise.resolve();

// Runs one task at a time across the popup and the service worker, so that neither can write
// with an old key while the other changes it. Never call it from inside another exclusive task.
export function exclusive(task) {
  if (globalThis.navigator?.locks) return navigator.locks.request(LOCK_NAME, task);
  const run = queue.then(task, task);
  queue = run.catch(() => {});
  return run;
}

function area(name) {
  const storage = globalThis.chrome?.storage?.[name];
  if (storage) {
    return {
      get: async (key) => (await storage.get(key))?.[key],
      set: (values) => storage.set(values),
      remove: (key) => storage.remove(key)
    };
  }
  // Only for opening the pages outside the extension while developing.
  const web = name === "local" ? globalThis.localStorage : globalThis.sessionStorage;
  return {
    async get(key) {
      const raw = web?.getItem(key);
      return raw ? JSON.parse(raw) : undefined;
    },
    async set(values) {
      for (const [key, value] of Object.entries(values)) web?.setItem(key, JSON.stringify(value));
    },
    async remove(key) {
      for (const item of [].concat(key)) web?.removeItem(item);
    }
  };
}
