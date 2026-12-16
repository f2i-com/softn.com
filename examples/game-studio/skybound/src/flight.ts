export type Point={x:number,y:number,z:number}
export const clamp=(x:number,lo:number,hi:number)=>Math.max(lo,Math.min(x,hi))
export function crossed(a:Point,b:Point,g:Point,dir:number){
 if((a.z-g.z)*dir>=0||(b.z-g.z)*dir<0)return false
 const t=(g.z-a.z)/(b.z-a.z)
 return Math.hypot(a.x+(b.x-a.x)*t-g.x,a.y+(b.y-a.y)*t-g.y)<=12
}
export function launch(origin:Point,gates:Point[],dir:number){
 return {origin:{x:origin.x,y:origin.y,z:origin.z},x:origin.x,y:origin.y,z:origin.z,
  gates,dir,next:0,elapsed:0,speed:0,heading:0,bank:0,missed:0,released:false}
}
export type Flight=ReturnType<typeof launch>
export function reset(f:Flight){
 const p=f.gates[f.next-1]||f.origin
 f.x=p.x;f.y=p.y;f.z=p.z;f.speed=f.heading=f.bank=f.missed=0
}
export function fly(f:Flight,dt:number,turn:number,throttle:number,lift:number,assist:boolean){
 if(!f.released){f.released=!(turn||throttle||lift);return}
 for(let left=Math.min(dt,.1);left>0&&f.next<f.gates.length;left-=1/60){
   const h=Math.min(left,1/60),g=f.gates[f.next],start=f.gates[f.next-1]||f.origin
   const d=f.dir*(g.z-f.z),span=f.dir*(g.z-start.z)
   const line=g.x+(start.x-g.x)*clamp(d/span,0,1),offset=f.x-line
   const seek=Math.atan2((g.x-f.x)*-f.dir,Math.max(10,d))
   const auto=assist?clamp((seek-f.heading)*2,-.76,.76):0
   const steer=turn||auto
   const before={x:f.x,y:f.y,z:f.z}
   f.elapsed+=h
   f.heading=clamp(f.heading+h*(steer*.96+clamp(offset*f.dir/28,-1,1)*Math.max(0,Math.abs(offset)-20)*.13),-1.12,1.12)
   f.bank+=(steer*.26-f.bank)*h*5
   f.speed=clamp(f.speed+h*(throttle?throttle*6:clamp(12-f.speed,-3,3)),0,20)
   f.x+=Math.sin(f.heading)*f.speed*h*-f.dir
   f.z+=Math.cos(f.heading)*f.speed*h*f.dir
   f.y=clamp(f.y+5*h*(lift||(assist?clamp((g.y-f.y)*.19,-1,1):0)),f.origin.y,50)
   if(crossed(before,f,g,f.dir)){f.next++;f.missed=0}
   else if(d<=0||Math.abs(offset)>28)f.missed+=h
   else f.missed=0
   if(f.missed>10)reset(f)
 }
}
