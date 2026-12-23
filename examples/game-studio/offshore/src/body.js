import { makeFigure, pose } from '../../arcade/src/figure.js'

const poses = {
  // Loose and low, with the weight over the middle.
  trim: pose({ hips: [-0.09, 0.62, -0.2], back: [0.62, 0.35, 0.05], handL: [0.26, 0.98, -0.8], handR: [0.5, 0.92, 0.5] }),
  low: pose({ hips: [-0.13, 0.44, -0.2], back: [0.95, 0.4, 0.02], handL: [0.3, 0.86, -0.72], handR: [0.58, 0.62, 0.52] }),
  // Leaning into a turn at the bottom, the leading hand near the water.
  bottom: pose({ hips: [0.02, 0.5, -0.24], sit: [0.1, 0.3, 0], back: [0.75, 0.75, -0.1], handL: [0.1, 1.02, -0.62], handR: [0.72, 0.42, 0.44], head: [-0.15, 1.05, 0] }),
  // The tail pushed out at the top.
  snap: pose({ hips: [-0.14, 0.52, -0.34], sit: [0, -0.35, 0], back: [0.6, -0.55, 0.12], handL: [0.1, 1.05, -0.86], handR: [0.62, 1.12, 0.2], head: [0, -0.2, 0] }),
  // Heels in, the arms swinging round.
  cutback: pose({ hips: [-0.22, 0.52, -0.26], sit: [0, -0.5, 0], back: [0.35, -0.8, 0], handL: [-0.35, 1.2, -0.72], handR: [0.1, 1.15, 0.5], head: [0, -0.5, 0] }),
  // Folded up in the tube, the back hand in the wave.
  tuck: pose({ hips: [-0.15, 0.35, -0.24], back: [1.22, 0.5, 0], handL: [0.66, 0.72, -0.62], handR: [0.5, 0.46, 0.6], head: [-0.5, 1.0, 0] }),
  // Pressing down for speed.
  pump: pose({ hips: [-0.05, 0.74, -0.12], back: [0.5, 0.5, 0], handL: [0.2, 0.9, -0.72], handR: [0.44, 1.18, 0.56] }),
  // The board pulled up under the body, one hand on the rail.
  air: pose({ hips: [-0.1, 0.42, -0.2], back: [1.05, 0.15, 0.1], handL: [0.1, 1.2, -0.85], handR: [0.27, 0.05, 0.1], head: [-0.2, 0.7, 0] }),
  // Weight on the back foot.
  stall: pose({ hips: [-0.06, 0.5, -0.42], back: [0.72, 0.3, 0.25], handL: [0.62, 0.8, -0.78], handR: [0.4, 1.12, 0.28] }),
}
/** Lying on the board. The hips are turned by themselves here. */
const lying = {
  ...pose({
    hips: [0, 0.155, -0.32], back: [-0.36, 0, 0], head: [-0.62, 0, 0],
    footL: [0.09, 0.1, -1.24], footR: [-0.09, 0.1, -1.24], toeL: 0, toeR: 0,
    handL: [0.36, 0.02, 0.35], handR: [-0.36, 0.02, 0.35], kneeL: [0, -1, 0], kneeR: [0, -1, 0],
  }),
  flat: 1,
}
/** The surfer's body. */
export const makeBody = () => makeFigure(poses, lying)
