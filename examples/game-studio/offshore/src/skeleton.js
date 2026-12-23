// The surfer stands with the feet on the ground, faces +Z and holds the arms
// out and a little down. Left is +X. Every bone starts without a rotation.
const drop = 0.6,
  out = Math.cos(drop),
  down = -Math.sin(drop)
const arm = (length, side) => [side * out * length, down * length, 0]
export const bones = [
  { name: 'hips', parent: -1, offset: [0, 0.965, 0] },
  { name: 'spine', parent: 0, offset: [0, 0.105, 0] },
  { name: 'chest', parent: 1, offset: [0, 0.165, 0] },
  { name: 'neck', parent: 2, offset: [0, 0.245, -0.012] },
  { name: 'head', parent: 3, offset: [0, 0.095, 0.014] },
  { name: 'collarL', parent: 2, offset: [0.035, 0.185, 0] },
  { name: 'armL', parent: 5, offset: [0.145, 0, -0.005] },
  { name: 'elbowL', parent: 6, offset: arm(0.285, 1) },
  { name: 'handL', parent: 7, offset: arm(0.262, 1) },
  { name: 'collarR', parent: 2, offset: [-0.035, 0.185, 0] },
  { name: 'armR', parent: 9, offset: [-0.145, 0, -0.005] },
  { name: 'elbowR', parent: 10, offset: arm(0.285, -1) },
  { name: 'handR', parent: 11, offset: arm(0.262, -1) },
  { name: 'legL', parent: 0, offset: [0.092, -0.035, 0] },
  { name: 'kneeL', parent: 13, offset: [0.004, -0.435, 0.006] },
  { name: 'footL', parent: 14, offset: [0.002, -0.415, -0.014] },
  { name: 'legR', parent: 0, offset: [-0.092, -0.035, 0] },
  { name: 'kneeR', parent: 16, offset: [-0.004, -0.435, 0.006] },
  { name: 'footR', parent: 17, offset: [-0.002, -0.415, -0.014] },
]
export const bone = Object.fromEntries(bones.map((b, i) => [b.name, i]))
export const armDrop = drop
