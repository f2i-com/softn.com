import { createParticles, createPrefab, createProject, createShader, instantiatePrefab, makeNode, validateProject,
  type GameNode, type NodeKind, type Vec3 } from '@softn/game';

// The scene and the game use the same geometry. No external assets or texture URLs.
export function mirrorLake() {
  const project=createProject('Mirror Lake');
  project.sharePrimitives=true;
  project.camera={position:[0,5.45,12.7],target:[0,1.28,-.65],fov:38};
  project.background='#28316a';
  project.environment={preset:'night',intensity:.88,background:true,rotation:72};
  project.bloom=.48;
  project.occlusion=.95;
  project.fog={color:'#524278',density:.026};
  project.fill=.36;
  project.sun=.88;
  project.speed=3.15;
  project.radius=4.15;
  project.lights=[
    {id:'mist',name:'Moonlight',type:'directional',position:[3,6,-7],target:[0,0,0],color:'#9be8ff',intensity:2.7},
    ...[-1,1].map((s,i)=>({id:'lantern'+i,name:'Ember '+i,type:'point' as const,position:[s*2.5,1,-3.2] as Vec3,
      target:[0,0,0] as Vec3,color:'#ff662d',intensity:9,range:6})),
  ];
  const place=(kind:NodeKind,id:string,color:string,position:Vec3,scale:Vec3,data:Partial<GameNode>={})=>{
    const node=makeNode(kind,id,{name:id.replaceAll('-',' '),position,scale,color,...data});
    project.nodes.push(node);
    return node;
  };
  const glow=(power:number)=>({...createShader('Custom'),expression:'base * '+power.toFixed(2)});
  const water=createShader('Water');
  Object.assign(water,{strength:.46,accent:'#78ecd9',speed:.64,water:{reflectivity:.62,clarity:.04}});
  place('box','Lake','#154577',[0,-.18,0],[64,.36,32],{shader:water});
  place('sphere','Harvest-moon','#ffdd86',[5.4,4.34,-14],[2.08,2.08,2.08],{shader:glow(1.39)});
  place('box','Milky-way','#28316a',[0,3,-22],[.01,.01,.01],{
    particles:{...createParticles(),count:640,spread:16,speed:.03,size:.059,color:'#abbfff'},
  });
  place('box','Far-shore','#383964',[0,.3,-15.9],[64,1.54,1]);
  for(let i=0;i<14;i++){
    const x=i*3-19.5;
    const height=3.6+Math.cos(i*1.34)*1.9+Math.abs(x)*.22;
    place('cone','Peak-'+i,i%2 ? '#454881':'#292f60',[x,.2,-13-3*Math.sin(i)],[10,height,7]);
  }
  const pine=createPrefab('Mountain pine',[
    makeNode('cylinder','trunk',{name:'Cedar trunk',scale:[.2,1.2,.2],color:'#3e2344'}),
    makeNode('cone','needles',{name:'Jade boughs',position:[0,.61,0],scale:[1.3,1.85,1.3],color:'#0b565b'}),
    makeNode('cone','crown',{name:'Pine crown',position:[0,1.32,0],scale:[.94,1.64,.94],color:'#278285'}),
  ],'pine');
  const lamp=createPrefab('Paper lantern',[
    makeNode('box','paper',{name:'Washi paper',scale:[.43,.59,.43],color:'#ff873d',shader:glow(1.87)}),
    makeNode('box','foot',{name:'Lantern base',position:[0,-.34,0],scale:[.61,.11,.61],color:'#54243c'}),
    makeNode('box','lid',{name:'Lantern lid',position:[0,.31,0],scale:[.54,.07,.54],color:'#391b3d'}),
    makeNode('sphere','knob',{name:'Gold finial',position:[0,.4,0],scale:[.14,.15,.14],color:'#ffaa51',metalness:.6}),
  ],'lamp');
  project.prefabs=[lamp,pine];
  const ferns=[[-7.1,-3],[-6.4,-4.4],[-4.5,-5],[-3.4,-6.4],[3.8,-5.8],[5.4,-5.7],[6.7,-3.5],[7.6,-2.5]];
  ferns.forEach(([x,z])=>project.nodes.push(...instantiatePrefab(project,pine,[x,.74+.19*Math.sin(x*4),z])));
  for(const s of [-1,1]){
    place('sphere','Shore-'+s,'#443454',[6.2*s,-.32,-4.6],[7.9,1.85,4.8]);
    place('maple','Maple-'+s,s<0 ? '#ff512e':'#f79832',[5.94*s,.35,-2.95],[1.27,1.24,1.27],{
      rotation:[0,s*43,0],particles:{...createParticles(),count:76,spread:2.3,size:.127},
    });
    for(let i=0;i<6;i++){
      const x=4.2+i*.58,z=-2.72+Math.sin(i*4.35);
      place('sphere','Boulder-'+s+'-'+i,i%2 ? '#55436d':'#4c4969',[s*x,.07,z],[1.42,.7+.36*Math.sin(i*2.6),1.18]);
    }
    for(const [x,z] of [[2.38,-3.5],[4.52,.3],[3.62,2.4]]) project.nodes.push(...instantiatePrefab(project,lamp,[s*x,.37,z]));
  }
  place('gate','Sunrise-gate','#ff4120',[0,-.12,-4.85],[1.25,1.14,1.14],{
    particles:{...createParticles(),count:116,spread:3.5,size:.105},
  });
  for(const [i,[x,z]] of [[-2.7,.4],[0,-2.6],[2.7,.4]].entries()){
    place('mesh','Star-'+i,'#70ffec',[x,.48,z],[.73,.9,.73],{role:'pickup',shader:glow(1.52),
      particles:{...createParticles(),count:14,size:.088,color:'#6fffee',spread:.58,speed:.21},
      mesh:{vertices:[[0,.5,0],[0,-.5,0],[-.32,0,0],[0,0,.32],[.32,0,0],[0,0,-.32]],
        faces:[[0,2,3],[0,3,4],[0,4,5],[0,5,2],[1,3,2],[1,4,3],[1,5,4],[1,2,5]]}});
  }
  const start:Vec3=[0,.06,2];
  place('mesh','Skiff','#e2412a',start,[1,1,1],{role:'player',
    mesh:{vertices:[[-.8,.3,0],[-.4,.2,.29],[.4,.2,.29],[.8,.3,0],[.4,.2,-.29],[-.4,.2,-.29],
      [-.51,-.1,0],[.51,-.1,0]],faces:[[0,1,6],[1,2,7,6],[2,3,7],[3,4,7],[4,5,6,7],[5,0,6],[0,5,4,3,2,1]]}});
  place('cylinder','Mast','#53283c',[0,.78,2],[.034,1.1,.034]);
  place('mesh','Sail','#fff3c8',start,[1,1,1],{shader:glow(1.18),
    mesh:{vertices:[[-.04,.31,0],[-.04,1.19,0],[-.59,.31,0],[.04,.31,0],[.04,1.08,0],[.48,.31,0]],
      faces:[[0,1,2],[3,5,4]]}});
  place('mesh','Pennant','#ff4222',start,[1,1,1],{shader:glow(1.28),
    mesh:{vertices:[[0,1.3,0],[.36,1.21,0],[0,1.12,0]],faces:[[0,1,2]]}});
  project.code=`function hint(text) { document.getElementById('message').textContent=text; }
export function start(game) { device(game); }
// Again when the player goes over to a gamepad or back to the keys.
export function device(game) { if(!game.score)hint('Sail through three stars   ·   '+game.input.nameOf('move')); }
export function collect(game) { hint('Star aboard!   ·   Find the next glow'); }
export function win() { hint('The lake is alight   ·   Restart to sail again'); }
export function update(game) {
  const {player,objects,time}=game;
  const angle=.27+.12*Math.sin(time*.85);
  player.position.y=.058+.042*Math.sin(2.4*time);
  player.rotation.set(0,angle,.042*Math.cos(time*2.4));
  for(const id of ['Mast','Sail','Pennant']){
    const part=objects.get(id);
    part.position.copy(player.position);
    if(id==='Mast') part.position.y+=.72;
    part.rotation.copy(player.rotation);
  }
}`;
  return validateProject(project);
}
