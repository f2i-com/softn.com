/** Realistic surfaces drawn from a name. Each is a square that repeats without
 * a seam: colour, relief, roughness, metal and the shade in its hollows. A game
 * carries only the name, and the pictures are drawn once in the trusted worker.
 * Nothing here is random. The same name gives the same picture everywhere. */
export interface SurfaceLook {
  /** Width of one square in world units. */
  size:number;
  color:string;
  /** Mortar, grout or rust. Only surfaces of two materials have it. */
  second?:string;
  roughness:number;
  metalness:number;
}
const look=(size:number,color:string,roughness:number,metalness=0,second?:string):SurfaceLook=>
  ({size,color,roughness,metalness,...(second && {second})});
export const surfaceLooks={
  brick:look(1.2,'#9c5a44',.92,0,'#b5aea2'),
  stone:look(2,'#a39c8f',.95),
  cobbles:look(1.4,'#8b8780',.88,0,'#4b453d'),
  rock:look(3,'#8d8478',.96),
  concrete:look(3,'#a9a7a2',.9),
  plaster:look(2.5,'#ddd5c6',.95),
  tiles:look(1.2,'#e6e8e6',.9,0,'#8b8a86'),
  marble:look(2,'#eeece8',.22),
  shingles:look(1.6,'#6f4a3c',.9),
  asphalt:look(2,'#4a4b4d',.95),
  gravel:look(1,'#8f877b',.95),
  soil:look(2,'#6b5138',1),
  sand:look(2.4,'#d3ba8c',1),
  grass:look(1.6,'#5f7f38',.95),
  snow:look(2.5,'#eef3fa',.8),
  leaves:look(1.2,'#4f7a35',.8),
  planks:look(1.6,'#96704a',.8),
  bark:look(1,'#6a5442',1),
  metal:look(1,'#c3c7cc',.38,1),
  plate:look(1,'#a2a8ae',.45,1),
  rust:look(1.8,'#7d8488',.85,1,'#8a4b28'),
  fabric:look(.4,'#7c6f9a',1),
  leather:look(.6,'#6d4630',.62),
} as const satisfies Record<string,SurfaceLook>;
export type SurfaceKind=keyof typeof surfaceLooks;
export const surfaceKinds=/* @__PURE__ */ Object.keys(surfaceLooks) as SurfaceKind[];

export const surfaceSide=512;
const N=surfaceSide, M=N-1, area=N*N;
export interface SurfaceMaps { color:Uint8Array<ArrayBuffer>; normal:Uint8Array<ArrayBuffer>; detail:Uint8Array<ArrayBuffer> }

const fract=(v:number)=>v-Math.floor(v);
const clamp=(v:number,lo=0,hi=1)=>v<lo ? lo : v>hi ? hi : v;
const step=(lo:number,hi:number,v:number)=>{const t=clamp((v-lo)/(hi-lo));return t*t*(3-2*t);};
const hash=(x:number,y:number,seed=0)=>{
  let h=Math.imul(x|0,374761393)+Math.imul(y|0,668265263)+Math.imul(seed|0,1274126177);
  h=Math.imul(h^h>>>13,1274126177);
  return ((h^h>>>16)>>>0)/4294967296;
};

/** Smooth noise over the square, `fx` by `fy` waves wide, twice as fine in each octave. */
function noise(fx:number,fy:number,octaves:number,seed:number,gain=.5) {
  const out=new Float32Array(area);
  let level=1,total=0;
  for(let o=0;o<octaves && Math.max(fx,fy)<=N;o++,fx*=2,fy*=2,level*=gain) {
    total+=level;
    const grid=new Float32Array(fx*fy);
    for(let j=0;j<fy;j++)for(let i=0;i<fx;i++)grid[j*fx+i]=hash(i,j,seed+o*31);
    for(let y=0;y<N;y++) {
      const v=y*fy/N,j=Math.floor(v),t=v-j,ty=t*t*(3-2*t);
      const a=j%fy*fx,b=(j+1)%fy*fx;
      for(let x=0;x<N;x++) {
        const u=x*fx/N,i=Math.floor(u),s=u-i,tx=s*s*(3-2*s),k=(i+1)%fx;
        const top=grid[a+i]+(grid[a+k]-grid[a+i])*tx;
        out[y*N+x]+=level*(top+(grid[b+i]+(grid[b+k]-grid[b+i])*tx-top)*ty);
      }
    }
  }
  for(let i=0;i<area;i++)out[i]/=total;
  return out;
}

/** Distance to the nearest and the second nearest of scattered points, and which it is. */
function cells(count:number,seed:number,loose=.9) {
  const first=new Float32Array(area),second=new Float32Array(area),id=new Float32Array(area);
  const px=new Float32Array(count*count),py=new Float32Array(count*count);
  for(let j=0;j<count;j++)for(let i=0;i<count;i++) {
    px[j*count+i]=.5+(hash(i,j,seed)-.5)*loose;
    py[j*count+i]=.5+(hash(i,j,seed+7)-.5)*loose;
  }
  for(let y=0;y<N;y++)for(let x=0;x<N;x++) {
    const u=x*count/N,v=y*count/N,i=Math.floor(u),j=Math.floor(v);
    let a=9,b=9,who=0;
    for(let dj=-1;dj<=1;dj++)for(let di=-1;di<=1;di++) {
      const c=(j+dj+count)%count*count+(i+di+count)%count;
      const d=Math.hypot(i+di+px[c]-u,j+dj+py[c]-v);
      if(d<a){b=a;a=d;who=c;}
      else if(d<b)b=d;
    }
    const at=y*N+x;
    first[at]=a;second[at]=b;id[at]=hash(who,seed,3);
  }
  return {first,second,id};
}

/** Take out slow changes of brightness. On open ground they show how often a picture repeats. */
function even(values:Float32Array,keep=.15,grid=8) {
  const cell=N/grid,sums=new Float32Array(grid*grid);
  for(let y=0;y<N;y++)for(let x=0;x<N;x++)sums[Math.floor(y/cell)*grid+Math.floor(x/cell)]+=values[y*N+x];
  let mean=0;
  for(let i=0;i<sums.length;i++)mean+=(sums[i]/=cell*cell)/sums.length;
  for(let y=0;y<N;y++) {
    const v=y/cell-.5,j=Math.floor(v),ty=v-j,a=(j+grid)%grid*grid,b=(j+1)%grid*grid;
    for(let x=0;x<N;x++) {
      const u=x/cell-.5,i=Math.floor(u),tx=u-i,l=(i+grid)%grid,r=(i+1)%grid;
      const top=sums[a+l]+(sums[a+r]-sums[a+l])*tx,low=sums[b+l]+(sums[b+r]-sums[b+l])*tx;
      values[y*N+x]-=(top+(low-top)*ty-mean)*(1-keep);
    }
  }
  return values;
}

interface Paint {
  /** 0 to 1. How far it stands out for its relief. */
  h:Float32Array;
  relief:number;
  /** Brightness against the paint, 0 to 1. */
  tone:Float32Array;
  /** How much of it is the second material. */
  other?:Float32Array;
  rough?:Float32Array;
  metal?:Float32Array;
}
const fill=(draw:(i:number,x:number,y:number)=>number)=>{
  const out=new Float32Array(area);
  for(let y=0,i=0;y<N;y++)for(let x=0;x<N;x++,i++)out[i]=draw(i,x,y);
  return out;
};

/** Rows of blocks with a joint between. The inside of a block is one. */
function blocks(rows:number,cols:number,joint:number,wobble:Float32Array,shift=.5,uneven=0) {
  const inside=new Float32Array(area),id=new Float32Array(area);
  for(let y=0,i=0;y<N;y++)for(let x=0;x<N;x++,i++) {
    const w=(wobble[i]-.5)*joint*1.6;
    const v=(y+w)*rows/N,row=(Math.floor(v)+rows)%rows;
    let u=(x+w)*cols/N+(row%2)*shift;
    const near=Math.floor(u);
    // Joints of a row wander from the regular grid, the same way at both sides of a block.
    const move=(k:number)=>uneven*(hash((k%cols+cols)%cols,row,5)-.5);
    let col=near;
    if(u<near+move(near))col=near-1;
    else if(u>=near+1+move(near+1))col=near+1;
    u-=col;
    const left=u-move(col),right=1+move(col+1)-u;
    const fv=fract(v);
    const gap=Math.min(Math.min(left,right)*N/cols,Math.min(fv,1-fv)*N/rows);
    inside[i]=step(joint*.35,joint,gap);
    id[i]=hash((col%cols+cols)%cols,row,11);
  }
  return {inside,id};
}

/** Pointed leaves that lie over one another, each folded along its middle. */
function foliage(count:number,seed:number) {
  const h=new Float32Array(area),tone=new Float32Array(area).fill(.16);
  for(let k=0;k<count;k++) {
    const x=hash(k,1,seed)*N,y=hash(k,2,seed)*N,turn=hash(k,3,seed)*6.28318,long=N*(.055+.03*hash(k,4,seed)),wide=long*.42;
    // The later ones lie on top.
    const base=.12+.7*k/count,light=.5+.42*hash(k,5,seed)*(.4+.6*k/count),lean=hash(k,6,seed)-.5,dx=Math.cos(turn),dy=Math.sin(turn);
    for(let q=Math.floor(y-long);q<=y+long;q++)for(let p=Math.floor(x-long);p<=x+long;p++) {
      const u=((p-x)*dx+(q-y)*dy)/long,v=((q-y)*dx-(p-x)*dy)/wide;
      if(u<-1 || u>1)continue;
      const edge=(1-u*u)*(1-.28*u),side=Math.abs(v)/Math.max(edge,1e-3);
      if(side>=1)continue;
      const i=(q&M)*N+(p&M),vein=step(0,.09,Math.abs(v)),rib=.5+.5*Math.cos((u*5-Math.abs(v)*2.2)*6.28318);
      const top=base+.14*(1-u*u)*(.55+.45*side)+.05*lean*v;
      if(top<=h[i])continue;
      h[i]=top;
      tone[i]=light*(.78+.22*vein)*(.94+.06*rib)*(1-.22*step(.8,1,side));
    }
  }
  return {h,tone};
}

/** Short strokes laid over each other, as blades of grass seen from above. */
function strokes(count:number,length:number,seed:number) {
  const h=new Float32Array(area),tone=new Float32Array(area);
  for(let k=0;k<count;k++) {
    let x=hash(k,1,seed)*N,y=hash(k,2,seed)*N,a=hash(k,3,seed)*6.283;
    const bend=(hash(k,4,seed)-.5)*.16,t=.45+.55*hash(k,5,seed),top=.35+.65*k/count;
    const n=length*(.6+.8*hash(k,6,seed));
    for(let s=0;s<n;s++) {
      const rise=top*(.4+.6*s/n),wide=s<n*.7 ? 1 : 0;
      for(let d=0;d<=wide;d++) {
        const i=((Math.floor(y)+d)&M)*N+((Math.floor(x)+d*(Math.abs(Math.sin(a))>.7 ? 1 : 0))&M);
        if(rise>=h[i]){h[i]=rise;tone[i]=t*(.55+.45*s/n);}
      }
      x+=Math.cos(a);y+=Math.sin(a);a+=bend;
      if(x<0)x+=N;
      if(y<0)y+=N;
    }
  }
  return {h,tone};
}

const painters:Record<SurfaceKind,()=>Paint>={
  brick() {
    const grit=noise(32,32,4,1,.6),soft=noise(4,4,4,2),{inside,id}=blocks(16,5,5,noise(16,16,3,3));
    return {relief:3.2,h:fill(i=>inside[i]*(.72+.16*id[i]+.22*(grit[i]-.5))+(1-inside[i])*(.2+.18*grit[i])),
      tone:fill(i=>inside[i]*(.62+.3*id[i]+.34*(grit[i]-.5)+.2*(soft[i]-.5))+(1-inside[i])*(.72+.4*(grit[i]-.5))),
      other:fill(i=>1-inside[i]),rough:fill(i=>.88+.12*grit[i])};
  },
  stone() {
    const rough=noise(8,8,6,4,.58),big=noise(3,3,3,5),{inside,id}=blocks(4,2,9,noise(8,8,4,6),.5,.42);
    return {relief:5,h:fill(i=>inside[i]*(.55+.25*id[i]+.55*(rough[i]-.5))+(1-inside[i])*.1),
      tone:fill(i=>(.42+.58*inside[i])*(.78+.16*(id[i]-.5)+.5*(rough[i]-.5)+.24*(big[i]-.5)))};
  },
  cobbles() {
    const {first,second,id}=cells(9,8,.62),grit=noise(24,24,4,9,.6);
    const dome=fill(i=>step(.02,.42,second[i]-first[i]));
    return {relief:6,h:fill(i=>dome[i]*(.72+.2*id[i])+.12*grit[i]),
      tone:fill(i=>dome[i]*(.66+.26*id[i]+.3*(grit[i]-.5))+(1-dome[i])*(.6+.5*(grit[i]-.5))),
      other:fill(i=>1-step(.02,.16,second[i]-first[i])),rough:fill(i=>1-.22*dome[i])};
  },
  rock() {
    const base=noise(3,3,8,10,.55),ridge=noise(5,7,7,11,.55),crack=noise(4,3,6,12,.55);
    const h=fill(i=>.55*base[i]+.45*(1-Math.abs(ridge[i]*2-1)*1.7)-.5*step(.035,0,Math.abs(crack[i]-.5)));
    return {relief:9,h,tone:fill(i=>.52+.62*(h[i]-.45)+.2*(crack[i]-.5)+.12)};
  },
  concrete() {
    const stain=noise(3,3,6,13,.55),grit=noise(64,64,3,14,.7),{first,id}=cells(20,15,1);
    const hole=fill(i=>id[i]>.82 ? step(.16,.07,first[i]) : 0);
    return {relief:1.6,h:fill(i=>.7+.25*(grit[i]-.5)+.3*(stain[i]-.5)-.6*hole[i]),
      tone:fill(i=>.84+.42*(stain[i]-.5)+.16*(grit[i]-.5)-.3*hole[i]),rough:fill(i=>.82+.3*(stain[i]-.3))};
  },
  plaster() {
    const swirl=noise(6,6,5,16,.52),wide=noise(2,3,3,17),grit=noise(80,80,2,18);
    return {relief:2.4,h:fill(i=>swirl[i]*.8+grit[i]*.12),tone:fill(i=>.9+.16*(wide[i]-.5)+.14*(swirl[i]-.5))};
  },
  tiles() {
    const {inside,id}=blocks(4,4,6,noise(2,2,1,19),0),cloud=noise(5,5,4,20);
    return {relief:2.2,h:fill(i=>.25+.7*inside[i]+.015*id[i]),
      tone:fill(i=>inside[i]*(.9+.08*(id[i]-.5)+.08*(cloud[i]-.5))+(1-inside[i])*(.75+.3*(cloud[i]-.5))),
      other:fill(i=>1-inside[i]),rough:fill(i=>1-inside[i]*(.84-.08*id[i]))};
  },
  marble() {
    const warp=noise(3,3,6,21,.55),lines=noise(2,3,7,22,.58),thin=noise(5,4,6,23,.55);
    const vein=(v:number,w:number)=>step(w,0,Math.abs(v-.5));
    const dark=fill(i=>.7*vein(lines[i]*.7+warp[i]*.3,.045)+.35*vein(thin[i],.02)+.3*step(.55,.8,warp[i]));
    return {relief:.12,h:fill(()=>.5),tone:fill(i=>.97-.42*dark[i]),rough:fill(i=>.88+.12*dark[i])};
  },
  shingles() {
    const grain=noise(48,4,4,24,.6),grit=noise(40,40,3,25),rows=8,cols=7;
    const id=new Float32Array(area),h=fill((i,x,y)=>{
      const v=y*rows/N,row=Math.floor(v),u=x*cols/N+(row%2)*.5,col=Math.floor(u)%cols;
      id[i]=hash(col,row,26);
      const side=Math.min(fract(u),1-fract(u))*N/cols,down=1-fract(v);
      return (.25+.65*down+.1*id[i])*step(1,4,side)*step(1,.955,down)+.08*(grain[i]-.5);
    });
    return {relief:6,h,tone:fill(i=>(.45+.55*step(.05,.35,h[i]))*(.68+.4*(id[i]-.3)+.3*(grain[i]-.5)+.12*(grit[i]-.5)))};
  },
  asphalt() {
    const {first,id}=cells(70,27,1),wide=noise(3,3,5,28,.55),grit=noise(100,100,2,29);
    const bead=fill(i=>step(.62,.15,first[i])*(.35+.65*id[i]));
    return {relief:1.8,h:fill(i=>.3+.55*bead[i]+.15*grit[i]),
      tone:fill(i=>.5+.36*bead[i]*id[i]+.34*(wide[i]-.5)+.16*grit[i]),rough:fill(i=>.86+.14*wide[i])};
  },
  gravel() {
    const a=cells(15,30,.95),b=cells(34,31,1),grit=noise(40,40,3,32);
    const big=fill(i=>step(0,.34,a.second[i]-a.first[i])*(a.id[i]>.3 ? 1 : .35)),small=fill(i=>step(0,.4,b.second[i]-b.first[i]));
    return {relief:7,h:fill(i=>Math.max(big[i]*(.6+.4*a.id[i]),small[i]*(.2+.28*b.id[i]))),
      tone:fill(i=>{
        const top=big[i]*(.6+.4*a.id[i])>small[i]*(.2+.28*b.id[i]);
        return (top ? .5+.45*a.id[i] : .38+.4*b.id[i])*(.62+.38*(top ? big[i] : small[i]))+.14*(grit[i]-.5);
      })};
  },
  soil() {
    const wide=noise(3,3,6,33,.6),clod=noise(14,14,5,34,.62),{first,id}=cells(22,35,1);
    const pebble=fill(i=>id[i]>.72 ? step(.34,.12,first[i]) : 0);
    return {relief:5.5,h:even(fill(i=>.35*wide[i]+.6*clod[i]+.25*pebble[i])),
      tone:even(fill(i=>.62+.5*(clod[i]-.5)+.4*(wide[i]-.5)+.22*pebble[i]))};
  },
  sand() {
    const warp=noise(3,2,5,36,.5),grain=noise(128,128,2,37,.8),wide=noise(2,2,4,38);
    const ripple=fill((i,_x,y)=>.5+.5*Math.sin((y/N*13+warp[i]*3.2)*6.28318));
    return {relief:2.6,h:fill(i=>.62*Math.pow(ripple[i],1.4)+.1*grain[i]+.2*wide[i]),
      tone:fill(i=>.8+.12*(ripple[i]-.5)+.2*(grain[i]-.5)+.12*(wide[i]-.5))};
  },
  leaves() {
    const {h,tone}=foliage(900,41);
    return {relief:7,h,tone:even(tone,.4)};
  },
  grass() {
    const {h,tone}=strokes(15000,24,39),wide=noise(3,3,5,40,.55),dry=noise(7,7,4,41);
    return {relief:4.2,h:even(h),tone:even(fill(i=>(.24+.72*tone[i])*(.82+.5*(wide[i]-.5))+.1*(dry[i]-.5)))};
  },
  snow() {
    const drift=noise(3,3,5,42,.45),grain=noise(100,100,3,43,.7);
    return {relief:2.4,h:fill(i=>.85*drift[i]+.1*grain[i]),tone:even(fill(i=>.94+.1*(drift[i]-.5)+.05*(grain[i]-.5))),
      rough:fill(i=>.72+.4*grain[i])};
  },
  planks() {
    const grain=noise(3,64,4,44,.62),long=noise(2,20,4,45,.6),rows=6;
    const id=new Float32Array(area),h=fill((i,x,y)=>{
      const v=y*rows/N,row=Math.floor(v),cut=hash(row,2,46),u=fract(x/N+cut);
      id[i]=hash(row,1,47);
      const gap=Math.min(Math.min(fract(v),1-fract(v))*N/rows,Math.min(u,1-u)*N);
      return step(.5,4,gap)*(.75+.18*(grain[i]-.5)+.08*id[i]);
    });
    // Each board comes from another part of the tree.
    const ring=fill((_i,x,y)=>{
      const k=Math.floor(y*rows/N),other=((y+k*97)&M)*N+((x+k*211)&M);
      return .6*long[other]+.4*grain[other];
    });
    return {relief:2.4,h,tone:fill(i=>step(-.1,.6,h[i])*(.68+.24*(id[i]-.5)+.62*(ring[i]-.5))),rough:fill(i=>.8+.3*(ring[i]-.3))};
  },
  bark() {
    const warp=noise(5,2,5,48,.55),ridge=noise(14,3,5,49,.55),fine=noise(40,10,3,50);
    const h=fill(i=>step(.12,.75,1-Math.abs(ridge[i]*2-1)*1.9+.5*(warp[i]-.5))*.85+.16*(fine[i]-.5));
    return {relief:9,h,tone:fill(i=>.38+.44*h[i]+.24*(warp[i]-.5)+.14*(fine[i]-.5))};
  },
  metal() {
    const brush=noise(2,256,2,51,.7),wide=noise(3,3,5,52,.55);
    return {relief:.35,h:fill(i=>brush[i]),tone:fill(i=>.93+.09*(brush[i]-.5)+.08*(wide[i]-.5)),
      rough:fill(i=>.8+.22*(brush[i]-.5)+.5*(wide[i]-.5))};
  },
  plate() {
    const wide=noise(4,4,5,53,.55),scratch=noise(3,200,2,54),side=N/8;
    const h=fill((_i,x,y)=>{
      const cx=Math.floor(x/side),cy=Math.floor(y/side),turn=(cx+cy)%2 ? 1 : -1;
      const u=(fract(x/side)-.5),v=(fract(y/side)-.5);
      const a=(u+turn*v)*.7071,b=(u-turn*v)*.7071;
      return step(1.05,.75,Math.hypot(a/.42,b/.1));
    });
    return {relief:3,h,tone:fill(i=>.82+.12*h[i]+.18*(wide[i]-.5)),rough:fill(i=>.95-.3*h[i]+.4*(wide[i]-.5)+.1*scratch[i])};
  },
  rust() {
    const wide=noise(3,3,7,55,.6),fine=noise(20,20,5,56,.62),run=noise(24,2,4,57);
    const other=fill(i=>step(.46,.56,wide[i]*.72+fine[i]*.2+run[i]*.1));
    return {relief:3.2,h:fill(i=>.5+.12*step(.44,.5,wide[i])*(1-other[i])-.1+other[i]*.55*(fine[i]-.35)),
      tone:fill(i=>other[i]*(.52+.85*(fine[i]-.4)+.3*(run[i]-.5))+(1-other[i])*(.88+.16*(run[i]-.5))),
      other,rough:fill(i=>.5+.5*other[i]),metal:fill(i=>1-other[i])};
  },
  fabric() {
    const wide=noise(4,4,4,58),count=64,side=N/count;
    const id=noise(64,64,1,59);
    const h=fill((_i,x,y)=>{
      const over=(Math.floor(x/side)+Math.floor(y/side))%2;
      const across=Math.sin(fract(x/side)*Math.PI),down=Math.sin(fract(y/side)*Math.PI);
      return over ? .45+.55*across*Math.sqrt(down) : .3+.5*down*Math.sqrt(across);
    });
    return {relief:2.6,h,tone:fill(i=>.42+.42*h[i]+.16*(wide[i]-.5)+.14*(id[i]-.5))};
  },
  leather() {
    const {first,second}=cells(38,60,1),crease=noise(5,6,6,61,.55),wide=noise(3,3,4,62);
    const h=fill(i=>.72*step(0,.32,second[i]-first[i])+.2*crease[i]-.35*step(.03,0,Math.abs(crease[i]-.5)));
    return {relief:2.6,h,tone:fill(i=>.62+.26*h[i]+.26*(wide[i]-.5)),rough:fill(i=>1.05-.24*h[i])};
  },
};

const linear=(hex:string)=>[1,3,5].map(i=>{
  const c=parseInt(hex.slice(i,i+2),16)/255;
  return c<=.04045 ? c/12.92 : ((c+.055)/1.055)**2.4;
});
let table:Uint8Array|undefined;
function shades() {
  if(!table) {
    table=new Uint8Array(4097);
    for(let i=0;i<=4096;i++) {
      const c=i/4096;
      table[i]=Math.round(255*(c<=.0031308 ? c*12.92 : 1.055*c**(1/2.4)-.055));
    }
  }
  return table;
}

/** Whether the picture holds the colours themselves. The others are shades of grey
 * that the colour of the object is multiplied with, so any paint shares one. */
export const surfacePaints=(kind:SurfaceKind)=>'second' in surfaceLooks[kind];

// A few megabytes each. Kept while the three pictures and another colour are drawn.
const maxShapes=4;
const shapes=new Map<SurfaceKind,{paint:Paint;normal:SurfaceMaps['normal'];detail:SurfaceMaps['detail']}>();
function shape(kind:SurfaceKind) {
  let made=shapes.get(kind);
  if(made)return made;
  if(shapes.size===maxShapes)shapes.delete(shapes.keys().next().value!);
  const paint=painters[kind](),{h,relief}=paint;
  const normal=new Uint8Array(area*4),detail=new Uint8Array(area*4);
  for(let y=0,i=0;y<N;y++) {
    const up=((y+1)&M)*N,down=((y-1)&M)*N,far=((y+5)&M)*N,near=((y-5)&M)*N;
    for(let x=0;x<N;x++,i++) {
      const l=(x-1)&M,r=(x+1)&M;
      const dx=(h[y*N+l]-h[y*N+r])*relief,dy=(h[down+x]-h[up+x])*relief;
      const k=127.5/Math.sqrt(dx*dx+dy*dy+1),at=i*4;
      normal[at]=127.5+dx*k;normal[at+1]=127.5+dy*k;normal[at+2]=127.5+k;normal[at+3]=255;
      // Shade what lies lower than its surroundings.
      const around=(h[far+x]+h[near+x]+h[y*N+((x+5)&M)]+h[y*N+((x-5)&M)])*.25;
      detail[at]=255*clamp(1-Math.max(0,around-h[i])*Math.min(2.2,relief*.5));
      detail[at+1]=255*clamp(paint.rough?.[i] ?? 1);
      detail[at+2]=255*clamp(paint.metal?.[i] ?? 1);
      detail[at+3]=255;
    }
  }
  shapes.set(kind,made={paint,normal,detail});
  return made;
}

/** Draw one picture of a surface. */
export function surfaceMap(kind:SurfaceKind,map:keyof SurfaceMaps,color='#ffffff',second?:string):Uint8Array<ArrayBuffer> {
  const made=shape(kind);
  if(map!=='color')return made[map];
  const {tone,other}=made.paint, mixed=surfacePaints(kind);
  const a=mixed ? linear(color) : [1,1,1];
  const b=mixed ? linear(second ?? (surfaceLooks[kind] as SurfaceLook).second!) : a;
  const out=new Uint8Array(area*4),display=shades();
  for(let i=0;i<area;i++) {
    const t=clamp(tone[i])*4096,k=mixed && other ? other[i] : 0,at=i*4;
    for(let c=0;c<3;c++)out[at+c]=display[t*(a[c]+(b[c]-a[c])*k)|0];
    out[at+3]=255;
  }
  return out;
}

const hex=/^#[0-9a-f]{6}$/i;
/** What a texture of the guest names instead of carrying pixels. */
export interface SurfaceRequest { kind:SurfaceKind; map:keyof SurfaceMaps; color?:string; second?:string }
export function validSurfaceRequest(v:unknown):v is SurfaceRequest {
  if(!v || typeof v!=='object')return false;
  const r=v as SurfaceRequest;
  return typeof r.kind==='string' && Object.prototype.hasOwnProperty.call(surfaceLooks,r.kind) &&
    (r.map==='color' || r.map==='normal' || r.map==='detail') &&
    [r.color,r.second].every(c=>c===undefined || typeof c==='string' && hex.test(c));
}
