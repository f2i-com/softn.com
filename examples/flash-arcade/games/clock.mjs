// Celestial dial and alpine skyline, built from vector paths in Flash Studio.
export function makeClock(script) {
  const layers = [], library = [];
  let uid = 0;
  const place = (id, x, y) => ({ kind:'instance', symbolId:id, instanceName:id, x, y });
  function layer(name, elements, target=layers) {
    for (let i=0; i<elements.length; i+=64) {
      const items = elements.slice(i,i+64).map(e => ({ id:'e' + uid++, ...e }));
      target.unshift({ id:'l' + uid++, name, keyframes:[{ startFrame:0, duration:1, elements:items }] });
    }
  }
  function symbol(id, elements, x, y) {
    const artwork = [];
    layer(id, elements, artwork);
    library.push({ id, name:id, kind:'movieclip', frameCount:1, layers:artwork });
    return place(id,x,y);
  }
  const gradient = (...colors) => ({
    type:'linear', angle:90, stops:colors.map((color,i)=>({color,ratio:i/(colors.length-1)})),
  });
  const shape = (shapeType,x,y,width,height,c,extra) => ({
    kind:'shape', shapeType, x,y,width,height,fill:typeof c === 'string' ? {type:'solid',color:c}:c, ...extra,
  });
  const rect = (x,y,w,h,c,r=0) => shape(r?'roundRect':'rect',x,y,w,h,c,{cornerRadius:r});
  const circle = (x,y,r,c) => shape('oval',x-r,y-r,2*r,2*r,c);
  const path = (color,...xy) => {
    const points = [];
    for (let i=0;i<xy.length;i+=2) points.push({x:xy[i],y:xy[i+1]});
    return shape('path',0,0,0,0,color,{ points, closed:true });
  };
  const star = (x,y,r,c) => path(c,x,y-r,x+r*.21,y-r*.21,x+r,y,x+r*.21,y+r*.21,x,y+r,x-r*.21,y+r*.21,x-r,y,x-r*.21,y-r*.21);
  const label = (instanceName,text,x,y,w,fontSize,color) => ({
    kind:'text',instanceName,text,x:x-w/2,y,width:w,height:fontSize+8,
    align:'center',font:'Arial',fontSize,color,bold:true,
  });
  const gold = gradient('#fffbc3','#f8d783','#a05c33','#ffdb88');
  layer('Night sky',[
    rect(0,0,640,480,gradient('#08172d','#123457','#1f8f94','#87e4c5','#1d5577')),
    path(gradient('#0c2746','#146975','#55c2a9'),0,19,72,99,170,137,225,248,153,204,110,135,29,134,0,91),
    path(gradient('#0d2543','#216378','#7ae7c5'),640,12,579,86,481,109,437,222,522,179,569,125,611,118,640,74),
    path('#ffe3a0',555,77,544,82,536,93,534,104,538,117,548,125,560,129,574,125,582,117,
      574,119,564,119,555,114,549,108,547,97,548,87),
  ]);
  const stars = [];
  for (let i=0; i<68; i++) {
    const x = (i*107+9)%640, y = (i*91+11)%211;
    if ((Math.abs(x-320)>175 || y<45) && Math.hypot(x-560,y-103)>26) stars.push(circle(x,y,.6+(i%4)/3,i%2?'#74c0d1':'#e1dba1'));
  }
  for (const [x,y,r] of [[36,68,7],[111,125,11],[79,182,6],[155,24,5],[605,167,9],[483,48,9],[542,214,5],[613,70,5]]) {
    stars.push(star(x,y,r,'#fff5bf'));
  }
  layer('Starlight',[symbol('stars',stars,0,0)]);
  layer('Comet', [symbol('comet',[
    path('#82bdbd',0,-2,48,-25,0,2),star(0,0,5,'#ffffcd'),
  ],-85,20)]);
  const hills = [
    path('#37788a',0,186,58,220,115,169,202,280,450,303,518,216,547,237,599,179,640,210,640,485,0,485),
    path('#a3e2cf',65,214,115,169,161,227,125,200,121,211,104,190,92,206),
    path('#98d6ce',562,220,599,179,640,210,609,199,605,205,595,191,577,217),
    path('#245270',0,273,49,217,72,245,99,239,177,296,466,315,523,282,549,247,579,259,640,229,640,480,0,480),
    path('#133957',0,247,105,295,190,361,478,356,543,316,640,260,640,480,0,480),
    path('#0a2039',0,321,118,362,185,390,321,402,425,384,545,353,640,329,640,480,0,480),
  ];
  for (let i=0; i<42; i++) {
    const side = i%2;
    const x = side ? 640-i*5:i*5;
    const y = 321 + i*2;
    const h = (105-i*2)*(.48+((i*73)%13)/22);
    const w=h*.23;
    hills.push(path('#0a2039', x,y-h,x+w*.6,y-h*.54,x+w*.28,y-h*.59,x+w*.85,y-h*.28,
      x+w*.5,y-h*.33,x+w,y+17,x-w,y+17,x-w*.45,y-h*.33,x-w*.9,y-h*.28,x-w*.26,y-h*.59,x-w*.6,y-h*.54));
  }
  layer('Tree line',hills);
  const dial = [
    circle(320,216,183,'#0b1a31'), circle(320,210,181,gold),circle(320,210,173,'#102237'),
    circle(320,210,169,'#be874a'),circle(320,210,167,gradient('#0b1b32','#104253','#0d2a40')),
    circle(320,210,127,'#39717c'),circle(320,210,126,gradient('#122242','#163e51','#1f6a70')),
    circle(320,210,117,'#34747d'),circle(320,210,116,gradient('#0e233c','#154a59')),
    circle(320,156,19,'#d79e54'),circle(320,156,17,'#ffdf8c'),circle(326,150,16,'#102e43'),
    star(329,153,6,'#fff5a4'),star(282,153,4,'#a8ded8'),star(358,153,4,'#a8ded8'),
    rect(267,246,106,34,'#47868a',8),rect(268,247,104,32,'#0b253b',7),
    label('digital','00:00:00',320,252,105,17,'#8ce9de'),
    label('mode','LIVE  /  UTC',320,288,143,13,'#f1d593'),
  ];
  for (let i=0;i<60;i++) {
    const a=i*Math.PI/30, s=Math.sin(a), c=Math.cos(a);
    const x=320+155*s,y=210-155*c;
    if (i%5===0) {
      dial.push(path('#ffdfa0',x+6*s,y-6*c,x+4*c,y+4*s,x-10*s,y+10*c,x-4*c,y-4*s));
      dial.push(label('',String(i/5||12),320+135*s,210-135*c-10,44,18,'#fcf2cb'));
    } else dial.push(circle(x,y,1.8,'#86b7b9'));
  }
  layer('Brass dial',dial);
  layer('Hands',[
    symbol('hourHand',[
      path('#07192b',-7,11,-8,-68,0,-94,8,-68,7,11),
      path('#f7cc79',-5,8,-6,-68,0,-88,6,-68,5,8),path('#fff8ce',-4,-10,-4,-66,0,-82,0,-10),
    ],320,210),
    symbol('minHand',[
      path('#07192b',-6,10,-5,-108,0,-129,5,-108,6,10),
      path('#6dfff2',-4,8,-3,-107,0,-123,3,-107,4,8),rect(-2,-106,2,97,'#ffffff'),
    ],320,210),
    symbol('secHand',[rect(-1.5,-148,3,186,'#ff6a52',1.5),circle(0,-134,4,'#ff7d5a'),
      circle(0,30,6,'#ff825d'),circle(0,30,3,'#153a4f')],320,210),
    circle(320,210,10,'#0a2639'),circle(320,210,8,gold),circle(320,210,4,'#173245'),
  ]);
  layer('Toggle Turbo',[
    rect(216,411,208,53,'#06172a',26),rect(216,407,208,51,gold,26),
    rect(218,409,204,47,gradient('#ffefb6','#f2bc64'),24),
    path('#14334b',238,423,251,432,238,441),path('#14334b',249,423,262,432,249,441),
    label('action','TOGGLE TURBO',339,423,156,17,'#142a41'),
    star(188,432,8,'#f2d090'),star(452,432,8,'#f2d090'),
  ]);
  layers[0].keyframes[0].script = script;
  return { name:'Vector Clock', width:640, height:480, fps:30, bgColor:'#08162d', asVersion:2,
    swfVersion:10, compression:'cws', library, scenes:[{name:'Observatory',frameCount:1,layers}] };
}
