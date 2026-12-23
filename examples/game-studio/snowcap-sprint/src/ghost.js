import * as THREE from 'three'
import { bones } from '../../arcade/src/skeleton.js'

// Each bone has two rows: how it is turned, and where it then is.
const vertex = `
varying vec3 vN;
varying vec3 vV;
#ifdef BONES
attribute vec4 skinIndex;
attribute vec4 skinWeight;
uniform vec4 bones[BONES];
vec3 turned(vec3 v,vec4 q){return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v);}
#endif
void main() {
  vec3 at=position,out_=normal;
  #ifdef BONES
  at=out_=vec3(0.);
  for(int i=0;i<4;i++){
    int b=int(skinIndex[i]+.5)*2;
    at+=(turned(position,bones[b])+bones[b+1].xyz)*skinWeight[i];
    out_+=turned(normal,bones[b])*skinWeight[i];
  }
  #endif
  vec4 p=modelViewMatrix*vec4(at,1.);
  vN=normalize(normalMatrix*out_);
  vV=-p.xyz;
  gl_Position=projectionMatrix*p;
}`
const fragment = `
varying vec3 vN;
varying vec3 vV;
void main() {
  float far=length(vV), rim=pow(1.-min(1.,abs(dot(normalize(vN),vV/far))),1.6);
  gl_FragColor=vec4(vec3(.10,.42,.95)*(.7+.7*rim),(.22+.65*rim)*smoothstep(2.,6.,far));
  #include <colorspace_fragment>
}`
/** A see-through rider with a board of the same kind. Their shader bends them, from the bones of a figure. */
export function ghostly(game, made) {
  const rows = new Array(bones.length * 8).fill(0), uniforms = { bones: { value: rows } }
  const glow = (more) => new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment, transparent: true, depthWrite: false, ...more })
  const [person, board] = [['ghost', glow({ uniforms, defines: { BONES: bones.length * 2 } })], ['board', glow()]].map(([id, material]) => {
    const copy = made.copy(id)
    for (const part of copy.children) {
      part.material = material
      part.castShadow = part.receiveShadow = part.frustumCulled = false
      part.renderOrder = 4
    }
    game.scene.add(copy)
    return copy
  })
  game.objects.get('ghost').visible = false
  return { person, board, bend: (body) => body.bend(rows) }
}
