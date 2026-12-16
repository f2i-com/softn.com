// Build-time figure workshop. Each assembled puppet travels as one editable
// Studio node. Local glTF animation clips articulate its moving pieces.
import {createAnimation, type GameProject, type Vec3} from '@softn/game'
import {Paint} from './paint.ts'

const {sin,cos,PI}=Math, tau=PI*2
const sides=[-1,1]
const leather='#763c31',sole='#3b2934',oak='#a75833',cedar='#ce793c',gold='#feb94c',
  gilt='#ffe59d',brass='#c37723',teal='#0d7887',deep='#144058',sea='#22b6b9',
  mint='#90fff2',sail='#ffebc8',rust='#c73526',sunset='#ff7327',ink='#201e32'
type Keys=Array<[number,number,number,number]>
const swing=(duration:number,x=0,y=0,z=0):Keys=>[[0,x,y,z],[duration/2,-x,-y,-z],[duration,x,y,z]]
const turn=(duration:number):Keys=>Array.from({length:5},(_,i)=>[duration*i/4,0,90*i,0])
const zero:Vec3=[0,0,0]

// Bevelled ring in a local XY plane, or a horizontal band in XZ.
function rim(p:Paint,[x,y,z]:Vec3,r:number,w:number,d:number,col:string,flat=false,n=16){
  const at=(i:number,r:number,o:number):Vec3=>flat?[x+r*sin(i*tau/n),y+o,z+r*cos(i*tau/n)]:[x+r*sin(i*tau/n),y+r*cos(i*tau/n),z+o]
  for(let i=0;i<n;i++){
    for(const h of [d/2,-d/2])p.quad(at(i,r,h),at(i+1,r,h),at(i+1,r-w,h),at(i,r-w,h),col)
    for(const s of [r,r-w])p.quad(at(i,s,-d/2),at(i+1,s,-d/2),at(i+1,s,d/2),at(i,s,d/2),col)
  }
  return p
}

function star(p:Paint,[x,y,z]:Vec3,w:number,h:number,color:string){
  for(const a of sides)for(const b of sides)
    p.quad([x,y,z],[x+a*w,y,z],[x+a*w*.26,y+b*h*.26,z],[x,y+b*h,z],color)
}

// Repeated enamel compass motif. Skylights, cockpit and engine hubs share
// the same dark inner rim, bright shoulder and cut stone centre.
function compass(p:Paint,[x,y,z]:Vec3,r:number){
  p.rod([x,y,z-r*.26],[x,y,z],r,deep,16,r*.91)
  rim(p,[x,y,z],r,.112*r,.122*r,gold)
  rim(p,[x,y,z+r*.013],r*.78,.028*r,.056*r,sea)
  for(let i=0;i<8;i++){
    const theta=i*PI/4
    const point=(a:number,b:number,h:number):Vec3=>[x+r*(a*cos(theta)-b*sin(theta)),y+r*(a*sin(theta)+b*cos(theta)),z+r*h]
    const tip=point(i%2?.615:.917,0,.082)
    p.tri(point(.01,0,.17),point(.232,-.151,.095),tip,i%2?sea:gilt)
      .tri(point(.01,0,.17),tip,point(.232,.151,.095),i%2?teal:brass)
  }
  p.orb([x,y,z+r*.159],[r*.156,r*.156,r*.09],mint,8,4)
}

// The courier, mechanic, keeper and navigator share an articulated base.
function person(id:string){
  const pilot=id==='player',mara=id==='mara',oren=id==='oren',tavi=id==='tavi'
  const coat=pilot?teal:mara?'#c45525':oren?'#394c75':'#763960'
  const trim=tavi?'#edab65':oren?gold:mara?sea:sunset
  const skin=oren?'#b46849':mara?'#935338':pilot?'#ec9763':'#f4b678'
  const hair=oren?'#f8dcc3':mara?'#472435':pilot?'#522738':'#311e45'
  const p=new Paint(),body=new Paint(),head=new Paint(),eyes=new Paint()
  // Origin at hips. Separate scarf and bag keep a clear back silhouette.
  body.rod([0,-.09,0],[0,.15,0],.273,coat,10,.21)
    .rod([0,.09,0],[0,.44,0],.203,coat,10,.255)
    .rod([0,.42,0],[0,.55,0],.24,coat,10,.126)
    .rod([0,-.096,0],[0,-.059,0],.278,gold,10,.27)
    .rod([0,.056,0],[0,.127,0],.237,sole,10,.23)
    .box([0,.094,.237],[.106,.074,.034],gold)
    .rod([0,.477,0],[0,.56,0],.241,trim,10,.21)
    .orb([0,.47,.215],[.058,.057,.032],gold)
  for(let j=0;j<3;j++)body.orb([.055,.21+j*.087,.218+j*.011],[.018,.018,.013],gilt,6,3)
  if(pilot){
    body.box([0,.29,-.218],[.32,.318,.166],leather)
      .box([0,.34,-.314],[.333,.121,.039],cedar)
      .box([0,.26,-.33],[.06,.163,.032],sole)
      .box([0,.232,-.352],[.08,.064,.012],gold)
      .rod([-.19,.422,-.294],[.19,.422,-.294],.048,sail)
    for(const i of sides){
      body.rod([i*.103,.422,-.294],[i*.143,.422,-.294],.052,brass)
        .box([i*.113,.265,-.323],[.031,.216,.029],sole)
        .box([i*.113,.254,-.341],[.041,.035,.014],gold)
        .rod([i*.126,.406,-.193],[i*.201,.474,.012],.03,oak,5)
        .rod([i*.201,.474,.012],[i*.151,.122,.168],.027,leather,5)
        .rod([i*.157,.162,.156],[i*.164,.215,.143],.032,gold,5)
    }
    body.rod([0,.008,0],[0,.044,0],.256,sea,10,.246)
    star(body,[0,.327,-.354],.048,.057,gilt)
    const scarf=new Paint()
      .quad([0,0,0],[.112,0,0],[.176,-.22,-.12],[.064,-.255,-.13],sunset)
      .quad([.064,-.255,-.13],[.176,-.22,-.12],[.255,-.375,-.2],[.15,-.438,-.21],rust)
      .quad([.134,-.402,-.197],[.24,-.34,-.18],[.252,-.359,-.19],[.145,-.424,-.204],gold)
    scarf.tri([.15,-.438,-.21],[.205,-.407,-.202],[.211,-.523,-.28],sunset)
      .tri([.205,-.407,-.202],[.255,-.375,-.2],[.346,-.449,-.266],sunset)
    body.child(scarf,[.086,.55,-.263],{Idle:{rotation:swing(2.8,8,6,6)},Stride:{rotation:[[0,24,0,8],[.35,49,6,-8],[.7,24,0,8]]}})
  }else if(mara){
    body.box([0,.241,.218],[.361,.41,.06],leather)
      .box([0,.174,.263],[.31,.123,.035],oak)
      .rod([.08,.16,.274],[.12,.35,.264],.021,gold)
      .rod([.048,.333,.274],[.185,.375,.264],.043,deep)
      .rod([-.097,.211,.286],[-.131,.318,.277],.018,gold,6)
      .rod([-.131,.314,.277],[-.146,.372,.283],.028,teal,6)
    for(const i of sides)body.rod([.146*i,.437,.232],[.19*i,.5,.074],.023,oak,6)
      .orb([.145*i,.421,.257],[.015,.015,.009],gold,6,4)
    for(let j=-3;j<=3;j++)body.box([j*.038,.135,.282],[.022,.007,.006],gilt)
  }else if(tavi){
    body.rod([0,-.305,0],[0,.142,0],.331,coat,12,.253)
      .rod([0,-.326,0],[0,-.278,0],.337,gold,12,.336)
    rim(body,[0,.302,.245],.1,.018,.014,gilt)
    star(body,[0,.302,.26],.061,.087,sail)
  }else{
    body.rod([0,-.232,0],[0,.02,0],.277,deep,10,.271)
    for(const i of sides)body.orb([i*.256,.436,0],[.128,.065,.129],gold)
  }
  // Faces have raised eyelids, catchlights, cheek colour and a silhouette
  // specific to the character's trade.
  head.orb([0,.184,0],[.287,.277,.257],skin,12,8)
    .orb([0,.271,-.056],[.311,.254,.246],hair,12,7)
    .orb([0,.13,.251],[.034,.028,.026],skin)
    .rod([-.042,.078,.237],[0,.064,.238],.009,leather,6).rod([0,.064,.238],[.042,.078,.237],.009,leather,6)
  for(const i of sides){
    eyes.orb([i*.109,0,.235],[.041,.054,.021],ink,10,6)
      .orb([i*.108,-.01,.249],[.033,.036,.013],mara?'#c86b21':pilot?teal:oren?'#609c9b':'#aa6cbb')
      .orb([i*.108,.003,.255],[.023,.034,.011],ink,8,5)
      .orb([i*.096,.018,.267],[.013,.014,.006],'#fffbed',6,4)
      .orb([i*.121,-.024,.265],[.005,.005,.003],gilt,5,3)
    head.orb([i*.277,.139,0],[.049,.064,.043],skin)
      .orb([i*.166,.103,.191],[.041,.021,.016],mara?'#c26c54':'#da7153',6,4)
      .rod([i*.07,.226,.239],[i*.154,.231,.21],.014,hair,6)
      .orb([i*.233,.267,.098],[.066,.127,.084],hair)
    if(!oren)for(let j=0;j<3;j++){
      head.orb([i*(.136+.016*j),.116+(j%2)*.012,.215-.012*j],[.004,.004,.004],leather,5,3)
    }
    if(!pilot)head.rod([i*.284,.118,.022],[i*.287,.05,.024],.021,gold,6)
    const arm=new Paint().rod(zero,[i*.04,-.27,0],.104,coat,8,.079)
      .rod([i*.04,-.24,0],[i*.047,-.399,.055],.088,mara?skin:sail,8,.061)
      .rod([i*.047,-.383,.045],[i*.05,-.438,.061],.082,trim,8)
      .orb([i*.047,-.462,.075],[.078,.086,.088],pilot?leather:skin)
      .rod([i*.042,-.249,.007],[i*.044,-.274,.014],.092,gold)
      .orb([i*.012,-.449,.144],[.035,.043,.04],pilot?oak:skin,6,4)
    if(oren&&i===1)arm.rod([-.12,-.452,.071],[.224,-.452,.071],.047,sail)
    const lift=pilot?3:mara?16:oren?32:9
    body.child(arm,[i*.239,.405,0],{
      Idle:{rotation:[[0,-lift,0,3*i],[1.4,-lift-9,0,10*i],[2.8,-lift,0,3*i]]},
      ...(pilot?{Stride:{rotation:swing(.7,i*33)}}:{})
    })
    const leg=new Paint().rod(zero,[0,-.31,0],.111,deep,8,.085)
      .rod([0,-.231,0],[0,-.298,0],.106,oak,8)
      .rod([0,-.299,0],[0,-.505,0],.09,leather,8,.077)
      .orb([0,-.512,.032],[.108,.088,.143],leather)
      .orb([0,-.565,.035],[.105,.045,.144],sole,8,4)
      .box([0,-.385,.085],[.09,.038,.02],gold)
      .rod([0,-.391,0],[0,-.359,0],.095,oak)
      .box([i*.093,-.375,0],[.016,.046,.045],gold)
    p.child(leg,[i*.119,.602,0],{Idle:{rotation:swing(2.8)},...(pilot?{Stride:{
      rotation:swing(.7,-i*36),position:[[0,0,0,0],[.175,0,i>0?0:.106,0],[.35,0,0,0],[.525,0,i<0?0:.106,0],[.7,0,0,0]]}}:{})})
  }
  head.child(eyes,[0,.157,0],{Idle:{scale:[[0,1,1,1],[1.82,1,1,1],[1.904,1,.064,1],[1.98,1,1,1],[2.8,1,1,1]]}})
  if(pilot||mara){
    head.orb([0,.367,-.029],[.322,.188,.313],pilot?oak:trim,12,6)
      .rod([0,.336,-.025],[0,.416,-.025],.334,sole,14,.326)
    for(const i of sides){
      head.rod([i*.139,.378,.215],[i*.139,.378,.303],.114,gold,12)
        .rod([i*.139,.378,.305],[i*.139,.378,.324],.085,deep,12)
        .orb([i*.139,.378,.324],[.079,.079,.019],'#196e81',12,5)
        .rod([i*.109,.434,.342],[i*.165,.38,.346],.011,mint,5)
        .rod([i*.105,.405,.347],[i*.139,.37,.348],.005,sail,4)
        .orb([i*.297,.209,-.047],[.046,.146,.13],pilot?leather:hair)
        .orb([i*.337,.217,-.04],[.014,.041,.044],gold)
      rim(head,[i*.139,.378,.323],.093,.012,.014,brass,false,12)
      head.rod([i*.052,.441,-.304],[i*.041,.544,-.124],.011,pilot?cedar:mint,5)
        .rod([i*.041,.544,-.124],[i*.039,.55,.055],.01,pilot?cedar:mint,5)
        .orb([i*.245,.373,-.25],[.021,.016,.014],gold,6,3)
        .rod([i*.233,.245,.143],[i*.172,.14,.137],.047,hair,7,0)
    }
    if(pilot){
      head.box([0,.377,-.359],[.128,.092,.015],gold)
        .box([0,.378,-.372],[.084,.055,.014],sole)
        .rod([-.321,.26,0],[-.422,.52,-.123],.021,brass,5,.009)
        .quad([-.333,.299,-.064],[-.347,.471,-.055],[-.477,.598,-.181],[-.413,.345,-.142],[teal,sea,mint,deep])
        .tri([-.375,.31,-.088],[-.488,.396,-.14],[-.466,.505,-.174],teal)
    }
    if(mara)head.orb([0,.328,-.305],[.151,.154,.153],hair)
  }else if(oren){
    head.orb([0,.028,.173],[.239,.169,.132],hair,10)
      .rod([0,.306,0],[0,.375,0],.366,deep,12)
      .rod([0,.374,0],[0,.529,0],.317,sail,12,.358)
      .rod([0,.371,0],[0,.396,0],.327,gold,12)
    star(head,[0,.443,.36],.075,.07,teal)
    for(const i of sides){
      head.orb([i*.076,.08,.282],[.103,.039,.051],sail,8,4,[0,0,-i*13])
        .orb([i*.109,-.02,.218],[.104,.112,.071],hair)
      for(let j=-1;j<=1;j++)body.rod([i*.294,.433,j*.054],[i*.342,.342,j*.054],.02,brass,5)
    }
    head.orb([0,.119,.301],[.047,.036,.033],skin)
  }else{
    head.orb([0,.412,-.05],[.341,.157,.337],coat,12)
      .rod([0,.307,-.03],[0,.359,-.03],.437,trim,14,.327)
      .rod([.198,.378,.16],[.363,.641,.042],.067,sail,7,0)
    for(const i of sides){
      head.orb([.233*i,.059,-.069],[.112,.187,.115],hair)
        .orb([i*.262,-.059,-.046],[.075,.086,.085],hair)
        .rod([i*.265,-.069,-.047],[i*.266,-.101,-.047],.076,trim,7)
      for(let j=0;j<3;j++)head.tri([.208,.39,.186],[.24+.067*j,.47+.09*j,.207],[.389+.042*j,.478+.075*j,.134],j%2?mint:sea)
    }
    compass(head,[.18,.366,.272],.068)
  }
  body.child(head,[0,.538,0],{Idle:{rotation:swing(2.8,3,9,3)},...(pilot?{Stride:{rotation:swing(.7,2,4,3)}}:{})})
  p.child(body,[0,.602,0],{Idle:{position:[[0,0,0,0],[1.4,0,.018,0],[2.8,0,0,0]]},
    ...(pilot?{Stride:{position:[[0,0,0,0],[.175,0,.05,0],[.35,0,0,0],[.525,0,.05,0],[.7,0,0,0]],rotation:[[0,9,8,0],[.35,9,-8,0],[.7,9,8,0]]}}:{})})
  return p
}

function sinder(){
  const black='#22203b',rimLight='#403d64',chest='#6a6484',pupil='#06091d'
  const p=new Paint(),body=new Paint(),head=new Paint(),eyes=new Paint()
  body.orb([0,.296,-.024],[.149,.151,.318],black,10,6)
    .orb([0,.332,.14],[.145,.169,.149],black,10,6)
    .orb([0,.324,.226],[.108,.121,.078],rimLight)
    .rod([0,.388,.16],[0,.432,.16],.151,gold,12)
    .rod([0,.423,.16],[0,.437,.16],.152,gilt,12)
    .orb([0,.367,.324],[.046,.047,.033],gold)
    .rod([0,.366,.346],[0,.366,.36],.024,teal,6)
  star(body,[0,.366,.362],.014,.023,mint)
  body.rod([0,.389,.16],[0,.413,.16],.154,teal,12)
    .tri([-.072,.339,.294],[.072,.339,.294],[0,.224,.257],[chest,chest,rimLight])
  head.orb(zero,[.227,.18,.19],black,14,8)
    .orb([0,-.041,.164],[.108,.059,.034],rimLight)
    .tri([-.021,-.019,.205],[.021,-.019,.205],[0,-.039,.207],'#ff9983')
    .rod([0,-.037,.206],[0,-.055,.203],.003,pupil,5)
  star(head,[0,.119,.147],.021,.027,chest)
  for(const s of sides){
    const ear=new Paint()
      .tri([-.085*s,0,0],[.083*s,0,.004],[.071*s,.167,-.016],rimLight)
      .tri([-.043*s,.023,.005],[.058*s,.023,.01],[.063*s,.116,-.003],'#cd797e')
      .tri([-.085*s,0,0],[.071*s,.167,-.016],[0,-.035,-.115],black)
      .tri([.083*s,0,.004],[0,-.035,-.115],[.071*s,.167,-.016],black)
    head.child(ear,[s*.114,.081,.055],{
      Idle:{rotation:[[0,0,0,0],[1,0,0,0],[1.1,3,0,-26*s],[1.28,0,0,0],[2.4,0,0,0]]},
      Trot:{rotation:swing(.5,5,0,4*s)},Listen:{rotation:[[0,5,0,19*s],[.19,-3,0,18*s],[.55,0,0,10*s],[1.2,5,0,19*s]]},
      Sniff:{rotation:swing(1.1,11,0,6*s)},Sit:{rotation:swing(2.4,5,0,8*s)},Curl:{rotation:[[0,-32,0,-22*s]]}})
    head.orb([s*.092,.017,.134],[.074,.078,.044],black,10,6,[0,s*19,0])
    eyes.orb([s*.092,.017,.155],[.063,.069,.022],pupil,10,6,[0,s*19,0])
      .orb([s*.093,.016,.164],[.057,.061,.023],'#ffab23',10,6,[0,s*19,0])
      .orb([s*.098,-.001,.17],[.049,.04,.018],'#ffe769',10,5,[0,s*19,0])
      .orb([s*.09,.016,.182],[.026,.047,.012],pupil,10,6,[0,s*19,0])
      .orb([s*.079,.037,.197],[.014,.015,.006],'#fffbd9',6,4)
      .orb([s*.108,.004,.192],[.006,.007,.004],sail,6,4)
    for(const j of [-1,0,1])
      head.rod([s*.074,-.043+j*.007,.183],[s*(.267-j*.011),-.055+j*.04,.166],.0025,'#c1b8d2',4,.0008)
    head.tri([s*.099,-.031,.158],[s*.24,-.064,.067],[s*.104,-.127,.064],rimLight)
      .tri([s*.138,-.067,.136],[s*.219,-.112,.046],[s*.125,-.123,.088],rimLight)
      .rod([s*.057,.095,.144],[s*.111,.101,.12],.008,chest,5,.004)
      .rod([0,-.055,.203],[s*.019,-.064,.202],.003,pupil,5)
      .rod([s*.019,-.064,.202],[s*.038,-.052,.198],.003,pupil,5)
    for(let j=0;j<2;j++){
      head.tri([s*(.119+.037*j),.101,.123-j*.018],[s*(.052+.044*j),.132,.122-j*.011],[s*(.098+.04*j),.087,.133-j*.015],rimLight)
      body.tri([.101*s,.401,-.081-.09*j],[.072*s,.426,-.121-.08*j],[.16*s,.291,-.105-.088*j],rimLight)
    }
    for(const front of [true,false]){
      const leg=new Paint()
        .rod(zero,[0,-.181,0],front?.055:.079,black,7,.042)
        .orb([0,-.203,.024],[.058,.045,.076],black)
      for(let toe=-1;toe<2;toe++)leg.orb([toe*.029,-.214,.076],[.019,.022,.026],rimLight,5,3)
      if(!front)leg.orb([0,-.055,.027],[.078,.094,.088],black)
      const phase=s*(front?1:-1)
      body.child(leg,[s*.083,.244,front?.156:-.219],{
        Trot:{rotation:swing(.5,phase*38),position:[[0,0,0,0],[.125,0,phase>0?.048:0,0],[.25,0,0,0],[.375,0,phase<0?.048:0,0],[.5,0,0,0]]},
        Listen:{rotation:front&&s>0?[[0,0,0,0],[.35,-54,0,2],[.51,-5,0,0],[.66,-43,0,2],[1.2,0,0,0]]:[[0,0,0,0]]},
        Sit:{rotation:[[0,front?26:-70,0,0]],position:[[0,0,front?-.038:-.034,0]]},
        Curl:{rotation:[[0,-72,0,0]],position:[[0,0,.028,0]]}})
    }
  }
  const blink:Keys=[[0,1,1,1],[1.88,1,1,1],[1.96,1,.06,1],[2.04,1,1,1],[2.4,1,1,1]]
  head.child(eyes,zero,{Idle:{scale:blink},Sit:{scale:blink},Curl:{scale:[[0,1,.025,.958]]}})
  body.child(head,[0,.526,.223],{
    Idle:{rotation:swing(2.4,6,24,5)}, Trot:{rotation:swing(.5,3,6,2)},
    Listen:{rotation:[[0,-10,-15,-13],[.4,-15,8,16],[.7,-13,12,15],[1.2,-10,-15,-13]]},
    Sniff:{rotation:[[0,41,13,0],[.55,48,-14,0],[1.1,41,13,0]],position:[[0,0,-.196,.105],[.55,0,-.253,.136],[1.1,0,-.196,.105]]},
    Sit:{rotation:[[0,24,-13,0],[1.2,21,16,0],[2.4,24,-13,0]]},
    Curl:{rotation:[[0,4,39,25]],position:[[0,.088,-.16,.024]]}})
  let tail:Paint|undefined
  for(let i=4;i>=0;i--){
    const joint=new Paint().rod(zero,[0,.119,0],.038,i===4?rimLight:black,7,.034)
      .orb([0,.119,0],[.037,.042,.037],i===4?rimLight:black,7,4)
    if(i>1)joint.rod([0,.021,0],[0,.046,0],.039,i===4?chest:rimLight,7)
    if(tail)joint.child(tail,[0,.115,0],{
      Idle:{rotation:swing(2.4,11,2,19)},Trot:{rotation:swing(.5,8,0,3)},Listen:{rotation:swing(1.2,21,0,13)},
      Sniff:{rotation:swing(1.1,6,0,12)},Sit:{rotation:[[0,0,0,-37]]},Curl:{rotation:[[0,0,0,-38]]}})
    tail=joint
  }
  body.child(tail!,[0,.364,-.268],{
    Idle:{rotation:[[0,-25,0,15],[1.2,-25,0,-15],[2.4,-25,0,15]]},
    Trot:{rotation:[[0,-68,0,0],[.25,-47,0,0],[.5,-68,0,0]]},
    Listen:{rotation:swing(1.2,5,2,4)},Sniff:{rotation:swing(1.1,7,0,6)},
    Sit:{rotation:[[0,-90,0,-90]],position:[[0,0,-.115,0]]},
    Curl:{rotation:[[0,-90,0,-90]],position:[[0,0,-.15,0]]}})
  p.child(body,zero,{Idle:{position:[[0,0,0,0],[1.2,0,.007,0],[2.4,0,0,0]]},
    Trot:{position:[[0,0,0,0],[.125,0,.036,0],[.25,0,0,0],[.375,0,.036,0],[.5,0,0,0]]},
    Sit:{rotation:[[0,-24,0,0]],position:[[0,0,-.048,.038]]},Curl:{position:[[0,0,-.127,0],[1.4,0,-.114,0],[2.8,0,-.127,0]]}})
  return p
}

// A lapstrake hull and silk envelope lofted from stations along the keel.
// +Z is the stern. The sail, lift coils and paired propellers have stowed
// and underway clips, so they inherit every transform of the ship.
function stern(p:Paint){
  // Scalloped timber and a compass on the transom. Slender scrolls pick
  // out the silhouette when the ship is moored above the repair kit.
  for(let j=0;j<7;j++){
    const y=.247+1.23*j/7
    const x=.224+j*.105
    p.quad([-x,y,3.925],[x,y,3.925],[x+.105,y+.169,3.925],[-x-.105,y+.169,3.925],
      j%2?[leather,leather,oak,oak]:[sole,sole,leather,leather])
  }
  compass(p,[0,.918,4.046],.371)
  for(const s of sides){
    const near=(x:number,y:number,z=3.957):Vec3=>[s*x,y,z]
    p.rod(near(.167,.252),near(.179,.52),.051,brass,6)
      .rod(near(.214,.276),near(.839,1.22),.048,brass,6)
      .rod(near(.839,1.22),near(.957,1.462),.059,gold,6)
      .rod(near(.214,.276),near(.468,.798),.027,gilt,5)
    for(let i=0;i<3;i++){
      const a=.308+i*.037,b=.901+i*.136
      p.quad(near(a,b,4.007),near(.56+.069*i,b+.104),near(.691+.045*i,b+.248),near(.43,b+.136),[brass,gold,gilt,gold])
    }
    // Hanging lamps with a dark cap framing the four golden panes.
    const x=1.028*s,z=3.852
    p.rod([x,1.405,z],[x,2.086,z],.055,deep,6)
      .rod([x,1.67,z],[x,1.773,z],.074,brass,6,.159)
      .rod([x,1.773,z],[x,2.069,z],.128,'#fff4a1',6,.163)
      .rod([x,2.069,z],[x,2.244,z],.207,teal,6,.047)
      .orb([x,2.248,z],[.061,.074,.061],gold,6,4)
    for(const u of sides)p.rod([x+u*.1,1.762,z+.074],[x+u*.134,2.069,z+.089],.019,brass,5)
    p.rod([x,1.69,z],[s*.646,1.58,z],.029,gold,5)
      .rod([s*.646,1.58,z],[0,1.534,z],.029,gold,5)
    for(let i=0;i<3;i++)p.rod([s*.23,2.941,1.143+i*.551],[s*.685,2.941,1.143+i*.551],.046,deep,5)
    // Steps and inset timber battens bridge the engine house and stern.
    p.box([s*.609,1.648,2.763],[.316,.445,.085],oak)
      .box([s*.64,1.647,2.813],[.211,.256,.033],deep)
      .box([s*.887,2.221,2.772],[.057,.667,.095],gold)
    p.rod([s*.831,2.574,2.835],[0,2.574,2.835],.044,gold,6)
      .rod([s*.812,2.787,2.743],[s*.812,2.787,1.06],.064,brass,6)
      .rod([s*.941,1.526,3.465],[s*.941,1.526,2.838],.048,brass,6)
    for(let i=0;i<3;i++)p.box([s*(.158+.284*i),1.48,3.333],[.252,.02,1.07],i%2?oak:cedar)
  }
  p.box([0,1.728,2.78],[.519,.514,.089],teal)
  compass(p,[0,1.728,2.842],.183)
  for(let i=0;i<3;i++){
    p.box([0,1.499+i*.049,3.23-i*.143],[.734,.092,.151],i===2?brass:oak)
  }
  p.rod([.473,3.102,1.907],[.473,3.207,1.907],.153,teal,10)
    .rod([.473,3.812,1.907],[.473,3.956,1.907],.161,bronze,10,.217)
    .rod([.473,3.956,1.907],[.473,3.96,1.907],.172,ink,10)
}

const bronze='#a45828'
function envelope(p:Paint,at:(i:number,j:number)=>Vec3){
  const outside=(i:number,j:number,r=1.017):Vec3=>{
    const [x,y,z]=at(i,j)
    return [x*r,6.008+(y-6.008)*r,z]
  }
  // Ruled stripe insets and hand sewn diamonds. Pin the ornament to the
  // same meridians as the cloth so the belt stays flush along both lobes.
  for(const i of [2,3,7,8])for(let j=0;j<16;j++){
    const ii=i+(i===2||i===7?.128:-.128)
    p.quad(outside(i,j),outside(i,j+1),outside(ii,j+1),outside(ii,j),gilt)
    if(i===3||i===7){
      const k=i===3?-.48:.48
      const point=(u:number,v:number)=>outside(i+k*u,j+v,1.026)
      p.quad(point(.113,.5),point(.94,.14),point(1.78,.5),point(.94,.86),[deep,teal,deep,teal])
        .quad(point(.55,.5),point(.94,.318),point(1.367,.5),point(.94,.682),mint)
    }
  }
  for(let i=3;i<7;i++)for(let j=0;j<16;j++){
    p.quad(outside(i,j),outside(i+1,j),outside(i+1,j+.049),outside(i,j+.049),j%2?gold:leather)
  }
  for(const end of [-1,1]){
    const z=end*4.815-.271
    p.rod([0,6.008,z],[0,6.008,z+end*.393],.858,bronze,16,.62)
      .rod([0,6.008,z],[0,6.008,z+end*.139],.902,gold,16,.842)
      .rod([0,6.008,z+end*.166],[0,6.008,z+end*.238],.821,mint,16,.783)
  }
  compass(p,[0,6.008,5.01],.711)
  for(const s of sides){
    // Forked tail vanes echo the paired feathers on the courier's hat.
    const v=(x:number,y:number,z:number):Vec3=>[s*x,y,z]
    const tip=v(2.472,8.482,4.18),root=v(.918,6.336,3.933)
    p.quad(root,v(.72,7.208,3.179),v(1.506,7.974,3.584),v(1.942,7.417,4.232),[deep,teal,sea,teal])
      .tri(v(1.506,7.974,3.584),tip,v(1.942,7.417,4.232),[gold,gilt,sunset])
      .tri(v(1.073,6.69,3.988),v(2.318,7.536,4.153),v(1.586,6.769,4.229),[deep,sea,teal])
      .rod(v(.72,7.208,3.179),v(1.506,7.974,3.584),.042,brass,6)
      .rod(v(1.506,7.974,3.584),tip,.044,gold,6,.026)
      .rod(root,tip,.036,gold,5,.012)
      .rod(v(1.48,5.844,3.574),v(1.035,2.178,3.696),.027,leather,5)
      .rod(v(1.632,5.356,3.361),v(1.035,2.096,3.696),.017,gold,4)
      .rod(v(1.11,5.18,3.74),v(.824,2.71,2.851),.029,sole,5)
  }
}

function canvas(s:number){
  const wing=new Paint()
  const point=(x:number,y:number,z=.061):Vec3=>[x*s,y,z]
  const corners=[[0,0,-1.436],[1.292,.416,-.954],[2.684,.883,-.506],[3.874,1.204,.064],[4.917,1.831,1.831]]
  const edge=(i:number,h:number,z=0):Vec3=>{
    const [x,high,low]=corners[i]
    return [s*(x-(1-h)*(i===4?0:i*.119)),high*h+low*(1-h),z+(i===4?0:Math.sin(h*PI)*.188)]
  }
  const height=[0,.121,.185,.56,.897,1]
  const colours=[deep,gold,sail,'#fff8d4',teal]
  for(let i=0;i<4;i++){
    for(let j=0;j<height.length-1;j++){
      const a=height[j],b=height[j+1]
      const col=i===3?j===4?gold:j===3?sunset:rust:j===2&&i===2?'#f5b660':colours[j]
      if(i===3)wing.tri(edge(i,a),edge(i,b),edge(4,1),col)
      else wing.quad(edge(i,a),edge(i,b),edge(i+1,b),edge(i+1,a),col)
      if(i>0)wing.rod(edge(i,a),edge(i,b),.023,brass,5)
    }
    wing.rod(edge(i,1),edge(i+1,1),.059,leather,6,.048)
      .rod(edge(i,0),edge(i+1,0),.037,gold,5)
      .orb(edge(i+1,1),[.082,.083,.082],gilt,6,4)
    if(i&&i<4){
      const [x,y,z]=edge(i,0)
      wing.tri([x-s*.359,y-.113,z+.013],[x,y,z+.016],[x+s*.387,y-.459,z+.171],[deep,teal,sea])
    }
  }
  wing.quad(point(.353,-.275,.251),point(.961,.012,.251),point(1.061,-.521,.251),point(.481,-.809,.251),rust)
  star(wing,point(.719,-.404,.269),.217,.259,gilt)
  for(let j=0;j<5;j++){
    const x=.415+j*.11
    wing.rod(point(x,.47*x-.508,.263),point(x+.028,.47*x-.438,.263),.01,sail,4)
  }
  wing.rod(point(.099,-1.811),point(3.869,1.182),.023,leather,5)
    .rod(point(.089,-1.726),point(1.291,.403),.018,brass,5)
    .rod(zero,point(3.868,1.214),.032,gold,5)
  return wing
}

export function airship(cargo=false){
  const p=new Paint(),blade=cargo?'#64426a':teal
  const stations=[-4.24,-3.26,-1.6,0,1.82,3.36,3.92]
  const widths=[.032,.913,1.478,1.572,1.47,1.14,.96]
  const rise=[.332,.098,.016,0,0,.057,.121]
  const point=(i:number,s:number,h:number):Vec3=>[s*widths[i]*(.24+.76*Math.sqrt(h)),.126+rise[i]+1.23*h,stations[i]]
  const bands=[sole,leather,oak,cedar,oak,blade,brass]
  for(const s of sides){
    for(let i=0;i<stations.length-1;i++){
      const a=point(i,s,1),b=point(i+1,s,1)
      p.quad(a,b,point(i+1,0,1),point(i,0,1),i%2?cedar:oak)
      for(let j=0;j<bands.length;j++){
        const lo=j/7,hi=(j+1)/7
        p.quad(point(i,s,lo),point(i+1,s,lo),point(i+1,s,hi),point(i,s,hi),bands[j])
      }
      const above=(q:Vec3,h:number):Vec3=>[q[0],q[1]+h,q[2]]
      p.rod(a,b,.058,gold,6).rod(a,above(a,.38),.036,leather,6)
        .rod(above(a,.38),above(b,.38),.041,brass,6)
        .rod(point(i,s,.22),point(i,s,.5),.057,leather,5)
        .rod(point(i,s,.5),point(i,s,.93),.056,sole,5)
      if(i>0&&i<5){
        const center=(h:number):Vec3=>point(i,s,h).map((v,k)=>(v+point(i+1,s,h)[k])/2) as Vec3
        const [x,y,z]=center(.607)
        p.rod([x-s*.092,y,z],[x+s*.116,y,z],.165,gold,10)
          .rod([x+s*.116,y,z],[x+s*.124,y,z],.116,deep,10)
          .rod([x+s*.124,y,z],[x+s*.132,y,z],.079,mint,10)
      }
    }
    p.quad(point(6,s,1),point(6,s,0),point(6,0,0),point(6,0,1),leather)
    p.rod(point(6,0,1),point(6,s,1),.062,gold)
    p.rod([s*.95,.91,3.9],[s*.304,.297,3.945],.051,gold,6)
  }
  p.box([0,.109,0],[.314,.14,7.32],sole)
    .rod([0,.274,-3.456],[0,1.972,-4.371],.095,gold,7)
    .rod([0,1.812,-4.3],[0,2.095,-5.1],.078,oak)
  if(cargo){
    star(p,[0,.882,3.955],.443,.399,gold)
    rim(p,[0,.882,3.969],.261,.038,.054,gold)
    for(const s of sides)for(let j=0;j<4;j++)
      p.box([s*.44,1.809,-1.962+j*.985],[.88,.95,.93],j%2?leather:oak)
  }else{
    stern(p)
    // Stern cabin, six yellow windows, chimney and curved roof.
    p.box([0,1.962,1.891],[1.741,1.213,1.672],leather)
      .box([0,2.232,2.739],[1.662,.381,.076],gilt)
      .box([0,2.001,2.789],[1.859,.095,.076],brass)
      .box([0,2.704,1.906],[2.04,.213,1.981],deep)
      .box([0,2.824,1.906],[1.48,.185,1.921],teal)
      .rod([.473,2.811,1.907],[.473,3.882,1.907],.137,sole,10)
      .rod([.473,3.672,1.907],[.473,3.802,1.907],.176,gold,10)
    for(let i=-3;i<=3;i++)p.box([i*.271,2.21,2.798],[.057,.466,.079],oak)
    for(const s of sides){
      p.box([s*.883,2.259,1.989],[.067,.335,1.179],gilt)
      for(let j=0;j<4;j++)p.box([s*.902,2.259,1.399+j*.391],[.074,.383,.063],oak)
    }
  }
  const at=(i:number,j:number):Vec3=>{
    const a=i*PI/10,b=j*tau/16
    return [2.454*cos(b)*sin(a),6.008+2.28*sin(b)*sin(a),-5.092*cos(a)-.271]
  }
  for(let i=0;i<10;i++)for(let j=0;j<16;j++){
    const band=i===2||i===7
    const col=i===0||i===9?brass:band?j%2===0?gold:brass:j%2?blade:deep
    const tint=cargo?col:(j%4===0||j%4===1||band)?col:(j%2?sail:'#ffe2a4')
    if(i===0)p.tri(at(i,j),at(i+1,j),at(i+1,j+1),tint)
    else if(i===9)p.tri(at(i,j),at(i,j+1),at(i+1,j),tint)
    else p.quad(at(i,j),at(i,j+1),at(i+1,j+1),at(i+1,j),tint)
    if(j%2===0)p.rod(at(i,j),at(i+1,j),.022,gold,4)
    if(i===3||i===7)p.rod(at(i,j),at(i,j+1),.035,leather,5)
  }
  if(!cargo)envelope(p,at)
  for(const s of sides){
    for(const k of [-1,1]){
      const end:Vec3=[s*1.097,1.41,k*2.674]
      const top:Vec3=[s*1.99,6.002,k*2.982-.265]
      p.rod(end,top,.031,sole,6)
        .rod([s*1.51,1.39,.188],top,.018,sail,4)
        .rod(end,[s*.769,4.842,k*2.918],.057,brass,6)
    }
    if(!cargo){
      // Tensioned canvas on articulated outriggers. A sewn orange patch
      // is visible from the trailing camera, above each rotating propeller.
      p.child(canvas(s),[s*1.307,3.624,.684],{
        Sailing:{rotation:swing(3.6,3,0,s*3)},Moored:{scale:[[0,.03,.05,.03]]},
        Unfurl:{scale:[[0,.03,.05,.03],[1.3,1,1,1]]}})
    }
    const engine:Vec3=[s*2.161,1.62,1.376]
    p.rod([s*1.03,1.412,1.707],engine,.108,brass)
      .rod([s*2.161,1.62,.846],[s*2.161,1.62,2.32],.314,deep,10)
      .rod([s*2.161,1.62,2.225],[s*2.161,1.62,2.341],.335,gold,10)
    const coils=new Paint()
    for(let i=0;i<5;i++)rim(coils,[0,0,i*.165],.387,.077,.113,i%2?gold:mint,false,10)
    if(!cargo){
      // The repair coils also deploy the folded cooling vanes and the two
      // concentric rotor guards, leaving the damaged nacelle visibly bare.
      rim(coils,[0,0,.793],1.131,.095,.116,deep,false,20)
      rim(coils,[0,0,.864],1.131,.049,.035,gold,false,20)
      rim(coils,[0,0,.858],1.037,.036,.035,mint,false,20)
      for(let i=0;i<8;i++){
        const a=i*PI/4
        const along=(r:number,z:number):Vec3=>[cos(a)*r,sin(a)*r,z]
        coils.rod(along(.318,.46),along(1.074,.792),.044,brass,5,.027)
          .rod(along(1.083,.702),along(1.083,.927),.077,gold,6)
          .rod(along(1.083,.928),along(1.083,.962),.046,mint,6)
      }
      for(let i=0;i<3;i++){
        const r=(x:number,y:number,z:number):Vec3=>[s*x,y-i*.217,z]
        coils.quad(r(.859,.671,.672),r(1.127,.554,.73),r(1.711-i*.126,.784,.528),r(1.922-i*.138,1.044,.5),[deep,teal,sea,gilt])
      }
      p.rod([s*1.392,1.311,.151],[s*2.158,1.624,1.332],.066,sole,7)
        .rod([s*1.49,3.162,.611],[s*2.158,1.624,1.233],.049,brass,6)
    }
    p.child(coils,engine,{Sailing:{scale:[[0,1,1,1]]},Moored:{scale:[[0,.31,.31,.31]]},
      Unfurl:{scale:[[0,.31,.31,.31],[.68,1,1,1]]}})
    const prop=new Paint().orb([0,0,.066],[.184,.184,.167],gold)
    if(!cargo){
      prop.rod([0,0,.175],[0,0,.259],.141,deep,10,.121)
        .orb([0,0,.258],[.094,.094,.071],mint,8,4)
    }
    for(let j=0;j<3;j++){
      const a=j*tau/3
      const pt=(radius:number,w:number):Vec3=>[sin(a)*radius+cos(a)*w,cos(a)*radius-sin(a)*w,0]
      prop.quad(pt(.087,-.06),pt(.711,-.119),pt(.789,.127),pt(.097,.062),[leather,cedar,oak,brass])
        .quad(pt(.711,-.119),pt(.789,.127),pt(.898,.162),pt(.807,-.081),gold)
        .quad(pt(.807,-.081),pt(.898,.162),pt(.953,.143),pt(.892,-.067),teal)
        .tri(pt(.892,-.067),pt(.953,.143),pt(.973,.084),mint)
    }
    const spin:Keys=Array.from({length:5},(_,j)=>[j*.9,0,0,j*90*s])
    p.child(prop,[s*2.161,1.62,2.441],{Sailing:{rotation:spin},Moored:{rotation:[[0,0,0,0]]},
      Unfurl:{rotation:[[0,0,0,0],[.84,0,0,0],[1.3,0,0,s*90]]}})
  }
  return p
}

function bell(id:string){
  const p=new Paint(),chime=new Paint()
  const small=id==='practice_bell',wide=id==='bell_sun',harbour=id==='harbour_bell'
  const pole=harbour?leather:deep
  const n=small?.63:1
  for(const i of sides){
    p.rod([i*.731*n,0,0],[i*.731*n,2.361*n,0],.083*n,pole)
      .rod([i*.731*n,0,0],[i*.731*n,.153*n,0],.194*n,brass)
      .rod([i*.731*n,2.163*n,0],[i*.731*n,2.529*n,0],.173*n,gold,6,0)
      .rod([i*.731*n,1.806*n,0],[i*.37*n,2.246*n,0],.053*n,brass,6)
    for(const y of [.188,.319,1.703,2.108])p.rod([i*.731*n,y*n,0],[i*.731*n,(y+.058)*n,0],.116*n,gold,8)
    p.rod([i*.731*n,.246*n,0],[i*.731*n,.32*n,0],.109*n,teal,8)
      .rod([i*.923*n,2.226*n,0],[i*.923*n,1.8*n,0],.014*n,leather,5)
      .rod([i*.923*n,1.828*n,0],[i*.923*n,1.746*n,0],.013*n,gilt,6,.081*n)
      .rod([i*.923*n,1.747*n,0],[i*.923*n,1.602*n,0],.081*n,mint,6,0)
      .orb([i*.731*n,2.525*n,0],[.055*n,.063*n,.055*n],sea,6,4)
  }
  p.rod([-.972*n,2.241*n,0],[.972*n,2.241*n,0],.097*n,gold)
    .rod([0,1.96*n,0],[0,2.41*n,0],.069*n,leather)
  const radius=wide?.61:id==='bell_feather'?.464:.536
  const profile=[
    [.024,.089,gilt],[-.061,.137,brass],[-.118,.235,gold],[-.284,.305,brass],
    [-.38,.337,gilt],[-.514,.323,brass],[-1.041,radius*.749,teal],
    [-1.31,radius,brass],[-1.4,radius*1.04,gold],[-1.457,radius,gilt]
  ] as const
  for(let j=1;j<profile.length;j++){
    const [y,r,c]=profile[j]
    chime.rod([0,profile[j-1][0]*n,0],[0,y*n,0],profile[j-1][1]*n,c,16,r*n)
  }
  chime.rod([0,-1.46*n,0],[0,-1.612*n,0],.055*n,leather)
    .orb([0,-1.624*n,0],[.127*n,.122*n,.127*n],gold)
  chime.rod([0,-1.276*n,0],[0,-1.327*n,0],radius*n,deep,16,radius*1.017*n)
    .rod([0,-1.197*n,0],[0,-1.216*n,0],radius*.943*n,gilt,16,radius*.964*n)
  for(let i=0;i<16;i++){
    const a=i*PI/8
    const q=(t:number,y:number,r:number):Vec3=>[n*r*radius*cos(a+t),n*y,n*r*radius*sin(a+t)]
    chime.quad(q(0,-1.07,.796),q(.084,-1.132,.875),q(0,-1.192,.933),q(-.084,-1.132,.875),[teal,deep,teal,deep])
  }
  // Contrasting raised medallion. The same cutout appears front and back.
  for(const side of sides){
    const z=side*radius*.886*n
    chime.rod([0,-.792*n,z],[0,-.792*n,0],.373*n,gold,16)
      .rod([0,-.792*n,z+side*.026],[0,-.792*n,z],.324*n,deep,16)
    const pt=(x:number,y:number):Vec3=>[x*n,(y-.792)*n,z+side*.054]
    if(id==='bell_arch'){
      for(const i of sides)chime.rod(pt(.17*i,-.206),pt(.17*i,.06),.042,gilt,6)
      for(let i=0;i<8;i++){
        const arch=(j:number)=>pt(.17*cos(j*PI/8),.06+.17*sin(j*PI/8))
        chime.rod(arch(i),arch(i+1),.042,gilt,6)
      }
    }else if(id==='bell_feather'){
      chime.rod(pt(-.179,-.232),pt(.15,.201),.019,gilt)
      for(let i=0;i<4;i++){
        const x=-.10+i*.061,y=-.117+i*.086
        chime.tri(pt(x,y),pt(x-.12,y+.133-i*.015),pt(x+.032,y+.079),gilt)
          .tri(pt(x,y),pt(x+.156-i*.011,y+.007),pt(x+.042,y+.07),gold)
      }
    }else{
      if(wide)rim(chime,pt(0,0),.113,.061,.031,gilt,false,10)
      else star(chime,pt(0,0),.188*n,.264*n,gilt)
      for(let j=0;j<8;j++){
        const t=j*PI/4
        if(wide)chime.rod(pt(.154*cos(t),.154*sin(t)),pt(.261*cos(t),.261*sin(t)),.024,gold,6)
      }
    }
  }
  p.child(chime,[0,2.079*n,0],{Rest:{rotation:swing(3.1,1.4)},Ring:{rotation:[[0,0,0,0],[.16,22,0,0],[.41,-14,0,0],[.72,6,0,0],[1,0,0,0]]}})
  return p
}

function hoop(){
  const p=new Paint()
  rim(p,zero,12.57,.57,.46,gold,false,36)
  rim(p,zero,13.12,.16,.23,teal,false,36)
  rim(p,zero,11.99,.061,.084,mint,false,36)
  for(let i=0;i<16;i++){
    const a=i*PI/8
    const v=(r:number,offset=0):Vec3=>[r*cos(a)-sin(a)*offset,r*sin(a)+cos(a)*offset,0]
    p.box(v(12.91),[1.76,.81,.7],brass,[0,0,a*180/PI])
      .orb(v(12.92),[.614,.614,.512],mint,6,4)
    if(i%2===0)p.quad(v(13.41,-.81),v(13.41,.81),v(14.21,.38),v(16.14),sail)
  }
  return p
}
function part(patch:boolean){
  const p=new Paint(),relic=new Paint()
  if(patch){
    relic.box(zero,[.854,.662,.149],sunset)
      .rod([-.437,.33,0],[.437,.33,0],.075,sail)
      .rod([-.437,-.33,0],[.437,-.33,0],.051,gold)
    for(const s of sides){
      star(relic,[0,0,s*.08],.211,.255,gilt)
      for(let i=-2;i<=2;i++)relic.box([s*.34,i*.11,0],[.028,.068,.16],sail)
    }
  }else{
    relic.rod([0,-.395,0],[0,.395,0],.219,deep,12)
    for(let i=-3;i<4;i++)rim(relic,[0,i*.101,0],.287,.077,.082,i%2?gold:mint,true,12)
    for(const s of sides)relic.rod([0,s*.366,0],[0,s*.454,0],.349,brass,12)
      .rod([0,s*.454,0],[0,s*.471,0],.227,gilt,12)
      .rod([0,s*.472,0],[0,s*.543,0],.152,teal,10)
  }
  p.child(relic,[0,1.174,0],{Hover:{position:[[0,0,0,0],[1.1,0,.119,0],[2.2,0,0,0],[3.3,0,.119,0],[4.4,0,0,0]],rotation:turn(4.4)}})
  return p
}

function lens(){
  const p=new Paint(),crystal=new Paint()
  p.rod([0,0,0],[0,.159,0],.68,deep,12,.546)
    .rod([0,.159,0],[0,.299,0],.556,gold,12,.409)
    .rod([0,.286,0],[0,.849,0],.392,teal,12,.206)
    .rod([0,.76,0],[0,.849,0],.468,gold,12)
  rim(p,[0,1.8,0],1.031,.081,.073,gold,false,24)
  rim(p,[0,1.8,0],.832,.071,.084,brass,true,24)
  rim(p,[0,1.8,0],1.111,.063,.046,deep,false,24)
  rim(p,[0,1.8,0],1.041,.022,.092,mint,false,24)
  rim(p,[0,.624,0],.346,.092,.058,brass,true,12)
  for(let i=0;i<12;i++){
    const a=i*PI/6
    const pt=(r:number,z:number):Vec3=>[cos(a)*r,1.8+sin(a)*r,z]
    p.rod(pt(.998,-.09),pt(.998,.09),.072,deep,8)
      .rod(pt(.998,.094),pt(.998,.108),.043,mint,6)
      .rod(pt(1.095,0),pt(i%3===0?1.351:1.192,0),.071,gold,5,0)
    if(i%3===0){
      const x=.307*cos(a),z=.307*sin(a)
      p.rod([x,.219,z],[1.49*x,.768,1.49*z],.04,gilt,6)
    }
  }
  rim(crystal,zero,.784,.051,.074,gilt,false,20)
  for(let i=0;i<8;i++){
    const point=(k:number):Vec3=>[.403*cos(k*PI/4),0,.403*sin(k*PI/4)]
    const u=point(i),v=point(i+1)
    crystal.tri([0,-.574,0],u,v,[deep,i%2?sea:teal,mint])
      .tri([0,.574,0],u,v,['#ffffe7',i%2?mint:sea,'#b1fff2'])
  }
  crystal.rod([0,-.742,0],[0,.742,0],.054,sail)
  for(const s of sides)star(crystal,[s*.562,.035,0],.085,.239,mint)
  p.child(crystal,[0,1.8,0],{Dim:{rotation:swing(5,0,11)},Lit:{rotation:turn(4)}})
  return p
}

function helm(){
  const p=new Paint().rod([0,0,0],[0,.97,0],.167,leather,8,.098)
    .rod([0,0,0],[0,.17,0],.296,brass)
    .rod([0,.965,-.126],[0,.965,.19],.11,gold)
  rim(p,[0,.965,.152],.423,.065,.063,oak)
  for(let i=0;i<8;i++){
    const a=i*PI/4
    p.rod([0,.965,.152],[sin(a)*.513,.965+cos(a)*.513,.152],.031,brass,6)
      .orb([sin(a)*.527,.965+cos(a)*.527,.152],[.048,.048,.048],gold)
  }
  return p
}
function kit(){
  const p=new Paint().box([0,.22,0],[.699,.433,.44],leather)
    .box([0,.422,0],[.739,.086,.471],oak)
    .box([0,.376,.237],[.112,.154,.032],gold)
  for(const s of sides)p.box([s*.263,.248,0],[.054,.484,.483],brass)
  p.rod([-.216,.49,-.151],[.224,.543,.13],.044,oak)
    .rod([.145,.54,.256],[.284,.54,.037],.074,deep)
  for(const s of sides){
    for(let j=0;j<3;j++)p.orb([s*.264,.117+j*.129,.245],[.015,.015,.008],gilt,6,3)
    p.box([s*.139,.222,.226],[.134,.207,.022],oak)
    star(p,[s*.139,.222,.246],.033,.064,gold)
  }
  p.box([0,.056,0],[.728,.044,.466],sole)
  return p
}

function washer(){
  const p=rim(new Paint(),[0,.111,0],.111,.042,.023,gold,false,24)
  rim(p,[0,.111,0],.107,.022,.0238,brass,false,24)
  for(let i=0;i<12;i++){
    const a=i*PI/6
    const dot:Vec3=[.096*cos(a),.111+.096*sin(a),0]
    p.rod([dot[0],dot[1],-.0125],[dot[0],dot[1],.0125],i%3?.004:.008,i%3?gilt:teal,6)
  }
  return p
}

export function dressActors(scene:GameProject,bellspire:boolean){
  function dress(id:string,shape:Paint,clip=0){
    const node=scene.nodes.find(n=>n.id===id)
    if(!node)throw new Error(scene.name+' missing '+id)
    node.kind='gltf'
    node.model=shape.model()
    if(node.model.clips.length)node.animation={...createAnimation(node.model),clip}
    return node
  }
  dress('player',person('player'))
  dress('sinder',sinder())
  dress('airship',airship(),bellspire?0:1)
  dress('quay_helm',helm())
  dress('practice_bell',bell('practice_bell'))
  const gate=hoop()
  for(let i=1;i<=(bellspire?2:3);i++)dress('hoop'+i,gate)
  if(bellspire){
    dress('bell_arch',bell('bell_arch')).rotation[1]=69
    dress('bell_sun',bell('bell_sun')).rotation[1]=-69
    dress('bell_feather',bell('bell_feather'))
    dress('beacon_lens',lens())
  }else{
    for(const id of ['mara','oren','tavi'])dress(id,person(id))
    dress('repair_coil_a',part(false))
    dress('repair_coil_b',part(false))
    dress('repair_patch',part(true))
    dress('harbour_bell',bell('harbour_bell'))
    dress('washer',washer())
    dress('hull',kit())
    const walk=new Paint()
    for(let j=0;j<9;j++)walk.box([0,-.149*j,-.219*j],[.983,.092,.246],j%2?cedar:oak,[ -34,0,0 ])
    for(const s of sides)walk.rod([s*.461,.044,0],[s*.461,-1.139,-1.753],.049,gold,6)
    scene.nodes.push(walk.node('gangway',[-1.055,3.33,2.945],{name:'Folding gangway',rotation:[0,90,0],resident:true}))
  }
}
