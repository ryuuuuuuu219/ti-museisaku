import { advanceBattle, createBattle, type BattleConfig, type BattleState, type Command } from '../sim/battle';
import { FIXED_STEP_SECONDS } from '../sim/step';
import { createFixtures, type FixtureKind } from '../sim/fixtures';
import type { Replay } from '../sim/replay';
export function createSession(onFrame:(state:BattleState|null)=>void,onError:(message:string)=>void) {
 let state:BattleState|null=null,previous:number|null=null,elapsed=0,frameId=0,nextId=1;
 let fault=false;
 let queue:Command[]=[],frames:{tick:number;commands:Command[]}[]=[];
 function start(config:BattleConfig){state=createBattle(config);fault=false;onError('');queue=[];frames=[];nextId=1;previous=null;elapsed=0;onFrame(state);}
 function enqueue(command:Command){if(state?.status==='battle'&&!fault)queue.push(command);}
 function fixture(kind:FixtureKind){
  if(!state||state.status!=='battle'||fault)return;
  const fixtures=createFixtures(kind,state,nextId);nextId+=fixtures.length;
  fixtures.forEach(enemy=>enqueue({type:'spawn-test',enemy}));
 }
 const reset=()=>{previous=null;elapsed=0;};
 function frame(now:number){
  if(document.hidden)reset();
  else {if(previous!==null&&state?.status==='battle'&&!fault)elapsed+=(now-previous)/1000;previous=now;
   while(elapsed>=FIXED_STEP_SECONDS&&state?.status==='battle'&&!fault){
    const commands=queue;queue=[];const tick=state.tick;
    try {const next=advanceBattle(state,commands);if(commands.length)frames.push({tick,commands:structuredClone(commands)});state=next;elapsed-=FIXED_STEP_SECONDS;} catch(error){fault=true;elapsed=0;onError(error instanceof Error?error.message:String(error));}
   }
   onFrame(state);
  }
  frameId=requestAnimationFrame(frame);
 }
 document.addEventListener('visibilitychange',reset);frameId=requestAnimationFrame(frame);
 return {start,enqueue,fixture,restart:()=>{if(state)start(state.config);},
  prepare:()=>{fault=false;onError('');state=null;queue=[];frames=[];reset();onFrame(null);},
  replay:():Replay|null=>state?{version:2,config:state.config,frames,finalTick:state.tick}:null,
  dispose:()=>{cancelAnimationFrame(frameId);document.removeEventListener('visibilitychange',reset);},
 };
}
export function downloadReplay(replay:Replay|null):void {
 if(!replay)return;const url=URL.createObjectURL(new Blob([JSON.stringify(replay,null,2)],{type:'application/json'}));
 const a=document.createElement('a');a.href=url;a.download='reaction-td-phase01-replay.json';a.click();URL.revokeObjectURL(url);
}
