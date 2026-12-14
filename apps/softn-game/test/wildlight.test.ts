import {afterEach,describe,expect,it,vi} from 'vitest';
import {Game,type GameHooks,type GameProject} from '@softn/game';
import {wildlightRidge,wildlightTrail} from '../../../examples/game-studio/Wildlight-Trail';
import {gameFiles} from '../src/bundle';

function journey(project:GameProject) {
  const files=gameFiles(project);
  const url='data:text/javascript;charset=utf-8,'+encodeURIComponent(String(files['game.js']));
  return import(/* @vite-ignore */ url) as Promise<GameHooks>;
}

afterEach(()=>vi.unstubAllGlobals());

describe('Wildlight Trail',()=>{
  it.each([.025,.1])('walks both generated biomes with %s s frames and preserves progress across the pass',async dt=>{
    const score={textContent:''},message={textContent:''};
    vi.stubGlobal('document',{getElementById:(id:string)=>id==='score'?score:message});
    const home=wildlightTrail(),ridge=wildlightRidge();
    const open=vi.fn();
    const levels=[{id:'ridge',name:ridge.name}];
    const run=(game:Game)=>{
      game.restart();
      game.setKey('w',true);
      for(let i=0;i<Math.ceil(10/dt) && !game.won;i++)game.step(dt);
      game.setKey('w',false);
      expect(game.score).toBe(4);
      expect(game.landscapeStats.generated).toBeGreaterThan(9);
      expect(game.weatherState().transitioning).toBe(true);
      game.setKey(' ',true);
      game.step(dt);
    };
    const trail=new Game(home,{...await journey(home),session:{id:'home',levels,open}});
    try{
      expect(home.weather?.preset).toBe('Rain');
      run(trail);
      expect(open.mock.calls[0]).toMatchObject(['ridge',{totalScore:4,playerId:'Pip',stats:{fireflies:4}}]);
    }finally{trail.dispose();}
    const pass=new Game(ridge,{...await journey(ridge),session:{id:'ridge',levels,open,state:open.mock.calls[0][1]}});
    try{
      expect(ridge.weather?.preset).toBe('Snow');
      run(pass);
      expect(score.textContent).toContain('8 lights');
      expect(open.mock.calls[1]).toMatchObject(['home',{totalScore:8,playerId:'Pip',stats:{fireflies:8}}]);
    }finally{pass.dispose();}
  });
});
