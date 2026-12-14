import { useSyncExternalStore } from 'react';

function subscribeConnection(refresh: () => void) {
  window.addEventListener('online', refresh);
  window.addEventListener('offline', refresh);
  return () => {
    window.removeEventListener('online', refresh);
    window.removeEventListener('offline', refresh);
  };
}
const isOnline = () => navigator.onLine !== false;
export function useOnline() {
  return useSyncExternalStore(subscribeConnection, isOnline, () => true);
}
