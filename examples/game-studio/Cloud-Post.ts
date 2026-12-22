import { createParticles, createProject, createShader, makeNode, validateProject,
  type GameNode, type NodeKind, type PolygonMesh, type Vec3 } from '@softn/game';

// Build the two colours as separate, editable panels with shared seams. A
// shortened tail and broad nose give the envelope its characteristic profile.
function envelope(accent:boolean):PolygonMesh {
  const vertices:Vec3[]=[],faces:number[][]=[];
  const slices=16, sides=20;
  let previous:number[]=[];
  for(let i=0;i<=slices;i++){
    const t=Math.PI*i/slices;
    const ring:number[]=[];
    const pole=i===0 || i===slices;
    for(let j=0;j<(pole?1:sides);j++){
      const a=2*Math.PI*j/sides;
      const r=1.07*Math.sin(t)*(1-.13*Math.cos(t));
      ring.push(vertices.push([-2.49*Math.cos(t),r*Math.cos(a),r*Math.sin(a)])-1);
    }
    const cream=i===5 || i===6 || i===11 || i===12;
    if(i>0 && cream===accent){
      for(let j=0;j<sides;j++){
        const k=(j+1)%sides;
        faces.push([...(previous.length===1 ? previous:[previous[j],previous[k]]),...(pole ? ring:[ring[k],ring[j]])]);
      }
    }
    previous=ring;
  }
  return {vertices,faces};
}

function arcade():PolygonMesh {
  const vertices:Vec3[]=[],faces:number[][]=[];
  for(const x of [-1.72,0,1.72]){
    const face=[vertices.push([x-.51,-.5,0])-1,vertices.push([x+.51,-.5,0])-1];
    for(let i=0;i<=8;i++){
      const a=Math.PI*i/8;
      face.push(vertices.push([x+.51*Math.cos(a),.285+.215*Math.sin(a),0])-1);
    }
    faces.push(face);
  }
  return {vertices,faces};
}

/** Pilot the post blimp above the canal. Only the moving parts and collision
 * targets stay resident. The palace facades and distant skyline stream by cell. */
export function cloudPost() {
  const scene=createProject('Cloud Post');
  scene.streaming={cellSize:24,radius:2};
  scene.sharePrimitives=true;
  scene.autoLOD=true;
  scene.lodBias=.76;
  scene.occlusionCulling=true;
  scene.camera={position:[4.23,6.18,14.4],target:[2.25,3.78,0],fov:40};
  scene.radius=216;
  scene.background='#ffa56f';
  scene.sun=0;
  scene.fill=.77;
  scene.fog={color:'#ffad8c',density:.018};
  scene.occlusion=.74;
  scene.bloom=.19;
  scene.lens={filmic:true,contrast:1.07,saturation:1.16,vignette:.25,antialias:true};
  scene.lights=[
    {type:'directional',id:'sunset',name:'Late sun',color:'#ffca90',intensity:2.4,position:[-7,8,4],target:[0,0,0]},
    {type:'directional',id:'rim',name:'Sky rim',color:'#87e8ff',intensity:2,position:[6,4,-7],target:[0,0,0]},
  ];
  const navy='#203257',brass='#ffa52c',ivory='#fff6c9',red='#ff372b',aqua='#22c2bd',green='#55e598';
  const docks=[8,40,72,104,136,168];
  const moving:Partial<GameNode>={resident:true};
  const put=(kind:NodeKind,id:string,color:string,position:Vec3,scale:Vec3,fields:Partial<GameNode>={})=>{
    scene.nodes.push(makeNode(kind,id,{color,name:id.replaceAll('-',' '),position,scale,...fields}));
  };
  function ship(kind:NodeKind,id:string,color:string,position:Vec3,scale:Vec3,fields:Partial<GameNode>={}){
    put(kind,'Ship-'+id,color,position,scale,{...moving,...fields});
  }
  const unit:Vec3=[1,1,1];
  ship('mesh','Canvas',red,[0,6.01,0],unit,{mesh:envelope(false)});
  ship('mesh','Silk',ivory,[0,6.01,0],unit,{mesh:envelope(true)});
  ship('sphere','Nose',brass,[2.41,6.01,0],[.39,.53,.53]);
  ship('box','Stamp',ivory,[.02,6.01,1.04],[.93,.58,.07]);
  for(const d of [-1,1]){
    const half=d===1?'R':'L';
    ship('box','Fold-'+half,red,[.02+d*.21,6.07,1.092],[.55,.056,.03],{rotation:[0,0,32*d]});
    ship('box','Fin-'+half,red,[-2.1,6.01+d*.59,0],[.58,1.14,.19],{rotation:[0,0,d*19]});
    ship('cylinder','Cable-'+half,navy,[.8*d,4.92,0],[.058,1.24,.058],{rotation:[0,0,-d*23]});
  }
  ship('sphere','Pod',navy,[0,4.35,0],[1.78,.68,.84]);
  ship('box','Canopy',brass,[0,4.54,0],[1.45,.135,.73]);
  for(let i=0;i<3;i++)
    ship('sphere','Porthole-'+i,aqua,[(i-1)*.37,4.34,i===1?.42:.386],[.22,.22,.11]);
  ship('cylinder','Axle',brass,[-2.61,6.01,0],[.24,.53,.24],{rotation:[0,0,90]});
  ship('box','Propeller',navy,[-2.85,6.01,0],[.11,1.45,.19]);
  ship('cylinder','Hook',brass,[0,3.94,0],[.084,.34,.084]);
  put('box','Parcel','#ffbd45',[0,3.47,0],[.74,.67,.65],moving);
  put('box','Ribbon',red,[0,3.47,0],[.15,.7,.68],moving);
  put('box','Wrap',red,[0,3.47,0],[.78,.13,.68],moving);
  put('cylinder','Aim','#99f4ed',[0,.045,0],[1.04,.041,.73],moving);
  for(let i=0;i<4;i++)put('sphere','Guide-'+i,ivory,[0,2.64-i*.53,0],[.086,.086,.086],moving);

  // Each terminal has a fountain. Its spray rebounds off the bronze globe
  // and the canal. The water, plinth and wake strips are inexpensive solids.
  docks.forEach((x,i)=>{
    put('box','Pier-'+i,navy,[x,.31,0],[4.84,.67,3.06],moving);
    put('box','Landing-'+i,brass,[x,.74,0],[4.96,.21,3.24]);
    put('cylinder','Seal-'+i,red,[x,.875,0],[3.1,.091,2.5]);
    put('cylinder','Ink-'+i,ivory,[x,.93,0],[2.53,.062,2.04]);
    put('box','Postbox-'+i,red,[x,1.13,-.94],[1.24,.55,.35]);
    put('box','Slot-'+i,navy,[x,1.19,-.757],[.8,.125,.035]);
    put('box','Sent-'+i,green,[x,.758,0],[5,.26,3.27],{...moving,hidden:true});
    const fx=x-4.92;
    put('cylinder','Well-'+i,navy,[fx,.28,-3.9],[2.56,.6,2.56]);
    put('sphere','Bowl-'+i,brass,[fx,.75,-3.9],[1.87,1.21,1.87],moving);
    put('cylinder','Jet-'+i,aqua,[fx,1.43,-3.9],[.31,.24,.31],{
      ...moving,particles:{...createParticles('Spray'),count:780,seed:247+i,color:'#f4ffff',endColor:'#26d8fd',
        speed:5.64,gravity:-8.8,lifetime:2.26,size:.072,endSize:.044,spread:1.02,opacity:.92,
        collisions:[{type:'object',target:'Bowl-'+i,bounce:.83,friction:.04},{type:'plane',bounce:.52}]}});
  });
  put('sphere','Confetti',ivory,[8,1.2,0],[.01,.01,.01],{...moving,
    particles:{...createParticles('Sparks'),disabled:true,burst:true,speed:5.9,gravity:-10,spread:2.24,
      size:.14,endSize:.055,lifetime:2.2,shape:'star',count:330,seed:128,color:'#fff2a3',endColor:'#ff9133',
      collisions:[{type:'plane',height:.9,bounce:.73}]}});
  put('sphere','Splash',aqua,[0,.15,0],[.01,.01,.01],{...moving,
    particles:{...createParticles('Spray'),disabled:true,burst:true,spread:1.9,lifetime:1.25,gravity:-9,
      collisions:[{type:'plane',bounce:.48}]}});
  put('sphere','Sun','#fff6a1',[13,11.24,-36],[5.24,5.24,5.24],{...moving,
    shader:{...createShader('Custom'),expression:'base * 3.4'}});
  for(let i=0;i<3;i++)put('box','Canal-'+i,'#168bba',[80*i+8,-.39,-5],[80,.78,46],moving);

  // Behind each block is another layer of domes and chimneys. As the camera
  // moves, the taller facades conceal them, then reveal them down the alleys.
  const walls=['#ffd68a','#f18472','#f8d6b3','#d37b6f','#ffc767','#e5885d'];
  const roofs=['#176b8c','#cb4652','#26a8b4','#255487'];
  for(let district=0;district<9;district++){
    const start=district*24-15;
    for(let i=0;i<5;i++){
      const n=district*5+i, x=start+i*4.9;
      const kiosk=i===0||i===2;
      const top=kiosk ? 2.4 : 4.2+4.1*(.5+.5*Math.cos(n*2.1))+(n%4===0?3.8:0);
      const z=-24-(n%3)*3;
      const size=kiosk ? 1.88 : 3.52;
      put('cylinder','Tower-'+n,n%2?'#95718c':'#4f72a7',[x,top*.5,z],[size,top,size]);
      put('sphere','Cupola-'+n,roofs[n%4],[x,top,z],[size*1.08,size,size*1.08]);
      put('sphere','Finial-'+n,brass,[x,top+size*.5+.2,z],[.54,.76,.54]);
    }
    for(let i=0;i<3;i++){
      const n=district*3+i, x=start+i*8.05;
      const top=[7.77,4.83,2.92,6.2,3.5,5.12,8.9][n%7];
      const z=-11.5-(n%3)*1.18;
      put('box','Palace-'+n,walls[n%6],[x,top*.5,z],[6.85,top,4.1]);
      put('box','Cornice-'+n,ivory,[x,top,z],[7.27,.39,4.51]);
      put('sphere','Roof-'+n,roofs[n%4],[x,top+.03,z],[5.98,top*.69,4.04]);
      put('cone','Needle-'+n,brass,[x,top*1.345+.64,z],[.44,1.77,.44]);
      put('mesh','Arcade-'+n,navy,[x,top*.55,z+2.067],[1,top*.56,1],{mesh:arcade()});
      put('box','Balcony-'+n,ivory,[x,top*.33,z+2.24],[5.37,.28,.57]);
      put('box','Trim-'+n,roofs[(n+2)%4],[x,top-.29,z+2.12],[6.91,.24,.2]);
      put('sphere','Cypress-'+n,'#0b7768',[x+2.36,1.35,-19],[1.15,2.79,1.15]);
    }
    put('box','Quay-'+district,'#a75e5a',[start+8,.26,-8.6],[24,.62,2.7]);
    put('box','Quayside-'+district,ivory,[start+8,.565,-7.45],[24,.19,.65]);
    for(let j=0;j<4;j++){
      const n=4*district+j;
      put('box','Wake-'+n,n%3?'#abe6dc':'#fff1cd',[start+j*6.06,.018,Math.sin(n*2.1)*4.2],
        [1.33+n%4*.39,.027,.105]);
    }
  }
  scene.code=flight(docks);
  return validateProject(scene);
}

function flight(docks:number[]) {
  return `// Brake above a gold seal to drop mail, or fly on and turn back for another try.
const docks = ${JSON.stringify(docks)};
const jets = docks.map((_,i) => 'Jet-'+i);
const part = (game,id) => game.objects.get(id);
let x, speed, elapsed, misses, dropping, held, hint, digits, ship, view;

function hud(game,message) {
  const text = '✉  ' + game.score + ' / ' + docks.length + '  ·  ' + elapsed.toFixed(1) + ' s';
  if (digits !== text) document.getElementById('score').textContent = digits = text;
  if (hint !== message) document.getElementById('message').textContent = hint = message;
}

function camera(game) {
  game.camera.position.set(x+4.23,6.18,14.4);
  game.camera.lookAt(x+2.25,3.78,0);
  part(game,'Sun').position.x = x+13;
}

function fountains(game) {
  // The jets launch at under 5.8 units/s. Even falling all the way to the
  // canal gives under 8 units/s, and both bounces lose energy. Pad the
  // 2.26 s travel bound to 20 units and test against the two side planes.
  const cam = game.camera;
  cam.updateWorldMatrix(true,false);
  const scale = cam.projectionMatrix.elements[0];
  const margin = 20*Math.hypot(scale,1);
  for (const id of jets) {
    view.copy(part(game,id).position).applyMatrix4(cam.matrixWorldInverse);
    // Enabling the draw resumes the continuous clock without a fresh burst.
    game.setEmitterEnabled(id,!cam.isPerspectiveCamera || Math.abs(view.x*scale)+view.z <= margin);
  }
}

export function start(game) {
  x = speed = elapsed = misses = 0;
  dropping = null;
  held = false;
  hint = digits = '';
  ship = game.project.nodes.filter(node => node.id.startsWith('Ship-'));
  view = game.camera.position.clone();
  camera(game);
  fountains(game);
  hud(game,'Fly right    ·    Drop the mail over gold');
}

function packageAt(game,px,y,visible) {
  for (const id of ['Parcel','Ribbon','Wrap']) {
    const item = part(game,id);
    item.visible = visible;
    item.position.set(px,y,0);
  }
}

export function update(game,dt) {
  const down = (a,b) => game.keys.has(a) || game.keys.has(b);
  const direction = Number(down('d','arrowright')) - Number(down('a','arrowleft'));
  const send = down(' ','arrowdown') || game.keys.has('s');
  const target = docks[game.score];
  const active = target !== undefined;
  const bob = .13*Math.sin(game.time*2.45);
  if (active) {
    if (direction || elapsed || send) elapsed += dt;
    // A speed governor near each dock widens the delivery window.
    const pace = Math.min(16,3.45 + Math.max(0,Math.abs(target-x)-2.5)*2.65);
    const goal = dropping ? 0 : direction*pace;
    speed += (goal-speed)*Math.min(1,dt*(direction?10:17));
    x = Math.max(-4,Math.min(target+5.6,x+speed*dt));
    camera(game);
  }
  // The canvas can still be resized after the last delivery.
  fountains(game);
  for (const node of ship) {
    const item = part(game,node.id);
    item.position.x = node.position[0]+x;
    item.position.y = node.position[1]+bob;
  }
  part(game,'Ship-Propeller').rotation.x += (9 + Math.abs(speed))*dt;
  if (!active) return;
  const distance = target-x;
  const aligned = Math.abs(distance) <= 2.11;
  if (send && !held && !dropping) {
    dropping = {x,hit:aligned,time:0,y:3.47+bob};
    speed = 0;
  }
  held = send;
  const aim = part(game,'Aim');
  aim.position.set(x,aligned ? .99 : .045,0);
  aim.visible = !dropping;
  for(let i=0;i<4;i++){
    const guide = part(game,'Guide-'+i);
    guide.visible = !dropping;
    guide.position.x = x;
  }
  if (dropping) {
    const parcel = dropping;
    parcel.time += dt;
    const y = parcel.y - 5.4*parcel.time*parcel.time;
    packageAt(game,parcel.x,y,true);
    hud(game,'Mail away!');
    if (y > (parcel.hit?1.22:.2)) return;
    dropping = null;
    packageAt(game,parcel.x,y,false);
    if (!parcel.hit) {
      misses++;
      part(game,'Splash').position.x = parcel.x;
      game.emit('Splash');
      return;
    }
    part(game,'Confetti').position.x = parcel.x;
    game.emit('Confetti');
    part(game,'Sent-'+game.score).visible = true;
    game.score++;
    if (game.score === docks.length)
      hud(game,(misses?'All mail delivered!':'Perfect delivery!')+'    ·    Restart to play again');
    return;
  }
  packageAt(game,x,3.47+bob,true);
  const prompt = aligned ? game.input.nameOf('jump') + ' to deliver' : distance < 0 ? '← Fly back' : 'Fly right →';
  hud(game,prompt + '    ·    Dock ' + (game.score+1) + ' / ' + docks.length);
}`;
}
