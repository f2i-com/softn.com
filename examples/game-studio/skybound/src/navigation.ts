import {height,obstacles} from './ground.ts'
import type {Game} from '@softn/game'
import {clamp} from './flight.ts'
type Place={x:number,z:number}
type Wall=Place&{r:number,id:string,prop?:boolean,box?:{c:number,s:number,w:number,d:number}}
export const distance=(a:Place,b:Place)=>Math.hypot(a.x-b.x,a.z-b.z)
export function navigator(game:Game,bell:boolean){
 const walls:Wall[]=obstacles(game)
 for(const o of walls)if(o.id==='loom'||o.id.startsWith('cottage_')){
   const n=game.objects.get(o.id)!
   o.box={c:Math.cos(n.rotation.y),s:Math.sin(n.rotation.y),w:n.scale.x*3.14,d:n.scale.z*3.12}
 }
 const ship=game.objects.get('airship')!.position
 for(let i=-2;i<=2;i+=2)walls.push({id:'airship',x:ship.x,z:ship.z+i,r:1.48})
 // The authored origin is the service point. Do not let a target mask
 // its own prompt or obstruct Sinder when he is queuing up to inspect it.
 for(const [id,obj] of game.objects){
   const r=/^(mara|oren|tavi)$/.test(id)?.31:
     /^(bell_arch|bell_feather|bell_sun|practice_bell|harbour_bell|beacon_lens)$/.test(id)?.46:
     /^(mast_|lantern|quay_helm)/.test(id)?.19:0
   if(r)walls.push({id,x:obj.position.x,z:obj.position.z,r,prop:true})
   if(id==='cargo')for(let j=0;j<3;j++)walls.push({id,x:obj.position.x+1.1*j,z:obj.position.z,r:.56,prop:true})
 }
 const nearby=(x:number,z:number,d:number)=>walls.filter(o=>Math.abs(o.x-x)<d+o.r&&Math.abs(o.z-z)<d+o.r)
 const floor=(x:number,z:number)=>height(bell,x,z,solved)
 let solved=false,vy=0,arm=5.02,yaw=0,pitch=.155
 const covered=new Set<string>()
 function intersects(o:Wall,x:number,z:number,r:number){
   const u=x-o.x,v=z-o.z
   if(o.box){
     const b=o.box
     const dx=Math.max(0,Math.abs(u*b.c-v*b.s)-b.w)
     const dz=Math.max(0,Math.abs(u*b.s+v*b.c)-b.d)
     return dx*dx+dz*dz<r*r
   }
   return u*u+v*v<(o.r+r)**2
 }
 const free=(x:number,z:number,r=.3,subset=walls,ignore=false)=>{
   if(floor(x,z)<=0)return false
   for(const o of subset) {
     if(ignore&&o.prop)continue
     if(intersects(o,x,z,r))return false
   }
   return true
 }
 const p=game.player!.position,cat=game.objects.get('sinder')!,c=cat.position
 let stuck=0,idle=0,previous='',route:Place[]=[],recover=false,blocked=0,unseen=0
 let lastX=0,lastZ=0,local:Wall[]=[]
 function refresh() {
   if(!local.length||Math.abs(p.x-lastX)>2||Math.abs(p.z-lastZ)>2) {
     local=nearby(p.x,p.z,9)
     lastX=p.x;lastZ=p.z
   }
 }
 // A creator may have moved a building or a prop over a saved checkpoint.
 // Locate the nearest clear patch before walking, including beside eaves.
 function recoverPlayer(){
   for(let i=1;i<=24;i++)for(let j=0;j<12;j++){
     const a=j*Math.PI/6
     const x=p.x+Math.sin(a)*i*.25,z=p.z-Math.cos(a)*i*.25
     if(free(x,z)){p.set(x,floor(x,z),z);vy=0;refresh();return}
   }
   const spawn=game.playerNode?.position
   if(spawn&&free(spawn[0],spawn[2]))p.set(...spawn)
   else p.set(0,bell?3:2,bell?15.6:14)
   vy=0;refresh()
 }
 function sight(a:Place,b:Place,r=.05){
   const n=Math.ceil(distance(a,b)*3)
   for(let i=1;i<n;i++)if(!free(a.x+(b.x-a.x)*i/n,a.z+(b.z-a.z)*i/n,r,walls,r===.05))return false
   return true
 }
 // Bounded A* over metre cells, only when the destination changes or is obstructed.
 function path(a:Place,b:Place){
   if(sight(a,b,.2))return [b]
   type Cell={x:number,z:number,cost:number,f:number,parent?:Cell}
   const open:Cell[]=[{x:Math.round(a.x),z:Math.round(a.z),cost:0,f:0}],seen=new Set<number>()
   for(let count=0;open.length&&count<1200;count++){
     let at=0
     for(let i=1;i<open.length;i++)if(open[i].f<open[at].f)at=i
     const u=open.splice(at,1)[0]
     if(distance(u,b)<1.4){
       const list=[b]
       for(let n:Cell|undefined=u;n?.parent;n=n.parent)list.unshift(n)
       return list
     }
     for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++){
       const x=u.x+i,z=u.z+j,key=x*128+z
       if(seen.has(key)||!free(x,z,.23))continue
       seen.add(key)
       const cost=u.cost+Math.hypot(i,j)
       open.push({x,z,cost,f:cost+Math.hypot(b.x-x,b.z-z),parent:u})
     }
   }
   return []
 }
 function relocate(){
   for(const d of [5.5,1.3,-1.3,.5,0]){
     const x=p.x+Math.sin(yaw)*d,z=p.z+Math.cos(yaw)*d
     if(free(x,z,.2)){c.set(x,floor(x,z),z);break}
   }
   stuck=blocked=unseen=0;route=[];previous='';recover=true
 }
 function cameraBlocked(x:number,y:number,z:number){
   if(floor(x,z)>y-.32)return true
   if(bell) {
     // Block the carved arcade except at the bridge, stair and overlook.
     const r=x*x+(z+10)**2
     if(y<10.5&&r>=54&&r<=80&&Math.abs(x)>2.35&&!(x>0&&Math.abs(z+7)<1.7))return true
     if(y<8.4&&x*x+(z+26)**2<27)return true
   }
   for(const o of local){
     if(covered.has(o.id))continue
     const margin=o.id.startsWith('tree_')?o.r*2:o.box?.6:.2
     if(intersects(o,x,z,margin)) {
       if(o.prop&&y>floor(o.x,o.z)+2.18&&!o.id.startsWith('lantern'))continue
       return true
     }
   }
   return false
 }
 function uncover(){
   for(const id of covered)game.objects.get(id)!.visible=true
   covered.clear()
 }
 return {
  floor,free,sight,
  bearing(target:Place){
    const bearing=Math.atan2(target.x-p.x,p.z-target.z)+yaw
    return '↑↗→↘↓↙←↖'[(Math.round(bearing*4/Math.PI)%8+8)%8]
  },
  reset(){
    uncover()
    vy=yaw=stuck=blocked=idle=unseen=0
    arm=5.02;pitch=.155;route=[];previous='';recover=false
  },
  unlock(open:boolean){solved=open},
  closest(ids:string[]){
    let cost=Infinity,best=ids[0]
    for(const id of ids){
      let a:Place=p,t=0
      const steps=path(a,game.objects.get(id)!.position)
      for(const b of steps){t+=distance(a,b);a=b}
      if(steps.length&&t<cost){best=id;cost=t}
    }
    return best
  },
  move(dt:number,x:number,z:number,running:boolean,jump:boolean,dx:number,dy:number,north:boolean){
    yaw=north?0:yaw+dx;pitch=north?.155:clamp(pitch+dy,-.145,1.08)
    const cos=Math.cos(yaw),sin=Math.sin(yaw)
    const m=Math.hypot(x,z),amount=(running?7:4.5)*dt/Math.max(1,m)
    const vx=(x*cos+z*sin)*amount,vz=(z*cos-x*sin)*amount
    const ox=p.x,oz=p.z
    refresh()
    if(!free(p.x,p.z,.3,local))recoverPlayer()
    if(m>.01){
      game.player!.rotation.y=Math.atan2(vx,vz)
      const n=Math.ceil(dt*55)
      for(let i=0;i<n;i++){
       const beforeX=p.x,beforeZ=p.z
       if(free(p.x+vx/n,p.z,.3,local))p.x+=vx/n
       if(free(p.x,p.z+vz/n,.3,local))p.z+=vz/n
       if(p.x!==beforeX||p.z!==beforeZ)continue
       // Preserve tangential motion when brushing past a round prop.
       for(const o of local){
         if(!o.prop||!intersects(o,p.x+vx/n,p.z+vz/n,.3))continue
         const tx=p.z-o.z,tz=o.x-p.x
         const slide=(vx*tx+vz*tz)/(n*Math.max(.001,tx*tx+tz*tz))
         const x=p.x+tx*slide,z=p.z+tz*slide
         if(free(x,z,.3,local)){p.x=x;p.z=z}
         break
       }
      }
    }
    const y=floor(p.x,p.z)
    if(jump&&p.y<=y+.04)vy=5.4
    vy-=14*dt
    p.y=Math.max(y,p.y+vy*dt)
    if(p.y===y)vy=0
    if(p.y<0){p.set(0,bell?3:2,bell?18:14);vy=0}
    uncover()
    // When the courier backs directly under the eaves there is no room
    // even for a short arm. Cull only the roof/tree in the near field.
    for(const o of local) {
      if(!o.box&&!o.id.startsWith('tree_'))continue
      if(!intersects(o,p.x+sin*.82,p.z+cos*.82,o.box?1.05:1.7))continue
      const n=game.objects.get(o.id)!
      if(n.visible){n.visible=false;covered.add(o.id)}
    }
    let aim=5.02
    const horizontal=Math.cos(pitch),vertical=Math.sin(pitch)
    for(let d=.2;d<5.27;d+=.17){
      if(cameraBlocked(p.x+sin*d*horizontal,p.y+1.3+d*vertical,p.z+cos*d*horizontal)){
        aim=Math.max(.18,d-.26);break
      }
    }
    arm=Math.min(aim,arm+dt*5)
    // Raise a compressed arm. Otherwise a wall pushes the lens through
    // the courier's head. Easing the return avoids a pop on the far side.
    const lift=Math.max(0,2.85-arm)*1.32
    // As the quay opens up, a small shoulder offset keeps the stern clear
    // of the courier. Ease it away before approaching the working dock.
    const framing=bell?0:clamp((arm-4)*1.1,0,1)*clamp((p.z-7)/6,0,1)*clamp(1-Math.abs(p.x)/5,0,1)*clamp(2*cos-1,0,1)
    const eyeX=p.x+arm*sin*horizontal,eyeZ=p.z+arm*cos*horizontal
    const eyeY=p.y+1.4+arm*vertical+lift
    const offset=framing&&!cameraBlocked(eyeX+1.86*framing,eyeY,eyeZ)?framing:0
    game.camera.position.set(eyeX+1.86*offset,eyeY-.25*offset,eyeZ)
    game.camera.lookAt(p.x+.8*offset,p.y+1.1+Math.max(0,arm-3)*.218+.093*offset,p.z)
    return (p.x===ox&&p.z===oz)?0:Math.min(1,m)*(running?1:.65)
  },
  guide(id:string,dt:number){
    const target=id?game.objects.get(id)!.position:p
    const separation=distance(c,p)
    const sin=Math.sin(yaw),cos=Math.cos(yaw)
    const behind=(c.x-p.x)*sin+(c.z-p.z)*cos
    const side=(c.x-p.x)*cos-(c.z-p.z)*sin
    const hidden=behind>.86||Math.abs(side)>3.1
    unseen=hidden&&!id?unseen+dt:0
    if(stuck>3||separation>12||!free(c.x,c.z,.13)&&stuck>1)relocate()
    const d=distance(c,target)
    const settle=!id&&(unseen>.38||separation<.71)
    const waitingAhead=id&&separation>6&&d<distance(p,target)
    if(!settle&&(waitingAhead||d<(id?1.06:1.8))){
      idle+=dt;stuck=0
      c.y=floor(c.x,c.z)
      if(id)cat.rotation.y=Math.atan2(target.x-c.x,target.z-c.z)
      return id?'sniff':idle>3?'sit':'idle'
    }
    idle=0
    // Follow a shoulder, not the exact centre of the player. Reusing a
    // stale waypoint while turning can otherwise send the cat in circles.
    let goal:Place=target
    if(!id){
      for(const offset of side<0?[-1.12,1.12]:[1.12,-1.12]) {
        const x=p.x+cos*offset-sin*.48,z=p.z-sin*offset-cos*.48
        if(free(x,z,.2)){goal={x,z};break}
      }
    }
    const changed=route.length&&distance(route[route.length-1],goal)>1
    if(id!==previous||(!route.length||changed||stuck>1)&&blocked<=0){
      route=path(c,goal);previous=id;blocked=.32
    }
    blocked-=dt
    const next=route[0]||goal,len=distance(c,next)
    const t=Math.min(1,(recover?9:6.6)*dt/Math.max(.01,len))
    const x=c.x+(next.x-c.x)*t,z=c.z+(next.z-c.z)*t
    cat.rotation.y=Math.atan2(next.x-c.x,next.z-c.z)
    if(len>.015&&free(x,z,.18)){
      c.set(x,floor(x,z)+Math.abs(Math.sin(game.time*13))*.07,z)
      stuck=0
      if(len<.55)route.shift()
    }else{
      stuck+=dt
      if(len<.55)route.shift()
      return 'idle'
    }
    recover=false
    return id?'guide':'follow'
  }
 }
}
