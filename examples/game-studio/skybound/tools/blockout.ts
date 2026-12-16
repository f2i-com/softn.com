import { makeNode, type GameProject, type Vec3 } from '@softn/game'
import { height } from '../src/ground.ts'

export function buildWorld(scene:GameProject,bell:boolean) {
  scene.background=bell?'#8faec9':'#bddeee'
  scene.sun=2.1
  scene.fill=1.05
  scene.sharePrimitives=true
  scene.autoLOD=true
  scene.animationLOD=true
  scene.occlusionCulling=true
  const vertices: Vec3[]=[], faces:number[][]=[]
  for(let z=-42;z<42;z+=2)for(let x=-52;x<52;x+=2){
    const y=height(bell,x+1,z+1,false)
    if(y<0) continue
    faces.push([[x,z],[x,z+2],[x+2,z+2],[x+2,z]].map(([a,b])=>{
      const v=height(bell,a,b,false)
      return vertices.push([a,v<0 ? y : v,b])-1
    }))
  }
  scene.nodes.push(makeNode('mesh','island',{mesh:{vertices,faces},color:bell?'#869eb1':'#8bc879',fixedDetail:true}))
  if(bell){
    scene.nodes.push(makeNode('cylinder','plinth',{position:[0,3.5,-10],scale:[2,1,2],role:'solid'}))
    scene.nodes.push(makeNode('cylinder','summit',{position:[0,7,-26],scale:[10,2,10]}))
    for(let i=0;i<3;i++)scene.nodes.push(makeNode('box','stair'+i,{
      position:[0,3+5*(i+.5)/3-.2,-16-5*(i+.5)/3],scale:[5,.35,2.36],rotation:[45,0,0],hidden:true
    }))
  } else {
    scene.nodes.push(makeNode('cylinder','mill',{position:[30,13,-16],scale:[6,12,6],role:'solid'}))
  }
}
