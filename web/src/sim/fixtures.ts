/** Explicit developer scenarios. Never read by production enemy definitions. */
import type { BattleState, Enemy } from './battle';
import { basicEnemy } from './catalog';
import { categoryValues } from './formulas';
import { magnitude, multiply } from './numeric';
export type FixtureKind='targets'|'approach'|'contact'|'failure'|'swarm';
export function createFixtures(kind:FixtureKind,state:BattleState,firstId:number):readonly Enemy[] {
  const values=categoryValues(state.config.tier,1,'shape');
  if(kind==='approach')return [{x:350,y:100},{x:-350,y:100}].map((position,i)=>basicEnemy(firstId+i,'square',state.config.tier,1,position));
  if(kind==='targets')return [{x:350,y:100},{x:-350,y:100}].map((position,i)=>({id:firstId+i,position,hp:values.hp,damage:values.damage,speed:0,glyph:'□',baseShotMultiplier:10}));
  if(kind==='swarm')return Array.from({length:150},(_,i)=>{
    const angle=i/150*Math.PI*2;
    return {id:firstId+i,position:{x:Math.cos(angle)*400,y:Math.sin(angle)*400},hp:magnitude(1,100),damage:magnitude(0),speed:0,glyph:'□',baseShotMultiplier:10};
  });
  return [{id:firstId,position:{x:60,y:0},hp:magnitude(1,100),damage:multiply(state.hp,magnitude(kind==='failure'?2:.25)),speed:0,glyph:'×',baseShotMultiplier:1}];
}
