import {Paint,type Vec3} from './paint.ts'
import {lobe,star,tuft} from './ornament.ts'
import {height,terrace} from '../src/ground.ts'

export const timber='#774437',ebony='#352c36',oak='#c87e47',ivory='#fff2c3',patina='#227473',brass='#e9a440'
export function noise(seed:number) {
  return () => ((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
}
const {cos,sin,PI}=Math,tau=PI*2
export function line(g:Paint,a:Vec3,b:Vec3,sag=.4,r=.04,color=timber) {
  let prev=a
  for(let i=1;i<=7;i++){
    const t=i/7
    const p:Vec3=[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t-4*t*(1-t)*sag,a[2]+(b[2]-a[2])*t]
    g.rod(prev,p,r,color,5);prev=p
  }
}

// Each landing retains its exact walkable rim. Below it, jointed rock slabs
// overhang darker strata and taper into groups of uneven pendant spires.
function seaStack(g:Paint,[cx,cy,cz]:Vec3,rim:Vec3[],rx:number,rz:number,depth:number){
  const roll=noise(Math.round(109*rx+depth)), n=rim.length
  const p=(i:number,r:number,d:number):Vec3=>[cx+rx*r*cos(tau*i/n),cy-d,cz+rz*r*sin(tau*i/n)]
  const fill=(s:number,h:number,rough:number,stagger:number)=>
    rim.map((_,i)=>p(i+stagger,s+rough*(roll()-.5)+.061*cos(i*1.4),depth*h*(.75+.5*roll())))
  const bands=[rim,fill(1.025,.042,.088,.05),fill(.98,.132,.17,-.24),fill(.94,.154,.18,.07),
    fill(.81,.32,.23,.19),fill(.59,.47,.25,-.48),fill(.29,.64,.23,-.26)]
  const colors=['#738279','#4a6468','#9d846f','#645865','#645d70','#384963','#283951']
  const stone=['#34425c','#51546a','#766473','#af8e70']
  const moss=['#245451','#427b55','#76a249','#bdc95c']
  const size=Math.min(1,rx/6)
  for(let i=0;i<n;i++){
    const j=(i+1)%n
    g.tri([cx,cy,cz],rim[j],rim[i],['#728887','#7f9994','#607775'])
    for(let k=0;k<bands.length-1;k++){
      const u=bands[k],v=bands[k+1]
      const light=k===3&&i%4===1?'#968275':colors[k]
      g.quad(u[i],u[j],v[j],v[i],[colors[k],light,colors[k+1],colors[k+1]])
    }
    g.tri(bands[6][i],bands[6][j],[cx-rx*.16,cy-depth*.87,cz],colors[6])
    if(i%2===0){
      const h=depth*(.17+roll()*.27),r=size*(.85+roll())
      const [x,y,z]=p(i,.83+roll()*.09,depth*(.19+.08*roll()))
      lobe(g,[x,y,z],[r,h*.52,r],stone,i,5)
      g.rod([x,y,z],[x-rx*.13,y-h,z-rz*.09],r*.79,'#474960',5,r*.09)
    }
    if(roll()<.27)continue
    const width=(.63+.7*roll())*size
    lobe(g,p(i,1.008,.51*size),[width,.65*size,width],stone,i,5)
    lobe(g,p(i,1.035,.13*size),[width,.38*size,width],moss,i+1,5)
    // The vines grow over the lip, outside the walkable disc.
    for(let b=0;b<3;b++){
      const t=i+roll()-.5,h=size*(1.2+roll()*4),w=(.08+roll()*.17)
      g.quad(p(t-w,1.06,0),p(t+w,1.07,.07),p(t+w*.57,1.14,h*.47),p(t-w*.61,1.14,h*.45),
        [moss[2],moss[3],moss[1],moss[2]])
      g.tri(p(t-w*.61,1.14,h*.45),p(t+w*.57,1.14,h*.47),p(t+.06,1.12,h),[moss[2],moss[1],moss[0]])
    }
  }
}

export function cliff(g:Paint,center:Vec3,rx:number,rz:number,depth:number,quay=false,outcrop=-1) {
  const random=noise(43+outcrop*47)
  const [cx,cy,cz]=center, n=quay?124:32
  const rim:Vec3[]=[]
  if(quay){
    let min=-.86
    while(rx*cos(min) > 8+.56*(-rz*sin(min)-6))min-=.001
    for(let j=0;j<=n;j++){
      const t=min+(PI-min*2)*j/n
      const x=rx*cos(t),z=rz*sin(t)
      rim.push([x,terrace(x,z),z])
    }
    for(const sign of [-1,1]){
      for(let j=0;j<=16;j++){
        const z=-6+(rz*sin(min)+6)*(sign<0?1-j/16:j/16)
        const x=sign*(8+(-6-z)*.56)
        rim.push([x,terrace(x,z),z])
      }
    }
  } else {
    for(let j=0;j<n;j++) {
      const t=tau*j/n
      const r=outcrop<0?1:.91+sin(t*3+outcrop)*.16+.05*sin(t*5)+.16*random()
      rim.push([cx+rx*cos(t)*r,cy,cz+rz*sin(t)*r])
    }
  }
  if(outcrop>=0) {
    const strata=['#3e465c','#585b69','#80685e','#aa8973']
    const moss=['#2a5046','#427055','#67994f','#a6b864']
    // A different erosion pattern on each outcrop. Split hanging roots
    // rather than pulling every radial face to a single central apex.
    const stratum=(scale:number,drop:number,roughness:number,drift:number)=>rim.map(([x,,z])=>{
      const s=scale+.09*random()
      return [cx+(x-cx)*s+drift*rx,cy-depth*(drop+roughness*random()),cz+(z-cz)*s] as Vec3
    })
    const turf=stratum(1,.047,.03,0),ledge=stratum(.91,.19,.1,.025),lip=stratum(.86,.28,.12,-.04)
    const crag=stratum(.56,.44,.22,-.11),roots=stratum(.32,.56,.28,-.13)
    const layers=[rim,turf,ledge,lip,crag,roots]
    const hues=['#587648','#a08970','#826d66','#736478','#464862','#343e56']
    for(let i=0;i<n;i++) {
      const j=(i+1)%n
      g.tri(center,rim[j],rim[i],['#6e9857','#91ad56','#74934c'])
      for(let k=0;k<layers.length-1;k++){
        const a=layers[k],b=layers[k+1]
        g.quad(a[i],a[j],b[j],b[i],[hues[k],hues[k],hues[k+1],hues[k+1]])
      }
      g.tri(roots[i],roots[j],[cx-rx*.13,cy-depth*.72,cz],hues[5])
      const [x,,z]=rim[i]
      lobe(g,[x,cy-.56,z],[2+random()*3,1.8+random(),2.8],moss,i,5)
      if(i%3!==1){
        const [u,y,v]=crag[i]
        const d=depth*(.16+.41*random())
        lobe(g,[u,y+.18*d,v],[3+random()*4,d*.67,4.3],strata,i,5)
        g.rod([u,y,v],[u-random()*rx*.19,y-d,v],3+random()*2,'#434256',5,.45)
      }
      for(let k=0;k<4;k++){
        const a=x+random()*2,b=z+random()*2
        g.tri([a-1.3,cy,b],[a+.71,cy,b+.61],[a*1.05,cy-1.9-random()*8,b*1.05],['#608248','#527248','#255149'])
      }
    }
    for(let i=0;i<8;i++){
      const t=i*2.4,r=.6+random()*2
      lobe(g,[cx+rx*1.21*cos(t),cy-random()*depth*.93,cz+rz*1.17*sin(t)],[r,r*1.62,r],strata,i,5)
    }
    return
  }
  if(!quay)return seaStack(g,center,rim,rx,rz,depth)
  const base=rim.map(([x,y,z])=>[x,y-1-random(),z] as Vec3)
  const edge=rim.map(([x,y,z])=>[x+(x-cx)*.04,y-depth*(.22+.19*random()),z+(z-cz)*.05] as Vec3)
  const root=rim.map(([x,y,z])=>[cx+(x-cx)*.68,y-depth*(.53+.15*random()),cz+(z-cz)*.65] as Vec3)
  const shades=['#80707a','#635971','#9a766b','#735d66','#7e6571','#977466']
  for(let i=0;i<rim.length;i++) {
    const j=(i+1)%rim.length
    g.quad(rim[i],rim[j],base[j],base[i],'#80a545')
    g.quad(base[i],base[j],edge[j],edge[i],shades[i%6])
    g.tri(edge[i],edge[j],root[j],'#544f67').tri(edge[i],root[j],root[i],'#50536e')
    g.tri(root[i],root[j],[cx,cy-depth,cz+4],'#38415e')
    if(random()<.5) {
      const [x,y,z]=edge[i]
      g.rod([x,y,z],[.85*x+.15*cx,y-random()*depth*.4,.85*z+.15*cz],.03*rx,'#4d4d60',5,0)
    }
  }
}
export function quay(shadows:number[][]=[]) {
  const g=new Paint(),random=noise(73)
  const meadow=['#689852','#99c65b','#5f9852','#abba52','#538448','#81b255']
  // Subdivide the slopes along the same contour lines as the walking surface.
  const rows=Array.from({length:43},(_,j)=>Array.from({length:53},(_,i)=>{
    const x=i*2-52,z=j*2-42
    const shade=shadows.some(([a,b])=>Math.hypot(x-a-1,z-b+1)<3.85)
    return {p:[x,terrace(x,z)-.035,z] as Vec3,c:shade?'#477c59':meadow[Math.floor(random()*6)]}
  }))
  for(let j=0;j<42;j++)for(let i=0;i<52;i++){
    const a=rows[j][i],b=rows[j+1][i],c=rows[j+1][i+1],d=rows[j][i+1]
    if(height(false,a.p[0]+1,a.p[2]+1,false)<0)continue
    g.quad(a.p,b.p,c.p,d.p,[a.c,b.c,c.c,d.c])
  }
  cliff(g,[0,0,0],52,42,39,true)
  // Irregular rim from blocks of chalk and moss.
  for(let i=0;i<122;i++){
    const t=i*2.4,x=51*cos(t),z=41*sin(t)
    if(height(false,x,z,false)<0)continue
    const y=terrace(x,z)
    lobe(g,[x,y-2.7,z],[1.9+random()*1.8,3.4,2.8],['#434962','#645969','#856c5d','#b39779'],i,6)
    lobe(g,[x,y-.55,z],[2.2,1.13,2.45],['#365452','#637b4c','#7ca949','#9db751'],i+23,5)
    for(let j=0;j<6;j++){
      const u=x+cos(t)*(1.8+random())+random(),v=z+sin(t)*(1.5+random())+random()
      g.tri([u-.4,y-.2,v],[u+.15,y-.2,v+.28],[u+.09,y-1.5-random()*4,v+.14],['#709c45','#6d914a','#354f43'])
    }
  }
  return g
}
export const paths = [
  [[-11,5],[-17,1],[-20,-3],[-21,-10],[-26,-15],[-33,-18]],
  [[10,6],[18,3],[23,-3],[26,-8],[30,-10],[35,-14],[35,-22]],
  [[-27,-16],[-16,-8],[-10,-3],[0,-3],[12,-3],[18,-5],[26,-8]],
  [[-10,12],[-16,17],[-24,20],[-33,23]],
  [[10,12],[17,16],[26,16],[34,11]]
]
export function walkways() {
  const g=new Paint(),random=noise(24)
  for(const path of paths)for(let i=1;i<path.length;i++){
    const [x,z]=path[i-1],dx=path[i][0]-x,dz=path[i][1]-z
    const d=Math.hypot(dx,dz),n=Math.ceil(d*1.4)
    const point=(t:number,w:number,h=0):Vec3=>{
      const px=x+t*dx+w*dz/d,pz=z+t*dz-w*dx/d
      return [px,terrace(px,pz)+.019+h+paths.indexOf(path)*.006,pz]
    }
    for(let j=0;j<n;j++){
      const s=j/n,e=(j+1)/n
      // Make each road a run of continuous mitred slabs with irregular
      // corners. Keep stones off the dock and out of the neighbours' path.
      const mitre=(q:number)=>{
        const index=q===0?i-2:i+1
        if(index<0||index>=path.length)return 0
        const t=q===0?-1:1
        const u=(path[index][0]-x-q*dx)*t,v=(path[index][1]-z-q*dz)*t
        return (dx*v-dz*u)/(d*Math.hypot(u,v)+dx*u+dz*v)/d
      }
      const start=mitre(0),end=mitre(1)
      const vertex=(q:number,w:number)=>point(q+((1-q)*start+q*end)*w,w)
      const nearRoad=(center:Vec3,radius:number,priorOnly:boolean)=>paths.some((p,index)=>{
        if(p===path||priorOnly&&index>paths.indexOf(path))return false
        return p.some(([a,b],k)=>{
          if(!k)return false
          const u=p[k-1][0]-a,v=p[k-1][1]-b
          const q=Math.max(0,Math.min(1,((center[0]-a)*u+(center[2]-b)*v)/(u*u+v*v)))
          return Math.hypot(a+u*q-center[0],b+v*q-center[2])<radius
        })
      })
      for(let k=-2;k<2;k++){
        const l=k*.84,r=l+.84,center=vertex((s+e)/2,(l+r)/2)
        if(Math.abs(center[0])<12.4&&center[2]<15||nearRoad(center,1.62,true))continue
        const c=['#c89a66','#cc9961','#d2ac7a','#d8ab6b','#ae825a'][Math.floor(random()*5)]
        const a=vertex(s,l),b=vertex(e,l),f=vertex(e,r),h=vertex(s,r)
        const inset=(p:Vec3,q:Vec3,t:number):Vec3=>[p[0]+(q[0]-p[0])*t,p[1]+(q[1]-p[1])*t+.022,p[2]+(q[2]-p[2])*t]
        const A=inset(a,f,.06*random()+.025),B=inset(b,h,.04),F=inset(f,a,.05),H=inset(h,b,.04)
        g.quad(A,B,F,H,[c,c,k===1?'#9c794e':'#eac288',k===-2?'#aa784a':c])
        g.quad(a,A,H,h,'#a5794c').quad(a,b,B,A,'#896042').quad(b,f,F,B,'#debd89').quad(f,h,H,F,c)
        if(k===-2||k===1){
          const sign=k===1?1:-1
          const p=vertex(s,sign*(1.77+random()*.29))
          if(nearRoad(p,1.89,false))continue
          if(random()<.45)tuft(g,p,.15+random()*.22,j)
          else g.orb(p,[.09+random()*.13,.09,.18],j%2?'#c09f78':'#9e865e',5,3)
        }
      }
    }
  }
  return g
}
export function orchard() {
  const g=new Paint(),random=noise(3812)
  for(let i=0;i<2200;i++) {
    const x=random()*102-51,z=random()*82-41,y=height(false,x,z,false)
    if(y<0 || Math.abs(x)<15&&z<19 || Math.abs(x+22)<5&&Math.abs(z+10)<4)continue
    const path=paths.some(p=>p.some(([a,b],j)=>{
      if(!j)return false
      const dx=p[j-1][0]-a,dz=p[j-1][1]-b
      const t=Math.max(0,Math.min(1,((x-a)*dx+(z-b)*dz)/(dx*dx+dz*dz)))
      return Math.hypot(x-a-t*dx,z-b-t*dz)<2.2
    }))
    if(path)continue
    const flower=random()<.26
    for(let j=0;j<4;j++){
      const c=flower?'#628445':j%2?'#c4d754':'#92b04b'
      const u=x+sin(j)*.21,v=z+cos(j)*.21
      g.tri([u-.08,y-.048,v],[u+.08,y-.048,v+.11],[u+.31*sin(j),y+random()*.43+.12,v+.15*cos(j)],['#385742','#4c874b',c])
    }
    if(flower) {
      const c=['#f9e75a','#fff6cf','#ff8861','#a873cc'][i%4]
      g.orb([x,y+.38,z],[.185,.13,.18],c,5,3)
      g.orb([x+.21,y+.27,z+.19],[.14,.09,.14],c,5,3)
    }
  }
  return g
}
export function tree(russet:boolean) {
  const stem=new Paint(),crown=new Paint()
  const tones=russet ? ['#833934','#be5223','#ed9033','#ffd65d'] : ['#225248','#387044','#82a331','#cddc60']
  const leaves=russet ? ['#98462c','#c75f21','#ed9232','#ffbf55'] : ['#21534d','#34714e','#588f45','#9ec851']
  stem.rod([0,-.45,0],[.22,1.34,0],.38,'#664137',8,.21)
  stem.rod([.22,1.3,0],[-.14,3.47,.32],.24,'#694135',7,.14)
  for(let i=0;i<7;i++){
    const x=cos(i*2.4),z=sin(i*2.4),y=2.43+i*.36
    const joint:Vec3=[x*1.18,y-.62,z*.96]
    stem.rod([.21,1.23+i*.19,.08],joint,.148,timber,6,.1)
      .rod(joint,[x*1.58,y+.24,z*1.29],.1,timber,5,.035)
      .rod(joint,[x*.94+.44*z,y+.43,z*1.51-.44*x],.085,timber,5,.021)
      .rod([0,.43,0],[x*.98,-.09,z*.98],.187,'#674939',5,.056)
    tuft(stem,[x*.64,.04,z*.64],.32+.16*cos(i),i)
    lobe(crown,[x*1.42,y-1.77,z*1.24],[1.47,.92,1.3],i<4?leaves:tones,i)
    for(let j=0;j<3;j++){
      const a=i*2.4-.45+j*.6,u=x*1.45+cos(a),v=z*1.3+sin(a)
      lobe(crown,[u,y-1.73+.37*sin(i+j),v],[.62,.62,.67],j===1?leaves:tones,i+j,5)
      for(let k=0;k<6;k++){
        const t=k*2.4+i,r=u+.52*cos(t),s=v+.54*sin(t),h=y-1.42+.28*cos(i+k)
        crown.tri([r,h,s],[r-.15,h-.06,s+.13],[r+.35*cos(t),h-.29,s+.29*sin(t)],tones[k%3+1])
      }
    }
  }
  lobe(crown,[0,3.36,0],[1.79,1.16,1.56],tones,15,9)
  return stem.child(crown,[0,2,0],{Breeze:{rotation:[[0,0,0,-1.8],[2,1.3,0,2],[4,0,0,-1.8]]}})
}
export function boards(width:number,depth:number,rails:boolean) {
  const g=new Paint(),random=noise(48)
  const n=Math.ceil(depth*1.95)
  g.box([0,-.31,0],[width,.51,depth],timber)
  for(let j=0;j<n;j++) {
    const z=(j+.5)*depth/n-depth/2
    const w=width/Math.ceil(width/4)
    const offset=rails?0:(j%3)*.32
    for(let i=0;i<Math.ceil(width/4)+(offset>0?1:0);i++){
      const l=Math.max(-width/2,-width/2+w*(i-offset))+.011
      const r=Math.min(width/2,-width/2+w*(i+1-offset))-.011
      const a=z-depth/n/2+.012,b=z+depth/n/2-.012
      const hue=['#af7150','#ab704b','#b77d51','#b5764b','#b77d54'][Math.floor(random()*5)]
      const v=(t:number,f:number,h=.01):Vec3=>[l+t*(r-l),h,a+(b-a)*f]
      const outer=Math.max(Math.abs(l),Math.abs(r))>width/2-.06
      const shade=outer?'#694437':'#925e46'
      g.box([(l+r)*.5,-.058,z],[r-l,.094,b-a],'#5a3936')
      g.quad(v(0,0,-.016),v(.006,.04),v(.994,.04),v(1,0,-.016),'#d7a26a')
      g.quad(v(0,1,-.016),v(.006,.96),v(.994,.96),v(1,1,-.016),timber)
      g.quad(v(.006,.04),v(.006,.96),v(.48,.96),v(.48,.04),[shade,hue,hue,'#cf8955'])
      g.quad(v(.48,.04),v(.48,.96),v(.994,.96),v(.994,.04),['#cf8955',hue,shade,hue])
      // Split grain, knots and scuffs in the salt-worn decking.
      for(let k=0;k<6;k++){
        const t=random()*.56,f=.16+k*.127
        const c=k%3?hue:'#d3915e'
        g.tri(v(t,f,.014),v(t+.08,f+.038,.014),v(t+.41,f+.036,.014),[c,k%2?'#995b3f':'#de9c69',hue])
      }
      if(random()<.43){
        const t=.2+random()*.6
        g.quad(v(t-.09,.5,.015),v(t,.59,.015),v(t+.12,.46,.015),v(t,.41,.015),[hue,'#8e5e45',hue,'#764335'])
      }
      for(const x of [l+.12,r-.12])g.rod([x,.007,z],[x,.018,z],.031,ebony,5)
    }
  }
  if(!rails){
    star(g,0,.027,width>20?6.58:-2.32,width>20?2.57:1.65)
    for(const s of [-1,1]){
      const x=s*(width/2-.76)
      for(const t of [-1,1]){
        const z=t*(depth/2-.91)
        // Binding twine loops around the corner bollards.
        const at=(j:number,r:number,y:number):Vec3=>[x+cos(j*PI/9)*r,y,z+sin(j*PI/9)*r]
        for(let j=0;j<54;j++){
          const r=.36+.086*Math.floor(j/18)
          g.rod(at(j,r,.071),at(j+1,r,.071),.049,j%2?'#e0af69':'#bf844d',4)
        }
        g.rod([x,0,z],[x,.43,z],.145,patina)
        g.rod([x,.38,z],[x,.46,z],.23,brass)
      }
    }
  }else{
    for(const s of [-1,1])for(const u of [.16,.25]){
      const x=s*(width*.5-u)
      g.box([x,.017,0],[.038,.01,depth-.026],u>.2?brass:patina)
    }
  }
  for(const s of [-1,1]){
    const x=s*(width/2-.12)
    g.box([x,.01,0],[.3,.15,depth],timber)
    const count=Math.ceil(depth/3.5)
    for(let i=0;i<=count;i++) {
      const z=i*depth/count-depth/2
      if(!rails&&i>0&&i<count-1)continue
      g.rod([x,-1.3,z],[x,1,z],.18,timber)
      g.rod([x,.97,z],[x,1.12,z],.195,brass)
      if(rails&&i>0)line(g,[x,.96,z-depth/count],[x,.96,z],.18,.052,ivory)
    }
  }
  return g
}
export function cottage(roof:string,loom:boolean) {
  const g=new Paint(), random=noise(13)
  g.box([0,1.78,0],[6,4.48,5.8],roof===patina?'#e0c8a7':loom?'#ffe2b0':'#edbd82')
  g.box([0,.42,0],[6.21,.85,6.1],timber)
  for(const s of [-1,1]){
    g.tri([-3,4,s*2.9],[3,4,s*2.9],[0,6.5,s*2.9],ivory)
    for(const x of [-2.94,0,2.94])g.box([x,2.1,s*2.94],[.21,4.17,.21],timber)
    for(const y of [1,3.7,4])g.box([0,y,s*2.935],[6.26,.18,.18],timber)
    for(const z of [-2.9,0,2.9])g.box([s*3,2,z],[.24,4.35,.23],timber)
    for(const y of [1,3.7])g.box([s*3,y,0],[.16,.2,6],timber)
    // Leaded side windows, carved shutters and projecting eave braces.
    for(const t of [-1,1]){
      const q=(y:number,z:number,r=3.018):Vec3=>[s*r,y,z*t]
      g.quad(q(1,.13),q(1,2.79),q(3.69,2.79),q(3.69,.13),['#d3a16e',ivory,'#a87757','#85533d'])
      g.box(q(2.18,1.49,3.06),[.1,1.65,1.34],timber)
      for(const a of [-1,1])for(const b of [-1,1]){
        const y=2.18+a*.371,z=1.49+b*.292
        g.quad(q(y-.32,z-.242,3.12),q(y-.32,z+.242,3.12),q(y+.32,z+.242,3.12),q(y+.32,z-.242,3.12),
          ['#ed974b','#ffce65','#fff4b8','#ffeb99'])
      }
      for(const a of [-1,1]){
        g.box(q(2.18,1.49+a*.94,3.09),[.1,1.63,.48],patina)
        for(let j=0;j<7;j++)g.box(q(1.59+j*.2,1.49+a*.94,3.15),[.051,.078,.41],'#44918b')
      }
      g.box(q(1.3,1.49,3.17),[.48,.17,1.67],oak)
      g.rod(q(2.79,2.79,3.08),q(3.76,2.79,3.69),.115,timber,5)
      for(let j=0;j<6;j++){
        const z=1.22+j*.48
        g.box(q(.46,z-1,3.11),[.16,.6,.45],j%2?'#876857':'#93705e')
      }
    }
    g.box([s*3.61,3.68,0],[.24,.28,7.46],timber)
    g.box([s*3.73,3.79,0],[.13,.103,7.37],patina)
    for(let k=0;k<7;k++){
      const x=.3+.51*k,y=6.67-x*.8
      g.box([s*x,y,0],[.74,.28,7.3],roof,[0,0,-s*38.5])
      for(let j=0;j<7;j++)if(random()<.6)g.box([s*x,y+.164,j-3],[.6,.09,.96],random()<.5?(roof===patina?'#256263':'#bd5735'):roof,[0,0,-s*38.5])
    }
    for(const z of [-3.54,3.54]) {
      g.box([1.86*s,5.26,z*1.04],[5,.36,.22],timber,[0,0,-s*37])
      g.box([1.86*s,5.41,z*1.04+s*.03],[4.97,.09,.25],brass,[0,0,-s*37])
    }
    for(const z of [-3,3]) {
      g.box([s*1.83,2.19,z],[1.38,1.49,.13],patina)
      for(let i=0;i<4;i++)g.box([s*1.83+(i%2-.5)*.51,2.19+(i<2?-.33:.33),z*1.026],[.44,.55,.1],'#ffd771')
      g.box([s*1.83,1.46,z*1.07],[1.68,.29,.49],timber)
      for(let i=0;i<5;i++)g.orb([s*1.83-.58+i*.29,1.68,z*1.085],[.18,.22,.18],i%2?'#f86254':'#7eb942',5,3)
    }
    g.box([0,1.3,3*s],[1.49,2.6,.28],patina)
    for(const a of [-1,1]){
      g.box([a*.84,1.4,3.03*s],[.17,2.8,.38],timber)
      g.rod([a*2.74,3.58,3.06*s],[a*2.08,4.71,3.06*s],.105,timber,5)
      g.rod([a*.65,4.1,3.05*s],[a*1.41,5.21,3.05*s],.095,timber,5)
      g.box([a*.35,1.27,3.15*s],[.51,1.6,.04],'#175b58')
    }
    g.box([0,2.73,3.1*s],[2.14,.17,.59],timber)
    g.orb([.45,1.28,3.2*s],[.09,.09,.08],brass)
    for(const y of [.28,2.32])g.box([0,y,3.16*s],[1.52,.14,.096],brass)
    g.rod([0,4.92,2.92*s],[0,4.92,3.1*s],.61,timber,12)
    g.rod([0,4.92,3.1*s],[0,4.92,3.14*s],.47,'#ffc562',12)
  }
  g.box([0,6.71,0],[.43,.32,7.85],patina)
  g.box([-2.02,5.8,-1.67],[.72,2.44,.76],'#965444')
  g.box([-2.02,7,-1.67],[.94,.33,.93],ebony)
  for(const s of [-1,1]){
    g.rod([0,6.65,s*3.58],[0,7.34,s*3.58],.11,timber,6,.069)
    g.orb([0,7.18,s*3.58],[.18,.23,.18],brass)
    g.rod([0,7.3,s*3.58],[0,7.66,s*3.58],.081,brass,5,0)
  }
  // Salt-tolerant flowering beds tuck underneath the projecting windows.
  for(const s of [-1,1])for(const t of [-1,1]){
    const x=s*1.97,z=t*3.23
    g.box([x,.13,z],[1.84,.48,.57],patina)
    g.box([x,.36,z],[1.89,.074,.62],oak)
    for(let j=0;j<9;j++){
      const u=x-.8+j*.2,h=.63+random()*.35
      tuft(g,[u,.38,z],.39+random()*.17,j)
      const c=j%3===0?ivory:roof===patina?'#f97548':'#ffc342'
      g.rod([u,.37,z],[u,h,z+.096],.016,'#588342',4)
      g.orb([u,h,z+.096],[.148,.104,.14],c,5,3)
      g.orb([u,h+.06,z+.106],[.061,.061,.061],brass,5,3)
    }
  }
  if(loom) {
    for(let i=-4;i<=4;i++){
      const x=i*.81,c=i%2?'#f86c23':'#ffb735'
      g.box([x,3.72,5],[.815,.17,4.6],c,[14,0,0])
      g.orb([x,3.12,7.19],[.41,.39,.14],c,7,4)
      g.quad([x,3.27,7.34],[x+.13,3.06,7.34],[x,2.84,7.34],[x-.13,3.06,7.34],i%2?ivory:patina)
    }
    for(const x of [-3.54,3.54])g.rod([x,0,7],[x,3.41,7],.093,timber)
    // A hanging guild sign and coloured skeins beneath the striped awning.
    for(const s of [-1,1]){
      const x=s*3.54
      g.rod([x,2.21,7],[x,2.32,7],.15,brass,6)
      g.rod([x,1.39,7],[x,1.44,7],.15,brass,6)
      g.rod([x,.11,7],[x,.41,7],.16,patina,6)
      g.box([x,2.71,6],[.12,.16,1.97],timber)
      for(const z of [5.57,6.3])g.rod([x,2.68,z],[x,2.11,z],.025,brass,5)
      g.box([x,1.95,5.94],[.14,.76,1.13],patina)
      for(const z of [5.67,5.94,6.21])g.rod([x-.081,1.96,z],[x+.082,1.96,z],.125,ivory,6)
    }
    // A timber frame and five coloured warps behind the listening station.
    for(let i=0;i<14;i++)g.rod([-1.27+i*.2,.43,3.8],[-1.27+i*.2,2.48,4.2],.069,i%2?patina:ivory,4)
    for(const y of [.4,2.45])g.rod([-1.61,y,3.8], [1.61,y,3.8],.14,oak)
  }
  return g
}
