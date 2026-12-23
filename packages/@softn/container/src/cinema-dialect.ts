/** The cinematic passes are written once, in the part of WGSL that GLSL can
 * follow word for word, and turned into GLSL for WebGL 2. Both renderers then
 * draw the same picture, and a fix can never reach just one of them.
 *
 * Every `let` and `var` names its type. Leave out structs, swizzle assignment,
 * vector comparisons, bit operations, implicit texture derivatives and anything
 * else that has no twin in GLSL ES 3. */
const types:Record<string,string>={
  vec2f:'vec2',vec3f:'vec3',vec4f:'vec4',vec2i:'ivec2',f32:'float',i32:'int',
  mat3x3f:'mat3',mat4x4f:'mat4',
};

export function toGLSL(source:string) {
  return source
    .replace(/\bfn (\w+)\(([^)]*)\)\s*->\s*(\w+)/g,(_,name:string,args:string,result:string)=>
      result+' '+name+'('+args.split(',').filter(a=>a.trim()).map(a=>a.trim().split(':').reverse().join(' ')).join(',')+')')
    .replace(/\b(?:let|var)\s+(\w+)\s*:\s*(\w+)/g,'$2 $1')
    .replace(/\b(?:vec[234]f|vec2i|f32|i32|mat3x3f|mat4x4f)\b/g,name=>types[name]);
}

/** A picture a pass reads. Colours are read by the generated functions
 * `nameAt(uv)`, `namePixel(pixel)` and `nameSize()`. A depth picture has the
 * last two. WebGL packs the depth of its shadow maps into four bytes. */
export interface PassTexture { name:string; kind?:'depth'|'shadow' }
export interface CinemaPass {
  name:string;
  textures:readonly PassTexture[];
  /** `fn shade(uv:vec2f,pixel:vec2f)->vec4f` and what it calls. */
  code:string;
}

/** Rows of the uniform block that every pass shares. */
export const frameRows=45;

const glslVertex=`out vec2 screen;
void main() {
  screen=uv;
  gl_Position=vec4(position.xy,0.,1.);
}`;

/** A colour without values that are no numbers. A material may divide by nothing
 * at one pixel, and chips differ in whether `max` and `clamp` let that through.
 * Blurs and the history would then spread it over the whole picture. Compilers
 * drop comparisons that ordinary numbers always pass, so this looks at the bits. */
export const wholeGLSL=`vec3 whole(vec3 c){
  return clamp(mix(c,vec3(0.),greaterThan(floatBitsToUint(c)&uvec3(0x7fffffffu),uvec3(0x7f800000u))),0.,400.);
}`;
export const wholeWGSL=`fn whole(c:vec3f)->vec3f {
  return clamp(select(c,vec3f(0.),(bitcast<vec3u>(c)&vec3u(0x7fffffffu))>vec3u(0x7f800000u)),vec3f(0.),vec3f(400.));
}`;

const glslHead=`#define saturate(x) clamp(x,0.,1.)
#define atan2 atan
in vec2 screen;
out vec4 result;
uniform vec4 frame[${frameRows}];
float select(float a,float b,bool c){return c?b:a;}
vec2 select(vec2 a,vec2 b,bool c){return c?b:a;}
vec3 select(vec3 a,vec3 b,bool c){return c?b:a;}
int select(int a,int b,bool c){return c?b:a;}
${wholeGLSL}
// Pictures count rows from the bottom, and clip depth runs from -1 to 1.
const float upward=1.;
float clipDepth(float d){return d*2.-1.;}
`;
const glslFetch=(name:string)=>`texelFetch(${name}Map,clamp(p,ivec2(0),textureSize(${name}Map,0)-1),0)`;
const glslTexture=({name,kind}:PassTexture)=>`uniform highp sampler2D ${name}Map;
vec2 ${name}Size(){return vec2(textureSize(${name}Map,0));}
`+(kind==='depth' ? `float ${name}Pixel(ivec2 p){return ${glslFetch(name)}.r;}
` : kind==='shadow' ? `float ${name}Pixel(ivec2 p){return dot(${glslFetch(name)},vec4(255./256.,255./65536.,255./16777216.,1./16777216.));}
` : `vec4 ${name}At(vec2 uv){return textureLod(${name}Map,uv,0.);}
vec4 ${name}Pixel(ivec2 p){return ${glslFetch(name)};}
`);

const wgslHead=`struct Vertex { @builtin(position) position:vec4f, @location(0) uv:vec2f }
@vertex fn vertex(@builtin(vertex_index) i:u32)->Vertex {
  let p=vec2f(f32((i<<1u)&2u),f32(i&2u));
  return Vertex(vec4f(2.*p-1.,0.,1.),vec2f(p.x,1.-p.y));
}
@group(0) @binding(0) var<uniform> frame:array<vec4f,${frameRows}>;
@group(0) @binding(1) var linearClamp:sampler;
// Pictures count rows from the top, and clip depth runs from 0 to 1.
const upward:f32=-1.;
fn clipDepth(d:f32)->f32 {return d;}
${wholeWGSL}
`;
const wgslFetch=(name:string)=>`textureLoad(${name}Map,clamp(p,vec2i(0),vec2i(textureDimensions(${name}Map))-1),0)`;
const wgslTexture=({name,kind}:PassTexture,index:number)=>
  `@group(0) @binding(${index+2}) var ${name}Map:${kind ? 'texture_depth_2d' : 'texture_2d<f32>'};
fn ${name}Size()->vec2f {return vec2f(textureDimensions(${name}Map));}
fn ${name}Pixel(p:vec2i)->${kind ? 'f32' : 'vec4f'} {return ${wgslFetch(name)};}
`+(kind ? '' : `fn ${name}At(uv:vec2f)->vec4f {return textureSampleLevel(${name}Map,linearClamp,uv,0.);}
`);

/** The two sources of one pass. `encode` turns `result` into display colour. */
export function cinemaSource(pass:CinemaPass,library:string,encode?:{glsl:string;wgsl:string}) {
  const code=library+pass.code;
  return {
    vertex:glslVertex,
    glsl:glslHead+pass.textures.map(glslTexture).join('')+toGLSL(code)+`
void main() {
  result=shade(screen,gl_FragCoord.xy);
  ${encode?.glsl ?? ''}
}`,
    wgsl:wgslHead+pass.textures.map(wgslTexture).join('')+code+`
@fragment fn fragment(in:Vertex)->@location(0) vec4f {
  var result=shade(in.uv,in.position.xy);
  ${encode?.wgsl ?? ''}
  return result;
}`,
  };
}
