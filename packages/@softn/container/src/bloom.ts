import type { Camera, Scene, WebGLRenderer } from 'three';
import { atmosphereShader, atmosphereUniforms } from './atmosphere';
import { wholeGLSL } from './cinema-dialect';
import { edgeSamples, lensScale, lensShader, reserveSamples, type GameLens } from './lens';

type Three = typeof import('three');

const vertexShader = `varying vec2 screen;
void main() {
  screen = uv;
  gl_Position = vec4(position.xy,0.,1.);
}`;
const downsample = `varying vec2 screen;
uniform sampler2D image;
uniform vec2 pixel;
uniform bool extract;
${wholeGLSL}
vec3 bright(vec2 p) {
  vec3 c = min(whole(texture2D(image,p).rgb),vec3(12.));
  if (!extract) return c;
  float peak = max(c.r,max(c.g,c.b));
  return c * smoothstep(0.65,1.45,peak) * (1. - 0.5/max(0.5,peak));
}
void main() {
  vec2 d = pixel * 0.8;
  vec3 sum = bright(screen+d) + bright(screen-d);
  sum += bright(screen+vec2(d.x,-d.y)) + bright(screen+vec2(-d.x,d.y));
  gl_FragColor = vec4(sum*0.25, 1.);
}`;
const combine = `varying vec2 screen;
uniform sampler2D image, nearGlow, midGlow, farGlow, halo;
uniform float amount;
uniform bool fastEffects;
uniform float occlusion;
uniform mat4 unproject;
uniform sampler2D depths;
vec3 positionAt(vec2 uv) {
  // These buffers have a single level. The reflection and AO loops branch
  // per pixel, so implicit texture derivatives are undefined inside them.
  vec4 p = unproject * vec4(uv*2.-1.,textureLod(depths,uv,0.).r*2.-1.,1.);
  return p.xyz/p.w;
}
${lensShader}
${atmosphereShader}
vec3 soften(sampler2D level) {
  vec3 color=vec3(0.);
  if (fastEffects) {
    color=textureLod(level,screen,0.).rgb;
  } else {
    vec2 d = 0.6 / vec2(textureSize(level,0));
    color=(textureLod(level,screen+d,0.).rgb + textureLod(level,screen-d,0.).rgb
      + textureLod(level,screen+vec2(d.x,-d.y),0.).rgb + textureLod(level,screen+vec2(-d.x,d.y),0.).rgb)*0.25;
  }
  return color;
}
void main() {
  vec4 base = texture2D(image, screen);
  if (smoothEdges!=0.) base.rgb=edgeFilter(screen,base.rgb);
  if (focus.z>0.) base.rgb=lensSample(screen,base.rgb);
  vec3 p=positionAt(screen);
  if ((occlusion>0. || sheen.x>0.) && texture2D(depths,screen).r<.999999) {
    vec3 n=surfaceNormal(screen,p);
    if (sheen.x>0.) base.rgb=reflectScene(base.rgb,p,n);
    if (occlusion>0.) base.rgb*=visibility(screen,p,n);
  }
  if (amount>0.) {
    vec3 glow = soften(nearGlow)*0.16 + soften(midGlow)*0.29 + soften(farGlow)*0.31 + soften(halo)*0.24;
    base.rgb+=glow*amount;
  }
  if (haze.x>0.) base.rgb=scatterMist(screen,p,base.rgb);
  gl_FragColor = vec4(grade(base.rgb,screen), base.a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** Render the main pass in linear colour and spread highlights over four scales.
 * The full-screen meshes live in the renderer, never in the sandbox scene. */
export class BloomPass {
  private readonly atmosphere;
  private readonly camera;
  private readonly quad;
  private readonly world;
  private readonly reduce;
  private readonly composite;
  private readonly levels;
  private readonly size;

  constructor(private readonly three: Three, private readonly reserve?: (bytes: number) => boolean) {
    this.atmosphere=atmosphereUniforms(three);
    this.camera = new three.OrthographicCamera(-1,1,1,-1,0,1);
    this.world = new three.Scene();
    this.size = new three.Vector2();
    this.levels = Array.from({length:5}, (_,i) => new three.WebGLRenderTarget(1,1,{ depthBuffer:i === 0 }));
    this.levels[0].depthTexture=new three.DepthTexture(1,1,three.UnsignedIntType);
    const shader = { vertexShader,depthTest:false,depthWrite:false,blending:three.NoBlending };
    this.reduce = new three.ShaderMaterial({ ...shader, fragmentShader:downsample, uniforms:{
      image:{value:null}, pixel:{value:new three.Vector2()}, extract:{value:false},
    } });
    const map = (i: number) => ({value:this.levels[i].texture});
    this.composite = new three.ShaderMaterial({ ...shader, fragmentShader:combine, uniforms:{
      ...this.atmosphere.uniforms,
      image:map(0),nearGlow:map(1),midGlow:map(2),farGlow:map(3),halo:map(4),amount:{value:0},
      depths:{value:this.levels[0].depthTexture},unproject:{value:new three.Matrix4()},occlusion:{value:0},
      fastEffects:{value:false},grading:{value:new three.Vector4()},focus:{value:new three.Vector3()},
      vignette:{value:0},useFilm:{value:false},smoothEdges:{value:0},
    } });
    this.quad = new three.Mesh(new three.PlaneGeometry(2,2),this.reduce);
    this.quad.frustumCulled = false;
    this.world.add(this.quad);
  }

  render(renderer: WebGLRenderer, scene: Scene, camera: Camera, amount: number, viewport: import('three').Vector2, ao=0, lens:GameLens={}) {
    const {x,y} = renderer.getDrawingBufferSize(this.size);
    if (x < 1 || y < 1) return false;
    const scale = lensScale(x,y,lens,scene.userData.softnFast);
    const w = Math.max(1,Math.floor(scale*x)), h = Math.max(1,Math.floor(scale*y));
    // Reserve for RGBA16F, 32-bit depth and the lower-resolution colour levels.
    // Every extra sample has its own colour and depth.
    const wanted = edgeSamples(lens,scene.userData.softnFast===true,renderer.capabilities?.maxSamples ?? 0);
    const samples = reserveSamples(wanted,w*h*(16+wanted*12),this.reserve);
    if (!samples && this.reserve && !this.reserve(w*h*16)) return false;
    const main = this.levels[0];
    if (main.samples !== samples) {
      main.dispose();
      main.samples = samples;
    }
    const type = renderer.extensions.has('EXT_color_buffer_float') ? this.three.HalfFloatType : this.three.UnsignedByteType;
    for (const [i,level] of this.levels.entries()) {
      level.texture.type = type;
      level.setSize(Math.max(1,w >> i),Math.max(1,h >> i));
    }
    const prior = renderer.getRenderTarget(), clear = renderer.autoClear;
    try {
      viewport.set(w,h);
      renderer.autoClear = true;
      renderer.setRenderTarget(this.levels[0]);
      renderer.render(scene,camera);
      this.quad.material = this.reduce;
      for (let i=1; amount>0 && i<this.levels.length; i++) {
        const source = this.levels[i-1], u = this.reduce.uniforms;
        u.image.value = source.texture;
        u.pixel.value.set(1/source.width,1/source.height);
        u.extract.value = i===1;
        this.reduce.uniformsNeedUpdate = true;
        renderer.setRenderTarget(this.levels[i]);
        renderer.render(this.world,this.camera);
      }
      renderer.setRenderTarget(prior);
      this.quad.material = this.composite;
      this.composite.uniforms.amount.value = amount;
      this.composite.uniforms.occlusion.value = ao;
      this.composite.uniforms.unproject.value.copy(camera.projectionMatrixInverse);
      this.atmosphere.update(lens,scene,camera);
      const u=this.composite.uniforms;
      u.fastEffects.value=scene.userData.softnFast===true;
      u.grading.value.set(2**(lens.exposure ?? 0),lens.saturation ?? 1,lens.contrast ?? 1,lens.warmth ?? 0);
      u.focus.value.set(lens.focusDistance ?? 10,lens.focusRange ?? .5,(lens.aperture ?? 0)*h/1080);
      u.vignette.value=lens.vignette ?? 0;
      u.useFilm.value=lens.filmic ?? false;
      u.smoothEdges.value=samples ? 0 : lens.edges ? -1 : lens.antialias ? 1 : 0;
      this.composite.uniformsNeedUpdate=true;
      renderer.render(this.world,this.camera);
    } finally {
      renderer.autoClear = clear;
      if (renderer.getRenderTarget() !== prior) renderer.setRenderTarget(prior);
    }
    return true;
  }

  dispose() {
    this.levels.forEach(level => level.dispose());
    this.quad.geometry.dispose();
    this.reduce.dispose();
    this.composite.dispose();
    this.reserve?.(0);
  }
}
