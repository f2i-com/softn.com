import { createAnimation,createParticles,createProject,createShader,makeNode,rigModel,validateProject,
  type Rig,type Vec3,type Weights } from '@softn/game';

// One editable, painted seven-bone ray supplies every member of the school.
// Each instance has its own phase, speed and object motion.
function mantaRig():Rig {
  const rig:Rig={mesh:{vertices:[],faces:[]},weights:[],colors:[],bones:[],nextId:1};
  const bone=(name:string,parent:number,head:Vec3,tail:Vec3)=>rig.bones.push({name,id:rig.nextId++,parent,head,tail});
  bone('Spine',-1,[0,0,0],[0,0,.85]);
  for(const side of [-1,1]){
    const name=side<0?'Left':'Right';
    bone(name+' wing',0,[side*.33,0,0],[side*1.3,0,0]);
    bone(name+' tip',rig.bones.length-1,[side*1.3,0,0],[side*2.55,0,.38]);
  }
  bone('Tail',0,[0,0,.74],[0,0,1.55]);
  bone('Tail tip',5,[0,0,1.55],[0,0,2.7]);
  const point=(v:Vec3,color:string,w:Weights)=>{
    rig.mesh.vertices.push(v);rig.colors!.push(color);rig.weights.push(w);
  };
  const blend=(a:number,b:number,t:number):Weights=>t<=0?[[a,1]]:t>=1?[[b,1]]:[[a,1-t],[b,t]];
  const columns=64,rows=20;
  for(let i=0;i<=columns;i++){
    const u=i/columns*2-1,x=u*2.55,w=Math.abs(u),inner=x<0?1:3;
    const weight=Math.abs(x)<1 ? blend(0,inner,(Math.abs(x)-.3)/.5) : blend(inner,inner+1,(Math.abs(x)-1)/.7);
    // Arched pectoral fins taper to points. Two cephalic lobes frame the mouth.
    const nose=-1.12+.48*w+1.01*w*w-.44*Math.exp(-(((w-.16)*22)**2));
    const back=1.24-.87*Math.pow(w,.58)+.08*w;
    for(let j=0;j<=rows;j++){
      const t=j/rows,z=nose+(back-nose)*t;
      const y=.46*(1-w)**2*Math.sin(Math.PI*t)+.16*w*w-.08*Math.cos(2*Math.PI*t)*w;
      const spot=(i*37+j*71+i*j*9)%89<6 && w<.77 && j>3 && j<15;
      const stripe=Math.abs(t-.55-.12*Math.sin(w*9))<.055;
      let color=w>.91 || j===0?'#f8c775':j>18?'#2de0c8':stripe?'#077d9c':t<.18?'#156d9e':'#174580';
      if(spot || (j===3 && w<.24))color='#87ebf1';
      if(w<.09 && j>4)color='#23315d';
      point([x,y,z],color,weight);
      const n=rig.mesh.vertices.length-1;
      if(i && j)rig.mesh.faces.push([n-rows-2,n-rows-1,n],[n-rows-2,n,n-1]);
    }
  }
  // Whip tail and two small eyes are part of the skin, too.
  for(let j=0;j<=18;j++) {
    const f=j/18,z=.86+1.88*f;
    for(const side of [-1,1])point([side*(.115-.105*f),.15-.29*f,z],f>.87?'#fbb846':'#23315d',
      f<.24 ? blend(0,5,f*4) : blend(5,6,(f-.24)*2));
    const n=rig.mesh.vertices.length-1;
    if(j)rig.mesh.faces.push([n-3,n-1,n],[n-3,n,n-2]);
  }
  for(const x of [-.44,.44]) {
    const b=rig.mesh.vertices.length;
    for(let i=0;i<10;i++) {
      const a=i*Math.PI*.2;
      point([x+.13*Math.cos(a),.265,-.79+.16*Math.sin(a)],'#ffbf53',[[0,1]]);
      point([x+.075*Math.cos(a),.34,-.79+.09*Math.sin(a)],'#061730',[[0,1]]);
      const k=b+2*i,n=b+2*((i+1)%10);
      rig.mesh.faces.push([k,k+1,n+1],[k,n+1,n]);
    }
    point([x,.372,-.79],'#fff9dc',[[0,1]]);
    for(let i=0;i<10;i++)rig.mesh.faces.push([b+2*i+1,b+20,b+2*((i+1)%10)+1]);
  }
  return rig;
}

export function mantaSchool() {
  const project=createProject('Manta School');
  project.camera={position:[0,6.6,8.8],target:[0,.2,-3.4],fov:48};
  project.background='#164a70';
  project.fog={color:'#164a70',density:.031};
  project.sun=2.6;
  project.fill=1.55;
  project.bloom=.16;
  project.autoLOD=true;
  project.animationLOD=true;
  project.animationRates={medium:20,far:8,offscreen:0};
  project.sharePrimitives=true;
  const rig=mantaRig(),model=rigModel(rig,{color:'#ffffff',roughness:.48,metalness:.08});
  const keys=createAnimation(model).keys;
  for(let i=0;i<=12;i++) {
    const t=i*Math.PI/6;
    for(const bone of [1,2,3,4]){
      const tip=bone%2===0;
      const angle=(bone<3?-1:1)*(tip?25*Math.sin(t-1.15):17*Math.sin(t));
      keys.push({bone,time:i/6,rotation:[0,0,angle]});
    }
    keys.push({bone:5,time:i/6,rotation:[6,14*Math.cos(t),0]},
      {bone:6,time:i/6,rotation:[0,17*Math.cos(t-.8),0]});
  }
  for(let i=0;i<30;i++) {
    const n=i-1,k=i===0?1:.43+.34*((n*17%13)/13);
    const position:Vec3=i===0?[0,.7,0]:[(n%2?-1:1)*(4.6+((n*37)%10)*.78),
      .3+2.22*Math.sin(n*2.45),-3-2.18*n];
    project.nodes.push(makeNode('gltf','ray'+i,{name:i?'Spotted manta '+i:'Reef guide',
      position,rotation:[0,i?22*Math.cos(i):0,0],scale:[k,k,k],model,rig:i?undefined:rig,
      animation:{...createAnimation(model),keys,playing:true,speed:.76+(i*7%11)*.035,time:i*.63%2}}));
  }
  // Two crossing wave fronts form caustics on the shelf. Fade into the
  // surrounding water before the far edge of the floor becomes visible.
  const caustics=createShader('Custom');
  caustics.speed=.48;
  caustics.accent='#28aabc';
  caustics.expression=`mix(base,accent,(1.-smoothstep(12.,33.,length(eye)))*
    (.19+.07*cos(64.*p.x+38.*p.z+time)+.05*sin(72.*p.z-time)
    +.32*pow(1.-min(1.,abs(sin(p.x*191.+1.9*cos(166.*p.z+time))
      +cos(255.*p.z+1.4*sin(112.*p.x-time)))),4.)))`;
  project.nodes.push(makeNode('box','shelf',{name:'Lagoon shelf',position:[0,-5,-28],scale:[95,1,100],
    color:project.background,shader:caustics}));
  const fans=[
    ['#f96e59','#ffb56c'],['#179498','#52d4bb'],['#7867b3','#cb91dc'],
    ['#197c92','#32c8d6'],['#e45c76','#ff8b69'],['#158d86','#52d4bb'],
  ];
  for(let i=0;i<68;i++) {
    const side=i%2?1:-1,x=side*(5.4+(i*29%11)+1.6*Math.cos(9*i)),z=6-i*.92;
    const h=1+(i*47%17)*.23;
    // The four distant reef clusters would otherwise allocate their first
    // detailed sphere batches during a boost. Prime each with one basalt rock.
    project.nodes.push(makeNode('sphere','stone'+i,{name:'Basalt',position:[x,-4,z],
      fixedDetail:i===34 || i===35 || i===51 || i===52 || undefined,
      scale:[2.1+1.1*Math.sin(i),h,3.6],rotation:[0,i*5,14*side],color:i%3?'#203e61':'#286e80'}));
    // Each fan shares a foot in the basalt, with a paler central blade.
    const fan=fans[(i*5+Math.floor(i/6))%fans.length];
    for(let j=-1;j<=1;j++) {
      const long=1.75+.35*(i%4)+.34*Math.sin(i*42+j*4)+(j===0 ? .48 : 0);
      project.nodes.push(makeNode('sphere','frond'+i+'_'+(j+1),{name:'Fan coral',position:[x+j*.45,-4+h*.5,z],
        scale:[.37+.08*Math.sin(i),long,.22],rotation:[13*j+12*Math.sin(i),16*Math.cos(i*4),-27*j+12*Math.cos(i)],
        color:fan[j===0?1:0]}));
    }
  }
  const pearls:Vec3[]=[[0,.7,-8],[-4,.7,-21],[4,.7,-34]];
  pearls.forEach((position,i)=>{
    project.nodes.push(makeNode('sphere','pearl'+i,{name:'Sun pearl '+(i+1),position,color:'#ffe27d',roughness:.2,
      particles:{...createParticles('Fireflies'),count:52,size:.15,spread:.94,speed:.15,color:'#ffc444'}}));
  });
  project.code=`let collected, guide, school, boost;
export function start(game) {
  collected=0;
  boost=0;
  guide=game.objects.get('ray0');
  school=game.project.nodes.slice(1,30);
  document.getElementById('score').textContent='0 / 3';
  const button=document.getElementById('jump');
  if(button)button.textContent='Boost';
  device(game);
}
// Again when the player goes over to a gamepad or back to the keys. A touch screen has a Boost button.
export function device({input}) {
  if(collected<3)document.getElementById('message').textContent='Swim to the sun pearls   ·   '+input.nameOf('move')+
    (input.device==='touch' ? '' : '   ·   Hold '+input.nameOf('jump')+' to boost');
}
export function update(game,dt) {
  const {objects,keys,time,camera}=game;
  const held=(a,b)=>Number(keys.has(a)||keys.has(b));
  const x=held('arrowright','d')-held('arrowleft','a');
  const z=held('arrowdown','s')-held('arrowup','w');
  const pushing=keys.has(' ') && (x || z);
  boost+=((pushing?1:0)-boost)*Math.min(1,dt*6);
  const distance=dt*(7+5*boost)/Math.max(1,Math.hypot(x,z));
  const p=guide.position;
  p.x=Math.max(-10,Math.min(10,p.x+x*distance));
  p.z=Math.max(-50,Math.min(2,p.z+z*distance));
  p.y=.7+.22*Math.sin(2.4*time);
  guide.rotation.z+=(-.28*x-guide.rotation.z)*Math.min(1,dt*4);
  guide.rotation.y+=(-.51*x-guide.rotation.y)*Math.min(1,dt*4);
  for(const n of school){
    const [sx,sy,sz]=n.position;
    const rx=sx+1.4*Math.cos(time*.55+sz), rz=sz+2*Math.sin(time*.35+sy);
    // Nearby rays fan out before crossing the guide's wings.
    const side=Math.sign(sx);
    const space=Math.max(0,4.6-(rx-p.x)*side);
    const turn=Math.max(0,1-((rz-p.z)/7)**2);
    objects.get(n.id).position.set(rx+side*space*turn*turn,sy+.44*Math.sin(time*1.5+sx),rz);
  }
  camera.position.set(p.x,6.6,p.z+8.8);
  camera.lookAt(p.x,.2,p.z-3.4);
  for(let i=0;i<3;i++) {
    const pearl=objects.get('pearl'+i);
    if(!pearl.visible || pearl.position.distanceTo(p)>1.5)continue;
    pearl.visible=false;
    document.getElementById('score').textContent=++collected+' / 3';
    if(collected===3)document.getElementById('message').textContent='Sun pearls recovered!   ·   Restart to play again';
  }
}`;
  return validateProject(project);
}
