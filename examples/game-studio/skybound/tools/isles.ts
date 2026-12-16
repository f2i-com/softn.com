import {Paint,type Vec3} from './paint.ts'
import {lobe,star,tuft} from './ornament.ts'
import {noise,cliff,brass,timber,oak,ivory,patina,ebony,line} from './scenic.ts'

const {sin,cos,PI}=Math, stone='#758596', shade='#34445b', marble='#d6d7c4'
export function farIsle(lighthouse=false,variant=3) {
  const g=new Paint(),rnd=noise(281+variant*31)
  const rx=[24,32,17,29][variant],rz=[19,14,22,23][variant]
  cliff(g,[0,0,0],rx,rz,[29,18,45,37][variant],false,variant)
  const trees=['#205254','#2c6864','#488357','#658f57']
  for(let i=0;i<37;i++) {
    const t=i*2.4,r=.24+rnd()*.52
    const x=cos(t)*rx*r,z=sin(t)*rz*r
    if(lighthouse&&Math.hypot(x,z)<8)continue
    const h=2.6+rnd()*(variant===0?9:5)
    g.rod([x,-.2,z],[x,h*.73,z],h*.044,timber,4)
    for(let j=0;j<3;j++)
      g.rod([x,h*(.18+j*.19),z],[x,h*(.68+j*.16),z],h*(.25-.053*j),trees[j+i%2],6,0)
  }
  if(variant===1) {
    // A ruined aqueduct spanning two groups of pines.
    for(let i=-2;i<=2;i++){
      const x=i*7.3
      g.rod([x,0,0],[x,11,0],1.69,stone,7,1.2)
      g.rod([x,9,0],[x,10,0],1.76,marble,7)
      if(i===2)break
      const p=(k:number):Vec3=>[x+3.65+3.65*cos(k*PI/8),8.7+4.8*sin(k*PI/8),0]
      for(let k=0;k<8;k++)g.rod(p(k),p(k+1),.84,stone,5)
    }
  } else if(variant===0||variant===2) {
    // Layered columnar rock pinnacles left by the shattering.
    for(let i=0;i<8;i++){
      const x=cos(i*2.4)*i*1.5,z=sin(i*2.4)*i*1.31
      const h=(variant===0?16:29)*(1-.11*i)+rnd()*3
      g.rod([x,-.32,z],[x-1.8,h*.76,z],5.24,'#736679',6,2.57)
      g.rod([x-1.8,h*.76,z],[x-2.37,h,z],2.57,'#a69287',6,.71)
      g.rod([x-2.31,h*.89,z],[x-2.52,h+.41,z],1.53,variant===2?ivory:'#8ba05d',6,.52)
    }
  } else {
    for(let i=0;i<3;i++) {
      const x=6*i-7
      g.box([x,2,9],[4,4,4],ivory)
      g.rod([x,4,9],[x,7,9],3.5,'#c36328',5,0)
    }
  }
  if(lighthouse) {
    for(let i=0;i<5;i++)g.rod([0,i*7,0],[0,(i+1)*7,0],7-i*.61,i%2?'#a84a38':ivory,12,6.39-i*.61)
    g.rod([0,35,0],[0,36,0],7,shade,14)
    g.rod([0,36,0],[0,42,0],4,ebony,10)
    g.rod([0,42,0],[0,49,0],6,patina,12,0)
  }
  return g
}
export function mill() {
  const g=new Paint()
  g.rod([0,-.7,0],[0,10.2,0],3.1,'#efd3a3',12,2.1)
  g.rod([0,10.3,0],[0,14.3,0],3.39,'#d97137',12,0)
  for(const y of [1,4,9.7]){
    const r=3.16-y*.09
    g.rod([0,y,0],[0,y+.31,0],r,timber,12)
    g.rod([0,y+.31,0],[0,y+.41,0],r,brass,12)
  }
  for(let i=0;i<12;i++){
    const s=sin(i*PI/6),c=cos(i*PI/6)
    g.rod([3.12*c,0,3.12*s],[2.14*c,10,2.14*s],.112,timber,6)
    if(i%2)g.rod([2.3*c,6.5,2.3*s],[2.72*c,6.5,2.72*s],.53,patina,10)
  }
  // Weatherboard gallery, cornice, patinated cap, gold roof ribs.
  const at=(j:number,r:number,y:number):Vec3=>[r*cos(j*PI/6),y,r*sin(j*PI/6)]
  for(let i=0;i<12;i++){
    const a=at(i,3.26,4.18),b=at(i+1,3.26,4.18)
    g.quad(a,b,at(i+1,2.47,4.18),at(i,2.47,4.18),i%2?oak:timber)
    g.rod(a,at(i,3.26,5.05),.051,timber,5)
    g.rod(at(i,3.26,5.05),at(i+1,3.26,5.05),.065,brass,5)
    g.rod(at(i,2.84,3.24),a,.096,timber,5)
    g.rod(at(i,3.39,10.31),at(i,.17,14.16),.063,brass,5)
    if(i%2)g.rod(at(i,2.7,6.5),at(i,2.75,6.5),.384,'#ffde79',10)
  }
  g.rod([0,10.07,0],[0,10.34,0],3.39,patina,12)
  g.rod([0,13.55,0],[0,14.32,0],.7,patina,12,.16)
  g.rod([0,14.25,0],[0,15.51,0],.071,brass,6)
  g.orb([0,14.53,0],[.24,.31,.24],brass)
  g.tri([0,15.5,0],[1.48,15.19,0],[0,14.9,0],'#d45038')
  g.box([0,1.45,3.08],[1.86,2.9,.4],patina)
  for(const s of [-1,1]){
    g.box([s*.96,1.49,3.07],[.16,2.98,.49],timber)
    g.box([s*.43,1.45,3.29],[.68,2.21,.05],'#1b5557')
    g.orb([s*.19,1.39,3.34],[.082,.082,.082],brass)
    for(const y of [.31,2.56])g.box([s*.64,y,3.34],[.56,.09,.068],oak)
  }
  g.box([0,2.99,3.07],[2.4,.18,.81],timber)
  g.rod([0,8,1],[0,8,3.94],.44,timber,9)
  return g
}
export function windVanes() {
  const g=new Paint()
  for(let i=0;i<4;i++){
    const p=(a:number,b:number,z=0):Vec3=>[a*cos(i*PI/2)-b*sin(i*PI/2),a*sin(i*PI/2)+b*cos(i*PI/2),z]
    g.rod(p(0,0),p(7,0),.14,timber,5)
    for(let j=0;j<7;j++){
      const d=j*.72+1.8
      g.quad(p(d,0),p(d+.72,0),p(d+.72,1.72,.39),p(d,1.72,.39),j===5?'#e26937':ivory)
      g.rod(p(d,1.72,.39),p(d+.72,1.72,.39),.041,oak,4)
      g.rod(p(d,0),p(d,1.72,.39),.063,oak,4)
    }
  }
  g.rod([0,0,0],[0,0,.21],1.06,patina,12)
  for(let i=0;i<8;i++)g.orb([.87*cos(i*PI/4),.87*sin(i*PI/4),.24],[.082,.082,.08],brass,5,3)
  return g.orb([0,0,.13],[.72,.72,.72],brass)
}
export function trolley() {
  const g=new Paint()
  for(let i=0;i<5;i++)g.box([i*.44-.88,.71,0],[.435,.26,3],i%2?timber:oak)
  for(const x of [-1.13,1.13]){
    for(const z of [-1,1]){
      g.rod([x-.13,.5,z],[x+.13,.5,z],.49,ebony,10)
      g.rod([x-.16,.5,z],[x+.16,.5,z],.32,oak)
    }
    g.rod([x,.7,1],[x,1.2,3],.075,timber)
    g.box([x,.97,0],[.085,.62,2.98],timber)
  }
  for(let i=0;i<3;i++){
    g.rod([i-1,1,0],[i-1,1,-1],.34,'#e2924b')
    g.rod([i-1,1,-.72],[i-1,1,-.81],.35,ivory)
  }
  return g
}
export function lantern(){
  const g=new Paint()
  g.rod([0,-.07,0],[0,.28,0],.24,patina,7,.17)
  g.rod([0,.27,0],[0,.32,0],.19,brass)
  g.rod([0,1.9,0],[0,2.34,0],.116,patina,7,.24)
  g.rod([0,2.95,0],[0,3,0],.315,brass,7)
  g.rod([0,-.3,0],[0,2.54,0],.114,timber)
  g.rod([0,2.34,0],[0,2.43,0],.31,brass)
  g.rod([0,2.43,0],[0,3,0],.224,'#ef9335',6)
  g.rod([0,3,0],[0,3.42,0],.47,patina,6,.04)
  g.orb([0,3.43,0],[.09,.13,.09],brass,6,4)
  for(const s of [-1,1])for(const t of [-1,1])g.rod([s*.21,2.43,t*.21],[s*.24,3,t*.24],.025,ebony,4)
  return g
}
export function waterfall() {
  const g=new Paint()
  const random=noise(96)
  const p=(i:number,t:number):Vec3=>[i*.37-3+.15*sin(3*i+t)*t,-t*t*(21+sin(i*.5)*2.6)-.036*cos(i),-1+2*t+1.12*(1-Math.exp(-11*t))+.13*sin(i)]
  const hues=['#0f888e','#7cdae3','#44c7d9','#549fcd','#6ce5e3']
  for(let i=0;i<16;i++){
    const color=(j:number,k:number)=>k===0?'#dbffff':k<5?hues[j%5]:'#cfeffc'
    for(let j=0;j<5;j++){
      const a=j/5,b=(j+1)/5
      g.quad(p(i,a),p(i+1,a),p(i+1,b),p(i,b),[color(i,j),color(i+1,j),color(i+1,j+1),color(i,j+1)])
    }
    for(let j=0;j<6;j++){
      const t=random()*.8,[x,y,z]=p(i,t)
      g.tri([x,y,z+.18],[x+.074,y,z+.18],[x+.024,y-1-random()*4,z+.49],['#beffff','#ffffff','#92dadf'])
      const d=.09+random()*.22
      g.orb([x+random()*.48,y-.24,z+.3+random()*.5],[d*.51,d*1.39,d*.56],'#d8fcff',5,3)
    }
    g.orb([i*.37-3,0,-.04],[.39,.19,.38],i%2?'#dbffff':'#93e4f3',6,4)
  }
  return g
}
export function chamber() {
  const g=new Paint()
  cliff(g,[0,-.11,0],9.3,9,31)
  const p=(t:number,r:number,y:number):Vec3=>[sin(t)*r,y,cos(t)*r]
  const random=noise(247)
  star(g,0,.037,0,4.31)
  for(let i=0;i<32;i++) {
    const a=i*PI/16,b=(i+1)*PI/16
    for(let j=0;j<7;j++) {
      const r=.03+j*1.14,d=r+1.128,c=['#688188','#728b90','#8d9694','#8fa49e'][Math.floor(random()*4)]
      const u=a+j%2*.09,v=b+j%2*.09-.002
      const inset=j===6?'#405560':j===0?'#3c5962':c
      const pale=j===6?'#46565e':j===0?'#56727d':'#a6b2a9'
      g.quad(p(u,r,0),p(u,d,0),p(v,d,0),p(v,r,0),[c,inset,pale,c])
      for(let k=0;k<4;k++){
        const t=u+.03+.096*random(),q=r+.17+.86*random()
        g.tri(p(t,q,.003),p(t+.021,q+.026,.003),p(t+.034,q+.15,.003),[c,inset,k%2?'#677e80':'#94a39e'])
      }
    }
    for(const r of [1.29,1.72,4.25,6.47,7.29,7.8])g.quad(p(a,r,.018),p(a,r+.044,.018),p(b,r+.044,.018),p(b,r,.018),brass)
    g.quad(p(a,6.51,.013),p(a,7.29,.013),p(b,7.29,.013),p(b,6.51,.013),'#204654')
    const m=(a+b)*.5
    g.quad(p(a,6.9,.019),p(m,7.22,.019),p(b,6.9,.019),p(m,6.58,.019),['#9c6a3e',brass,'#c99d6f',ivory])
    g.quad(p(a+.04,6.9,.021),p(m,7.09,.021),p(b-.04,6.9,.021),p(m,6.71,.021),patina)
    if(i%2===0){
      g.tri(p(a-.07,4.02,.016),p(a,5.96,.016),p(a,4.27,.016),'#385868')
      g.tri(p(a+.07,4.02,.016),p(a,5.96,.016),p(a,4.27,.016),brass)
    }
    if(i<2||i>29||Math.abs(i-15.5)<2.5||Math.abs(i-5.5)<1.5)continue
    g.quad(p(a,8.25,0),p(b,8.25,0),p(b,8.25,4.56),p(a,8.25,4.56),'#202d42')
    // Stone courses and fluted buttresses also face the approaching ship.
    for(let k=0;k<6;k++){
      const h=.73*k,l=a+.002,r=b-.002
      g.quad(p(l,8.29,h),p(r,8.29,h),p(r,8.29,h+.70),p(l,8.29,h+.70),
        ['#44546b','#46596b',(i+k)%3?'#657680':'#77878e','#5f7180'])
    }
    for(const h of [.34,3.92,4.36])
      g.quad(p(a,8.34,h),p(b,8.34,h),p(b,8.34,h+.18),p(a,8.34,h+.18),[shade,brass,marble,marble])
    if(i%2===0){
      g.rod(p(a,8.47,-.13),p(a,8.47,4.57),.43,stone,6,.24)
      g.rod(p(a,8.47,3.87),p(a,8.47,4.31),.31,brass,6,.41)
      g.rod(p(a,8.47,4.31),p(a,8.47,4.54),.41,marble,6,.33)
    }
    for(let k=0;k<3;k++)tuft(g,p(a+.06*k,8.83,-.09),.32+.14*sin(i*3+k),i+k)
    for(let j=0;j<8;j++){
      const y=j*.57,r=8.02+random()*.057
      const tone=['#496274','#43596b','#4c6674','#405267'][(i+j)%4]
      g.quad(p(a,r,y),p(b-.002,r,y),p(b-.002,r,y+.55),p(a,r,y+.55),['#354856',tone,tone,'#70808d'])
      g.quad(p(a,r,y+.55),p(b,r,y+.55),p(b,r+.12,y+.57),p(a,r+.12,y+.57),stone)
    }
    for(const y of [.13,1.14,4.22]){
      g.quad(p(a,7.87,y),p(b,7.87,y),p(b,7.87,y+.21),p(a,7.87,y+.21),['#6b665c','#9c7355','#c3aa7c','#dcbc7c'])
      g.quad(p(a,7.87,y+.21),p(b,7.87,y+.21),p(b,8.23,y+.21),p(a,8.23,y+.21),stone)
    }
    g.quad(p(a,7.88,4.55),p(b,7.88,4.55),p(b,8.8,4.55),p(a,8.8,4.55),stone)
    for(let j=0;j<5;j++){
      const c=a+.16*random(),d=7.33+.43*random()
      tuft(g,p(c,d,.022),.23+.42*random(),i+j)
      lobe(g,p(c+.026,d,.034),[.26,.22,.21],['#344259','#44605f','#5e835a','#9c9d64'],i+3*j,5)
    }
    if(i%2)continue
    // Velvet pennants join each archivolt to its matching pavement lozenge.
    const hang=(x:number,y:number):Vec3=>p(b+x*.084,7.72-.097*cos(6*x+1.4*y),y)
    for(let j=0;j<6;j++){
      const u=j/3-1,v=u+1/3
      const edge=(k:number)=>1.47+.71*Math.abs(k)
      g.quad(hang(u,edge(u)),hang(v,edge(v)),hang(v,5.64),hang(u,5.64),
        j===0||j===5?[brass,ivory,'#996739',brass]:['#0f414a','#1b6263','#216972','#0d424c'])
    }
    const badge=(x:number,y:number):Vec3=>p(b+x*.084,7.58,y)
    for(let j=0;j<8;j++){
      const h=(k:number,r:number)=>badge(sin(k*PI/4)*r,3.57+cos(k*PI/4)*r*.73)
      g.tri(h(j-.5,.18),h(j,j%2?.43:.66),h(j+.5,.18),[brass,ivory,brass])
    }
    g.rod(p(b-.106,7.71,5.65),p(b+.106,7.71,5.65),.072,brass,6)
    const s=i%6===0?7.8:6.55
    g.rod(p(a,7.85,0),p(a,7.85,s),.34,marble,8,.29)
    g.rod(p(a,7.85,0),p(a,7.85,.38),.58,stone,8,.43)
    g.rod(p(a,7.85,5.27),p(a,7.85,5.72),.32,patina,8,.51)
    for(let j=0;j<8;j++){
      const [x,,z]=p(a,7.85,0)
      const f=(y:number,r:number):Vec3=>[x+r*cos(j*PI/4),y,z+r*sin(j*PI/4)]
      g.rod(f(.65,.34),f(4.34,.31),.035,'#948778',4)
    }
    for(const y of [.34,4.38,s-.3])g.rod(p(a,7.85,y),p(a,7.85,y+.28),.49,brass)
    for(let j=0;j<7;j++){
      const h=(k:number)=>5.6+sin(k/7*PI)**.55*1.87
      g.rod(p(a+j*PI/56,7.59,h(j)),p(a+(j+1)*PI/56,7.59,h(j+1)),.074,brass,5)
      g.rod(p(a+j*PI/56,7.85,h(j)),p(a+(j+1)*PI/56,7.85,h(j+1)),.24,stone,6)
    }
    for(let j=0;j<7;j++) {
      // Moss drapes off broken crowns.
      const top=p(a+j*.03,7.42,4.61)
      const len=.72+.49*sin(i+j)
      g.rod(top,[top[0],4.53-len,top[2]],.075,j%2?'#408974':'#75954e',4,0)
      lobe(g,top,[.34,.29,.42],['#154548','#397354','#6c9950','#8eba52'],i+j,5)
      for(let k=0;k<5;k++){
        const x=top[0],y=4.52-len*k/5,z=top[2],u=(k%2?-1:1)*.17
        g.tri([x,y,z],[x+u,y-.12,z+.064],[x+u*.73,y-.26,z+.12],['#164649','#61994b','#c7cb56'])
      }
    }
  }
  return g
}
export function plinth(){
  const g=new Paint()
  g.rod([0,0,0],[0,.22,0],1.17,stone,16)
  g.rod([0,.22,0],[0,1.39,0],.91,shade,16)
  g.rod([0,1.39,0],[0,1.47,0],1.04,brass,16)
  for(const y of [.1,.34,.48,1.24])g.rod([0,y,0],[0,y+.029,0],y<.2?1.18:.934,brass,16)
  for(let i=0;i<16;i++){
    const x=.904*sin(i*PI/8),z=.904*cos(i*PI/8)
    g.orb([x,.409,z],[.052,.052,.052],ivory,5,3)
    if(z<.58)g.rod([x,.51,z],[x,1.23,z],.06,patina,5)
  }
  g.rod([0,1.47,0],[0,1.56,0],1.01,patina,16)
  const p=(x:number,y:number):Vec3=>[x,y,.963-.43*x*x]
  const stroke=(a:number,b:number,c:number,d:number)=>g.rod(p(a,b),p(c,d),.035,ivory,5)
  // The sequence is engraved on the side facing the bridge.
  for(let i=0;i<8;i++) {
    const arch=(j:number):Vec3=>p(-.52+.15*cos(j*PI/8),.91+.19*sin(j*PI/8))
    g.rod(arch(i),arch(i+1),.034,ivory,5)
    const s=cos(i*PI/4),t=sin(i*PI/4)
    stroke(.52+s*.16,.93+t*.16,.52+s*.21,.93+t*.21)
  }
  stroke(-.67,.91,-.67,.7);stroke(-.37,.91,-.37,.7)
  stroke(-.14,.71,.14,1.15)
  for(let i=0;i<4;i++)stroke(-.1+i*.046,.8+i*.071,-.15+i*.046,.92+i*.071)
  g.orb(p(.52,.93),[.11,.11,.11],ivory)
  return g
}
export function span() {
  const g=new Paint()
  for(let j=0;j<6;j++) {
    const dy=5/18
    g.box([0,j*dy-.21,-j*dy],[5,.42,.28],j%2?stone:'#8194a7')
    g.box([0,j*dy-.05,.14-j*dy],[4.75,.08,.04],brass)
  }
  return g
}
export function keep() {
  const g=new Paint()
  cliff(g,[0,-5,0],5.8,5.8,29)
  g.rod([0,-5,0],[0,-.2,0],4.9,stone,16)
  g.rod([0,-.6,0],[0,0,0],5.13,marble,16)
  star(g,0,.025,0,4.16)
  for(let i=0;i<16;i++){
    const p=(t:number,y:number,r:number):Vec3=>[sin(t*PI/8)*r,y,cos(t*PI/8)*r]
    for(let k=0;k<7;k++){
      const y=-5+.63*k
      const f=(u:number,h:number)=>p(i+u,y+h,4.94)
      g.quad(f(0,0),f(.985,0),f(.985,.60),f(0,.60),['#626d7b','#627280','#859294','#8b9a94'])
    }
    g.rod(p(i,-5,4.95),p(i,-.48,4.95),.34,stone,6,.21)
    g.rod(p(i,-1.21,4.95),p(i,-.55,4.95),.22,marble,6,.48)
    if(i%2===1){
      const pennant=(offset:number,y:number):Vec3=>p(i+.5+offset,y,5.02)
      g.quad(pennant(-.4,-1),pennant(.4,-1),pennant(.4,-2.84),pennant(-.4,-2.84),patina)
      g.tri(pennant(-.4,-2.84),pennant(.4,-2.84),p(i+.5,-3.49,5.12),[brass,ivory,brass])
      g.quad(p(i+.5,-1.33,5.06),p(i+.71,-1.96,5.06),p(i+.5,-2.55,5.06),p(i+.29,-1.96,5.06),[ivory,brass,ivory,brass])
    }
    g.rod(p(i,6.88,5.52),p(i,11.06,.48),.072,brass,6)
    g.rod(p(i,6.39,4.45),p(i+1,6.39,4.45),.165,shade,5)
    if(i%2)g.rod(p(i,6.35,4.42),p(i,5.36,4.42),.163,brass,5,.023)
  }
  g.box([0,-.178,4.54],[5,.35,1.22],marble)
  for(let i=0;i<12;i++){
    const t=i*PI/6,x=4.32*cos(t),z=4.32*sin(t)
    if(z>2.9)continue
    g.rod([x,0,z],[x,6.7,z],.32,marble,8,.23)
    for(const y of [.33,5.66,6.2])g.rod([x,y,z],[x,y+.23,z],.43,brass)
  }
  g.rod([0,6.4,0],[0,6.9,0],4.85,brass,16)
  g.rod([0,6.9,0],[0,11,0],5.54,patina,16,.47)
  g.rod([0,10.62,0],[0,13.7,0],.28,brass,8,0)
  return g
}
export function bridgeRails() {
  const g=new Paint()
  for(const x of [-2.05,2.05]){
    for(let i=0;i<2;i++)line(g,[x,3.4,-8+i*8],[x,3.4,i*8],1.86,.1,timber)
    for(let i=-8;i<=8;i++) {
      const y=3.4-1.86*(1-((Math.abs(i)-4)/4)**2)
      g.rod([x,-.34,i],[x,y+.11,i],i%8?.038:.151,i%8?oak:timber,6)
    }
  }
  return g
}
