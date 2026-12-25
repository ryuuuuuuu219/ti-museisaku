import { advanceBattle, createBattle, type BattleConfig, type BattleState, type Command } from '../sim/battle';
import { FIXED_STEP_SECONDS } from '../sim/step';
import { categoryValues } from '../sim/formulas';
import { magnitude, multiply } from '../sim/numeric';
import type { Replay } from '../sim/replay';
export function createSession(onFrame:(state:BattleState|null)=>void) {
 let state:BattleState|null=null,previous:number|null=null,elapsed=0,frameId=0,nextId=1;
 let queue:Command[]=[],frames:{tick:number;commands:Command[]}[]=[];
 function start(config:BattleConfig){state=createBattle(config);queue=[];frames=[];nextId=1;previous=null;elapsed=0;onFrame(state);}
 function enqueue(command:Command){if(state?.status==='battle')queue.push(command);}
 function fixture(kind:'targets'|'approach'|'contact'|'failure'){
  if(!state||state.status!=='battle')return;
  if(kind==='targets'||kind==='approach'){
   const values=categoryValues(state.config.tier,1,'shape');
   for(const position of [{x:350,y:100},{x:-350,y:100}])enqueue({type:'spawn-test',enemy:{id:nextId++,position,hp:values.hp,damage:values.damage,speed:kind==='approach'?200:0,glyph:'□',baseShotMultiplier:10}});
  }else enqueue({type:'spawn-test',enemy:{id:nextId++,position:{x:60,y:0},hp:magnitude(1,100),damage:multiply(state.hp,magnitude(kind==='failure'?2:.25)),speed:0,glyph:'×',baseShotMultiplier:1}});
 }
 const reset=()=>{previous=null;elapsed=0;};
 function frame(now:number){
  if(document.hidden)reset();
  else {if(previous!==null&&state?.status==='battle')elapsed+=(now-previous)/1000;previous=now;
   while(elapsed>=FIXED_STEP_SECONDS&&state?.status==='battle'){
    const commands=queue;queue=[];if(commands.length)frames.push({tick:state.tick,commands:structuredClone(commands)});
    state=advanceBattle(state,commands);elapsed-=FIXED_STEP_SECONDS;
   }
   onFrame(state);
  }
  frameId=requestAnimationFrame(frame);
 }
 document.addEventListener('visibilitychange',reset);frameId=requestAnimationFrame(frame);
 return {start,enqueue,fixture,restart:()=>{if(state)start(state.config);},
  prepare:()=>{state=null;queue=[];frames=[];reset();onFrame(null);},
  replay:():Replay|null=>state?{version:1,config:state.config,frames,finalTick:state.tick}:null,
  dispose:()=>{cancelAnimationFrame(frameId);document.removeEventListener('visibilitychange',reset);},
 };
}
export function downloadReplay(replay:Replay|null):void {
 if(!replay)return;const url=URL.createObjectURL(new Blob([JSON.stringify(replay,null,2)],{type:'application/json'}));
 const a=document.createElement('a');a.href=url;a.download='reaction-td-phase01-replay.json';a.click();URL.revokeObjectURL(url);
}
