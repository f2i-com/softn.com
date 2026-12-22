import { createProject,createShader,makeNode,validateProject,type GameNode,type NodeKind,type Vec3 } from '@softn/game';

export function prismPort(){
  const p=createProject('Prism Port');
  p.sharePrimitives=true;
  p.background='#141130';
  p.camera={position:[0,6.3,16.4],target:[0,2.35,-.55],fov:32};
  p.sun=1.4;p.fill=.84;p.bloom=.41;
  p.lens={filmic:true,saturation:1.15,exposure:-.26,contrast:1.11,vignette:.38,antialias:true};
  p.navigation={cellSize:.5,height:1.45,radius:.21};
  p.reflectionPlanes=1;
  const gold='#ffad31',mint='#33f5dd',pink='#ff457f',blue='#353473',ink='#191e43';
  const glow=(brightness:number)=>({...createShader('Custom'),expression:'base * '+brightness.toFixed(2)});
  const put=(kind:NodeKind,id:string,color:string,position:Vec3,scale:Vec3,props:Partial<GameNode>={})=>{
    p.nodes.push(makeNode(kind,id,{name:id.replaceAll('-',' '),color,position,scale,...props}));
  };
  const mirror=createShader('Mirror');
  mirror.strength=.88;
  put('box','Observatory-mirror','#251f58',[0,3.16,-3.42],[11.7,6.7,.14],{shader:mirror});
  // The planet, rings and stars are behind the viewer. Only the reflected
  // camera can see them. The ribbon of satellites moves during play.
  put('sphere','Aurora','#ff7844',[0,-.1,21],[7.8,7.8,7.8],{shader:glow(1.86)});
  for(let i=0;i<26;i++){
    const a=2*Math.PI*i/26;
    put('sphere','Satellite-'+i,i%3 ? gold : pink,[7*Math.cos(a),2.3*Math.cos(a),21+5.6*Math.sin(a)],
      [.48,.48,.48],{shader:glow(2.6)});
  }
  for(let i=0;i<24;i++){
    const r=i%4===0?.36:.17;
    put('sphere','Star-'+i,i%3?mint:gold,[((i*79)%31)-15,((i*17)%19)-10,31],[r,r,r],{shader:glow(3)});
  }
  put('box','Dock',blue,[0,-.21,0],[12,.42,6],{navigation:{type:'surface'},metalness:.25,roughness:.3});
  put('box','Hull',ink,[0,-.66,0],[11.56,.5,5.56]);
  put('box','Keel',pink,[0,-.74,0],[11.7,.11,5.66],{shader:glow(2)});
  put('box','Gallery',blue,[0,2.58,-1.75],[12,.34,2.5],{navigation:{type:'surface'}});
  put('box','Balcony',gold,[0,2.62,-.49],[12,.075,.055],{shader:glow(2)});
  put('box','Crown',ink,[0,6.63,-3.3],[12.45,.32,.52]);
  put('box','Crown-inlay',gold,[0,6.5,-3],[11.9,.065,.095],{shader:glow(2)});
  for(const d of [-1,1]){
    const side=d<0?'West':'East',x=d*4.25,c=d<0?mint:pink;
    put('box',side+'-pillar',ink,[d*5.94,3.04,-3.07],[.53,7.22,.6]);
    put('box',side+'-trim',c,[d*5.94,3.26,-2.75],[.1,6.45,.07],{shader:glow(2)});
    put('box',side+'-runway',c,[d*3,.016,2.76],[5.85,.032,.08],{shader:glow(1.6)});
    for(let i=0;i<4;i++){
      put('box',side+'-slat-'+i,ink,[d*(i*1.32+1),.015,1.12],[.046,.03,3.1]);
    }
    put('box',side+'-shaft',c,[x,1.3,-2.47],[.18,2.55,.16],{shader:glow(2.2)});
    for(let i=0;i<5;i++)
      put('box',side+'-rung-'+i,c,[x,.3+i*.48,-2.37],[1,.078,.12],{shader:glow(1.5)});
    put('cylinder',side+'-lift',c,[x,.04,-1.75],[1.6,.08,1.6],
      {shader:glow(1.8),navigation:{type:'link',target:side+'-landing'}});
    put('cylinder',side+'-landing',c,[x,2.79,-1.75],[1.6,.08,1.6],{shader:glow(1.8)});
    for(const y of [.09,2.84])put('cylinder',side+'-hub-'+Math.round(y),ink,[x,y,-1.75],[1.34,.04,1.34]);
    put('cylinder',side+'-vent',ink,[d*2,.44,-1.61],[1.13,.88,1.13],{navigation:{type:'obstacle'}});
    put('cylinder',side+'-coil',c,[d*2,.91,-1.61],[1.16,.115,1.16],{shader:glow(1.45)});
  }
  p.lights=[
    {type:'point',id:'mint',name:'West light',color:mint,intensity:32,position:[-4.25,1.66,-.9],range:6,target:[0,0,0]},
    {type:'point',id:'pink',name:'East light',color:pink,intensity:32,position:[4.25,1.66,-.9],range:6,target:[0,0,0]},
    {type:'point',id:'amber',name:'Beacon',color:gold,intensity:21,position:[0,4.42,-1.2],range:6,target:[0,0,0]}
  ];
  const points:Vec3[]=[[-4.25,3.48,-1.75],[4.25,3.48,-1.75],[4.25,.73,1.75]];
  points.forEach((pos,i)=>put('box','Prism-'+i,gold,pos,[.55,.55,.55],{rotation:[45,0,45],shader:glow(3.2)}));
  put('fox','Comet','#fc7120',[-4.25,0,1.75],[1.3,1.3,1.3],{rotation:[0,29,0],
    navigation:{type:'agent',target:'Prism-0',speed:5.5}});
  p.code=`const ways=['forward','right','backward'], prompts=['Ascend','Cross the gallery','Return to the dock'];
let count,travelling;
function prompt(text) {
  document.getElementById('score').textContent=count+' / 3';
  document.getElementById('message').textContent=text;
}
export function start(game) {
  count=0;travelling=false;
  game.navigation.stop('Comet');
  device(game);
}
// Also when the player goes over to a gamepad or back to the keys.
export function device(game) {
  if(!travelling && count<3)prompt(game.input.nameOf(ways[count])+'  ·  '+prompts[count]);
}
export function update(game){
  for(let i=0;i<26;i++){
    const a=2*Math.PI*i/26+game.time*.37;
    game.objects.get('Satellite-'+i).position.set(7*Math.cos(a),2.3*Math.cos(a),21+5.6*Math.sin(a));
  }
  for(let i=count;i<3;i++)game.objects.get('Prism-'+i).rotation.y=game.time*1.8;
  if(count===3)return;
  if(!travelling && (game.keys.has(['w','d','s'][count]) || game.keys.has(['arrowup','arrowright','arrowdown'][count]))){
    travelling=game.navigation.moveTo('Comet','Prism-'+count);
    prompt(travelling?'In transit':'Route blocked');
  }
  if(travelling && game.navigation.state('Comet').status==='arrived'){
    game.objects.get('Prism-'+count).visible=false;
    travelling=false;
    count++;
    if(count===3)prompt('All prisms delivered!   ·   Restart to play again');
    else device(game);
  }
}`;
  return validateProject(p);
}
