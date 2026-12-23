import * as THREE from 'three'

export const wide = 128, high = 32
// Five columns of seven dots for each letter, the lowest bit on top.
const font = { ' ': '0000', 0: '3E5149453E', 1: '00427F4000', 2: '4261514946', 3: '2141454B31', 4: '1814127F10', 5: '2745454539', 6: '3C4A494930', 7: '0171090503', 8: '3649494936', 9: '064949291E', A: '7E1111117E', B: '7F49494936', C: '3E41414122', D: '7F4141221C', E: '7F49494941', F: '7F09090901', G: '3E4149497A', H: '7F0808087F', I: '417F41', J: '2040413F01', K: '7F08142241', L: '7F40404040', M: '7F020C027F', N: '7F0408107F', O: '3E4141413E', P: '7F09090906', Q: '3E4151215E', R: '7F09192946', S: '4649494931', T: '01017F0101', U: '3F4040403F', V: '1F2040201F', W: '3F4038403F', X: '6314081463', Y: '0708700807', Z: '6151494543', '.': '6060', ',': '5030', ':': '3636', '-': '0808080808', '!': '5F' }
const columns = Object.fromEntries(Object.entries(font).map(([c, hex]) => [c, hex.match(/../g).map((h) => parseInt(h, 16))]))
export const span = (text, size = 1) => ([...text].reduce((n, c) => n + (columns[c]?.length ?? 5) + 1, 0) - 1) * size
/** A sheet of dots to draw on, each from 0 to 255. */
export function makeSheet() {
  const dots = new Uint8Array(wide * high)
  const put = (x, y, v) => {
    if (x >= 0 && x < wide && y >= 0 && y < high) dots[y * wide + x] = v
  }
  return {
    dots,
    put,
    clear: () => dots.fill(0),
    box(x, y, w, h, v) {
      for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) put(i, j, v)
    },
    /** Words with their left edge at x. Twice as large, their corners are rounded. */
    write(text, x, y, size = 1, v = 255) {
      for (const c of text.toUpperCase()) {
        const glyph = columns[c] ?? columns['-'], on = (i, j) => i >= 0 && i < glyph.length && j >= 0 && j < 7 && ((glyph[i] >> j) & 1) === 1
        for (let i = 0; i < glyph.length; i++) for (let j = 0; j < 7; j++) {
          const here = on(i, j)
          if (size === 1) {
            if (here) put(x + i, y + j, v)
          } else for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
            const h = on(i + (a ? 1 : -1), j), w = on(i, j + (b ? 1 : -1))
            // Between two dots that touch at their corners the step is filled.
            if (here || (h && w && !on(i + (a ? 1 : -1), j + (b ? 1 : -1)))) put(x + i * 2 + a, y + j * 2 + b, v)
          }
        }
        x += (glyph.length + 1) * size
      }
    },
    middle(text, y, size, v) {
      this.write(text, Math.round((wide - span(text, size)) / 2), y, size, v)
    },
    invert() {
      for (let i = 0; i < dots.length; i++) dots[i] = 255 - dots[i]
    },
    /** A small car from the side, 26 dots long. */
    car(x, y, v = 255) {
      const rows = ['.........########.........', '.......###..##..###.......', '......##....##....##......', '.#######################..', '##########################', '###...##############...###', '##.....############.....##', '....#................#....', '...###..............###...']
      rows.forEach((row, j) => [...row].forEach((c, i) => c === '#' && put(x + i, y + j, v)))
    },
  }
}
const vertex = `varying vec2 vSpot;
void main() {
  vSpot=uv;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`
const fragment = `uniform sampler2D dots;
varying vec2 vSpot;
void main() {
  vec2 at=vec2(vSpot.x,1.-vSpot.y)*vec2(128.,32.), cell=fract(at)-.5;
  float v=texelFetch(dots,ivec2(clamp(at,vec2(0.),vec2(127.,31.))),0).r, fine=max(fwidth(at.x),fwidth(at.y));
  // From far away a dot is no longer round, only bright.
  float soft=texture2D(dots,vec2(vSpot.x,1.-vSpot.y)).r, round_=1.-smoothstep(.34,.34+max(.12,fine),length(cell)), near=1.-smoothstep(.28,.65,fine);
  float on=mix(mix(v,soft,.6)*.72,v*round_,near);
  vec3 seen=vec3(1.,.36,.05)*on*3.1+vec3(1.,.75,.4)*on*on*.5+vec3(.05,.018,.008)*mix(.5,round_,near);
  gl_FragColor=vec4(seen,1.);
  #include <colorspace_fragment>
}`
/** The panel of dots in the scene. */
export function makeDots(game, { y, z, wide: w, high: h }) {
  const data = new Uint8Array(wide * high * 4).fill(255), texture = new THREE.DataTexture(data, wide, high)
  texture.magFilter = texture.minFilter = THREE.LinearFilter
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment, uniforms: { dots: { value: texture } } }))
  mesh.position.set(0, y, z)
  game.scene.add(mesh)
  let last = ''
  return {
    mesh,
    show(sheet) {
      let same = '', sum = 0
      for (let i = 0; i < sheet.dots.length; i++) sum = (sum * 31 + sheet.dots[i]) | 0
      same = String(sum)
      if (same === last) return
      last = same
      for (let i = 0; i < sheet.dots.length; i++) data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = sheet.dots[i]
      texture.needsUpdate = true
    },
  }
}
