import { arrangeMaterial, createProject, createShader, makeNode, materialNode, materialShader, validateProject,
  type GameNode, type PolygonMesh, type Vec3 } from '@softn/game';

// A convex lens over an animated reef. Everything, including the lens,
// is ordinary editable scene geometry and a two-node Studio material.
function rim(radius: number, tube: number): PolygonMesh {
  const vertices: Vec3[] = [], faces: number[][] = [];
  const n = 56, m = 8;
  for (let i=0; i<n; i++) for (let j=0; j<m; j++) {
    const a = i*Math.PI*2/n, b = j*Math.PI*2/m;
    const r = radius + Math.cos(b)*tube;
    vertices.push([r*Math.cos(a),r*Math.sin(a),Math.sin(b)*tube]);
    const next = (i+1)%n, k = (j+1)%m;
    faces.push([i*m+j,next*m+j,next*m+k,i*m+k]);
  }
  return { vertices,faces };
}

// Each frond has a central ridge to catch the light.
function frond(bend: number): PolygonMesh {
  const vertices: Vec3[] = [], faces: number[][] = [];
  for (let i=0; i<=9; i++) {
    const t = i/9, x = bend*t*t + .07*Math.sin(7*t);
    const w = .02 + .14*Math.sin(Math.PI*t);
    vertices.push([x-w,t,0],[x,t,w*.7],[x+w,t,0]);
    const k = 3*i;
    if (i) faces.push([k-3,k-2,k+1,k],[k-2,k-1,k+2,k+1]);
  }
  return { vertices,faces };
}

export function glassReef() {
  const project = createProject('Glass Reef');
  project.sharePrimitives = true;
  project.camera = { position:[0,0,12], target:[0,0,0] };
  project.background = '#07304d';
  project.sun = 2.6;
  const add = (id:string, name:string, color:string, position:Vec3, scale:Vec3, extra:Partial<GameNode> = {}) => {
    const { kind = 'sphere', ...rest } = extra;
    const node = makeNode(kind,id,{ name,color,position,scale,...rest });
    project.nodes.push(node);
    return node;
  };
  const glass = materialNode('Glass','lens'), output = materialNode('Surface','output');
  Object.assign(glass.values,{ Color:[.84,.98,.99], IOR:1.48, Thickness:.92, Roughness:.055, Fresnel:1.1 });
  output.links.Shader = { node:glass.id,port:'Shader' };
  const water = materialShader(arrangeMaterial({nodes:[glass,output]}),[],undefined,0);
  const brass = '#fec34c', ivory = '#fff3b5', jade = '#1bc6aa', dark = '#0d2a48';
  const glassAt: Vec3 = [0,.05,2];
  add('lens','Diving lens','#7fe7e0',glassAt,[2.08,2.08,1.74],{shader:water});
  add('lens-rim','Brass bezel',brass,[0,.05,2.01],[1,1,1],{kind:'mesh',mesh:rim(1.077,.076),metalness:.27});
  add('lens-seal','Rubber seal',dark,[0,.05,2.09],[1,1,1],{kind:'mesh',mesh:rim(1.006,.027)});
  for (let i=0; i<12; i++) {
    const a = i*Math.PI/6;
    add('lens-stud'+i,'Bezel stud '+i,i%3 ? dark : ivory,[1.082*Math.cos(a),.05+1.082*Math.sin(a),2.084],
      i%3 ? [.057,.057,.037] : [.092,.092,.05]);
  }
  const handle = (id:string, color:string, d:number, w:number, h:number) =>
    add('lens-'+id,id,color,[.6*d,.05-.8*d,2],[w,h,w],{kind:'cylinder',rotation:[0,0,36.87]});
  handle('Grip',dark,1.81,.28,1.34);
  handle('Ferrule',brass,1.32,.32,.38);
  handle('Band',jade,1.56,.29,.08);
  handle('End',brass,2.46,.31,.16);

  const sky = createShader('Program');
  sky.program = { glsl3:true,uniforms:{},vertex:`out vec2 ocean;
void main() {
  ocean = position.xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
}`,fragment:`in vec2 ocean;
uniform float time;
out vec4 color;
void main() {
  float u = ocean.x*40.+ocean.y*6.+time*.12;
  float depth = smoothstep(-.3,.31,ocean.y);
  float beam = pow(max(0.,cos(u+.6*sin(u*1.3+time*.28))),6.);
  vec3 sea = mix(vec3(.004,.024,.095),vec3(.015,.49,.59),depth);
  sea += vec3(.04,.14,.145)*depth*(beam*.53+.35*cos(2.*u+ocean.y*6.));
  color = linearToOutputTexel(vec4(sea,1.));
}` };
  add('water','Shafts of light',dark,[0,0,-6],[36,16,.08],{kind:'box',shader:sky});
  for (let i=0; i<10; i++) {
    const x = i*1.66-7.4;
    add('reef'+i,'Reef '+i,i%2 ? '#12547a' : '#164566',[x,-3.48+.32*Math.cos(i*1.8),-2.8],[3.5,2.6+Math.sin(i*2.7),2]);
  }
  add('sea-bed','Sand bank','#f8c47b',[0,-3.76,-.52],[20,3.35,5.6]);
  const colors = ['#58e492','#14a588','#56ced1','#038275'];
  for (const [k,x] of [-4.43,-3.58,-1.76,1.58,3.57,4.44].entries()) {
    for (let i=0; i<4; i++) {
      const h = (Math.abs(x) > 3 ? 2.6 : 1.06)*(.66+.4*Math.cos(i*3.77+k));
      add('kelp'+k+'-'+i,'Kelp '+k+' · '+i,colors[(i+k)%4],[x+(i-1)*.13,-2.52,-.77+i*.14],[1.26,h,1],
        {kind:'mesh',mesh:frond((i-1.4)*.29),rotation:[0,0,(2-i)*8]});
    }
  }

  // Bright fan shells cradle the three pearls.
  for (const [i,[x,y]] of [[-2.66,-.66],[.38,1.76],[2.62,-.88]].entries()) {
    const color = ['#fe796e','#cb6ddb','#fa6347'][i];
    for (let j=-3; j<=3; j++) {
      const a = j*.295;
      add('shell'+i+'-'+(j+3),'Shell '+i+' · '+(j+3),color,
        [x+.49*Math.sin(a),y-.44+.49*Math.cos(a),-.27],[.245,.98,.21],{ rotation:[0,0,-a*180/Math.PI] });
    }
    add('lip'+i,'Shell lip '+i,'#ffb078',[x,y-.39,-.08],[1.16,.24,.57]);
    add('pearl'+i,'Pearl '+(i+1),ivory,[x,y,.1],[.46,.46,.46],{roughness:.13});
    add('shine'+i,'Pearl glint '+i,'#ffffff',[x-.074,y+.099,.296],[.095,.095,.066]);
  }
  for (let i=0; i<10; i++) {
    add('stone'+i,'Pebble '+i,i%2 ? '#b87563' : '#dd9760',[i*.96-4.3,-2.16+.11*Math.sin(3.9*i),.24],
      [.4+.18*Math.sin(i*8),.24+.12*Math.cos(i*5),.42]);
  }

  for (const [i,[x,y,s]] of [[-2.28,1.44,1.05],[.12,.10,-.94],[-.92,-1.46,.68]].entries()) {
    const color = ['#ffad32','#f97356','#ffda41'][i];
    const k = Math.abs(s);
    const fish = (part:string, tint:string, u:number,v:number,z:number,w:number,h:number,d:number,r=0) => {
      add('fish'+i+'-'+part.replace(' ','-'),'Fish '+(i+1)+' · '+part,tint,[x+u*s,y+v*k,-1+z*k],[w*k,h*k,d*k],
        {rotation:[0,0,r*Math.sign(s)]});
    };
    fish('Body',color,0,0,0,1.27,.83,.51);
    fish('Fin','#ec6353',-.17,.31,-.06,.47,.36,.14,-27);
    fish('Flipper','#ff733d',-.08,-.086,.22,.4,.23,.16,22);
    fish('Tail',color,-.74,.12,0,.53,.23,.21,-32);
    fish('Tail tip',color,-.74,-.12,0,.53,.23,.21,32);
    fish('Eye',ivory,.3,.075,.21,.265,.265,.119);
    fish('Pupil',dark,.328,.082,.29,.15,.159,.067);
    fish('Glint','#ffffff',.302,.121,.324,.036,.036,.021);
  }
  for (let i=0; i<9; i++) {
    const r = .085+(i%3)*.054;
    add('bubble'+i,'Bubble '+i,'#82e2e5',[(i%2 ? -1 : 1)*(2.72+.53*Math.sin(i*9)),.5+(i%5)*.47,-1.7],[r,r,r],{roughness:.17});
  }

  project.code = `// The brass bezel and lens travel as one. The shader samples the reef behind them.
let caught, parts, active, elapsed;
function tell(text) { document.getElementById('message').textContent = text; }
export function start(game) {
  parts = game.project.nodes.filter(n => n.id.startsWith('lens-'));
  caught = new Set();
  elapsed = 0;
  active = -1;
  document.getElementById('score').textContent = '0 / 3';
  device(game);
}
// Again when the player goes over to a gamepad or back to the keys.
export function device(game) {
  if (!caught.size) tell('Centre the lens over each pearl   ·   ' + game.input.nameOf('move'));
}
export function update(game, dt) {
  const {keys,objects,time} = game;
  const p = objects.get('lens').position;
  const down = (a,b) => Number(keys.has(a) || keys.has(b));
  const aspect = game.camera.aspect;
  // Keep the whole reef in view on a narrow screen.
  game.camera.position.z = 12 * Math.max(1,1.24/aspect);
  p.x = Math.max(-3.3,Math.min(3.3,p.x + dt*2.4*(down('d','arrowright')-down('a','arrowleft'))));
  p.y = Math.max(-1.95,Math.min(2.2,p.y + dt*2.4*(down('w','arrowup')-down('s','arrowdown'))));
  for (const n of parts) {
    const [x,y,z] = n.position;
    objects.get(n.id).position.set(x+p.x,y+p.y-.05,z);
  }
  for (const n of game.project.nodes) {
    const [x,y,z] = n.position;
    if (n.id.startsWith('fish')) {
      const phase = Number(n.id[4])*2.3;
      const travel = n.id[4] === '1' ? .225 : .68;
      objects.get(n.id).position.set(x+travel*Math.sin(.81*time+phase),y+.19*Math.sin(1.67*time+phase),z);
    } else if (n.id.startsWith('bubble')) {
      objects.get(n.id).position.y = ((y+1+time*.43)%5.6)-2;
    }
  }
  let match = -1;
  for (let i=0; i<3; i++) {
    if (caught.has(i)) continue;
    const q = objects.get('pearl'+i).position;
    const ratio = (game.camera.position.z-p.z)/(game.camera.position.z-q.z);
    if (Math.hypot(q.x*ratio-p.x,q.y*ratio-p.y)<.52) match = i;
  }
  if (match !== active) { elapsed = 0; active = match; }
  elapsed += dt;
  objects.get('lens-rim').scale.setScalar(match < 0 ? 1 : 1+.04*Math.sin(17*elapsed));
  if (match < 0 || elapsed < .36) return;
  caught.add(match);
  objects.get('pearl'+match).visible = objects.get('shine'+match).visible = false;
  document.getElementById('score').textContent = caught.size+' / 3';
  tell(caught.size === 3 ? 'Reef complete!   ·   Restart to play again' : 'Pearl collected!   ·   Find the next shell');
}`;
  return validateProject(project);
}
