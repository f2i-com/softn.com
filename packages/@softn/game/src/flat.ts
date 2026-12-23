import type { Object3D } from 'three';
import * as THREE from 'three';
import { objectBounds } from './bounds';
import type { Game } from './game';
import type { GameNode, GameProject } from './project';
import { tileTouches, type TileMap, type TileTouch } from './sprites';

/** A 2D game. The world lies in the XY plane, Z orders what is in front, and the
 * camera looks along -Z. Sprites, tile maps, shapes and models all take part. */
export interface FlatSettings {
  /** Platform games look from the side. Everything else looks from the top. */
  view:'side'|'top';
  /** Units per second squared, from the side. 38 by default. */
  gravity?:number;
  /** Height of a full jump in units. 3.3 by default. */
  jump?:number;
  /** Jumps before touching the ground again, 1 to 3. */
  jumps?:number;
  /** Slide down walls and jump off them. */
  wallJump?:boolean;
  /** Kept in the number called lives. Without it the player only begins again. */
  lives?:number;
  /** Begin again at the last checkpoint, or be thrown back and carry on. */
  hurt?:'respawn'|'knock';
  /** Falling below this height hurts. Under the lowest tile map by default. */
  fallBelow?:number;
  /** Brightness without lamps, 0 to 1. Omit to show pictures as they are. */
  light?:number;
  /** False keeps the camera where it is and the player inside its view. */
  follow?:boolean;
  /** Move the view by itself, in units per second, and the player with it. */
  scroll?:[number,number];
  /** Keep the player and the view inside the tile maps. On by default. */
  edges?:boolean;
  /** Turn the player's picture towards the way it goes: mirrored, or rotated as for a car or a ship. */
  facing?:'flip'|'turn'|'none';
  /** The player shoots with F, the use button or a mouse press. */
  shot?:FlatShot;
}
export interface FlatShot {
  sheet?:string;
  frame?:number;
  color?:string;
  /** Width in units. */
  size:number;
  speed:number;
  /** Seconds between two shots. */
  every:number;
  /** Seconds before it goes out. 1.6 by default. */
  life?:number;
  aim?:'facing'|'up'|'right'|'nearest';
}
export const flatTouches=[...tileTouches,'checkpoint'] as const;
export interface FlatMove {
  /** Walk turns at walls and edges. Fly goes there and back by \`by\`. Chase follows the player. */
  kind:'walk'|'fly'|'chase';
  speed:number;
  by?:[number,number];
  /** How near the player must be before it gives chase. 7 by default. */
  range?:number;
}
/** What an object does in a 2D game. The role Solid is the same as touching as solid. */
export interface FlatNode {
  touch?:typeof flatTouches[number];
  move?:FlatMove;
  /** Jumping on it defeats it. */
  stomp?:boolean;
  /** Shots it takes. One by default for whatever hurts. */
  health?:number;
  /** Width and height of what can be touched, in units. */
  size?:[number,number];
  /** 0 moves with the world, 1 stays with the camera. For backgrounds. */
  parallax?:number;
  /** A goal opens this level instead of winning. */
  level?:string;
}

const between=(v:unknown,lo:number,hi:number)=>v===undefined || typeof v==='number' && v>=lo && v<=hi;
const flag=(v:unknown)=>v===undefined || typeof v==='boolean';
const pair=(v:unknown,limit:number)=>v===undefined || Array.isArray(v) && v.length===2 && v.every(n=>typeof n==='number' && Math.abs(n)<=limit);
const only=(v:unknown,...names:string[])=>!!v && typeof v==='object' && !Array.isArray(v) && Object.keys(v).every(k=>names.includes(k));

export function validateFlat(project:Pick<GameProject,'flat'|'nodes'|'sprites'>) {
  const {flat:f,nodes}=project;
  if(f!==undefined) {
    if(!only(f,'view','gravity','jump','jumps','wallJump','lives','hurt','fallBelow','light','follow','scroll','edges','facing','shot') ||
       (f.view!=='side' && f.view!=='top'))throw new Error('A 2D game looks from the side or from the top. Check its settings.');
    if(!between(f.gravity,0,300) || !between(f.jump,0,50) || !between(f.lives,1,99) || !between(f.fallBelow,-10000,10000) ||
       !between(f.light,0,1) || (f.jumps!==undefined && ![1,2,3].includes(f.jumps)) || !flag(f.wallJump) || !flag(f.follow) || !flag(f.edges) ||
       !pair(f.scroll,60) || (f.lives!==undefined && !Number.isInteger(f.lives)) || ![undefined,'respawn','knock'].includes(f.hurt) ||
       ![undefined,'flip','turn','none'].includes(f.facing))
      throw new Error('Check the gravity, jump, lives, light and camera of the 2D game.');
    const s=f.shot;
    if(s!==undefined && (!only(s,'sheet','frame','color','size','speed','every','life','aim') || !(s.size>0 && s.size<=20) ||
       !(s.speed>0 && s.speed<=100) || !(s.every>=.05 && s.every<=10) || !between(s.life,.1,10) || !between(s.frame,0,65535) ||
       ![undefined,'facing','up','right','nearest'].includes(s.aim) ||
       (s.color!==undefined && !/^#[0-9a-f]{6}$/i.test(s.color)) ||
       (s.sheet!==undefined && !Object.prototype.hasOwnProperty.call(project.sprites ?? {},s.sheet))))
      throw new Error('Check the sheet, size, speed and pace of the shots.');
  }
  for(const node of nodes) {
    const n=node.flat;
    if(f && node.tiles && (node.scale.some(s=>s!==1) || node.rotation.some(r=>r!==0)))
      throw new Error('A tile map stands upright in a 2D game. Change the size of its tiles in place of the scale of '+node.name+'.');
    if(n===undefined)continue;
    if(!only(n,'touch','move','stomp','health','size','parallax','level') || (n.touch!==undefined && !flatTouches.includes(n.touch)) ||
       !flag(n.stomp) || !between(n.health,1,1000) || !between(n.parallax,-1,1) ||
       (n.size!==undefined && !(pair(n.size,1000) && n.size.every(v=>v>0))) ||
       (n.level!==undefined && !/^[a-z][a-z0-9_-]{0,39}$/.test(n.level)))
      throw new Error('Check the 2D settings of '+node.name+'. It may touch as '+flatTouches.join(', ')+'.');
    const m=n.move;
    if(m!==undefined && (!only(m,'kind','speed','by','range') || !['walk','fly','chase'].includes(m.kind) || !(m.speed>=0 && m.speed<=60) ||
       !pair(m.by,1000) || !between(m.range,0,1000) || (m.kind==='fly' && !m.by)))
      throw new Error('Check how '+node.name+' moves: walk, fly there and back with by, or chase.');
  }
}

/** Centre and half size. */
interface Body { x:number; y:number; w:number; h:number }
interface Actor {
  node:GameNode;
  object:Object3D;
  box:Body;
  /** From the object's origin to the middle of its box. */
  lift:number;
  move?:FlatMove;
  way:number;
  vy:number;
  home:[number,number];
  time:number;
  health:number;
  /** How far it went in this step. */
  dx:number;
  dy:number;
}
interface Grid { node:GameNode; object:Object3D; map:TileMap; columns:number }
interface Shot { mesh:THREE.Object3D; x:number; y:number; vx:number; vy:number; left:number }

const skin=1e-4;
const overlap=(a:Body,b:Body)=>Math.abs(a.x-b.x)<a.w+b.w-skin && Math.abs(a.y-b.y)<a.h+b.h-skin;

interface Bounds { left:number; right:number; bottom:number; top:number }
/** The middle of a view that shows the player and nothing outside the tile maps. */
function aim({view,edges}:FlatSettings,x:number,y:number,w:number,h:number,bounds?:Bounds):[number,number] {
  const side=view==='side',up=y+(side ? h*.18 : 0);
  if(!bounds || edges===false)return [x,up];
  const {left,right,bottom,top}=bounds;
  return [right-left<2*w ? (left+right)/2 : Math.min(right-w,Math.max(left+w,x)),
    top-bottom<2*h ? side ? bottom+h : (bottom+top)/2 : Math.min(Math.max(top,y+h*.4)-h,Math.max(bottom+h,up))];
}
/** Where the camera of a 2D game stands when it opens, as far as the project tells. */
export function flatOpening({flat,camera,nodes}:Pick<GameProject,'flat'|'camera'|'nodes'>):[number,number]|undefined {
  const player=nodes.find(n=>n.role==='player' && !n.hidden);
  if(!flat || !camera || !player || flat.follow===false || flat.scroll)return;
  const h=camera.orthoHeight ? camera.orthoHeight/2 : Math.tan((camera.fov ?? 45)*Math.PI/360)*Math.abs(camera.position[2]);
  let bounds:Bounds|undefined;
  for(const {tiles,position:[x,y],scale:[sx,sy],hidden} of nodes)if(tiles && !hidden) {
    const right=x+Math.max(...tiles.rows.map(r=>r.length))*tiles.size*sx,top=y+tiles.rows.length*tiles.size*sy;
    bounds=bounds ? {left:Math.min(bounds.left,x),right:Math.max(bounds.right,right),bottom:Math.min(bounds.bottom,y),top:Math.max(bounds.top,top)} :
      {left:x,right,bottom:y,top};
  }
  const w=h*16/9;
  return aim(flat,player.position[0]+(flat.view==='side' ? w*.12 : 0),player.position[1],w,h,bounds);
}

/** Movement, touching and the camera of a 2D game. `game.flat` in a script. */
export class FlatWorld {
  vx=0;
  vy=0;
  grounded=false;
  climbing=false;
  swimming=false;
  /** The way the player looks. */
  facing:[number,number]=[1,0];
  /** Seconds in which nothing hurts. */
  safe=0;
  private me?:Actor;
  private actors:Actor[]=[];
  private grids:Grid[]=[];
  private readonly shots:Shot[]=[];
  private bounds?:Bounds;
  private wanted=0;
  private coyote=0;
  private left=0;
  private rising=false;
  private held=false;
  private wall=0;
  private locked=0;
  private reload=0;
  private spawn:[number,number]=[0,0];
  private floor?:Actor;
  private hit?:Actor|TileTouch;
  private readonly touching=new Set<string>();
  private tremble=0;
  private aim?:[number,number];

  constructor(private readonly game:Game,private readonly settings:FlatSettings) {}

  /** @internal Everything back in its place. */
  reset() {
    const {game}=this,{project,objects}=game;
    this.actors=[];
    this.grids=[];
    this.me=undefined;
    for(const shot of this.shots)shot.mesh.removeFromParent();
    this.shots.length=0;
    for(const node of project.nodes) {
      const object=objects.get(node.id);
      if(!object || node.hidden)continue;
      if(node.kind==='tiles') {
        // A script may have changed some tiles.
        if(this.changed.delete(node.id))game.sprites.fillTiles(object,node,node.tiles!);
        this.grids.push({node,object,map:node.tiles!,columns:Math.max(...node.tiles!.rows.map(r=>r.length))});
        continue;
      }
      const f=node.flat;
      if(node.role==='scenery' && !f?.touch && !f?.move && !f?.stomp && !f?.health)continue;
      const size=objectBounds(node,object),[sx,sy]=node.scale,wide=Math.max(.01,(size.max.x-size.min.x)*sx),high=Math.max(.01,(size.max.y-size.min.y)*sy);
      const drawn=node.kind==='sprite',role=node.role;
      // A drawing rarely fills its frame.
      const w=f?.size?.[0] ?? wide*(role==='player' ? drawn ? .62 : .8 : drawn && role!=='solid' && !f?.touch ? .8 : 1);
      const h=f?.size?.[1] ?? high*(role==='player' ? drawn ? .92 : .96 : drawn && f?.move ? .85 : 1);
      const lift=(node.kind==='sprite' ? -sy/2 : size.min.y*sy)+h/2;
      const [x,y]=node.position;
      const actor:Actor={node,object,box:{x,y:y+lift,w:w/2,h:h/2},lift,move:f?.move,way:node.sprite?.flip ? -1 : 1,vy:0,home:[x,y],time:0,health:f?.health ?? 1,dx:0,dy:0};
      if(role==='player')this.me=actor;
      else this.actors.push(actor);
    }
    let bounds:FlatWorld['bounds'];
    for(const {object:{position:p},map,columns} of this.grids) {
      const right=p.x+columns*map.size,top=p.y+map.rows.length*map.size;
      bounds=bounds ? {left:Math.min(bounds.left,p.x),right:Math.max(bounds.right,right),bottom:Math.min(bounds.bottom,p.y),top:Math.max(bounds.top,top)} :
        {left:p.x,right,bottom:p.y,top};
    }
    this.bounds=bounds;
    this.vx=this.vy=this.wanted=this.coyote=this.wall=this.locked=this.reload=this.tremble=this.safe=0;
    this.grounded=this.climbing=this.swimming=this.rising=this.held=false;
    this.facing=this.settings.view==='top' && this.settings.shot?.aim==='up' ? [0,1] : [1,0];
    this.floor=this.hit=this.aim=undefined;
    this.touching.clear();
    this.left=this.settings.jumps ?? 1;
    if(this.me)this.spawn=[this.me.box.x,this.me.box.y];
    if(this.settings.lives!==undefined && !game.numbers.has('lives'))game.setNumber('lives',this.settings.lives);
    this.look(0,true);
  }

  /** Jump as soon as the player can, within a moment. */
  jump() { this.wanted=.13; }
  /** Shoot from the player, towards a direction if one is given. */
  shoot(x?:number,y?:number) {
    this.aim=x!==undefined && y!==undefined && (x || y) ? [x,y] : [0,0];
  }
  /** Put the player down here after the next fall. */
  setCheckpoint(x:number,y:number) { this.spawn=[x,y]; }
  /** Shake the picture for a moment, 0 to 1. */
  shake(strength=.5) { this.tremble=Math.max(this.tremble,Math.min(1,strength)); }

  /** @internal Whether the player touches a pickup. */
  reaches(id:string) {
    const {me}=this,actor=me && this.actors.find(a=>a.node.id===id);
    return !!actor && overlap(me!.box,actor.box);
  }

  /** What a place is made of, in world units. */
  tileAt(x:number,y:number) {
    for(const {object:{position:p},map} of this.grids) {
      const char=map.rows[map.rows.length-1-Math.floor((y-p.y)/map.size)]?.[Math.floor((x-p.x)/map.size)];
      if(char && char!=='.' && char!==' ')return char;
    }
  }
  private readonly changed=new Set<string>();
  /** Change the tile at a place. Pass a dot to take it away. */
  setTile(x:number,y:number,char:string) {
    for(const grid of this.grids) {
      const {object,node,map}=grid,p=object.position,row=map.rows.length-1-Math.floor((y-p.y)/map.size),column=Math.floor((x-p.x)/map.size);
      if(row<0 || row>=map.rows.length || column<0 || column>=grid.columns || (char!=='.' && !Object.prototype.hasOwnProperty.call(map.key,char)))continue;
      const rows=map.rows.slice(),old=rows[row].padEnd(column+1,'.');
      rows[row]=old.slice(0,column)+char+old.slice(column+1);
      grid.map={...map,rows};
      this.changed.add(node.id);
      this.game.sprites.fillTiles(object,node,grid.map);
      return true;
    }
    return false;
  }

  /** Call `visit` for each tile that a box touches. */
  private cells(box:Body,visit:(touch:TileTouch,left:number,bottom:number,size:number,grid:Grid,column:number,row:number)=>void) {
    for(const grid of this.grids) {
      if(!grid.object.visible)continue;
      const {object:{position:p},map:{size,rows,key}}=grid,high=rows.length;
      const from=Math.max(0,Math.floor((box.x-box.w-p.x)/size)),to=Math.min(grid.columns-1,Math.floor((box.x+box.w-p.x)/size));
      const low=Math.max(0,Math.floor((box.y-box.h-p.y)/size)),up=Math.min(high-1,Math.floor((box.y+box.h-p.y)/size));
      for(let r=low;r<=up;r++) {
        const text=rows[high-1-r];
        for(let c=from;c<=to;c++) {
          const touch=c<text.length ? key[text[c]]?.touch : undefined;
          if(touch)visit(touch,p.x+c*size,p.y+r*size,size,grid,c,r);
        }
      }
    }
  }
  /** Whether the ladder goes on above this square. */
  private continues({map}:Grid,column:number,row:number) {
    const above=map.rows[map.rows.length-2-row]?.[column];
    return above!==undefined && map.key[above]?.touch==='ladder';
  }

  /** How far a box can go along one axis before something stands in its way. */
  private slide(box:Body,upright:boolean,d:number,self:Actor|undefined,through:boolean) {
    this.hit=undefined;
    if(!d)return 0;
    const way=Math.sign(d),half=upright ? box.h : box.w,start=(upright ? box.y : box.x)+way*half;
    let free=Math.abs(d);
    const stop=(near:number,what:Actor|TileTouch)=>{
      const gap=(near-start)*way;
      if(gap<-.02 || gap>=free)return;
      free=Math.max(0,gap);
      this.hit=what;
    };
    const falling=upright && way<0;
    const reach={x:box.x+(upright ? 0 : d/2),y:box.y+(upright ? d/2 : 0),
      w:box.w-(upright ? .003 : -Math.abs(d)/2),h:box.h-(upright ? -Math.abs(d)/2 : .003)};
    this.cells(reach,(touch,left,bottom,size,grid,column,row)=>{
      if(touch==='solid' || falling && (touch==='bounce' || !through && (touch==='platform' || touch==='ladder' && !this.continues(grid,column,row))))
        stop(upright ? way>0 ? bottom : bottom+size : way>0 ? left : left+size,touch);
    });
    for(const other of this.actors) {
      if(other===self || !other.object.visible)continue;
      const touch=other.node.flat?.touch,solid=other.node.role==='solid' && !touch || touch==='solid';
      if(!solid && !(falling && (touch==='bounce' || touch==='platform' && !through)))continue;
      if(!overlap(reach,other.box))continue;
      const b=other.box;
      stop(upright ? b.y-way*b.h : b.x-way*b.w,other);
    }
    return way*free;
  }

  private place(actor:Actor) {
    actor.object.position.x=actor.box.x;
    actor.object.position.y=actor.box.y-actor.lift;
  }

  /** @internal One step of the whole world. False when a rule has begun another run. */
  step(dt:number,x:number,y:number,alive:()=>boolean) {
    const {game,settings}=this,{me}=this,side=settings.view==='side';
    this.safe=Math.max(0,this.safe-dt);
    if(me) {
      // A script or a motion may have moved the player.
      me.box.x=me.object.position.x;
      me.box.y=me.object.position.y+me.lift;
    }
    for(const actor of this.actors)if(actor.object.visible)this.drive(actor,dt,side);
    if(me && me.object.visible && !game.manualPlayer) {
      if(this.floor?.object.visible && (this.floor.dx || this.floor.dy)) {
        me.box.x+=this.slide(me.box,false,this.floor.dx,me,false);
        me.box.y+=this.floor.dy;
      }
      const {scroll}=settings;
      if(scroll){me.box.x+=scroll[0]*dt;me.box.y+=scroll[1]*dt;}
      if(side)this.walkSide(me,dt,x,y);
      else this.walkTop(me,dt,x,y);
      this.keepIn(me);
      this.place(me);
      this.picture(me,x,y);
      this.fire(me,dt);
    }
    this.fly(dt);
    if(!alive())return false;
    if(me?.object.visible)this.meet(me,alive);
    if(!alive())return false;
    this.look(dt);
    return true;
  }

  private walkSide(me:Actor,dt:number,x:number,y:number) {
    const {game,settings}=this,{box}=me,speed=Math.min(60,Math.max(0,game.speed));
    let ladder=false,ladderX=0,wet=false;
    this.cells({...box,w:box.w*.5},(touch,left,bottom,size)=>{
      if(touch==='ladder'){ladder=true;ladderX=left+size/2;}
      if(touch==='water' && box.y>bottom)wet=true;
    });
    // Feet on the top of a ladder can go down it.
    let below=false;
    if(y<-.4 && this.grounded)this.cells({...box,y:box.y-.1,w:box.w*.5},touch=>{if(touch==='ladder')below=true;});
    if((ladder && (Math.abs(y)>.4 || this.climbing)) || below)this.climbing=true;
    if(!ladder && !below)this.climbing=false;
    this.swimming=wet;
    this.wanted=Math.max(0,this.wanted-dt);
    this.locked=Math.max(0,this.locked-dt);
    this.coyote=this.grounded ? .1 : Math.max(0,this.coyote-dt);
    const g=settings.gravity ?? 38,height=settings.jump ?? 3.3,leap=Math.sqrt(2*g*height),limit=settings.jumps ?? 1;
    if(this.grounded || this.climbing)this.left=limit;
    if(x && !this.locked)this.facing=[Math.sign(x),0];
    if(this.climbing) {
      this.vx=x*speed*.55;
      this.vy=y*speed*.7;
      if(!x)box.x+=(ladderX-box.x)*Math.min(1,dt*10)*(ladder ? 1 : 0);
      if(this.wanted) {
        this.climbing=false;
        this.vy=leap*.8;
        this.wanted=0;
      }
    } else {
      const want=x*speed*(wet ? .6 : 1),change=speed*(this.grounded ? 11 : 6.5)*dt;
      if(!this.locked)this.vx+=Math.max(-change,Math.min(change,want-this.vx));
      if(this.wanted) {
        const air=!this.grounded && !this.coyote;
        if(wet)this.rise(leap*.55);
        else if(air && settings.wallJump && this.wall) {
          this.rise(leap);
          this.vx=-this.wall*speed*1.05;
          this.locked=.16;
          this.facing=[-this.wall,0];
        } else if(!air || this.left>0 && limit>1) {
          // Walking off an edge uses up the first jump.
          this.left=(air && this.left===limit ? limit-1 : this.left)-1;
          this.rise(leap);
        }
      }
      // Letting go early makes a small jump.
      const pressed=game.input.held('jump') || game.input.held('forward');
      if(this.rising && this.held && !pressed && this.vy>0) {
        this.vy*=.45;
        this.rising=false;
      }
      this.held=pressed;
      const pull=g*(wet ? .25 : this.vy<0 ? 1.25 : 1);
      this.vy=Math.max(wet ? -3 : this.wall && settings.wallJump && this.vy<0 ? -3.5 : -Math.max(18,leap*1.6),this.vy-pull*dt);
    }
    const across=this.vx*dt,moved=this.slide(box,false,across,me,false);
    box.x+=moved;
    this.wall=Math.abs(moved)<Math.abs(across)-skin ? Math.sign(across) : 0;
    if(this.wall && !this.locked)this.vx=0;
    if(!x)this.wall=0;
    const down=this.vy*dt,fell=this.slide(box,true,down,me,y<-.6 && !this.climbing ? !!this.wanted : below || this.climbing);
    box.y+=fell;
    const blocked=this.hit;
    this.floor=undefined;
    this.grounded=false;
    if(blocked) {
      const actor=typeof blocked==='object' ? blocked : undefined;
      if(this.vy<=0) {
        this.grounded=true;
        this.floor=actor;
        if(blocked==='bounce' || actor?.node.flat?.touch==='bounce') {
          this.grounded=false;
          this.rise(leap*1.35);
          this.rising=false;
        } else this.vy=0;
        if(below)this.climbing=false;
      } else this.vy=0;
    }
  }
  private rise(speed:number) {
    this.vy=speed;
    this.wanted=this.coyote=0;
    this.rising=true;
    this.held=false;
    this.grounded=false;
  }

  private walkTop(me:Actor,dt:number,x:number,y:number) {
    const {box}=me,{game}=this,speed=Math.min(60,Math.max(0,game.speed)),part=Math.max(1,Math.hypot(x,y)),change=speed*12*dt;
    this.wanted=0;
    this.vx+=Math.max(-change,Math.min(change,x/part*speed-this.vx));
    this.vy+=Math.max(-change,Math.min(change,y/part*speed-this.vy));
    if((x || y) && this.settings.shot?.aim!=='up' && this.settings.shot?.aim!=='right') {
      const size=Math.hypot(x,y);
      this.facing=[x/size,y/size];
    }
    const across=this.slide(box,false,this.vx*dt,me,false);
    box.x+=across;
    if(this.hit)this.vx=0;
    const up=this.slide(box,true,this.vy*dt,me,true);
    box.y+=up;
    if(this.hit)this.vy=0;
    this.grounded=true;
  }

  /** Inside the maps, or inside a view that does not follow. */
  private keepIn({box}:Actor) {
    const {bounds,settings}=this,still=settings.follow===false || !!settings.scroll;
    if(bounds && settings.edges!==false) {
      box.x=Math.min(bounds.right-box.w,Math.max(bounds.left+box.w,box.x));
      if(settings.view==='top')box.y=Math.min(bounds.top-box.h,Math.max(bounds.bottom+box.h,box.y));
    }
    if(still) {
      const [w,h]=this.span(),{x,y}=this.eye;
      box.x=Math.min(x+w-box.w,Math.max(x-w+box.w,box.x));
      if(settings.view==='top')box.y=Math.min(y+h-box.h,Math.max(y-h+box.h,box.y));
    }
  }

  private drive(actor:Actor,dt:number,side:boolean) {
    const {move,box}=actor,x=box.x,y=box.y;
    actor.dx=actor.dy=0;
    if(!move) {
      // A motion clip or a script may move it.
      box.x=actor.object.position.x;
      box.y=actor.object.position.y+actor.lift;
      actor.dx=box.x-x;
      actor.dy=box.y-y;
      return;
    }
    actor.time+=dt;
    if(move.kind==='fly') {
      const [bx,by]=move.by!,length=Math.hypot(bx,by) || 1,share=(1-Math.cos(Math.min(1e6,actor.time*move.speed/length*Math.PI)))/2;
      box.x=actor.home[0]+bx*share;
      box.y=actor.home[1]+actor.lift+by*share;
      if(box.x!==x)actor.way=Math.sign(box.x-x);
    } else {
      const player=this.me;
      let wx=actor.way,wy=0;
      if(move.kind==='chase') {
        const ax=player ? player.box.x-x : 0,ay=player ? player.box.y-y : 0,far=Math.hypot(ax,ay);
        const near=!!player?.object.visible && far<(move.range ?? 7);
        wx=near && Math.abs(ax)>.05 ? side ? Math.sign(ax) : ax/far : 0;
        wy=near && !side ? ay/far : 0;
        if(wx)actor.way=Math.sign(wx);
      }
      const step=this.slide(box,false,wx*move.speed*dt,actor,false);
      box.x+=step;
      if(this.hit && move.kind==='walk')actor.way*=-1;
      if(side) {
        actor.vy=Math.max(-24,actor.vy-(this.settings.gravity ?? 38)*dt);
        const fell=this.slide(box,true,actor.vy*dt,actor,false);
        box.y+=fell;
        if(this.hit) {
          actor.vy=0;
          // Look down one step ahead, and turn back where the ground ends.
          const probe={x:box.x+actor.way*box.w,y:box.y,w:.02,h:box.h};
          if(this.slide(probe,true,-.25,actor,false)===-.25) {
            box.x=x;
            if(move.kind==='walk')actor.way*=-1;
          }
        }
      } else if(wy || move.kind==='walk') {
        box.y+=this.slide(box,true,wy*move.speed*dt,actor,false);
        if(move.kind==='walk' && Math.abs(box.x-actor.home[0])>(move.range ?? 1e9))actor.way=Math.sign(actor.home[0]-box.x);
      }
    }
    actor.dx=box.x-x;
    actor.dy=box.y-y;
    this.place(actor);
    const state=this.game.sprites.states.get(actor.node.id);
    if(state && (actor.node.flat?.touch!=='solid' && actor.node.flat?.touch!=='platform'))state.flip=actor.way<0;
  }

  private picture(me:Actor,x:number,y:number) {
    const {settings,game}=this,state=game.sprites.states.get(me.node.id),side=settings.view==='side',facing=settings.facing ?? 'flip';
    const [fx,fy]=this.facing;
    if(facing==='turn')me.object.rotation.z=Math.atan2(fy,fx)-Math.PI/2;
    if(!state) {
      // A model turns to the side it walks to.
      if(facing==='flip' && me.node.kind!=='box')me.object.rotation.y=side ? fx*Math.PI/2 : Math.atan2(fx,-fy);
      return;
    }
    if(facing==='flip' && fx)state.flip=fx<0;
    const moving=Math.abs(this.vx)>.2 || !side && Math.abs(this.vy)>.2;
    const names=side ? this.climbing ? ['climb'] : this.swimming ? ['swim'] : !this.grounded ? this.vy>0 ? ['jump'] : ['fall','jump'] : moving && x ? ['run','walk'] : ['idle'] :
      moving && (x || y) ? Math.abs(fy)>Math.abs(fx) ? [fy>0 ? 'walk-up' : 'walk-down','walk','run'] : ['walk-side','walk','run'] :
        Math.abs(fy)>Math.abs(fx) ? [fy>0 ? 'idle-up' : 'idle-down','idle'] : ['idle'];
    for(const clip of [...names,'idle'])if(state.play(clip,game.time))break;
  }

  private fire(me:Actor,dt:number) {
    const {shot}=this.settings,{game}=this;
    this.reload=Math.max(0,this.reload-dt);
    const asked=this.aim;
    this.aim=undefined;
    if(!shot || this.reload || !(asked || game.keys.has('f') || game.input.held('use')) || this.shots.length>=48)return;
    this.reload=shot.every;
    let [x,y]=asked && (asked[0] || asked[1]) ? asked : shot.aim==='up' ? [0,1] : shot.aim==='right' ? [1,0] : this.facing;
    if(shot.aim==='nearest') {
      let best=1e9;
      for(const {object,box,node} of this.actors) {
        const far=Math.hypot(box.x-me.box.x,box.y-me.box.y);
        if(object.visible && this.foe(node) && far<best){best=far;x=box.x-me.box.x;y=box.y-me.box.y;}
      }
    }
    const length=Math.hypot(x,y) || 1,mesh=game.headless ? new THREE.Object3D() : game.sprites.loose(shot.sheet,shot.frame ?? 0,shot.color ?? '#ffffff',.6);
    x/=length;y/=length;
    mesh.scale.set(shot.size,shot.size*(shot.sheet ? 1 : .35),1);
    mesh.rotation.z=Math.atan2(y,x);
    mesh.position.set(me.box.x+x*me.box.w,me.box.y+y*me.box.h,me.object.position.z+.05);
    game.scene.add(mesh);
    this.shots.push({mesh,x:mesh.position.x,y:mesh.position.y,vx:x*shot.speed,vy:y*shot.speed,left:shot.life ?? 1.6});
    game.hooks.shoot?.(game);
  }
  private foe=(node:GameNode)=>node.flat?.touch==='hurt' || !!node.flat?.stomp || !!node.flat?.health;

  private fly(dt:number) {
    const size=this.settings.shot?.size ?? 0;
    for(let i=this.shots.length-1;i>=0;i--) {
      const s=this.shots[i],ox=s.x,oy=s.y;
      s.x+=s.vx*dt;s.y+=s.vy*dt;s.left-=dt;
      // The whole way of this step, so a fast shot cannot pass through.
      const path={x:(ox+s.x)/2,y:(oy+s.y)/2,w:Math.abs(s.x-ox)/2+size*.3,h:Math.abs(s.y-oy)/2+size*.12};
      let done=s.left<=0;
      if(!done)this.cells(path,touch=>{if(touch==='solid')done=true;});
      if(!done)for(const actor of this.actors) {
        if(!actor.object.visible || !overlap(path,actor.box))continue;
        if(this.foe(actor.node)) {
          done=true;
          if(--actor.health<=0)this.defeat(actor);
          break;
        }
        if(actor.node.role==='solid'){done=true;break;}
      }
      if(done) {
        s.mesh.removeFromParent();
        ((s.mesh as THREE.Mesh).material as THREE.Material|undefined)?.dispose();
        this.shots.splice(i,1);
      } else s.mesh.position.set(s.x,s.y,s.mesh.position.z);
    }
  }

  private defeat(actor:Actor) {
    const {game}=this;
    actor.object.visible=false;
    game.setNumber('defeated',(game.numbers.get('defeated') ?? 0)+1);
    game.hooks.defeat?.(game,actor.node);
  }

  /** What the player stands in and runs into. */
  private meet(me:Actor,alive:()=>boolean) {
    const {box}=me,{settings,game}=this,near={...box,w:box.w*.8,h:box.h*.86};
    let danger=false,goal=false;
    this.cells(near,touch=>{
      if(touch==='hurt')danger=true;
      if(touch==='goal')goal=true;
    });
    for(const actor of this.actors) {
      const {node,object}=actor,id=node.id,role=node.role;
      // What blocks the way touches at its side.
      const solid=role==='solid' || node.flat?.touch==='solid' || node.flat?.touch==='platform' || node.flat?.touch==='bounce';
      if(!object.visible || !overlap(solid ? {...box,w:box.w+.03,h:box.h+.03} : near,actor.box)){this.touching.delete(id);continue;}
      if(role==='pickup')continue;
      const first=!this.touching.has(id),kind=node.flat?.touch;
      this.touching.add(id);
      const above=box.y-box.h>actor.box.y-actor.box.h*.1 && this.vy<=0;
      if(node.flat?.stomp && settings.view==='side' && above && !this.grounded) {
        this.defeat(actor);
        this.rise(Math.sqrt(2*(settings.gravity ?? 38)*(settings.jump ?? 3.3))*.7);
        this.held=true;
        game.touched(node);
      } else {
        if(first)game.touched(node);
        if(!alive())return;
        if(kind==='hurt' || kind===undefined && (node.flat?.stomp || node.flat?.health))danger=true;
        else if(kind==='checkpoint')this.spawn=[actor.box.x,actor.box.y-actor.box.h+box.h];
        else if(kind==='goal' && first) {
          if(node.flat!.level)void game.travel(node.flat!.level);
          else game.finish('win');
          return;
        }
      }
      if(!alive())return;
    }
    const low=settings.fallBelow ?? (this.bounds ? this.bounds.bottom-box.h*2 : undefined);
    if(settings.view==='side' && low!==undefined && box.y<low)this.hurt(true);
    else if(danger)this.hurt();
    else if(goal)game.finish('win');
  }

  /** Take a life, and begin again at the last checkpoint or go on after a blow. */
  hurt(always=false) {
    const {game,me,settings}=this;
    if(!me || game.outcome || this.safe && !always)return false;
    const run=game.runId;
    this.shake(.6);
    if(settings.lives!==undefined)game.setNumber('lives',(game.numbers.get('lives') ?? 1)-1);
    game.hooks.hurt?.(game);
    if(game.runId!==run || game.disposed)return true;
    this.safe=1.4;
    if(settings.lives!==undefined && (game.numbers.get('lives') ?? 0)<=0) {
      game.finish('lose');
      return true;
    }
    if(always || settings.hurt!=='knock') {
      [me.box.x,me.box.y]=this.spawn;
      this.vx=this.vy=0;
      this.place(me);
    } else {
      this.vx=-this.facing[0]*game.speed;
      this.vy=settings.view==='side' ? 9 : -this.facing[1]*game.speed;
      this.locked=.2;
    }
    return true;
  }

  /** Half the width and height that the camera shows of the plane at zero. */
  private span():[number,number] {
    const {camera}=this.game;
    if('fov' in camera) {
      const h=Math.tan(camera.fov*Math.PI/360)*Math.abs(camera.position.z);
      return [h*camera.aspect,h];
    }
    return [(camera.right-camera.left)/2,(camera.top-camera.bottom)/2];
  }
  /** Where the camera would be without the shaking. */
  private readonly eye={x:0,y:0};
  private look(dt:number,snap=false) {
    const {settings,bounds,me}=this,{camera}=this.game,{eye}=this;
    if(snap){eye.x=camera.position.x;eye.y=camera.position.y;}
    if(settings.scroll){eye.x+=settings.scroll[0]*dt;eye.y+=settings.scroll[1]*dt;}
    else if(settings.follow!==false && me) {
      const [w,h]=this.span(),side=settings.view==='side';
      const [x,y]=aim(settings,me.box.x+(side ? this.facing[0]*w*.12 : 0),me.box.y,w,h,bounds);
      eye.x+=(x-eye.x)*(snap ? 1 : 1-Math.exp(-dt*7));
      eye.y+=(y-eye.y)*(snap ? 1 : 1-Math.exp(-dt*(this.grounded || !side ? 7 : 4)));
    } else if(!settings.scroll)return;
    this.tremble=Math.max(0,this.tremble-dt*2.4);
    const t=this.game.time,k=this.tremble*this.tremble*.35;
    camera.position.x=eye.x+Math.sin(t*61)*k;
    camera.position.y=eye.y+Math.sin(t*47+1)*k;
  }

  /** @internal Draw with far layers moved along with the camera, and a hurt player blinking. */
  draw(paint:()=>void) {
    const {game,me}=this,{x,y}=game.camera.position,moved:[Object3D,number,number][]=[];
    for(const node of game.project.nodes) {
      const far=node.flat?.parallax,object=far ? game.objects.get(node.id) : undefined;
      if(!object?.visible)continue;
      moved.push([object,object.position.x,object.position.y]);
      object.position.x+=x*far!;
      object.position.y+=y*far!;
    }
    const blink=!!me?.object.visible && this.safe>0 && !game.outcome && Math.floor(this.safe*12)%2===1;
    if(blink)me!.object.visible=false;
    try{paint();}
    finally {
      if(blink)me!.object.visible=true;
      for(const [object,ox,oy] of moved){object.position.x=ox;object.position.y=oy;}
    }
  }
}
