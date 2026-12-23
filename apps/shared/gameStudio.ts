// Lazy entry shared by Studio and SoftN Web. The generated guest is data for
// the ZIPP worker. Never import user scripts into the authoring page.
export * from '@softn/game';
export * from '../softn-game/src/bundle';
export * from '../softn-game/src/restore';
export * from './gameChanges';
export { chime, soundWaves, type SoundWave } from '../softn-game/src/chime';
