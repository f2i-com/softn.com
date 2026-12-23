import { createProject, createParticles, createShader, makeNode, validateProject,
  type GameNode, type NodeKind, type Vec3 } from '@softn/game';

// For tests and the benchmark: a 140-metre slalom. Repeated scenery keeps the same few primitive/material
// combinations so the player can batch them while every tree stays editable.
export function slalomCourse() {
  const scene=createProject('Slalom Course');
  scene.sharePrimitives=true;
  scene.physics={floor:null,gravity:0};
  scene.radius=158;
  scene.camera={position:[0,3.14,6.5],target:[0,1,-3.8],fov:47};
  scene.background='#443486';
  scene.sun=0;
  scene.fill=.71;
  scene.fog={color:'#8f7ab9',density:.017};
  scene.occlusion=.56;
  scene.bloom=.24;
  scene.lens={filmic:true,contrast:1.08,saturation:1.13,vignette:.28,antialias:true};
  scene.lights=[
    {type:'directional',id:'key',name:'Blue hour',color:'#bedcff',intensity:2.1,position:[6,9,5],target:[0,0,0]},
    {type:'directional',id:'rim',name:'Coral rim',color:'#ff9576',intensity:2.4,position:[-6,4,-7],target:[0,0,0]},
  ];
  function put(kind:NodeKind,id:string,color:string,position:Vec3,scale:Vec3,options:Partial<GameNode>={}){
    scene.nodes.push(makeNode(kind,id,{color,name:id.replaceAll('-',' '),position,scale,...options}));
  }
  const snow='#f0faff',navy='#264186',red='#fb3547',yellow='#ffb62d',mint='#14d3ca';
  const lanes=[0,-1,0,1,0,-1,0,1];
  const first=10, spacing=16, width=2.74;
  const solid:Partial<GameNode>={body:{type:'static',friction:0}};
  const glow={...createShader('Custom'),expression:'base * 2.6'};
  put('fox','Pip','#fc7418',[0,.16,0],[1.15,1.15,1.15],{rotation:[0,-29,0]});
  put('cylinder','Board',red,[0,.1,0],[1.89,.11,.89],{rotation:[0,24,0],
    body:{type:'dynamic',lockRotation:true,lockLinearAxes:[false,true,false],friction:0,
      colliders:[{shape:'sphere',radius:.38,offset:[0,.26,0]}]}});
  put('cylinder','Edge',navy,[0,.047,0],[1.9,.045,.91],{rotation:[0,24,0]});
  put('cylinder','Shadow','#7a9dd0',[0,.009,0],[2.12,.012,1.27],{rotation:[0,24,0]});
  put('cylinder','Spray',mint,[-.42,.157,.18],[.12,.04,.82],{rotation:[0,24,0],
    particles:{...createParticles('Spray'),disabled:true,seed:52,size:.072,endSize:.015,color:snow,
      endColor:'#90f8ff',shape:'disc',count:270,lifetime:.39,wind:[0,0,4.6],speed:2.4,gravity:-13,spread:2.5}});
  put('cylinder','Stars',yellow,[.42,.157,-.18],[.12,.04,.82],{rotation:[0,24,0],
    particles:{...createParticles('Fireworks'),disabled:true,burst:true,count:145,seed:29,
      color:'#fff588',endColor:'#ff833a',shape:'star',gravity:-3,speed:3.9,size:.17,endSize:.06,lifetime:.53}});
  put('sphere','Powder',snow,[0,10,-28],[.01,.01,.01],{
    particles:{...createParticles('Snow'),count:8192,size:.028,endSize:.045,seed:403,opacity:.48,
      speed:1.54,spread:29,gravity:-.23,lifetime:5,wind:[.56,0,.05],turbulence:.36,endColor:'#8ecbf3'}});
  for(let i=0;i<2;i++){
    const z=-31-i*86;
    put('box','Snowfield-'+i,'#b9e2fc',[0,-.26,z],[90,.5,86]);
    put('box','Trail-'+i,'#a4d9fa',[0,-.13,z],[9,.26,86]);
    for(const side of [-1,1]){
      put('box','Guide-'+i+'-'+side,'#8dc9ef',[side*width/2,.001,z],[.085,.012,86]);
      put('box','Verge-'+i+'-'+side,'#46bbdb',[side*4.02,.001,z],[.22,.012,86]);
    }
  }

  // The snow banks take impacts. Trunks also have individual colliders, so
  // the course remains usable when editing the berms or planting new trees.
  for (const d of [-1,1]){
    const side=d===1?'East-':'West-';
    for(let i=0;i<31;i++){
      put('box',side+'bank-'+i,i%2 ? red:snow,[d*4.7,.29,6-4.7*i],[.78,.62,4.7],solid);
    }
    for(let i=0;i<27;i++){
      const z=3.4-i*5.32+Math.sin(d*i)*.75;
      const x=d*(6.38+Math.pow(Math.sin(i*2.9+d),2)*3.54);
      const h=4.7+Math.sin(d*2.7+i*4.7)*1.05+(i%4===0?1.25:0);
      const w=h*.68;
      put('cylinder',side+'pine-'+i,'#504067',[x,1,z],[.61,2,.61],solid);
      put('cone',side+'crown-'+i,i%2?'#155784':'#148592',[x,h*.49,z],[w,h*.72,w]);
      put('cone',side+'snow-'+i,snow,[x,h*.67,z],[w*.91,h*.66,w*.91]);
    }
  }

  // The timing strip doubles as a wide, thin sensor. Only a contact with
  // the snowboard scores. Crossing the z coordinate alone is a miss.
  lanes.forEach((lane,i)=>{
    const x=lane*width,z=-first-spacing*i;
    const last=i===lanes.length-1;
    const pole=last?mint:red;
    put('box','Gate-'+i,yellow,[x,.015,z],[2.51,.02,.43],
      {body:{type:'static',sensor:true,colliders:[{shape:'box',size:[1.83,1.2,.36],offset:[0,.58,0]}]}});
    put('coin','Sun-'+i,yellow,[x,1.09,z],[2.42,2.42,2.42]);
    for(const d of [-1,1]){
      const tag=i+'-'+d;
      put('cylinder','Pole-'+tag,pole,[x+1.25*d,1.13,z],[.13,2.26,.13]);
      put('box','Banner-'+tag,pole,[x+1.58*d,1.73,z],[.67,.69,.064]);
      put('box','Pennant-'+tag,snow,[x+1.6*d,1.73,z+.036],[.27,.27,.04],{rotation:[0,0,45]});
      put('sphere','Light-'+tag,yellow,[x+1.25*d,2.25,z],[.23,.23,.23]);
    }
  });
  put('sphere','Moon','#ffc063',[.82,9.4,-54],[7.7,7.7,7.7],{shader:glow});
  const skyline=[15,10.4,12.1,8.5,4.6,5.7,10.2,12.1,9.6,15.2];
  for(let i=0;i<skyline.length;i++){
    const x=(i-4.5)*8.6;
    const h=skyline[i];
    const z=-42-i%3*5;
    put('cone','Alp-'+i,i%2?'#405bac':navy,[x,h*.5-3,z],[25,h+6,24]);
    put('cone','Frost-'+i,'#e1deff',[x,h-(h+6)*.16,z],[8.25,(h+6)*.32,7.92]);
  }
  for (const d of [-1,1]){
    put('cylinder','Finish-'+d,navy,[d*4.2,2,-130],[.29,4,.29],{
      particles:{...createParticles('Fireworks'),seed:55+d,disabled:true,burst:true,shape:'star',
        count:760,size:.21,endSize:.06,lifetime:2.3,color:d<0?yellow:mint,endColor:d<0?red:snow,speed:4}});
  }
  put('box','Finish-rail',red,[0,3.85,-130],[8.74,.54,.22]);
  for(let i=0;i<9;i++){
    put('box','Check-'+i,snow,[(i-4)*.92,3.85,-129.87],[.46,.54,.045]);
  }
  scene.code=runner(lanes,first,spacing,width);
  return validateProject(scene);
}

function runner(lanes:number[],first:number,spacing:number,width:number) {
  return `// Slalom Course. Change the lane sequence in the generator to move the gates.
const lanes = ${JSON.stringify(lanes)};
const first = ${first}, spacing = ${spacing}, width = ${width};
let lane, phase, next, elapsed, lastKey, stun, hint, digits, turn, cleared;
const object = (game,id) => game.objects.get(id);

function hud(game,text) {
  const value = '◆  ' + game.score + ' / 8     ' + elapsed.toFixed(1) + ' s';
  if (value !== digits) document.getElementById('score').textContent = digits = value;
  if (hint !== text) document.getElementById('message').textContent = hint = text;
}

export function start(game) {
  phase = 'ready';
  lane = next = elapsed = lastKey = stun = cleared = 0;
  turn = -.51;
  hint = digits = '';
  game.camera.position.set(0,3.14,6.5);
  game.camera.lookAt(0,1,-3.8);
  device(game);
}

// Again when the player goes over to a gamepad or back to the keys.
export function device(game) {
  if (phase === 'ready') hud(game,game.input.nameOf('jump') + ' to launch    ·    Hit 6 gold gates');
}

export function contact(game,event) {
  if (event.phase !== 'begin' || phase !== 'racing') return;
  const id = event.a === 'Board' ? event.b : event.a;
  if (id === 'Gate-' + next) {
    object(game,'Sun-' + next).visible = false;
    game.score++;
    next++;
    game.emit('Stars');
  } else if (id && id.includes('-bank-')) {
    // Carve back towards the nearest lane after a collision.
    lane = Math.sign(object(game,'Board').position.x);
    stun = .55;
  }
}

function follow(game,p,vx,dt) {
  const fox = object(game,'Pip');
  const target = phase === 'racing' ? 2.67 - vx*.047 : -.51;
  turn += (target - turn)*Math.min(1,dt*8);
  fox.position.set(p.x,.16 + Math.sin(game.time*6)*.024,p.z);
  fox.rotation.set(0,turn,-vx*.034);
  for (const name of ['Edge','Shadow','Spray','Stars']) {
    const part = object(game,name);
    const offset = name === 'Spray' ? -1 : name === 'Stars' ? 1 : 0;
    part.position.x = p.x + offset*.42;
    part.position.z = p.z - offset*.18;
  }
  const x = p.x*.64;
  game.camera.position.set(x,3.14,p.z+6.5);
  game.camera.lookAt(p.x*.34,1,p.z-3.8);
  object(game,'Powder').position.z = p.z-28;
  object(game,'Moon').position.z = p.z-54;
  // Distant peaks use slight parallax rather than sliding the whole level.
  for(let i=0;i<10;i++){
    const z = p.z*.94-42-i%3*5;
    object(game,'Alp-'+i).position.z = z;
    object(game,'Frost-'+i).position.z = z;
  }
}

export function update(game,dt) {
  const p = object(game,'Board').position;
  const held = (a,b) => game.keys.has(a) || game.keys.has(b);
  const boost = held('w','arrowup');
  for(let i=next;i<lanes.length;i++){
    const coin = object(game,'Sun-'+i);
    coin.position.y = 1.09 + .14*Math.sin(game.time*3+i);
    coin.rotation.y = .82*Math.sin(game.time*2+i);
  }
  if (phase === 'ready' && (boost || game.keys.has(' '))) {
    phase = 'racing';
    game.setEmitterEnabled('Spray',true);
  }
  if (phase !== 'racing') {
    follow(game,p,0,dt);
    return;
  }

  elapsed += dt;
  stun = Math.max(0,stun-dt);
  const key = Number(held('d','arrowright')) - Number(held('a','arrowleft'));
  if (key && key !== lastKey && stun <= 0) lane = Math.min(2,Math.max(-2,lane+key));
  lastKey = key;
  const speed = stun > 0 ? 4 : held('s','arrowdown') ? 6 : boost ? 16 : 10;
  const vx = Math.max(-10, Math.min(10, (lane*width - p.x) / Math.max(.084,dt)));
  game.physics.setVelocity('Board',[vx,0,-speed]);
  follow(game,p,vx,dt);

  if (next < lanes.length && -p.z > first + next*spacing + .65) next++;
  // Retract the flags behind Pip before they can block the chase camera.
  if (cleared < next) {
    const drop = Math.min(2.6,Math.max(0,-p.z - first - cleared*spacing - .35) * 1.55);
    for(const side of [-1,1]) {
      const id = cleared + '-' + side;
      object(game,'Pole-' + id).position.y = 1.13 - drop;
      object(game,'Light-' + id).position.y = 2.25 - drop;
      object(game,'Banner-' + id).position.y = object(game,'Pennant-' + id).position.y = 1.73 - drop;
    }
    if (drop >= 2.6) cleared++;
  }
  if (-p.z >= 127) {
    phase = 'finish';
    game.physics.setVelocity('Board',[0,0,0]);
    game.setEmitterEnabled('Spray',false);
    if (game.score >= 6) {
      game.emit('Finish-1');
      game.emit('Finish--1');
    }
    const result = game.score === 8 ? 'Perfect run!' : game.score >= 6 ? 'Summit medal!' : 'Get 6 gates for a medal';
    hud(game,result + '    ·    Restart to race again');
    return;
  }

  const aim = lanes[next];
  const cue = next === lanes.length ? 'Finish!' : aim < lane ? '← Move left' : aim > lane ? 'Move right →' : 'Stay in lane';
  hud(game,stun > 0 ? 'Snow bank!    ·    Recovering' : cue + '    ·    Up to boost    ·    Down to brake');
}`;
}
