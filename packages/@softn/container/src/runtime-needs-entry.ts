/**
 * `@softn/container/runtime-needs` — Slim entry for static app runtime
 * requirement analysis and offline feature preloading without pulling the full
 * `@softn/container` barrel.
 */

export { containerRuntimeNeeds, preloadContainerFeatures, type ContainerRuntimeNeeds } from './runtime-needs';
export { engineFileFor, glueFileFor, selectEngineTier } from './engine-tier';
export type { ZippEngineTier } from './types';
