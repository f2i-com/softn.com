// Imported before the SDK, which makes Three.js objects as it loads. SoftN gives an app only
// a part of Three.js where a worker cannot draw (no OffscreenCanvas, as in Safari before 17).
import { Quaternion } from 'three';
import { unsupported } from './unsupported';

if (typeof Quaternion !== 'function') {
  const line = typeof document !== 'undefined' && document.getElementById('loading-text');
  if (line) line.textContent = unsupported;
  throw new Error(unsupported);
}
