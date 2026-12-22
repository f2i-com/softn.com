import { createProject,createShader,makeNode,validateProject,
  type GameNode,type NodeKind,type PolygonMesh,type Vec3 } from '@softn/game';

// Loft elliptical rings for faceted islands, the hull and the lighthouse.
function loft(rings:number[][],sides=12):PolygonMesh {
  const vertices:Vec3[]=[],faces:number[][]=[];
  for(const [height,rx,rz,dx=0] of rings) {
    const start=vertices.length;
    for(let i=0;i<sides;i++) {
      const a=(i+.5)*Math.PI*2/sides;
      vertices.push([dx+rx*Math.cos(a),height,rz*Math.sin(a)]);
      const b=start+(i+1)%sides;
      if(start) faces.push([start+i-sides,start+i,b,b-sides]);
    }
  }
  faces.push(Array.from({length:sides},(_,i)=>i),Array.from({length:sides},(_,i)=>vertices.length-1-i));
  return {vertices,faces};
}
function palm():PolygonMesh {
  const vertices:Vec3[]=[],faces:number[][]=[];
  for(let i=0;i<10;i++) {
    const a=i*2.4,s=Math.sin(a),c=Math.cos(a),base=vertices.length;
    const h=i<6 ? .1 : .65,r=i<6 ? 1.15 : .86;
    for(const [x,y,z] of [[0,0,0],[.4,h+.12,-.24],[1,h-.23,0],[.4,h+.12,.24],[.48,h+.31,0]])
      vertices.push([r*x*c-z*s,y,r*x*s+z*c]);
    for(let j=0;j<4;j++) faces.push([base+j,base+(j+1)%4,base+4]);
  }
  return {vertices,faces};
}

export function ducklingBay() {
  const project=createProject('Duckling Bay');
  project.sharePrimitives=true;
  project.physics={floor:-3,gravity:10};
  project.camera={position:[1,6.4,13.6],target:[0,.68,-.2],fov:35};
  project.environment={preset:'sunset',rotation:85,intensity:.46,background:false};
  project.sun=2.14;
  project.fill=.61;
  project.bloom=.21;
  project.occlusion=.48;
  project.background='#81d8ff';
  project.fog={color:'#f7b5ae',density:.014};
  project.lens={exposure:-.54,filmic:true,contrast:1.04,saturation:1.11,warmth:.04,antialias:true,
    vignette:.32,focusDistance:14.1,focusRange:1.2,aperture:10};
  const add=(kind:NodeKind,id:string,color:string,position:Vec3,scale:Vec3,extra:Partial<GameNode>={})=>{
    const n=makeNode(kind,id,{name:id.replaceAll('-',' '),color,position,scale,...extra});
    project.nodes.push(n);
    return n;
  };
  const mesh=(id:string,color:string,at:Vec3,mesh:PolygonMesh)=>add('mesh',id,color,at,[1,1,1],{mesh});
  const ivory='#fff1ca',ink='#132644',red='#ee3b3c',sun='#ffb728',teal='#13aaa3';
  const water=createShader('Water');
  water.accent='#6effff';
  water.strength=.69;
  water.speed=.88;
  water.water={reflectivity:.29,clarity:.035};
  add('box','Lagoon','#00a496',[0,-2,0],[56,4,55],{shader:water,body:{
    type:'static',sensor:true,shape:'box',fluid:{density:2,drag:4,angularDrag:4,current:[0,0,.05]}}});
  const glow=(power:number)=>({...createShader('Custom'),expression:'base * '+power.toFixed(2)});
  // Low headlands framing the distant horizon.
  for(let i=0;i<10;i++) {
    const h=2+2.5*Math.cos(i*.95)**2;
    mesh('Bluff-'+i,i%2 ? '#a2749d':'#807498',[-18+i*4,0,-15+3*Math.sin(i)],
      loft([[-1,4.5,3.5],[h*.64,2.4,2.4,.4],[h,1.2,1,.96]],7));
  }
  add('sphere','Setting-sun','#ffe2a0',[-1.5,1.4,-13],[3.9,3.9,3.9],{shader:glow(2.8)});
  for(let i=0;i<4;i++){
    const at:Vec3=[[-5.8,4.85,-6.5,7][i],0,[-4.5,-4.5,5,4.8][i]];
    mesh('Sandbar-'+i,'#f7b570',at,loft([[-.25,3.65,2.25],[.32,3.25,2],[.57,2.72,1.66]]));
    mesh('Moss-'+i,'#80cc54',at,loft([[.55,2.68,1.63],[.7,2.44,1.41],[.77,2,1.3]]));
    for(let j=0;j<3;j++) {
      const s=.7+.27*j;
      add('sphere','Pebble-'+i+'-'+j,j===1 ? '#797794':'#585375',
        [at[0]+(i%2?-1:1)*(2.02+.42*j),.13,at[2]+(i<2?1:-1)*(1.8-.52*j)],[s,s*.9,s*.81]);
    }
  }
  for(const [i,x,z,h] of [[0,-6.8,-4.25,2.2],[1,-4.85,-4,1.57],[2,6.62,-4.4,2.1],[3,6.3,5,1.32],[4,-6.9,4.6,1.6]]) {
    const d=i%2 ? -.35 : .37;
    mesh('Palm-'+i,'#965034',[x,.63,z],loft([[0,.19,.18],[h*.56,.11,.14,d*.78],[h,.08,.09,d]],7));
    const size=h*.49+.18;
    add('mesh','Fronds-'+i,i%2 ? '#00a973':'#118f76',[x+d,.63+h,z],[size,size,size],{mesh:palm(),rotation:[0,i*59,0]});
    add('sphere','Coconut-'+i,'#c75b24',[x+d,.54+h,z+.1],[.32,.38,.32]);
  }
  const tower:Vec3=[3.9,.71,-4.2];
  for(let i=0;i<4;i++) {
    const r=.76-i*.079;
    mesh('Tower-'+i,i%2 ? red:ivory,tower,loft([[i*.61,r,r],[(i+1)*.61,r-.079,r-.079]]));
  }
  for(let i=0;i<3;i++)add('sphere','Window-'+i,ink,[3.9,1.16+i*.74,-3.52-i*.094],[.22,.3,.16]);
  add('cylinder','Lookout',ink,[3.9,3.18,-4.2],[1.6,.17,1.6]);
  add('cylinder','Beacon','#ffcf55',[3.9,3.57,-4.2],[.88,.65,.88],{shader:glow(3)});
  add('cone','Roof',red,[3.9,4.18,-4.2],[1.55,.67,1.55]);
  add('sphere','Spire',sun,[3.9,4.58,-4.2],[.24,.29,.24]);
  for(let j=0;j<5;j++)add('cylinder','Post-'+j,ink,[3.9+.52*Math.cos(1.257*j),3.57,-4.2+.52*Math.sin(1.257*j)],[.055,.74,.055]);
  // The visible tug is carried by the dynamic hull. Deck fittings use its pose.
  const boat:Vec3=[-4.6,.06,1.13];
  const hull=mesh('Tug',red,boat,loft([[-.34,.68,.32],[.08,1.05,.51,.1],[.26,1.13,.55,.12]]));
  hull.body={type:'dynamic',mass:1.01,shape:'box',colliders:[{shape:'box',size:[1.96,.6,1.04]}],
    layer:2,mask:1,lockAngularAxes:[false,true,false],angularDamping:1.4};
  const trim=mesh('Tug-rim',ivory,boat,loft([[.2,1.14,.56,.12],[.32,1.15,.56,.12]]));
  trim.roughness=.22;
  for(const [id,color,dx,y,sx,sy,sz] of [
    ['base',sun,-.18,.38,1.19,.16,.83],['cab',ivory,-.2,.7,.91,.55,.7],
    ['glass',ink,-.2,.74,.94,.31,.72],['roof',teal,-.19,1.04,1.12,.16,.88],
    ['rail',ivory,-.2,.73,.055,.36,.78]] as const)
    add('box','Tug-'+id,color,[boat[0]+dx,boat[1]+y,boat[2]],[sx,sy,sz]);
  add('cylinder','Tug-stack',ink,[boat[0]-.37,1.36,boat[2]],[.31,.42,.31]);
  add('cylinder','Tug-band',red,[boat[0]-.37,1.53,boat[2]],[.36,.16,.36]);
  for(const i of [-1,1])add('cylinder','Tug-bumper'+i,ink,[boat[0]+i*.61,boat[1]+.18,boat[2]+.48],
    [.34,.15,.34],{rotation:[90,0,0]});
  for(let j=0;j<3;j++) {
    const x=-1.8+j*2.95,z=[1.42,.38,1.16][j],id='Duck'+j;
    add('sphere',id,'#ffc008',[x,.09,z],[1.08,.74,.76],{body:{type:'dynamic',shape:'sphere',
      colliders:[{shape:'sphere',radius:.4}],mass:.18,lockRotation:true,layer:2,mask:1}});
    add('sphere',id+'-head','#ffcd0d',[x+.22,.56,z],[.72,.72,.72]);
    add('sphere',id+'-bill','#ff6622',[x+.53,.51,z+.17],[.44,.145,.37]);
    add('sphere',id+'-wing','#ff9313',[x-.09,.19,z+.335],[.56,.31,.19]);
    add('sphere',id+'-eye',ink,[x+.32,.65,z+.326],[.103,.116,.095]);
    add('cone',id+'-tail','#ffcf22',[x-.42,.27,z],[.33,.55,.35],{rotation:[0,0,50]});
    add('sphere',id+'-glint',ivory,[x+.337,.671,z+.367],[.036,.036,.036]);
  }
  // Rhythmic flecks of foam on the water.
  for(let i=0;i<22;i++) {
    const x=7.8*Math.cos(i*2.4),z=4.85*Math.sin(i*3.45);
    add('sphere','Foam-'+i,i%3 ? '#59ffe1':'#fdedb9',[x,.014,z],[.29+.45*(i%4)/4,.019,.063]);
  }
  project.code=`// Floating rescue tug. The motor applies force and the pool handles flotation.
let saved, attachments;
const names = ['Tug','Duck0','Duck1','Duck2'];
const score = n => { document.getElementById('score').textContent = n + ' / 3'; };
const say = text => { document.getElementById('message').textContent = text; };
export function start(game) {
  saved = [];
  attachments = [];
  for (const node of game.project.nodes) {
    const id = names.find(id => node.id.startsWith(id + '-'));
    if (!id) continue;
    const child = game.objects.get(node.id), parent = game.objects.get(id);
    attachments.push({ child, parent, offset:child.position.clone().sub(parent.position), rest:child.quaternion.clone() });
  }
  score(0);
  device(game);
}
// Again when the player goes over to a gamepad or back to the keys.
export function device(game) {
  if (!saved.length) say('Rescue the ducklings   ·   Sail right   ·   ' + game.input.nameOf('move'));
}
export function update(game) {
  const { objects, time, keys, physics } = game;
  const held = (a,b) => Number(keys.has(a) || keys.has(b));
  const x = held('d','arrowright') - held('a','arrowleft');
  const z = held('s','arrowdown') - held('w','arrowup');
  const boat = objects.get('Tug'), p = boat.position;
  const bank = (a,min,max) => 20*(Math.max(min,Math.min(max,a))-a);
  const v = physics.velocity('Tug');
  const motor = saved.length < 3 ? x * 10.6 : 0;
  physics.setForce('Tug',[motor + bank(p.x,-5.1,4.8) - v[0]*.95, 0, z*5 + bank(p.z,-.7,2.5) - v[2]]);
  physics.setTorque('Tug',[.047*Math.sin(time*2.3),0,.04*Math.cos(time*2.7)+motor*.013]);
  physics.setFluidCurrent('Lagoon',[.16*Math.sin(time),.08*Math.sin(3*time),.22*Math.cos(time*1.7)]);
  const zoom=Math.max(1,1.54/game.camera.aspect);
  game.camera.position.set(zoom,.68+5.72*zoom,-.2+13.8*zoom);
  game.camera.lookAt(0,.68,-.2);
  game.focusOn('Tug');
  for (let i=0;i<3;i++) {
    const id='Duck'+i, duck=objects.get(id).position;
    if (!saved.includes(id) && Math.hypot(duck.x-p.x,duck.z-p.z)<1.55 && physics.fluidState('Tug')) {
      saved.push(id); score(saved.length);
      say(saved.length===3 ? 'All aboard!   ·   Restart to play again' : 'Duckling rescued!   ·   Keep sailing right');
    }
    const index=saved.indexOf(id);
    // Give each rescue its own lane beside the hull before following the stern.
    const side=i===1 ? -1 : 1;
    const passing=index>=0 && duck.x>p.x-1.19;
    const tx=index<0 ? -1.8+2.95*i : p.x-1.54-1.16*index;
    const tz=index<0 ? [1.42,.38,1.16][i] : p.z+(passing ? side*1.55 : .15*Math.sin(time*3-i));
    const speed=physics.velocity(id);
    physics.setForce(id,[(tx-duck.x)*1.85-speed[0]*.5,.072*Math.sin(time*4+i),
      (tz-duck.z)*(passing ? 4 : 1.85)-speed[2]*.5]);
  }
  for(const {child,parent,offset,rest} of attachments){
    child.position.copy(offset).applyQuaternion(parent.quaternion).add(parent.position);
    child.quaternion.copy(parent.quaternion).multiply(rest);
  }
}`;
  return validateProject(project);
}
