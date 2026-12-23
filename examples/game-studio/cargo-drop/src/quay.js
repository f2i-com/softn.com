import { surfaceLight, surfaceVertex, surfaceVertexPars } from '../../arcade/src/surface.js'

export const quayVertex = surfaceVertexPars + `
uniform vec3 size;
varying vec3 vFace;
void main() {
  vFace=normal;
  vec3 place=position*size;
${surfaceVertex}
}`
/** Asphalt with its marks, the rails of the crane, the stone edge and the wall down to the water. */
export const quayFragment = surfaceLight + `
uniform sampler2D imageMap1;
uniform float time, wet, rain;
varying vec3 vFace;
float hash(vec2 p) { return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
float strip(float x,float half_,float w) { return smoothstep(half_+w,half_-w,abs(x)); }
void main() {
  vec3 V=normalize(cameraPosition-vWorld),N=normalize(vFace);
  vec2 p=vWorld.xz;
  float far=length(cameraPosition-vWorld),px=max(length(fwidth(p)),.001),fine=1.-smoothstep(12.,60.,far);
  vec3 colour,n=N;
  float rough=.9,open=1.;
  if(N.y>.5) {
    vec4 g1=texture2D(imageMap1,p/3.7),g2=texture2D(imageMap1,p.yx/.83+.3),g3=texture2D(imageMap1,p/23.+.1),g4=texture2D(imageMap1,p/vec2(9.,1.6)+.6);
    float stones=mix(.5,g2.b,fine);
    colour=vec3(.105,.105,.110)*(.72+.5*g1.b)*(.8+.45*stones)+vec3(.10,.095,.085)*g2.a*fine;
    colour=mix(colour,vec3(.17,.165,.155),smoothstep(.45,.75,g3.b)*.45);
    vec2 slope=(g1.rg-.5)*.16+(g2.rg-.5)*.55*fine;
    // Patches where the road was opened and closed again.
    vec2 cell=floor(p/vec2(17.,9.));
    vec2 in_=(fract(p/vec2(17.,9.))-.5)*vec2(17.,9.)-(vec2(hash(cell),hash(cell+4.))-.5)*7.;
    float mend=step(.62,hash(cell+9.)),hole=max(abs(in_.x)-2.4,abs(in_.y)-1.1);
    colour=mix(colour,colour*.62,mend*smoothstep(px,-px,hole));
    colour=mix(colour,vec3(.02),mend*strip(hole,.03,px)*.7);
    // Tyres have polished the lane and left rubber where the trucks brake.
    float lane=p.y-4.2,rut=strip(abs(lane)-1.0,.32,.22);
    colour*=1.-.34*rut*(.5+.6*g4.b);
    float skid=rut*smoothstep(.45,.7,g4.b)*smoothstep(26.,4.,abs(p.x-8.));
    colour=mix(colour,vec3(.022),skid*.75);
    // Paint wears off where the wheels go.
    float worn=smoothstep(.72,.42,g2.b*.5+g1.b*.45+rut*.35),white=0.,yellow=0.;
    white=max(white,strip(abs(lane)-1.95,.075,px));
    white=max(white,strip(p.y-7.7,.06,px)*step(fract(p.x/3.),.55));
    float stop=strip(p.x+7.9,.22,px)*step(abs(lane),1.8);
    white=max(white,stop);
    // An arrow for the drivers, and hatching where nobody may stand.
    vec2 q=vec2(p.x-27.,lane);
    white=max(white,max(strip(q.x,1.5,px)*strip(q.y,.12,px),smoothstep(px,-px,max(abs(q.y)-(q.x+2.9)*.38,q.x+1.4))*step(-2.9,q.x)));
    float zone=smoothstep(px,-px,max(abs(p.y-.95)-.85,abs(p.x)-34.));
    yellow=max(yellow,zone*max(smoothstep(px*1.2,-px*1.2,abs(fract((p.x+p.y)/1.5)-.5)*1.5-.22),strip(abs(p.y-.95)-.85,.07,px)));
    yellow=max(yellow,strip(p.y+2.55,.12,px));
    colour=mix(colour,vec3(.62,.62,.58),white*worn*.85);
    colour=mix(colour,vec3(.62,.40,.045),yellow*worn*.85);
    // Rails in their grooves.
    for(int i=0;i<2;i++) {
      float d=p.y-(i==0 ? -1.3 : 11.);
      float bed=strip(d,.34,px),rail=strip(d,.055,px),slot=strip(abs(d)-.10,.035,px);
      colour=mix(colour,vec3(.22,.215,.205)*(.7+.5*g1.b),bed);
      colour=mix(colour,vec3(.014),slot);
      colour=mix(colour,vec3(.40,.38,.36),rail);
      rough=mix(rough,.32,rail);
      slope*=1.-rail;
    }
    // The stones of the edge.
    float cope=smoothstep(-2.02+px,-2.02-px,p.y),seam=cope*max(strip(fract(p.x/2.6)*2.6-1.3,.015,px),strip(p.y+2.03,.02,px));
    colour=mix(colour,vec3(.30,.285,.26)*(.65+.55*g1.b)*(.85+.3*g2.b),cope*(1.-strip(p.y+2.55,.12,px)*worn*.85));
    colour*=1.-.8*seam;
    open=mix(1.,.75,rut*.3);
    if(wet>0.) {
      // Water stands in the ruts and hollows, and the rest is dark.
      float hollow=g3.b*.62+g1.b*.30+rut*.12-cope*.2,pool=smoothstep(.50,.60,hollow)*wet;
      colour*=1.-.55*wet;
      rough=mix(mix(rough,.34,wet),.035,pool);
      slope*=1.-.96*pool-.4*wet*(1.-pool);
      if(rain>0.) {
        for(int i=0;i<2;i++) {
          vec2 q2=p*(2.3+float(i)*1.1)+float(i)*5.1,c=floor(q2),at=fract(q2)-.5;
          float when=fract(time*1.6+hash(c+float(i))),r=length(at-(vec2(hash(c+2.),hash(c+5.))-.5)*.4);
          slope+=normalize(at+1e-4)*sin((r-when*.42)*70.)*smoothstep(.06,0.,abs(r-when*.42))*(1.-when)*.34*rain*fine*(.3+.7*pool);
        }
      }
    }
    n=normalize(vec3(-slope.x,1.,-slope.y));
  } else {
    // The wall: concrete blocks, weed at the water, rust below the rings.
    vec4 g1=texture2D(imageMap1,vWorld.xy/2.3),g2=texture2D(imageMap1,vec2(vWorld.x/1.1,vWorld.y/7.));
    colour=vec3(.27,.26,.235)*(.6+.6*g1.b);
    colour*=1.-.6*max(strip(fract(vWorld.x/5.2)*5.2-2.6,.03,px),strip(fract(vWorld.y/1.3+.2)*1.3-.65,.02,px));
    colour=mix(colour,vec3(.10,.065,.04),smoothstep(.55,.8,g2.b)*.5);
    colour=mix(colour,vec3(.035,.055,.025),smoothstep(-1.3,-2.1,vWorld.y+.5*g1.b));
    n=normalize(N+vec3(g1.r-.5,g1.g-.5,0.)*.5);
    open=.55+.45*smoothstep(-2.6,0.,vWorld.y);
    rough=mix(.85,.3,smoothstep(-1.7,-2.3,vWorld.y));
  }
  gl_FragColor=aired(lit(colour,n,N,V,rough,0.,open));
  #include <colorspace_fragment>
}`
export const quayUniforms = { size: [260, 6, 80], wet: 0, rain: 0 }
