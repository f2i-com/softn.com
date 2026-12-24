/**
 * A held mouse without the jumps that no hand makes. Browsers invent one when the page over the view is
 * laid out again, and over a remote desktop, which knows places and no movement, every return of the
 * pointer to the window is one: hundreds of pixels at once, out of a mouse at rest. A real flick grows
 * over several events. So a jump waits for the next event, and counts when that goes on the same way.
 */
export function steadyMouse(){
 let before=0,at=-1e9,wx=0,wy=0,waits=false,drawn=0,gap=0
 return {
  /** With every picture. After a long one more movement has gathered in a single event. */
  drawn(now:number){if(now-drawn>4){gap=drawn?now-drawn:0;drawn=now}},
  /** What to turn by for this movement, at this time in milliseconds. */
  move(dx:number,dy:number,now:number):[number,number]{
   const size=Math.hypot(dx,dy),soon=now-at<150,late=Math.max(gap,drawn?now-drawn:0)
   if(!(size>0))return [0,0]
   const most=(140+(soon?3*before:0))*Math.max(1,Math.min(6,late/40)),held=Math.hypot(wx,wy)
   at=now
   if(waits&&soon&&dx*wx+dy*wy>.7*size*held&&size>held/(held>500?4:8)){waits=false;before=size;return [wx+dx,wy+dy]}
   waits=size>most
   if(waits){wx=dx;wy=dy;before=0;return [0,0]}
   before=size
   return [dx,dy]
  }
 }
}
