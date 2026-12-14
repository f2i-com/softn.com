import { expect,it } from 'vitest';
import { Game } from '../src/game';
import { createProject } from '../src/project';

it('delivers short taps once, preserves holds and clears pending input on restart and blur',()=>{
  const seen:boolean[]=[];
  const game=new Game(createProject(),{update:g=>seen.push(g.keys.has(' '))});
  const press=()=>game.setKey(' ',true),release=()=>game.setKey(' ',false);
  press();release();game.step(.1);game.step(.1);
  expect(seen.splice(0)).toEqual([true,false]);
  press();game.step(.1);press();game.step(.1);release();game.step(.1);
  expect(seen.splice(0)).toEqual([true,true,false]);
  press();release();press();game.step(.1);game.step(.1);
  release();press();release();game.clearInput();game.step(.1);
  press();release();game.restart();game.step(.1);
  expect(seen).toEqual([true,true,false,false]);
  game.dispose();
});
