import {afterEach,describe,expect,it,vi} from 'vitest';
import {CellDecoder,encodeCell,needsDecode} from '../src/cell-json';
import {archiveScene,createProject,makeNode,type GameNode,type PolygonMesh} from '../src/project';
import {GameScene} from '../src/scene';

function district(count=96) {
  return Array.from({length:count},(_,i)=>makeNode('box','house-'+i,{position:[21,0,1]}));
}
function panel(size:number) {
  const mesh:PolygonMesh={vertices:[[0,0,0],[1,0,0],[0,1,0]],faces:[]};
  for(let i=3;i<size;i++)mesh.vertices.push([i,i/3,Math.sin(i)]);
  for(let i=0;i<size;i++)mesh.faces.push([0,1,2]);
  return makeNode('mesh','panel',{position:[21,0,1],mesh});
}

function decode(text:string,count:number) {
  const decoder=new CellDecoder(text,count);
  for(let steps=1;steps<=2000;steps++) {
    const nodes=decoder.step();
    if(nodes)return {steps,nodes};
  }
  throw new Error('Decoder did not finish');
}

afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks();vi.unstubAllGlobals();});

describe('archive JSON boundaries',()=>{
  it('keeps small cells compact and accepts older ordinary JSON arrays',()=>{
    const nodes=district(4);
    expect(encodeCell(nodes)).toBe(JSON.stringify(nodes));
    expect(needsDecode(encodeCell(nodes))).toBe(false);
    const old=JSON.stringify(district(512));
    expect(needsDecode(old)).toBe(true);
    expect(decode(old,512).nodes).toEqual(JSON.parse(old));
    expect(()=>decode(old,511)).toThrow(/world index/);
    expect(()=>decode('null',1)).toThrow();
  });

  it.each([129,8192])('round trips %i rows, escaped separators and object metadata with the old and new readers',size=>{
    const mesh=panel(size);
    Object.assign(mesh.mesh!,{notes:'\t\n]}}'});
    const nodes=[...district(),mesh,makeNode('cone','after',{name:'灯 🏠 ,\n\n "vertices":[\\'})];
    const text=encodeCell(nodes);
    const actual=decode(text,nodes.length);
    expect(actual.steps).toBe(nodes.length-1+2*Math.ceil(size/128));
    expect(actual.nodes).toEqual(nodes);
    expect(JSON.parse(text)).toEqual(nodes);
  });

  it('does not join broken vertex and face blocks into a valid object',()=>{
    const text=encodeCell([panel(256)]);
    expect(()=>decode(text.replace(',\n','\n'),1)).toThrow();
    expect(()=>decode(text.replace('],"faces":[','],"faces":{'),1)).toThrow();
    expect(()=>decode(text.replace('\n]}}','\n}'),1)).toThrow();
    expect(()=>decode(text,2)).toThrow();
  });
});

async function stream(nodes:GameNode[],alter?:(text:string)=>string) {
  vi.useFakeTimers();
  vi.stubGlobal('__SOFTN_GAME_GUEST__',true);
  const {scene,assets}=archiveScene({...createProject(),nodes,streaming:{cellSize:10,radius:1},
    camera:{position:[0,0,0],target:[0,0,-1]}});
  const read=vi.fn(async (path:string)=>{
    const text=assets[path.slice(2)];
    return {ok:true,text:async()=>alter ? alter(text) : text};
  });
  vi.stubGlobal('fetch',read);
  const game=new GameScene(scene,undefined,true,undefined,true);
  const move=async(x:number)=>{
    game.camera.position.x=x;
    game.updateWorld();
    // Resolve archive I/O but leave the game worker's timers paused.
    await vi.advanceTimersByTimeAsync(0);
  };
  await move(10);
  return {game,move,read};
}

describe('ZIPP archive scheduling',()=>{
  it('keeps partial reads private and drains paused requests, including a return through the cache',async()=>{
    const {game,move,read}=await stream(district(256));
    try {
      expect(vi.getTimerCount()).toBe(1);
      vi.advanceTimersToNextTimer();
      expect(game.objects.size).toBe(0);
      expect(game.worldStats.pending).toBe(1);
      expect(vi.getTimerCount()).toBe(1);
      await game.worldReady();
      expect(game.worldStats).toMatchObject({loaded:1,objects:256,pending:0,errors:0});
      expect(vi.getTimerCount()).toBe(0);
      await move(-40);
      await move(10);
      expect(game.objects.size).toBe(0);
      expect(vi.getTimerCount()).toBe(1);
      await move(-40);
      expect(vi.getTimerCount()).toBe(0);
      await move(10);
      await game.worldReady();
      expect(game.worldStats).toMatchObject({objects:256,cacheHits:1});
      expect(read).toHaveBeenCalledOnce();
    } finally {game.dispose();}
  });

  it('lets a small neighbour publish before a dense cell finishes reading',async()=>{
    const {game}=await stream([...district(160),makeNode('cone','small',{position:[11,0,1]})]);
    try {
      for(let i=0;i<8;i++) {
        game.updateWorld();
        await Promise.resolve();
      }
      expect(game.worldStats).toMatchObject({loaded:1,objects:1,pending:1});
      expect(game.objects.has('small')).toBe(true);
      vi.runAllTimers();
      for(let i=0;i<240 && game.worldStats.pending;i++)game.updateWorld();
      expect(game.worldStats).toMatchObject({loaded:2,objects:161,pending:0,errors:0});
    } finally {game.dispose();}
  });

  it('cancels a pending mesh decode on reversal and teardown',async()=>{
    const {game,move}=await stream([panel(4096)]);
    try {
      expect(vi.getTimerCount()).toBe(1);
      await move(-40);
      expect(vi.getTimerCount()).toBe(0);
      expect(game.worldStats.pending).toBe(0);
      await move(10);
      expect(vi.getTimerCount()).toBe(1);
    } finally {game.dispose();}
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reports a bad late group once and supports retrying the original cell',async()=>{
    let bad=true;
    const error=vi.spyOn(console,'error').mockImplementation(()=>{});
    const {game,read}=await stream(district(128),text=>bad ? text.replace('"house-127"','"bad id"') : text);
    try {
      vi.runAllTimers();
      expect(game.worldStats).toMatchObject({pending:0,loaded:0,errors:1});
      expect(error).toHaveBeenCalledOnce();
      bad=false;
      game.retryWorld();
      game.updateWorld();
      await game.worldReady();
      expect(game.worldStats).toMatchObject({objects:128,pending:0,errors:0});
      expect(read).toHaveBeenCalledTimes(2);
    } finally {game.dispose();}
  });
});
