// Vector artwork for the original Flash Studio samples. One-frame clips
// keep animation in the game's script so gameplay and drawing stay in sync.
const fill = c => typeof c === 'string' ? { type: 'solid', color: c } : c;
const gradient = (angle, ...colors) => ({
  type: 'linear', angle, stops: colors.map((c, i) => ({ ...fill(c), ratio: i / (colors.length - 1) })),
});
const fade = (color, alpha) => ({ type: 'solid', color, alpha });
const glow = (x, y, r, color, amount) => oval(x, y, r, r, {
  type: 'radial', stops: [{ color, alpha: amount, ratio: 0 }, { color, alpha: 0, ratio: 1 }],
});
const shape = (shapeType, x, y, width, height, color, extra) =>
  ({ kind: 'shape', shapeType, x, y, width, height, fill: fill(color), ...extra });
const rect = (x, y, w, h, c, cornerRadius = 0) =>
  shape(cornerRadius ? 'roundRect' : 'rect', x, y, w, h, c, { cornerRadius });
const oval = (x, y, rx, ry, c) => shape('oval', x-rx, y-ry, rx*2, ry*2, c);
function path(c, ...xy) {
  const points = [];
  for (let i=0; i<xy.length; i+=2) points.push({ x:xy[i], y:xy[i+1] });
  return shape('path', 0, 0, 0, 0, c, { points, closed: true });
}
const text = (instanceName, x, y, width, color, fontSize, message, align = 'center') => ({
  kind: 'text', instanceName, text: message, x, y, width, height: fontSize + 10,
  font: 'Arial', fontSize, bold: true, color, align,
});
const star = (x,y,r,color) => path(color,
  x,y-r, x+r*.21,y-r*.21, x+r,y, x+r*.21,y+r*.21, x,y+r, x-r*.21,y+r*.21, x-r,y, x-r*.21,y-r*.21);
function prng() {
  let s = 75;
  return () => (s = Math.imul(s, 16807) >>> 0) / 4294967296;
}

export function makeGame(stem, name, script) {
  const library = [], layers = [];
  let next = 0;
  function layer(label, art, dest = layers) {
    // The authoring compiler reserves 64 depth slots for each layer.
    for (let i=0; i<art.length; i+=64) {
      const elements = art.slice(i, i+64).map(e => ({ ...e, id: 'e' + next++ }));
      dest.unshift({ id: 'l' + next++, name: label, keyframes: [{ startFrame: 0, duration: 1, elements }] });
    }
  }
  function clip(symbolId, art) {
    const sub = [];
    layer(symbolId, art, sub);
    library.push({ id: symbolId, name: symbolId, kind: 'movieclip', frameCount: 1, layers: sub });
    return (instanceName, x, y) => ({ kind: 'instance', instanceName, symbolId, x, y });
  }
  const space = stem === 'starfield_shooter';
  if (space) galaxy(layer, clip);
  else bay(layer, clip);
  const spark = clip('Burst', [
    ...Array.from({ length: 8 }, (_,i) => {
      const a = i * Math.PI / 4;
      const x = Math.cos(a), y = Math.sin(a);
      return path(i%2 ? '#ffb469':'#fffaab', x*10,y*10, x*18-y*3,y*18+x*3, x*31,y*31, x*18+y*3,y*18-x*3);
    }),
  ]);
  layer('Bursts', Array.from({ length: 4 }, (_, i) => spark('spark'+i, -80, -80)));
  const heart = clip('Life', [
    path('#ff577d', 0,9, -10,-1, -10,-5, -7,-8, -3,-8, 0,-5, 3,-8, 7,-8, 10,-5, 10,-1),
    rect(-7,-5,4,3,'#ffbfd7',1),
  ]);
  layer('Scoreboard', [
    rect(0,0,640,49,fade('#080d27',.94)), rect(0,48,640,1,fade('#94b6ff',.25)),
    star(27,23,12,'#ffce53'), text('hudScore',46,9,141,'#ffffff',22,'000000','left'),
    text('hudLevel',190,11,260,'#abedff',19,'LEVEL 1'),
    heart('life1',548,23), heart('life2',579,23), heart('life3',610,23),
    rect(0,446,640,34,fade('#070b25',.95)), rect(0,446,640,1,fade('#94b6ff',.25)),
    text('hint',10,452,620,'#eef7ff',16,'DEMO    /    CLICK OR PRESS SPACE TO PLAY'),
  ]);
  const banner = clip('Result', [
    rect(-187,-40,374,80,'#070d2a',20), rect(-180,-34,360,68,'#1a2651',15),
    text('',-170,-24,340,'#ffffff',23,'GAME OVER'),
    text('',-170,5,340,'#94f4ff',15,'CLICK OR PRESS SPACE TO RETRY'),
  ]);
  layer('Retry', [banner('banner',320,650)]);
  layers[0].keyframes[0].script = script;
  return {
    name, width: 640, height: 480, fps: 50, bgColor: '#080c24', asVersion: 2,
    swfVersion: 10, compression: 'cws', library, scenes: [{ name: 'Arcade', frameCount: 1, layers }],
  };
}

function bay(layer, clip) {
  const rng = prng();
  const sky = [
    rect(0,0,640,360,gradient(90,'#1d1a5d','#69378c','#ef6489','#ffb15e')),
    glow(383,306,162,'#ffdc4a',.9), oval(383,310,72,72,gradient(90,'#fffac1','#ffc353','#ff8660')),
    ...[268,280,295,313,330].map((y,i) => {
      const span = Math.sqrt(72**2 - (310-y)**2);
      return rect(383-span,y,2*span,2+i,'#ff9970');
    }),
  ];
  for (let i=0; i<28; i++) {
    const x = rng()*640, y = 222+rng()*93;
    sky.push(rect(x,y,9+60*rng(),1+2*rng(),fade('#ffdfaf',.28),2));
  }
  layer('Sunset', sky);
  const waves = [
    path('#b24e89',0,308,53,264,103,288,170,246,225,288,259,274,352,326,435,312,519,261,557,284,613,219,640,241,640,362,0,362),
    path('#743e84',0,246,70,298,99,264,155,286,192,311,221,300,338,340,438,330,538,276,569,299,640,263,640,362,0,362),
    path('#4b337b',0,276,65,311,94,303,156,326,187,309,217,329,244,320,303,341,420,341,514,322,571,292,590,305,640,289,640,360,0,360),
    rect(0,337,640,110,gradient(90,'#f98b8a','#9654a1','#4e3f92','#242364')),
  ];
  for (let i=0; i<45; i++) {
    const near = i%3;
    waves.push(rect(near ? 317+rng()*80 : rng()*610,339+rng()*70,rng()*60+7,1.5+rng()*2,
      fade(near ? '#ffd674':'#fda7c9',rng()*.65+.15),1.5));
  }
  waves.push(
    path('#302056',0,229,57,291,67,319,147,330,175,355,245,363,0,363),
    path('#25194f',640,300,588,329,567,347,516,360,640,360),
    path('#180f3c',0,319,61,351,113,357,151,378,267,403,0,412),
    path('#180f3c',640,308,596,358,562,362,517,389,456,394,640,423),
    rect(0,398,640,50,gradient(90,fade('#27154a',0),'#1b164a')),
  );
  layer('Shore', waves);
  const bricks = [];
  const colors = [
    ['#ff92a9','#fc3770','#b81956'], ['#ffe8a5','#ff913f','#e25120'],
    ['#fff9ac','#ffe14e','#ec8f18'], ['#a6fff9','#24e3d8','#129baa'], ['#a0e9ff','#57a8ff','#4353d6'],
  ];
  for (let row=0; row<5; row++) {
    const [hi,mid,low] = colors[row];
    const block = clip('Gem'+row, [
      rect(-35,-12,70,26,'#301345',6), rect(-34,-12,68,24,low,5),
      rect(-34,-12,68,20,gradient(90,hi,mid),5),
      path(mid,-33,5,-26,-8,-15,-2,11,1,22,-7,34,-6,33,4,30,8,-31,8),
      path(fade('#ffffff',.33),-28,-11,-8,-11,-22,6,-32,6),
      rect(-29,-10,55,2,hi,1), rect(-27,-9,12,2,'#ffffff',1),
      path(low,0,-6,7,0,0,6,-7,0),path(hi,0,-5,5,0,0,3,-5,0),
    ]);
    for (let col=0; col<8; col++) bricks.push(block('brick'+(row*8+col),61+74*col,80+31*row));
  }
  layer('Crystal wall', bricks);
  const paddle = clip('Paddle', [
    rect(-58,-9,116,21,'#101c46',10), rect(-57,-9,114,17,gradient(90,'#efffff','#63f5ff','#00a8f0'),9),
    rect(-43,-5,86,11,gradient(90,'#0b3774','#306dc8'),6),
    rect(-30,-2,60,4,'#97ffff',2), rect(-12,-2,24,4,'#ffffff',2),
    rect(-52,-5,5,10,'#ffffff',3), rect(47,-5,5,10,'#ffffff',3),
  ]);
  const ball = clip('Ball', [
    glow(0,0,26,'#fffda2',.9), oval(0,0,10,10,'#3f2273'), oval(0,0,8.7,8.7,'#ffbf34'),
    oval(0,-1,7,7,'#fffca5'), oval(-1,-3,4,4,'#ffffff'),
  ]);
  const ghost = clip('Tail', [oval(0,0,7,7,fade('#fffdeb',.48))]);
  layer('Play', [
    ...Array.from({ length:6 }, (_,i) => ghost('ghost'+i,320,337)),
    paddle('paddle',320,415), ball('ball',320,337),
  ]);
}

function galaxy(layer, clip) {
  const rng = prng();
  const backdrop = [
    rect(0,0,640,480,gradient(90,'#08092a','#241657','#211849','#080c26')),
    glow(70,350,360,'#1344c7',.62), glow(527,110,280,'#7336b9',.67),
    glow(340,192,184,'#ba2793',.28),
  ];
  for (let i=0; i<110; i++) {
    const r = .4 + 1.2*rng();
    const x = 640*rng(), y = 52+398*rng();
    const color = fade(i%2 ? '#5cd8ff':'#e9c9ff', .25+.68*rng());
    backdrop.push(i%11==0 ? star(x,y,4+r,color):oval(x,y,r,r,color));
  }
  layer('Deep space', backdrop);
  layer('Planets', [
    glow(521,136,162,'#ce43ff',.48),
    oval(521,136,83,83,gradient(90,'#ffb2a1','#ed65aa','#9d48a5','#523786','#261963')),
    path('#ffddb1',448,97,465,74,490,59,516,53,544,56,565,65,580,78,553,64,526,59,503,61,472,74),
    path(fade('#faadbf',.5),440,119,445,104,488,114,531,110,581,98,594,113,541,126,490,129),
    path(fade('#fb55ad',.5),451,95,463,82,491,89,544,86,572,75,585,87,558,95,521,102,480,101),
    path(fade('#5d2e92',.64),441,155,492,164,540,160,601,142,594,166,538,183,484,188,454,182),
    path(fade('#361866',.5),538,55,561,65,591,94,602,118,602,150,591,180,568,204,527,219,484,209,465,196,508,205,543,189,565,168,578,139,577,108,561,76),
    path('#f08dcd',443,160,401,186,383,203,387,207,403,206,481,190,559,159,622,124,640,109,640,99,578,139,512,169,446,190,406,198,421,183,445,166),
    path('#ffc0a8',400,207,445,198,505,179,578,149,640,113,609,134,557,162,478,192,440,202),
    path('#8a60df',421,213,481,196,555,167,618,135,585,157,530,184,457,209),
    glow(93,301,91,'#2d9cf9',.45), oval(93,301,36,36,gradient(50,'#8de9ff','#3264c8','#332c88')),
    path('#242066',72,272,97,265,119,276,129,298,123,321,108,333,84,335,66,324,91,325,110,313,109,294,95,278),
    star(47,259,9,'#97d9ff'), star(210,155,8,'#ecb7ff'), star(592,339,9,'#f9c5ff'),
  ]);
  const dust = [];
  for (let i=0;i<26;i++) {
    const r = i%4 ? 1:1.6;
    dust.push(rect(10+rng()*620, rng()*430, r, 3+rng()*9, fade('#c4e8ff',.35+rng()*.4),.8));
  }
  const speed = clip('Streaks', dust);
  layer('Light trails', [speed('dust1',0,0), speed('dust2',0,-430)]);
  const rock = clip('Meteor', [
    glow(0,0,47,'#ff683c',.6),
    path('#46143e',-24,-6,-16,-23,5,-26,21,-14,25,6,11,24,-12,22,-24,11),
    path('#ffcb75',-22,-6,-15,-21,5,-24,19,-13,22,6,10,21,-11,20,-22,10),
    path('#fe7047',-19,-5,-15,-16,3,-20,16,-12,21,4,10,19,-10,18,-20,8),
    path('#b12354',-20,5,-10,8,3,4,10,-5,17,-10,21,6,10,19,-10,18),
    path('#ffb653',-16,-4,-13,-15,1,-18,-6,-10,-7,-2),
    path('#ff9456',3,-17,15,-10,4,-4),
    path('#69214e',-19,7,-10,11,10,9,16,3,12,14,5,18,-9,17),
    path('#6a1d48',-8,-9,-1,-13,5,-8,2,-1,-6,-2),
    path('#fa4666',-6,-2,3,-4,5,-8,5,-2,-1,1),
    path('#64204b',-14,1,-11,-1,-8,1,-10,5,-14,4),
    path('#842753',9,-4,14,-6,17,-1,12,3,8,2),
  ]);
  layer('Meteors', Array.from({length:6},(_,i)=>rock('rock'+i,60+100*i,-50)));
  const bolt = clip('Pulse', [
    glow(0,0,19,'#3af6fd',.95), rect(-3,-10,6,23,'#19f3ff',3),rect(-1.5,-10,3,19,'#f5ffff',2),
  ]);
  const exhaust = clip('Plume', [
    glow(0,4,20,'#1dfdff',.9),path('#069aff',-7,0,7,0,0,36),
    path('#0bfff9',-5,0,5,0,0,25),path('#ffffff',-3,0,3,0,0,16),
  ]);
  const ship = clip('Ship', [
    path('#0b1545',0,-38,12,-8,30,1,37,-3,41,22,15,16,8,24,-8,24,-15,16,-41,22,-37,-3,-30,1,-12,-8),
    path('#75dfff',0,-35,10,-7,36,9,39,19,14,13,7,22,-7,22,-14,13,-39,19,-36,9,-10,-7),
    path('#28a7d7',0,-34,10,-5,33,8,38,18,12,10,6,22,0,22),
    path('#ffffff',-35,11,-8,-9,-1,-35,-5,5,-13,4),
    path('#1c469c',-13,4,-6,9,-6,18,-15,13,-34,17),
    path('#152a7d',13,4,6,9,6,18,15,13,34,17),
    path('#ffb14b',-38,18,-36,-2,-29,7,-29,16),
    path('#ffb14b',38,18,36,-2,29,7,29,16),
    path('#e8ffff',0,-34,9,6,3,16,-3,16,-9,6),
    path('#317dc2',0,-20,6,-5,5,4,0,8,-5,4,-6,-5),
    path('#0f2559',0,-18,4,-6,3,3,0,6,-4,2,-4,-6),
    path('#91f7ff',-1,-14,-2,-2,-3,1,-4,-6),
    rect(-8,16,16,5,'#1075c4',2),rect(-6,19,12,3,'#ffffff',1),
  ]);
  layer('Starship', [
    ...Array.from({length:7},(_,i)=>bolt('bolt'+i,-50,-50)),
    exhaust('exhaust',320,408),ship('ship',320,388),
  ]);
}
