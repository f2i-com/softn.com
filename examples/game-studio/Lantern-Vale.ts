import { createProject, createParticles, createShader, makeNode, validateProject,
  type GameNode, type NodeKind, type Vec3 } from '@softn/game';

export function lanternVale() {
  const scene=createProject('Lantern Vale');
  scene.sharePrimitives=true;
  scene.camera={position:[0,7.6,16.9],target:[0,1,-.6],fov:35};
  scene.background='#252355';
  scene.sun=1.08;scene.fill=.72;
  scene.occlusion=.93;scene.bloom=.42;
  scene.lens={reflections:.84,reflectionHeight:0,reflectionDistance:12,occlusionRadius:1.1,
    mist:.041,mistColor:'#665698',mistHeight:.4,mistFalloff:.58,mistDistance:40,scattering:1.75,
    filmic:true,exposure:-.44,contrast:1.08,saturation:1.18,vignette:.36,antialias:true};
  scene.navigation={cellSize:.4,radius:.32,height:1.5};
  scene.lights=[
    {type:'point',name:'Amber lanterns',id:'west',position:[-3.8,2.4,1.6],target:[0,0,0],intensity:24,range:8,color:'#ff782b'},
    {type:'point',name:'Blue hour',id:'east',position:[3.3,2,1.6],target:[0,0,0],intensity:22,range:9,color:'#3fefff'},
    {type:'spot',name:'Gate light',id:'gate-light',position:[0,4.5,-2.4],target:[0,0,-3.7],angle:38,
      penumbra:.65,intensity:62,range:9,color:'#ffb143'},
    {type:'directional',name:'Moonlight',id:'moonlight',position:[6,9,-4],target:[0,0,0],
      intensity:2.2,color:'#a2bdff',shadow:true}
  ];
  function put(kind:NodeKind,id:string,color:string,position:Vec3,scale:Vec3=[1,1,1],fields:Partial<GameNode>={}){
    scene.nodes.push(makeNode(kind,id,{color,name:id.replaceAll('-',' '),position,scale,...fields}));
  }
  const glow=(n:number)=>({...createShader('Custom'),expression:'base * '+n.toFixed(2)});
  const gold='#ffa634',jade='#24e8d3',stone='#263051';
  put('box','Moon-court','#344165',[0,-.28,0],[14,.56,9.6],{navigation:{type:'surface'},roughness:.17,metalness:.66});
  put('box','Foundation',stone,[0,-.69,0],[14.5,.31,10.1]);
  put('box','Inlay',gold,[0,-.54,0],[14.12,.07,9.72],{shader:glow(1.3)});
  put('sphere','Moon','#ffdfb6',[0,2.35,-12],[5.8,5.8,5.8],{shader:glow(1.9)});
  for(let i=0;i<15;i++) {
    const h=3.1+2.1*Math.cos(i*3.5)+Math.abs(i-7)*.63;
    put('cone','Ridge-'+i,i%2 ? '#51365e':'#283261',[(i-7)*2.75,h*.5-3.3,-14-(i%3)*3],[11,h,10]);
  }
  put('gate','Moon-gate','#ff4929',[0,0,-4.5],[1.27,1.14,1.23]);
  for(const d of [-1,1]){
    const side=d<0?'West':'East';
    put('maple',side+'-canopy',d<0?'#fe426e':'#ff839c',[d*5.64,0,-3.78],[1.37,1.37,1.37],
      {rotation:[0,70*d,0],particles:{...createParticles(),spread:3.8,count:68,size:.11},navigation:{type:'obstacle',size:[1,4,1]}});
    put('maple',side+'-grove','#75426e',[d*8.45,-1,-6.35],[1.55,1.48,1.55]);
    for(let j=0;j<5;j++){
      const x=d*(j*1.7+2.7);
      put('maple',side+'-silhouette-'+j,j%2?'#382548':'#623459',[x,-1.1,-8-j%2],[1,1.2+j%3*.25,1]);
    }
    for(let j=0;j<4;j++) {
      const x=d*(2.26+j*1.14),z=-4.65;
      put('box',side+'-post-'+j,'#943843',[x,.44,z],[.14,.86,.14]);
      put('sphere',side+'-finial-'+j,gold,[x,.89,z],[.16,.16,.16],{shader:glow(2.35)});
    }
    put('box',side+'-rail','#cb4541',[d*3.97,.68,-4.65],[3.68,.11,.13]);
    put('box',side+'-bar','#c03535',[d*3.97,.29,-4.65],[3.68,.085,.1]);
    put('box',side+'-edge',gold,[d*6.86,.014,0],[.035,.022,9.36],{shader:glow(1.1)});
    for(let j=0;j<3;j++){
      const z=-1.45+j*2.7;
      put('lantern',side+'-lamp-'+j,'#798597',[d*6.66,.01,z],[.87,.88,.87]);
      put('sphere',side+'-flame-'+j,gold,[d*6.66,.9,z],[.38,.32,.38],{shader:glow(3.3)});
    }
    // Low, staggered gardens carve two islands out of the walkable space.
    const x=d*2.46,z=d*.79;
    put('cylinder',side+'-garden',stone,[x,.16,z],[2.33,.32,2.33],{navigation:{type:'obstacle'}});
    put('cylinder',side+'-trim',d<0?gold:jade,[x,.3,z],[2.34,.046,2.34],{shader:glow(1.65)});
    put('cylinder',side+'-grass','#276c69',[x,.39,z],[2.21,.17,2.21]);
    put('lantern',side+'-pagoda','#94a1bc',[x,.47,z]);
    put('sphere',side+'-light',d<0?gold:jade,[x,1.48,z],[.47,.39,.47],{shader:glow(3.6)});
    for(let j=0;j<7;j++)
      put('sphere',side+'-shrub-'+j,j%2?'#289889':'#8fa740',
        [x+Math.cos(2.4*j)*.73,.47,z+.7*Math.sin(2.4*j)],[.56,.41+.29*(j%2),.56]);
  }
  put('box','Sliding-screen','#ab2d33',[0,.51,0],[.27,1.02,3.65],{rotation:[0,-13,0],navigation:{type:'obstacle'}});
  put('box','Screen-trim',gold,[0,1.04,0],[.36,.068,3.79],{rotation:[0,-13,0],shader:glow(.85)});
  put('fox','Yuzu','#fc7220',[-4.6,0,2.6],[1.22,1.22,1.22],
    {rotation:[0,26,0],navigation:{type:'agent',speed:5.8,target:'East-spirit'}});
  const targets:Vec3[]=[[4.6,.83,-1.8],[-5.34,.83,-.56],[.2,.83,3.4]];
  targets.forEach(([x,y,z],i)=>{
    const label=['East','West','South'][i];
    put('sphere',label+'-spirit','#ffcc4b',[x,y,z],[.47,.62,.47],
      {shader:glow(3.4),particles:{...createParticles(),count:18,spread:.56,size:.095}});
    put('cylinder',label+'-seal',i===0?jade:gold,[x,.026,z],[1.14,.025,1.14],{shader:glow(1.48)});
    put('cylinder',label+'-ink',stone,[x,.046,z],[1,.02,1]);
  });
  scene.code=`// Send Yuzu to each spirit. The moving screen changes the available routes.
const names=['East-spirit','West-spirit','South-spirit'];
const keys=['d','a','s'];
const ways=['right','left','backward'], sides=['East','West','South'];
let count, running, elapsed;
function status(message) {
  document.getElementById('message').textContent=message;
  document.getElementById('score').textContent=count+' / 3';
}
export function start(game) {
  count=0;running=false;elapsed=0;
  game.navigation.stop('Yuzu');
  device(game);
}
// Also when the player goes over to a gamepad or back to the keys.
export function device(game) {
  if(!running && count<3)status('Guide Yuzu   ·   '+game.input.nameOf(ways[count])+'  ·  '+sides[count]);
}
export function update(game,dt) {
  if(count===3)return;
  for(let i=count;i<3;i++)
    game.objects.get(names[i]).position.y=.84+.12*Math.sin(3*game.time+i);
  if(!running && (game.keys.has(keys[count]) || game.keys.has(['arrowright','arrowleft','arrowdown'][count]))) {
    running=true;elapsed=0;
    game.navigation.moveTo('Yuzu',names[count]);
    status('Following the lantern light');
  }
  if(!running)return;
  elapsed+=dt;
  const t=Math.min(1,elapsed*1.5);
  const z=(count===0?t:count===1?1-2*t:t-1)*2.36;
  game.objects.get('Sliding-screen').position.z=z;
  game.objects.get('Screen-trim').position.z=z;
  const state=game.navigation.state('Yuzu');
  if(state.status==='blocked')status('Route blocked   ·   Restart to try again');
  if(state.status==='arrived'){
    game.objects.get(names[count]).visible=false;
    running=false;count++;
    if(count===3)status('All spirits home!   ·   Restart to play again');
    else device(game);
  }
}`;
  return validateProject(scene);
}
