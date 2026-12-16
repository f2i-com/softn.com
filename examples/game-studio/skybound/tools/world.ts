import {createParticles,createShader,makeNode,type GameProject,type GameNode} from '@softn/game'
import {Paint,type Vec3} from './paint.ts'
import {airship} from './actors.ts'
import {noise,quay,walkways,orchard,tree,boards,cottage,line,ivory,patina,timber,brass,cliff} from './scenic.ts'
import {farIsle,mill,windVanes,trolley,lantern,waterfall,chamber,plinth,span,keep,bridgeRails} from './isles.ts'
import {terrace} from '../src/ground.ts'

const solid={role:'solid'} as const
const glow={...createShader('Custom'),expression:'base * 2.25'}

export function buildWorld(scene:GameProject,bell:boolean){
  const add=(n:GameNode)=>scene.nodes.push(n)
  const put=(p:Paint,id:string,position:Vec3,fields:Partial<GameNode>={})=>add(p.node(id,position,fields))
  const lamp=(id:string,position:Vec3,color:string,size:number,hidden=false)=>add(makeNode('sphere',id,
    {position,name:id,color,scale:[size,size,size],hidden,shader:glow}))
  scene.background=bell?'#8faec9':'#7bbcea'
  scene.sun=2.06
  scene.fill=.92
  scene.weather=bell ? {preset:'Mist',fogColor:'#92b8ca',fogDensity:.018,skyColor:'#5378a0',sunlight:.82,sunColor:'#ffe9bf',fill:.92} :
    {preset:'Clear',sunColor:'#ffe7ca',fogColor:'#daedf7',skyColor:'#6faff3',fogDensity:.0038,elevation:44,azimuth:-64}
  scene.lens={filmic:true,saturation:1.01,contrast:1.04,vignette:.22,antialias:true}
  scene.bloom=.11
  scene.occlusion=.75
  scene.sharePrimitives=scene.autoLOD=scene.gpuCulling=scene.instancing=scene.occlusionCulling=true
  scene.animationLOD=true
  scene.animationRates={medium:24,far:10,offscreen:3}
  scene.streaming={cellSize:40,radius:2,focus:'camera',cache:true,incremental:true,incrementalUnload:true}
  scene.lights=[{type:'directional',id:'windward',name:'Cool edge light',position:[8,5,-9],target:[0,0,0],intensity:.64,color:'#a7f0ff'}]
  if(bell) {
    put(boards(14,13,false),'dock',[0,3,18.5])
    const shelf=new Paint()
    cliff(shelf,[0,-.39,0],7.6,7.55,21)
    put(shelf,'shelf',[0,3,18.5])
    put(boards(4.2,16,true),'bridge',[0,3,4])
    put(bridgeRails(),'bridge_ropes',[0,3,4],{resident:true})
    put(chamber(),'bell_chamber',[0,3,-10])
    put(plinth(),'plinth',[0,3,-10],solid)
    for(let i=0;i<3;i++){
      put(span(),'stair'+i,[0,3+5*i/3,-16-5*i/3],{hidden:true,resident:true})
      lamp('note_'+i,[(i-1)*.56,4.65,-10.02],'#ffd67a',.22,true)
    }
    put(keep(),'lighthouse',[0,8,-26])
    put(boards(3.2,7,true),'overlook_bridge',[9.5,3,-7],{rotation:[0,90,0]})
    const lookout=new Paint()
    cliff(lookout,[0,0,0],3.2,3.2,18)
    put(lookout,'overlook',[13,3,-7])
    for(const x of [-5,0,5]){
      scene.lights.push({type:'point',id:'amber_'+x,name:'Votive',position:[x,5.1,x===0?-14:-10],target:[0,0,0],color:'#ffb84c',intensity:16,range:7})
    }
    for(let i=0;i<6;i++)put(tree(i%3===0),'tree_'+i,[i%2?6:-6,3,15+Math.floor(i/2)*3.5],
      {scale:[.62,.67,.62],...solid})
    lamp('lens_flare',[0,9.82,-26],'#ffd076',1.01,true)
    scene.lights.push({type:'point',id:'beacon',name:'Signal',position:[0,10,-26],target:[0,0,0],color:'#ffd37b',intensity:32,range:12})
  } else {
    put(walkways(),'paved_paths',[0,0,0])
    put(orchard(),'wildflowers',[0,0,0],{resident:true})
    put(boards(25,21,false),'dock',[0,2.04,4.5])
    put(trolley(),'trolley',[10.5,2.07,1],solid)
    put(mill(),'mill',[30,7,-16],solid)
    put(windVanes(),'vanes',[30,15,-12.22],{resident:true})
    const roofs=['#cf6432',patina,'#dd8a3f','#b7472d']
    const homes=[
      [-22,-16,0],[-31,-9,47],[-28,3,112],[-21,12,151],[-11,23,197],
      [1,29,175],[12,23,184],[24,9,206],[34,4,252],[41,-9,245],
      [-39,4,79],[37,14,261],[-31,15,128],[21,25,203],[27,-25,6]
    ]
    const houses=roofs.map(c=>cottage(c,false).model())
    for(const [i,[x,z,angle]] of homes.entries()){
      const id=i?'cottage_'+i:'loom'
      add(makeNode('gltf',id,{name:i?'Salt house '+i:'Loom',model:i?houses[i%4]:cottage(roofs[0],true).model(),
        position:[x,terrace(x,z),z],rotation:[0,angle,0],...solid}))
    }
    const trees=[[9,-5],[-11,-5],[-18,8],[14,12],[-18,-14],[-29,-20],[-33,-14],[24,-15],[34,-24],[21,-11],
      [-24,-2],[15,-1],[16,9],[29,5],[32,10],[24,19],[-7,21],[5,20],[-20,23],[-23,23],[-36,-5],[-35,10]]
    const rnd=noise(54)
    for(let i=0;i<35;i++){
      const x=rnd()*92-46,z=rnd()*74-37
      if((x/49)**2+(z/39)**2<1&&z>25)trees.push([x,z])
    }
    put(quay([...trees,...homes,[30,-16]]),'island',[0,0,0],{resident:true})
    const saplings=[tree(false).model(),tree(true).model()]
    for(const [i,[x,z]] of trees.entries()){
      const s=.7+rnd()*.54
      add(makeNode('gltf','tree_'+i,{name:'Wind pear '+i,model:saplings[Number(i%4===2)],position:[x,terrace(x,z),z],
        rotation:[0,i*47,0],scale:[s,s,s],...solid}))
    }
    for(const sign of [-1,1]) {
      const rack=new Paint()
      for(let i=0;i<7;i++){
        const x=sign*(6+i),z=-5.8
        rack.rod([x,-.18,z],[x,1.12,z],.13,timber,6)
        if(i) line(rack,[x-sign,.97,z],[x,.97,z],.26,.057,ivory)
      }
      put(rack,'guard_'+sign,[0,2.05,0])
      const post=new Paint().rod([0,-.15,0],[0,6.2,0],.116,timber).orb([0,6.2,0],[.18,.23,.18],brass)
      put(post,'mast_'+sign,[sign*8,2.05,-5.7])
      const flag=new Paint().quad([0,0,0],[.9,0,0],[.9,-.93,0],[0,-.93,0],patina)
      flag.tri([.9,0,0],[2.37,-.18,.23],[.9,-.59,0],'#da582b').tri([.9,-.39,0],[1.75,-.96,.14],[.9,-.93,0],ivory)
      put(flag,'flag_'+sign,[sign*8,8,-5.7],{resident:true})
    }
    const freight=new Paint()
    for(let j=0;j<5;j++){
      const x=1.1*(j%3),y=j>=3?1.42:.48
      freight.box([x,y,0],[1,.95,1],'#b26c3d')
      for(const s of [-1,1]){
        freight.box([x+s*.37,y,0],[.088,1,1.035],timber)
        freight.box([x,y+.39*s,0],[1.04,.094,1.019],brass)
      }
    }
    put(freight,'cargo',[-11,2.05,3])
    put(boards(5,8,true),'supply_pier',[-5.5,2,-9.6])
  }
  const lamps=bell ? [[-3,12],[3,12],[-2,-4],[2,-4],[-3,-15],[3,-15],[3,-28],[-3,-28]] :
    [[-6,-5],[6,-5],[9,11],[-10,11],[-20,-5],[27,-10],[14,4],[-12,3]]
  for(const [i,[x,z]] of lamps.entries()){
    const y=bell?(z===-28?8:3):terrace(x,z)+.04
    put(lantern(),i?'lantern_'+i:'lantern',[x,y,z])
    lamp('lamplight_'+i,[x,y+2.71,z],'#ffb84d',.55,!bell)
  }
  const dir=bell?1:-1
  const far:Vec3=bell?[6,7,251]:[18,7,-365]
  put(farIsle(!bell),'destination',far,{resident:true})
  put(airship(true),'supply',bell?[19,8,2]:[-5.5,2.6,-10.5],{hidden:true,resident:true})
  const beam=new Paint().rod([0,0,0],[0,0,390],.36,'#fff4ad50',12,7)
  beam.rod([0,0,0],[0,0,390],.22,'#ffffd6b0',10,.38)
  put(beam,'beam',bell?[0,9.8,-26]:[18,46,-365],{hidden:true,resident:true})
  const atolls=[0,1,2].map(i=>farIsle(false,i).model())
  for(let i=0;i<6;i++){
    const s=[.72,.93,.44,.56,1,.86][i],x=(i%2?1:-1)*[83,92,51,92,108,81][i],z=dir*(53*i-22)
    add(makeNode('gltf','atoll_'+i,{model:atolls[i%3],name:'Far outpost '+i,position:[x,3+17*Math.sin(i*1.77),z],
      rotation:[0,29+i*97,0],scale:[s,s*(i<3?1:.82),s],resident:true}))
  }
  const cascades=bell?[[4,3,13],[7,3,-13]]:[[-8,2,-6],[12,2,-13],[16,5,-20]]
  for(const [i,[x,y,z]] of cascades.entries()) {
    put(waterfall(),'fall_'+i,[x,y-.28,z],{rotation:[0,bell?62:180+Math.sign(x)*32,0],
      particles:{...createParticles('Spray'),color:'#d1ffff',count:430,speed:1.77,size:.26,lifetime:2.88,spread:1.1,shape:'streak',gravity:-7}})
  }
  const bird=new Paint().orb([0,0,0],[.13,.14,.4],ivory,6,3)
  for(const s of [-1,1]) {
    const wing=new Paint().tri([0,0,-.2],[.94*s,.1,.09],[0,0,.23],ivory)
    wing.tri([s*.94,.1,.09],[s*1.22,0,.23],[s*.54,.05,.15],'#4f5260')
    bird.child(wing,[0,0,0],{Flap:{rotation:[[0,0,0,s*-8],[.55,0,0,s*17],[1.1,0,0,s*-8]]}})
  }
  for(let i=0;i<5;i++)put(bird,'gull_'+i,[i*4,12,-18],{resident:true})
  const fish=new Paint().orb([0,0,0],[.095,.15,.43],'#57f1e3',7,4)
  fish.tri([0,0,.34],[0,.17,.66],[0,-.16,.66],brass)
  for(let i=0;i<7;i++)put(fish,'fish_'+i,[i,3,bell?24:-4],{resident:true})
  const ray=new Paint().orb([0,0,0],[1.2,.57,2.9],patina).rod([0,0,2],[0,-.4,7],.23,brass,5,0)
  for(const s of [-1,1]){
    const fin=new Paint().tri([0,.16,-2.7],[s*5.4,.32,.6],[0,.01,2.4],patina)
    fin.tri([0,.16,-2.7],[s*5.4,.32,.6],[s*4.8,.37,-.31],ivory)
    ray.child(fin,[s*.44,0,0],{Glide:{rotation:[[0,0,0,22*s],[1.8,0,0,-17*s],[3.6,0,0,22*s]]}})
  }
  put(ray,'sky_ray',[25,5,-9],{resident:true,particles:{...createParticles(),color:'#fff4bf',spread:3,shape:'star'}})
  // Soft painted contact discs remain legible outside the sun shadow map.
  for(const id of bell?['player','sinder','airship']:['player','sinder','airship','mara','tavi','oren']){
    const r=id==='sinder'?.32:id==='airship'?1.85:.47
    const shadow=new Paint().rod([0,0,0],[0,.006,0],r,'#3d283952',12)
    put(shadow,'shade_'+id,[0,0,0],{scale:[1,1,id==='airship'?2:1],resident:true})
  }
}
