import type {GamepadButtonName} from '@softn/game'

/** The buttons for this game's own keys. The SDK names those for walking, jumping and using. */
export const buttonNames:Record<string,string>={q:'Y / Triangle',c:'View / Share',shift:'RB / R1',f:'R3',p:'Start'}

const walking:Partial<Record<GamepadButtonName,string>>={
  south:' ',west:'e',east:'e',north:'q',select:'c',start:'p','right-stick':'f'
}
// Rise and dive are held, so A and the shoulders stay with the SDK. B would throw the ship back to
// its last hoop, too easily pressed after a menu that it closes.
const flying:Partial<Record<GamepadButtonName,string>>={west:'e',start:'p',east:'',north:'',select:'','right-stick':''}
/** The key that a button stands for outside the menus. Undefined leaves the button to the SDK. */
export const commandOf=(button:GamepadButtonName,flight:boolean)=>(flight?flying:walking)[button]

/** What B does in each menu. The title and a lost island want an answer. */
export const backOf:Record<string,string>={
  pause:'p',settings:'p',confirm:'p',chart:'c',dialogue:'e',credits:'e',end:'e'
}

export const ways:Partial<Record<GamepadButtonName,[number,number]>>={up:[0,-1],down:[0,1],left:[-1,0],right:[1,0]}
export const wayKeys:[string,number,number][]=[['arrowup',0,-1],['arrowdown',0,1],['arrowleft',-1,0],['arrowright',1,0]]

type Box={x:number,y:number,width:number,height:number}
/** The choice that lies that way from this one. Where none does, or nothing is measured yet, the
 * next one in their order, round and round. */
export function toward(boxes:Box[],from:number,dx:number,dy:number){
  const a=boxes[from]
  let best=-1,least=Infinity
  if(a?.width)boxes.forEach((b,i)=>{
    const x=b.x+b.width/2-a.x-a.width/2,y=b.y+b.height/2-a.y-a.height/2
    const ahead=x*dx+y*dy,aside=Math.abs(x*dy+y*dx)
    // What lies straight ahead, by however little, comes before anything beside it.
    const straight=dy?2*aside<a.width+b.width:2*aside<a.height+b.height
    const cost=ahead+(straight?.2*aside:1e4+3*aside)
    if(b.width&&ahead>4&&cost<least){least=cost;best=i}
  })
  return best<0?(from+dx+dy+boxes.length)%boxes.length:best
}
