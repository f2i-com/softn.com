import type { Quaternion } from 'three';

/** A quaternion with its own numbers. Its x, y, z and w are accessors that give
 * them, and in ZIPP each costs about ten times what a plain field does. */
export type Turn = Quaternion & { _x:number; _y:number; _z:number; _w:number };
