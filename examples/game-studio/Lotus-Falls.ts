import { createParticles, createProject, createShader, makeNode, validateProject,
  type GameNode, type NodeKind, type PolygonMesh, type Vec3 } from '@softn/game';

// A ring or semicircular arcade, with its own inner wall and bevelled band.
function band(radius:number,width:number,depth:number,arch=false) {
  const vertices:Vec3[]=[], faces:number[][]=[];
  const steps=arch ? 16 : 28;
  for(let i=0;i<=(arch ? steps : steps-1);i++) {
    const a=(arch ? Math.PI : 2*Math.PI)*i/steps;
    for (const [r,z] of [[radius+width,-depth],[radius+width,depth],[radius-width,depth],[radius-width,-depth]])
      vertices.push([r*Math.cos(a),r*Math.sin(a),z]);
  }
  for(let i=0;i<steps;i++) for(let k=0;k<4;k++) {
    const a=i*4,b=(a+4)%vertices.length,n=(k+1)%4;
    faces.push([a+k,b+k,b+n,a+n]);
  }
  if(arch) faces.push([0,1,2,3],[steps*4+3,steps*4+2,steps*4+1,steps*4]);
  return {vertices,faces};
}

// A small, editable faceted flower. Each petal curves up towards the tip.
function flower():PolygonMesh {
  const vertices:Vec3[]=[], faces:number[][]=[];
  for(let j=0;j<2;j++) for(let i=0;i<8;i++){
    const a=(i+.5*j)*Math.PI/4,x=Math.cos(a),z=Math.sin(a),base=vertices.length;
    for(const [r,y,w] of [[0,0,0],[.26,.1,-.105],[.45-j*.19,.23+j*.1,0],[.26,.1,.105],[.24,.16,0]])
      vertices.push([r*x-z*w,y,r*z+x*w]);
    for(let k=0;k<4;k++)faces.push([base+(k+1)%4,base+k,base+4]);
  }
  return {vertices,faces};
}

export function lotusFalls() {
  const project=createProject('Lotus Falls');
  project.sharePrimitives=true;
  project.camera={position:[3.2,9.5,16.8],target:[0,1.53,0],fov:40};
  project.background='#ffab81';
  project.environment={preset:'sunset',rotation:16,intensity:.5,background:false};
  project.reflectionPlanes=3;
  project.bloom=.36;
  project.occlusion=.65;
  project.fill=.53;
  project.sun=2.24;
  project.lights=[{type:'directional',id:'aqua',name:'Aqua rim',position:[6,6,-8],target:[0,0,0],
    color:'#79deff',intensity:2.4}];
  project.fog={color:'#ffaf91',density:.011};
  const add=(kind:NodeKind,id:string,color:string,position:Vec3,scale:Vec3,extra:Partial<GameNode>={})=>{
    const node=makeNode(kind,id,{name:id.replaceAll('-',' '),position,scale,color,...extra});
    project.nodes.push(node);
    return node;
  };
  const glow=(power:number)=>({...createShader('Custom'),expression:'base * '+power.toFixed(2)});
  const block=(id:string,color:string,at:Vec3,size:Vec3)=>add('box',id,color,at,size);
  const mint='#46ccb6', cream='#ffda9f', gold='#ff9d31', shadow='#304760', dark='#093e51';
  const fall={...createShader('Custom'),expression:'base * (1.25 + 0.32 * sin(p.x*29.0 + sin(p.y*5.0+time*4.0)) + 0.44 * smoothstep(0.8,1.0,sin(17.0*p.y + time*7.0 + cos(p.x*26.0))))'};
  const drop=createParticles('Spray');
  const levels=['Lotus','Jade','Azure'];
  for(let i=0;i<3;i++) {
    const y=2.1-i*1.05, z=(i-1)*3.4, name=levels[i];
    const water=createShader('Water');
    water.water={reflectivity:.47,clarity:.08};
    water.strength=.32+i*.08;
    water.speed=.6;
    water.accent='#88fff3';
    add('box',name+'-pool',['#007563','#006883','#1147a5'][i],[0,y-.14,z],[9.4,.28,3.38],{shader:water});
    block(name+'-stone',shadow,[0,(y-1.7)/2,z],[10.25,y+1.06,3.42]);
    block(name+'-rim',cream,[0,y-.22,z],[10.36,.21,3.46]);
    block(name+'-inlay',gold,[0,y-.44,z],[10.35,.09,3.46]);
    for (const s of [-1,1]) {
      const id=name+(s<0 ? '-west':'-east');
      block(id+'-edge',cream,[4.92*s,y-.01,z],[.49,.31,3.45]);
      block(id+'-lip',cream,[3.42*s,y+.012,z+1.56],[2.7,.29,.36]);
      const px=s*5.13, pz=z-.58;
      add('cylinder',id+'-urn','#be5150',[px,y+.28,pz],[1.18,.88,1.18]);
      add('cylinder',id+'-brass',gold,[px,y+.69,pz],[1.28,.13,1.28]);
      add('cylinder',id+'-trunk','#833549',[px,y+1.09,pz],[.24,1,.24]);
      const h=2.3-i*.44;
      add('sphere',id+'-cypress',i===0 ? '#075957':'#0d836e',[px,y+1.25+h*.4,pz],[1.13,h,1.13]);
      add('sphere',id+'-foliage',i===0 ? '#0b8066':'#35b382',[px-.28*s,y+1.24,pz+.36],[.86,1.19,.78]);
      const x=s*(3.76-.15*i);
      add('cylinder',id+'-pad',mint,[x,y+.03,z-.6],[1.33,.065,1.07]);
      add('mesh',id+'-lotus','#ff5b8d',[x,y+.06,z-.6],[1.3,1.6,1.3],{mesh:flower()});
      add('sphere',id+'-heart','#ffcb37',[x,y+.23,z-.6],[.31,.26,.31],{shader:glow(1.6),
        particles:{...createParticles(),count:14,speed:.2,spread:.85,size:.094,color:'#ffe789'}});
    }
    const target=i===1 ? -2.4 : 2.4;
    add('mesh','Gate-'+i,'#ffba34',[target,y+.69,z],[1,1,1],{mesh:band(.56,.061,.071),shader:glow(1.86)});
    add('sphere','Beacon-'+i,'#fffdbd',[target,y+.69,z],[.39,.39,.39],{shader:glow(2.2),hidden:true,
      particles:{...createParticles(),count:45,spread:1.2,speed:.25,size:.1}});
    add('box','Falls-'+i,'#32b9cd',[0,y-.54,z+1.72],[4.11,1.17,.19],{shader:fall});
    add('sphere','Foam-'+i,'#b6ffff',[0,y-1,z+1.84],[4.26,.24,.45],{
      particles:{...drop,spread:1.95,lifetime:.64,speed:1.56,gravity:-5,count:145,size:.083}});
  }
  block('Gallery',dark,[0,1.26,-5.53],[11.4,1.97,.92]);
  block('Promenade',cream,[0,2.18,-5.54],[11.5,.22,1]);
  for(let i=0;i<4;i++) {
    const x=(i-1.5)*3.36;
    add('cylinder','Pillar-'+i,cream,[x,3.18,-5.54],[.63,2.31,.63]);
    add('cylinder','Capital-'+i,gold,[x,4.17,-5.54],[.9,.18,.9]);
    add('cylinder','Base-'+i,shadow,[x,2.39,-5.54],[.9,.32,.9]);
    if(i<3) {
      add('mesh','Vault-'+i,cream,[x+1.68,4.22,-5.54],[1,1,1],{mesh:band(1.68,.31,.34,true)});
      add('mesh','Mosaic-'+i,'#15acaa',[x+1.68,4.22,-5.19],[1,1,1],{mesh:band(1.68,.12,.046,true)});
      add('sphere','Crest-'+i,gold,[x+1.68,6.25,-5.54],[.34,.43,.34],{metalness:.48});
    }
  }
  add('sphere','Golden-sun','#ff9a4e',[-1.13,2.78,-12],[2.65,2.65,2.65],{shader:glow(1.8)});
  for(const s of [-1,1]) for(let i=0;i<6;i++) {
    const x=s*(5+3.6*i);
    add('cone','Spire-'+s+'-'+i,i%2 ? '#474381':'#843659',[x,0,-12+Math.cos(i)*2],[9,5+5*Math.abs(Math.sin(i*1.7)),8]);
  }
  add('box','Sea','#087885',[0,-1.32,0],[98,.24,92],{
    shader:{...createShader('Custom'),speed:.44,
      expression:'mix(base,vec3(1.,.39,.23),smoothstep(.02,.46,-p.z)) + vec3(.03,.12,.13)*smoothstep(.86,1.,sin(p.z*498.+sin(102.*p.x+time))*.7+.39*cos(p.x*123.+time*2.+sin(177.*p.z)))'},
  });
  add('sphere','Pearl','#a7ffff',[-1.6,2.79,-3.4],[.57,.57,.57],{
    shader:glow(2.65),particles:{...createParticles(),color:'#39e9fe',size:.09,count:16,spread:.48,speed:.19}});
  project.code=`// Hold A or D to guide the pearl. Space releases it to the next pool.
let level,flight,held,from,aimed;
function hint(text){document.getElementById('message').textContent=text;}
const release=game=>hint('Aligned   ·   Press '+game.input.nameOf('jump'));
// Again when the player goes over to a gamepad or back to the keys.
export function device(game){if(aimed && flight<0 && level<3)release(game);}
function score(){document.getElementById('score').textContent=level+' / 3';}
export function start(game) {
  level=0;flight=-1;held=false;aimed=false;
  score();hint('Guide the pearl right to the gold ring');
}
export function update(game,dt){
  if(level===3)return;
  const {keys,objects,time}=game;
  const p=objects.get('Pearl').position;
  const gate=objects.get('Gate-'+level);
  const key=keys.has(' ') || keys.has('w') || keys.has('arrowup');
  if(flight>=0) {
    flight=Math.min(1,flight+dt*1.16);
    p.z=from.z+flight*3.4;
    p.y=from.y-1.05*flight+4.6*flight*(1-flight);
    if(flight>=1) {
      flight=-1;level++;aimed=false;score();
      hint(level===1 ? 'Middle pool   ·   Guide it left' : 'Last pool   ·   Guide it right');
    }
  } else {
    const axis=Number(keys.has('d')||keys.has('arrowright'))-Number(keys.has('a')||keys.has('arrowleft'));
    p.x=Math.min(2.4,Math.max(-2.4,p.x+axis*dt*3.5));
    p.y=gate.position.y+.056*Math.sin(time*3);
    const ready=Math.abs(p.x-gate.position.x)<.36;
    if(ready!==aimed) {
      if(ready)release(game);
      else hint('Guide the pearl back to the gold ring');
    }
    aimed=ready;
    if(ready && key && !held) {
      p.x=gate.position.x;
      objects.get('Beacon-'+level).visible=true;
      game.emit('Beacon-'+level);
      gate.visible=false;
      if(level===2){level++;score();objects.get('Pearl').visible=false;hint('All three pools alight!   ·   Restart to play again');}
      else {flight=0;from=p.clone();hint('Follow the falls');}
    }
  }
  held=key;
}`;
  return validateProject(project);
}
