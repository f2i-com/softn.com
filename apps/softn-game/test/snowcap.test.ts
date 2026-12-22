import { afterEach, describe, expect, it, vi } from 'vitest';
import { Game, validateProject, type GameHooks } from '@softn/game';
import { snowcapSprint } from '../../../examples/game-studio/Snowcap-Sprint';
import { gameFiles } from '../src/bundle';

async function setup() {
  const files=gameFiles(snowcapSprint());
  const hooks:GameHooks=await import(/* @vite-ignore */ 'data:text/javascript;charset=utf-8,'+encodeURIComponent(String(files['game.js'])));
  const score={textContent:''},message={textContent:''};
  vi.stubGlobal('document',{getElementById:(id:string)=>id==='score'?score:message});
  const game=new Game(validateProject(JSON.parse(String(files['scene.json']))),hooks);
  const tick=(frames:number)=>{for(let i=0;i<frames;i++)game.step(.05);};
  function tap(key:string) {
    game.setKey(key,true);
    game.setKey(key,false);
    tick(1);
  }
  game.restart();
  return {game,score,message,tap,tick};
}

afterEach(()=>vi.unstubAllGlobals());

describe('Snowcap Sprint',()=>{
  it('keeps repeated scenery batchable, with just one moving collider',()=>{
    const {nodes,sharePrimitives}=snowcapSprint();
    expect(sharePrimitives).toBe(true);
    expect(nodes.filter(n=>n.body?.type==='dynamic')).toHaveLength(1);
    expect(nodes.filter(n=>n.body?.type==='static').length).toBeGreaterThanOrEqual(120);
    expect(nodes.filter(n=>n.kind==='cone' && n.color==='#f0faff' && !n.shader).length).toBeGreaterThanOrEqual(50);
    expect(nodes.find(n=>n.id==='Powder')?.particles?.count).toBeGreaterThan(4096);
  });

  it('scores only on contacts, reaches the finish on boost, then fully restarts',async()=>{
    const {game,score,message,tick,tap}=await setup();
    try {
      const emit=vi.spyOn(game,'emit');
      expect(message.textContent).toContain('launch');
      game.setKey('w',true);
      for(let i=0;i<190 && !message.textContent.includes('retry');i++){
        if (message.textContent.includes('Move left')) tap('a');
        else if (message.textContent.includes('Move right')) tap('d');
        else tick(1);
      }
      expect(game.score).toBe(8);
      expect(score.textContent).toContain('8 / 8');
      expect(message.textContent).toContain('Perfect run!');
      expect(game.objects.get('Sun-7')!.visible).toBe(false);
      expect(emit).toHaveBeenCalledTimes(10);
      expect(game.camera.position.z).toBeLessThan(-120);
      expect(game.physics.velocity('Board')).toEqual([0,0,0]);
      game.restart();
      expect(game.score).toBe(0);
      expect(game.objects.get('Sun-7')!.visible).toBe(true);
      expect(game.camera.position.z).toBe(6.5);
      expect(message.textContent).toContain('launch');
      tap(' ');
      tick(264);
      expect(game.score).toBe(4);
      expect(message.textContent).toContain('Get 6 gates');
      expect(emit).toHaveBeenCalledTimes(14);
    } finally {game.dispose();}
  });

  it('slows down on hitting a bank, then steers back to the outer lane',async()=>{
    const {game,message,tick,tap}=await setup();
    try {
      tap(' '); tap('d'); tick(3); tap('d'); tick(6);
      expect(message.textContent).toContain('Snow bank');
      expect(game.physics.velocity('Board')?.[2]).toBe(-4);
      tick(16);
      expect(game.objects.get('Board')!.position.x).toBeCloseTo(2.74);
      game.setKey('s',true);
      tick(1);
      expect(game.physics.velocity('Board')?.[2]).toBe(-6);
    } finally {game.dispose();}
  });
});
