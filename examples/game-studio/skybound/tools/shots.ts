import {createShader,makeNode,type GameProject} from '@softn/game'
import {Paint} from './paint.ts'

export function props(scene:GameProject,bell:boolean){
  if(bell)return
  const [x,y,z]=scene.nodes.find(n=>n.id==='harbour_bell')!.position
  const box=new Paint().box([0,.237,0],[1.09,.395,.846],'#6c3631')
    .box([0,.466,0],[1.185,.094,.932],'#df7f39')
    .box([0,.347,.458],[.16,.186,.059],'#ffbe4a')
    .box([0,.339,.494],[.055,.093,.026],'#274355')
  for(const s of [-1,1]){
    box.box([s*.381,.269,0],[.091,.499,.908],'#f7ad49')
      .box([s*.381,.244,.459],[.064,.311,.039],'#a25724')
      .box([s*.475,.517,0],[.071,.014,.913],'#874539')
      .box([s*.475,.525,0],[.018,.005,.91],'#ffe6a7')
    for(let j=-2;j<=2;j++){
      box.orb([s*.475,.529,j*.179],[.016,.009,.016],'#f4b35d',6,3)
    }
    box.rod([s*.477,.326,-.05],[s*.58,.326,-.05],.079,'#bc6724')
      .rod([s*.582,.326,-.05],[s*.605,.326,-.05],.06,'#154052')
  }
  // A folded blanket over the lid for Sinder's nap. The burgundy piping
  // and gold running stitch catch the low evening light in the close-up.
  box.box([0,.518,.027],[.802,.021,.863],'#a43138')
    .box([0,.526,.027],[.754,.014,.816],'#c94636')
  for(const s of [-1,1]){
    box.box([0,.534,.027+s*.356],[.744,.005,.021],'#efad5d')
    for(let j=-6;j<=6;j++){
      box.box([j*.056,.535,.027+s*.381],[.032,.004,.007],'#ffd696')
      box.rod([j*.056,.517,.452],[j*.056+.008,.472,.493],.01,j%2?'#ffd696':'#f07d42',5)
    }
  }
  scene.nodes.push(box.node('lens_case',[x-1.58,y,z+.446],{name:'Lens case',resident:true}))
  const [a,b,c]=scene.nodes.find(n=>n.id==='destination')!.position
  scene.nodes.push(makeNode('sphere','dim_beacon',{name:'Distant beacon',position:[a,b+39,c+3],scale:[8,7,8],
    shader:{...createShader('Custom'),expression:'base * 12.0'},color:'#fff5a3',hidden:true,resident:true}))
}
