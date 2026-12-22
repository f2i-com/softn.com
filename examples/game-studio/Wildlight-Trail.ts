import { createLandscape, createParticles, createProject, createShader, createWeather, landscapeHeight,
  makeNode, validateProject, type GameNode, type NodeKind, type Vec3 } from '@softn/game';

export function wildlightTrail(){return journey(false);}
export function wildlightRidge(){return journey(true);}

function journey(alpine:boolean) {
  const scene=createProject(alpine?'Wildlight Ridge':'Wildlight Trail');
  const field=scene.landscape={...createLandscape(alpine?'alpine':'autumn',alpine?53:37),
    size:36,resolution:24,amplitude:alpine?5.5:3.7,wavelength:39,clearing:5,trailWidth:4.5,grass:540,trees:21};
  const ground=(x:number,z:number)=>landscapeHeight(field,x,z);
  scene.camera={position:[0,3.71,7.54],target:[0,-29.425,-125],fov:40};
  scene.radius=67;
  scene.speed=6.55;
  scene.sun=2.24;
  scene.fill=1.03;
  scene.background=alpine?'#6484b5':'#ffc280';
  scene.weather=alpine ? {...createWeather('Snow'),snow:.68,wind:[-1.35,0,.36],
    skyColor:'#4d628d',fogColor:'#8098bf',fogDensity:.042,sunColor:'#adc7ff'} :
    {...createWeather('Rain'),rain:.51,skyColor:'#848db1',fogColor:'#a99cb5',fogDensity:.044,
      wind:[2.56,0,.48],sunlight:.89,sunColor:'#ffd699'};
  scene.bloom=.4;
  scene.occlusion=.67;
  scene.lens={vignette:.33,contrast:1.09,saturation:1.14,antialias:true,filmic:true};
  scene.sharePrimitives=true;
  scene.autoLOD=true;
  const gold='#ffb740',ice='#62fff2',ink=alpine?'#344576':'#553d54';
  const glow=alpine?ice:gold;
  const rock=alpine?'#6f8dbc':'#9c6c58';
  const shine={...createShader('Custom'),expression:'base * 2.45'};
  const dim={...createShader('Custom'),expression:'base * 1.65'};
  const put=(kind:NodeKind,id:string,color:string,position:Vec3,scale:Vec3,fields:Partial<GameNode>={})=>{
    scene.nodes.push(makeNode(kind,id,{name:id.replaceAll('-',' '),position,scale,color,...fields}));
  };
  put('sphere','Companion',glow,[.91,1.55,.2],[.23,.23,.23],{shader:shine,
    particles:{...createParticles('Fireflies'),count:16,color:glow,size:.09,speed:.18,spread:.36}});
  put('fox','Pip','#ff7524',[0,.03,0],[1,1,1],{role:'player',rotation:[0,-27,0],
    body:{type:'dynamic',friction:0,colliders:[{shape:'capsule',radius:.33,height:1.13,offset:[0,.59,0]}]}});
  put('sphere','Burst',glow,[0,1,0],[.01,.01,.01],{
    particles:{...createParticles('Fireworks'),count:210,size:.13,endSize:.022,lifetime:1.23,speed:3.56,
      color:glow,endColor:alpine?'#7e81ff':'#ff6938',disabled:true,shape:'star'}});
  const marks=[-5.8,-19.5,-33.5,-48.5];
  // Authored stepping stones and lamps follow the exact streamed triangles,
  // including on hills too far away to have a live render tile at spawn.
  for(let i=0;i<45;i++){
    const z=2.4-i*1.23;
    const x=.18*Math.sin(i*1.3);
    put('cylinder','Paver-'+i,i%2?rock:ink,[x,ground(x,z)-.087,z],[1.74,.25,1.03],{rotation:[0,8*Math.sin(i),0]});
  }
  marks.forEach((z,i)=>{
    const y=ground(0,z);
    put('sphere','Light-'+i,glow,[0,y+.86,z],[.49,.66,.49],{role:'pickup',shader:shine,
      particles:{...createParticles('Fireflies'),color:glow,spread:.51,speed:.29,count:32,size:.125,seed:25+i}});
    for(const side of [-1,1]){
      const x=side*1.95,h=ground(x,z);
      const id=(side===1?'East-':'West-')+i;
      put('cylinder','Foot-'+id,ink,[x,h+.093,z],[1.05,.55,1.05]);
      put('cylinder','Band-'+id,glow,[x,h+.373,z],[.93,.054,.93],{shader:dim});
      put('lantern','Pillar-'+id,rock,[x,h+.39,z],[.93,.97,.93]);
      put('sphere','Lantern-'+id,glow,[x,h+1.25,z],[.44,.37,.44],{shader:shine});
      for(let j=0;j<4;j++){
        const dx=x+side*(.6+.47*j),dz=z+.61*Math.cos(j*2.46);
        const size=.44+.19*(j%3);
        // Keep the largest rocks at the first lanterns in the near batch.
        // WebGPU then prepares the detailed sphere and shadow passes at spawn.
        put('sphere','Boulder-'+id+'-'+j,j%2?rock:ink,[dx,ground(dx,dz),dz],[size,size*1.3,size*.88],
          i===0 && j===2 ? {fixedDetail:true} : undefined);
      }
    }
    if(!alpine){
      for(const side of [-1,1]){
        const x=side*(4.35+.9*(i%2)),tz=z+2.39*side;
        put('maple','Crown-'+i+'-'+side,side===1?'#f14733':'#ff9827',
          [x,ground(x,tz)-.16,tz],[1.23,1.42,1.23],{rotation:[0,26*i+32*side,0]});
      }
    } else {
      for(const side of [-1,1])for(let j=0;j<5;j++){
        const x=side*(3.55+.78*j),tz=z+side*(2.34-j*.72),height=1.65+1.62*(j%3);
        put('cone','Ice-'+i+'-'+side+'-'+j,j%2?'#6598da':'#a3eeff',[x,ground(x,tz)+height*.36,tz],
          [1.1,height,1.06],{rotation:[7,0,side*(j-2)*11],metalness:.23,roughness:.25});
      }
    }
    scene.lights ??= [];
    scene.lights.push({type:'point',id:'wisp-'+i,name:'Wisp '+(i+1),color:glow,
      intensity:8,range:5.5,position:[0,y+1.73,z],target:[0,0,0]});
  });

  // The final doorway, a wheel carved from individual stone blocks.
  const end=marks[marks.length-1]-1.5, center=ground(0,end)+1.73;
  for(let i=0;i<22;i++){
    const angle=i*2*Math.PI/22;
    const x=2.62*Math.sin(angle),y=center+2.62*Math.cos(angle);
    put('box','Arch-'+i,i%2?rock:ink,[x,y,end],[.74,.66,.86],{rotation:[0,0,-i*360/22]});
    put('box','Rune-'+i,glow,[x,y,end+.45],[.12,.34,.06],{rotation:[0,0,-i*360/22],shader:dim});
  }
  put('sphere','Portal',glow,[0,center,end],[.01,.01,.01],{particles:{
    ...createParticles('Nebula'),count:3600,color:glow,endColor:alpine?'#7d76fe':'#ff564f',spread:2.37,
    speed:.33,opacity:.75,size:.088,seed:262},rotation:[90,0,0]});
  for(let i=0;i<12;i++){
    const x=(i-5.5)*9.7,y=9+9*Math.cos(i*4.65)+Math.abs(x)*.41;
    const z=-55-(i%3)*12;
    put('cone','Crag-'+i,alpine?'#495c93':'#615573',[x,y*.5-4,z],[26,y+8,25]);
    put('cone','Peak-'+i,alpine?'#ebf9ff':'#ad899b',[x,y-(y+8)*.155,z],[8.34,(y+8)*.31,7.95]);
  }
  scene.code=script(alpine);
  return validateProject(scene);
}

function script(alpine:boolean) {
  return `// The companion follows Pip across both valleys. The weather changes at
// each light. Only plain values, including the score, cross the level boundary.
const ridge = ${alpine};
const object = (game,id) => game.objects.get(id);
let lastText, ready, target, visited, arrival;
function message(text) {
  if (text !== lastText) document.getElementById('message').textContent = lastText = text;
}
function tally(game) {
  document.getElementById('score').textContent = (ridge ? 'Ridge' : 'Trail') +
    '  ·  ' + game.score + ' / 4   ✦   ' + game.totalScore + ' lights';
}
function follow(game) {
  const p = game.player.position;
  const spirit = object(game,'Companion');
  spirit.position.set(p.x+.92+.23*Math.sin(game.time*1.9),p.y+1.55+.2*Math.cos(game.time*3.3),p.z+.14);
  // Keeping the initial camera bearing makes W point down the stone path.
  const pullBack = ready ? Math.min(1,game.time-arrival) : 0;
  game.camera.position.set(0,p.y+3.71+pullBack*.33,p.z+7.54+pullBack*1.15);
  game.camera.lookAt(p.x*.64,p.y+1+pullBack*.54,p.z-3.3);
}
export function start(game) {
  lastText = '';
  ready = false;
  target = 0;
  visited = false;
  const size = .23+.02*Math.min(4,game.stats.fireflies || 0);
  object(game,'Companion').scale.set(size,size,size);
  follow(game);
  tally(game);
  message((ridge ? 'Wildlight Ridge' : 'Follow the lights') + '  ·  Hold ' + game.input.nameOf('forward'));
}
// The player has gone over to a gamepad or back to the keys. On the trail every frame writes the line.
export function device(game) { if (ready && !visited) arrived(game); }
function arrived(game) {
  const cross = game.input.nameOf('jump');
  message(!ridge ? cross + ' for Wildlight Ridge' :
    'Trail complete!  ·  ' + (game.levelId === 'ridge' ? cross + ' to return' : 'Restart to play again'));
}
export function collect(game,item) {
  object(game,'Burst').position.copy(object(game,item.id).position);
  game.emit('Burst');
  const n = game.score;
  if (ridge) {
    if(n === 1) game.setWeather({preset:'Snow',wind:[-2.6,0,.85],snow:1,fogDensity:.048},1.43);
    if(n === 2) game.setWeather({preset:'Dusk',snow:.49,skyColor:'#67529a'},1.75);
    if(n === 3) game.setWeather({preset:'Dusk',snow:.21},1.6);
  } else {
    if(n === 1) game.setWeather({preset:'Mist',rain:.43,fogDensity:.046},1.55);
    if(n === 2) game.setWeather({preset:'Dawn',rain:.15},1.72);
    if(n === 3) game.setWeather({preset:'Clear',fogDensity:.018},1.66);
  }
  tally(game);
}
export function win(game) {
  ready = true;
  arrival = game.time;
  game.speed = 0;
  game.setWeather(ridge ? {preset:'Dusk',snow:.1,fogDensity:.021,skyColor:'#473272'} : 'Dawn',1.6);
  arrived(game);
}
export function update(game) {
  follow(game);
  if (ready) {
    if (!visited && game.keys.has(' ') && (!ridge || game.levelId === 'ridge')) {
      visited = true;
      message('Crossing the pass…');
      game.travel(ridge ? 'home':'ridge',{fireflies:game.totalScore}).then(ok=>{
        if (!ok) {
          visited = false;
          message('Link the ridge in Levels to travel  ·  Restart to play again');
        }
      });
    }
    return;
  }
  const p = game.player.position;
  // Return to the nearest uncollected light if you leave the path.
  let nearest = Infinity;
  for (const pickup of game.pickups) {
    const light = object(game,pickup.id);
    if (!light.visible) continue;
    const dist = Math.hypot(p.x-light.position.x,p.z-light.position.z);
    if (dist < nearest) { nearest = dist; target = light.position.z; }
  }
  if (Math.abs(p.x) > .51) message(p.x > 0 ? '←  ·  Back to the path' : '→  ·  Back to the path');
  else if (p.z < target-.55) message('↓  ·  Turn back for a light');
  else message((ridge ? 'Wildlight Ridge' : game.score || p.z < -1 ? 'Wildlight Trail' : 'Follow the lights') + '  ·  Hold ' + game.input.nameOf('forward'));
}`;
}
