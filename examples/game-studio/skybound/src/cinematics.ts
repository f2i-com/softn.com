import type {Game} from '@softn/game'

function ease(t:number){
  const k=Math.min(1,Math.max(0,t))
  return k*k*(3-2*k)
}

// Shoot from whichever side leaves the courier out of the foreground.
// Offset the eye and focal point together to leave room for dialogue.
export function portrait(g:Game,id:string){
  const npc=g.objects.get(id)!
  const {x,y,z}=npc.position
  const sign=g.player!.position.x>x?-1:1
  const angle=.76*sign,s=Math.sin(angle),c=Math.cos(angle)
  npc.rotation.y=angle
  g.camera.position.set(x+1.31*s-.57*c,y+1.36,z+1.31*c+.57*s)
  g.camera.lookAt(x-.57*c,y+1.195,z+.57*s)
}

export function direct(g:Game,shot:string,t:number):string{
  const get=(id:string)=>g.objects.get(id)!
  const cat=get('sinder'),cam=g.camera
  if(shot==='intro'){
    const washer=get('washer'),tower=get('dim_beacon')
    const anchor=g.project.nodes.find(n=>n.id==='washer')!.position
    const [x,y,z]=anchor
    const a=ease(t/1.42),b=ease((t-1.42)/.24),tip=b*Math.PI/2
    // Rotate around the hub while rolling, then let the rim settle flat
    // against the planks as the paw lands.
    const roll=(1-a)*1.41/.111,hub=x-1.41*(1-a)
    washer.rotation.set(tip,0,roll)
    washer.position.set(hub+.111*Math.sin(roll),y+.067+.111*Math.cos(tip)*(1-Math.cos(roll)),z+.103-.111*Math.sin(tip))
    cat.position.set(x-.084,y+.061,z-.195)
    cat.rotation.y=-Math.PI*ease((t-1.89)/.86)
    if(t<2.81){
      const pan=ease((t-.96)/1.38)
      cam.position.set(hub+.17+.321*pan,y+.283+.336*pan,z+.683+.409*pan)
      cam.lookAt(hub,y+.179+.24*pan,z+.103-.155*pan)
    }else{
      const ship=get('airship').position
      const k=ease((t-3.94)/2.06)
      const h=ease((t-2.81)/3.19)
      cam.position.set(ship.x+4.25+h*3.26,ship.y+4.96+h*1.61,ship.z+5.78+8.33*h)
      cam.lookAt(ship.x+4.58-3*k,ship.y+6.45-3*k,ship.z-4+5*k)
    }
    if(tower)tower.visible=t<3.24||t>3.43&&t<3.88
    return t<1.76?'listen':'idle'
  }
  if(shot==='repair'){
    const {x,y,z}=get('airship').position
    const u=ease(t/2)
    cam.position.set(x+4+u*4,y+2.08+u*3,z+7+5*u)
    cam.lookAt(x,y+1.53+2.59*u,z+1)
    const mara=get('mara')
    mara.position.x=g.project.nodes.find(n=>n.id==='mara')!.position[0]+ease(t/.89)*.82
    mara.rotation.y=-2.2
    return 'listen'
  }
  if(shot==='light'){
    const {x,y,z}=get('beacon_lens').position
    if(t<2.18){
      cam.position.set(x-2.34+.31*t,y+2.54+.17*t,z+2.44)
      cam.lookAt(x,y+1.84,z)
    }else{
      const u=ease((t-2.18)/3.82)
      cam.position.set(x-16-u*12,y+8+u*7,z+15-29*u)
      cam.lookAt(x+4,y+2,z+3+u*9)
    }
    return 'listen'
  }
  const crate=get('lens_case')||get('harbour_bell')
  const {x,y,z}=crate.position
  cat.position.set(x,y+.528,z)
  cat.rotation.y=-.9
  if(t<2.1){
    const u=ease(t/2.1)
    cam.position.set(x-4+u*1.5,y+6-u*3,z+8-u*2)
    cam.lookAt(x+2,y+2.7-u*2,z-1)
  }else{
    const u=ease((t-2.1)/3.9)
    cam.position.set(x-1.23+.82*u,y+1.52-.3*u,z+1.29)
    cam.lookAt(x-.53,y+.817,z)
  }
  return t<1.94?'sit':'curl'
}

export function finishShot(g:Game,shot:string){
  const cat=g.objects.get('sinder')!
  if(shot==='intro'){
    const light=g.objects.get('dim_beacon')
    if(light)light.visible=false
    const p=g.player!.position
    cat.position.set(p.x+1,p.y,p.z)
    cat.rotation.y=0
  }
  if(shot==='repair'){
    const mara=g.objects.get('mara')!
    mara.position.x=g.project.nodes.find(n=>n.id==='mara')!.position[0]+.82
    mara.rotation.y=-1.28
  }
  if(shot==='end')direct(g,'end',6)
}
