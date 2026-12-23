import { surfaceLight, surfaceVertex, surfaceVertexPars } from '../../arcade/src/surface.js'

/** Paint of the lines: colour, colour of the letters, and the row of the name in the texture. */
export const brands = [
  { name: 'NORDHAV', tone: '#1d4a85', ink: '#f2f4f2' },
  { name: 'TIDELANE', tone: '#197f78', ink: '#f5f3ea' },
  { name: 'KORALL', tone: '#c33a2b', ink: '#f7efe6' },
  { name: 'PELIQUA', tone: '#e09a22', ink: '#1a2636' },
  { name: 'MERROW', tone: '#215c43', ink: '#efe9d2' },
  { name: 'SOLVANG', tone: '#cfd3d0', ink: '#1f4f92' },
  { name: 'ASTREA', tone: '#7d2740', ink: '#f3e7dc' },
  { name: 'OSTERN', tone: '#8d4c2f', ink: '#f0dfc9' },
]
const hex = (c) => [1, 3, 5].map((i) => (((parseInt(c.slice(i, i + 2), 16) / 255 + 0.055) / 1.055) ** 2.4).toFixed(4)).join(',')
const list = (key) => brands.map((b) => 'vec3(' + hex(b[key]) + ')').join(',')

export const paintVertex = surfaceVertexPars + `
uniform vec3 size;
varying vec3 vBox, vFace, vX, vY, vZ;
void main() {
  vBox=position*size;
  vFace=normal;
  vX=normalize(modelMatrix[0].xyz);
  vY=normalize(modelMatrix[1].xyz);
  vZ=normalize(modelMatrix[2].xyz);
  vec3 place=position;
${surfaceVertex}
}`
/**
 * Containers on plain boxes: one, or with `cells` a whole stack of them. imageMap has the names and
 * numbers as distances to their edges, imageMap1 is grain.
 */
export const paintFragment = surfaceLight + `
uniform sampler2D imageMap, imageMap1;
uniform vec3 size, cells, call;
uniform float brand, code, cold, wet, chosen, named, time;
varying vec3 vBox, vFace, vX, vY, vZ;
const vec3 tones[8]=vec3[8](${list('tone')});
const vec3 inks[8]=vec3[8](${list('ink')});
/** Before the script has given it the textures of the ship, a box is plain. */
vec4 grain(vec2 p) { return named>.5 ? texture2D(imageMap1,p) : vec4(.5,.5,.5,0.); }
/** Without a sine, which each graphics chip rounds in its own way: the stacks look the same on all of them. */
float hash(vec3 p) { p=fract(p*vec3(.1031,.1130,.1397)); p+=dot(p,p.yzx+3.33); return fract((p.x+p.y)*p.z*7.13); }
/** The inside of [a, b] with an edge as wide as a point of the screen. */
float within(float x,float a,float b,float w) { return smoothstep(a-w,a+w,x)*smoothstep(b+w,b-w,x); }

void main() {
  vec3 V=normalize(cameraPosition-vWorld), one=size/cells, g=clamp((vBox/size+.5)*cells,vec3(0.),cells-.0001), id=floor(g), c=(fract(g)-.5)*one, a=abs(vFace);
  bool many=cells.x*cells.y*cells.z>1.5;
  vec3 half_=one*.5-(many ? vec3(.17,.012,.045) : vec3(0.));
  float who=many ? floor(hash(id+.5)*8.) : brand, number=many ? floor(hash(id+3.7)*8.) : code, ice=many ? step(.9,hash(id+9.1)) : cold, luck=hash(id+vec3(number,who,1.3));
  int k=int(clamp(who,0.,7.));
  vec3 tone=tones[k], ink=inks[k];
  if(ice>.5) { tone=vec3(.80,.82,.82); ink=vec3(.03,.12,.33); }
  // Where on its wall: u to the right and v up, in metres from the middle.
  float turn=a.x>.5 ? -sign(vFace.x) : a.y>.5 ? 1. : sign(vFace.z);
  vec2 at=a.x>.5 ? vec2(c.z*turn,c.y) : a.y>.5 ? vec2(c.x,-c.z) : vec2(c.x*turn,c.y), end=a.x>.5 ? half_.zy : a.y>.5 ? half_.xz : half_.xy, edge=end-abs(at);
  vec3 alongU=a.x>.5 ? vZ*turn : a.y>.5 ? vX : vX*turn, alongV=a.y>.5 ? -vZ : vY, N=normalize(vX*vFace.x+vY*vFace.y+vZ*vFace.z);
  float px=max(length(fwidth(at)),.0004), gap=many ? 1.-smoothstep(-.02,.02,min(edge.x,edge.y)) : 0.;
  bool doors=a.x>.5 && vFace.x<0., front=a.x>.5 && vFace.x>0., roof=a.y>.5;
  vec4 g1=grain(at/2.7+vec2(luck*7.,number*.37)), g2=grain(at/.71+luck*3.), g3=grain(vec2(at.x/1.3+luck*5.,at.y/9.+luck));

  vec2 slope=vec2(0.);
  float open=1., rough=.46, metal=0., bright=1.;
  // Posts, rails and the cast corners that the locks go into.
  float post=1.-smoothstep(.13-px,.13+px,edge.x), rail=1.-smoothstep(.115-px,.115+px,edge.y);
  float frame=max(post,rail), corner=(1.-smoothstep(.17-px,.17+px,edge.x))*(1.-smoothstep(.12-px,.12+px,edge.y));
  float panel=1.-frame;
  if(!roof)slope.y+=(1.-smoothstep(.0,.03,abs(edge.y-.115)))*sign(at.y)*.5*frame;

  // Walls of folded steel. From far away the folds are too small to see one by one.
  float pitch=ice>.5 ? .16 : roof ? .46 : .278, deep=ice>.5 ? .16 : roof ? .3 : .95, t=fract(at.x/pitch+.5), wide=px/pitch;
  float fold=smoothstep(.55,.12,wide)*panel*(doors ? 0. : 1.);
  float down=smoothstep(.26-wide,.26+wide,t)*smoothstep(.40+wide,.40-wide,t), rise=smoothstep(.86-wide,.86+wide,t);
  float low=smoothstep(.26,.40,t)*smoothstep(1.,.86,t);
  slope.x+=(down-rise)*deep*fold;
  if(!roof)open*=1.-.30*low*fold*step(ice,.5);

  if(doors) {
    // Two doors with their seals, four bars and the handles.
    float seal=max(1.-smoothstep(.012,.012+px*1.5,abs(at.x)),(1.-smoothstep(.01,.01+px*1.5,abs(edge.x-.15)))*step(.1,edge.y));
    float bar=min(abs(abs(at.x)-.33),abs(abs(at.x)-.82)), on=smoothstep(.030+px,.030-px,bar)*step(.06,edge.y), way=abs(at.x)>.575 ? at.x-sign(at.x)*.82 : at.x-sign(at.x)*.33;
    slope.x-=on*way/.030*1.3;
    float shade=smoothstep(.10,.02,bar)*(1.-on)*panel;
    float grip=on*0.+smoothstep(.022+px,.022-px,abs(at.y+.30-.10*step(.575,abs(at.x))))*step(abs(abs(at.x)-.58),.27)*panel;
    float hinge=smoothstep(.05+px,.05-px,abs(fract(at.y*1.62+.5)-.5)/1.62)*smoothstep(.02,.05,edge.x)*smoothstep(.26,.22,edge.x);
    open*=1.-.35*shade;
    bright*=1.-.75*seal;
    bright=mix(bright,1.25,on*.8+grip*.5+hinge*.3);
    rough=mix(rough,.36,on+grip);
  }
  if(front && ice>.5) {
    // The machine that keeps it cold.
    float box_=within(at.x,-.98,.98,px)*within(at.y,-1.05,1.02,px), fan=length(at-vec2(0.,.48)), hole=smoothstep(.40+px,.40-px,fan);
    float grid=.5+.5*sin(at.y*95.), lower=within(at.x,-.8,.8,px)*within(at.y,-.92,-.12,px);
    tone=mix(tone,vec3(.62,.65,.66),box_);
    bright*=mix(1.,.16+.22*step(.5,fract(fan*11.))+.3*smoothstep(.10,.08,fan),hole);
    bright*=mix(1.,.45+.55*mix(.5,grid,smoothstep(.02,.008,px)),lower);
  }

  // Names, numbers, and the small print beside them.
  float letters=0., small=0.;
  if(a.z>.5 && named>.5) {
    vec2 w=vec2((at.x+.45)/4.3,(at.y-.12)/1.075);
    if(abs(w.x)<.5 && abs(w.y)<.5) {
      float d=(texture2D(imageMap,vec2(w.x+.5,(who+.5-w.y)*48./512.)).r-.5)*.28, soft=max(px*.7,.006);
      letters=smoothstep(soft,-soft,d);
    }
  }
  vec2 n1=a.x>.5 ? (vec2(at.x-.5,at.y-.84))/vec2(.86,.215) : (vec2(at.x-2.02,at.y-.93))/vec2(1.32,.33);
  if(named>.5 && !roof && abs(n1.x)<.5 && abs(n1.y)<.5 && !(front && ice>.5)) {
    float d=(texture2D(imageMap,vec2(n1.x+.5,(384.+(number+.5-n1.y)*16.)/512.)).r-.5)*.09*(a.x>.5 ? .65 : 1.), soft=max(px*.7,.004);
    small=smoothstep(soft,-soft,d);
  }
  if(!roof && named>.5) {
    vec2 lines=(at-(a.x>.5 ? vec2(.58,.42) : vec2(2.35,.55)))/vec2(.46,.30);
    if(abs(lines.x)<.5 && abs(lines.y)<.5)small=max(small,step(.45,fract(lines.y*5.))*step(.32,g2.b)*.75*smoothstep(.05,.02,px)+.3*smoothstep(.02,.05,px));
  }

  // Years at sea: dust in the folds, streaks under the edges, chips and rust.
  float old=.35+.65*luck, low_=smoothstep(-.2,-1.25,at.y)*(roof ? 0. : 1.);
  float streak=roof ? 0. : smoothstep(.50,.80,g3.b)*smoothstep(1.3,.2,edge.y+(at.y<0. ? 2. : 0.));
  float grime=clamp(.10+.30*g1.b+.42*low_+.40*streak+.25*low*fold+(roof ? .35*g1.b : 0.),0.,1.)*old;
  float edgy=max(smoothstep(.20,.0,min(edge.x,edge.y)),max(frame*.6,low_*.45));
  float rust=smoothstep(.70,.82,g1.b*.60+g2.b*.30+edgy*.24*old+.10*old*old), trail=streak*smoothstep(.55,.8,g1.b+.1)*old;
  vec3 colour=tone*(.88+.22*g1.b)*(1.-.12*frame);
  colour=mix(colour,ink,letters*(.93-.25*smoothstep(.5,.75,g2.b))+0.);
  colour=mix(colour,k==5 || ice>.5 || k==3 ? vec3(.05,.06,.08) : vec3(.82,.83,.80),small*.9);
  colour*=bright;
  colour=mix(colour,vec3(.17,.14,.11),grime*.42);
  colour=mix(colour,vec3(.135,.055,.026)*(.6+.9*g2.b),max(rust*.92,trail*.40));
  rough=mix(rough,.88,max(rust,grime*.55));
  // The hole in a corner.
  vec2 hole=(edge-vec2(.085,.060))/vec2(.045,.030);
  colour=mix(colour,colour*.62+.02,corner);
  colour*=1.-.92*corner*smoothstep(1.15,.85,length(hole));
  slope+=(g1.rg-.5)*.16+(g2.rg-.5)*(.06+.5*rust)*smoothstep(.03,.006,px);
  if(wet>0.) {
    // Water runs down the walls and stands on the roof.
    float run=smoothstep(.45,.7,grain(vec2(at.x/.4+luck,at.y/2.2+time*.12)).b);
    rough=mix(rough,roof ? .10 : .20+.12*run,wet*.85);
    colour*=1.-.32*wet;
    slope*=1.-.3*wet;
  }
  vec3 n=normalize(N-alongU*slope.x-alongV*slope.y);
  open*=1.-gap*.92;
  colour*=1.-gap*.95;
  // Boxes below others and near the ground see less of the sky.
  vec3 seen=lit(colour,n,N,V,rough,metal,open*(roof ? 1. : .72+.28*smoothstep(-1.3,.9,at.y)));
  if(chosen>0.) {
    float line=smoothstep(.09+px,.05,min(edge.x,edge.y));
    seen=mix(seen,call*2.2,line*chosen);
    seen+=call*.10*chosen;
  }
  gl_FragColor=aired(seen);
  #include <colorspace_fragment>
}`
export const paintUniforms = { size: [6.06, 2.59, 2.44], cells: [1, 1, 1], call: '#ffc61a', brand: 0, code: 0, cold: 0, wet: 0, chosen: 0, named: 0 }
