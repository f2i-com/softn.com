import { describe, expect, it } from 'vitest';
import { Game, createProject, levelState, makeNode, validateLevels, type LevelSession, type LevelState } from '../src';

describe('level sessions',()=>{
  it('transfers a distinct bounded snapshot into the new player before start and keeps win local',async()=>{
    const project=createProject();
    project.nodes.push(makeNode('box','pilot',{role:'player'}),makeNode('sphere','gem',{role:'pickup'}));
    let arrival:LevelState|undefined;
    const session:LevelSession={id:'home',levels:[{id:'port',name:'Harbour'}],open(_id,state){arrival=state;}};
    const home=new Game(project,{session});
    home.restart();
    home.score=7;
    home.stats.keys=2;
    expect(await home.travel('port',{vip:true})).toBe(true);
    home.stats.keys=3;
    home.dispose();
    expect(arrival).toEqual({playerId:'pilot',totalScore:7,from:'home',stats:{keys:2,vip:true}});
    project.nodes[0]=makeNode('sphere','spawn',{role:'player',position:[2,1,0]});
    const port=new Game(project,{session:{...session,id:'port',state:arrival},start(game) {
      expect(game.playerId).toBe('pilot');
      expect(game.player?.position.x).toBe(2);
      expect(game.previousLevel).toBe('home');
      expect(game.stats.vip).toBe(true);
      expect(game.totalScore).toBe(7);
      expect(game.won).toBe(false);
    }});
    port.restart();
    port.score=1;
    expect(port.won).toBe(true);
    expect(port.totalScore).toBe(8);
    port.restart();
    port.dispose();
  });

  it('prevents concurrent travel and resumes the same game if loading fails',async()=>{
    let reject!:(err:Error)=>void;
    let message='';
    const game=new Game(createProject(),{session:{id:'home',levels:[{id:'away',name:'Beach'}],
      open:()=>new Promise((_,fail)=>{reject=fail;}),error:reason=>{message=reason;}}});
    expect(await game.travel('unknown')).toBe(false);
    game.setKey('d',true);
    const result=game.travel('away');
    game.setKey('s',true);
    game.jump();
    expect(await game.travel('away')).toBe(false);
    game.step(.05);
    expect(game.time).toBe(0);
    reject(new Error('offline'));
    expect(await result).toBe(false);
    expect(message).toContain('offline');
    expect(game.keys.size).toBe(0);
    game.step(.05);
    expect(game.time).toBe(.05);
    game.dispose();
  });

  it('rejects unsafe destinations, duplicates, oversized and non-primitive stats',()=>{
    const destination={id:'camp',name:'Camp',url:'https://example.org/camp.softn',sha256:'f'.repeat(64)};
    expect(()=>validateLevels([destination,destination])).toThrow();
    for(const id of ['home','../a','bad/dir','-test',''])expect(()=>validateLevels([{...destination,id}])).toThrow();
    for(const url of ['http://example.org','https://me@site.test','file:///level'])
      expect(()=>validateLevels([{...destination,url}])).toThrow();
    for(const value of [Infinity,NaN,'x'.repeat(513),{},[],null])
      expect(()=>levelState('p',1,{key:value as number},'home')).toThrow();
    expect(()=>levelState('p',1,Object.fromEntries(Array.from({length:24},(_,i)=>['stat'+i,'x'.repeat(450)])),'home')).toThrow();
  });
});
