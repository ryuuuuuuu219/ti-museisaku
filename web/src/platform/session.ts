import { advanceBattle, createBattle, type BattleConfig, type BattleState, type Command } from '../sim/battle';
import { FIXED_STEP_SECONDS } from '../sim/step';
import { createFixtures, type FixtureKind } from '../sim/fixtures';
import type { Replay } from '../sim/replay';
import { add, ZERO, type Magnitude } from '../sim/numeric';
import { SLOT_COUNT, validateEquipment, type WeaponInstance } from '../sim/weapons';

/**
 * In-memory inventory/equipment/currency between runs. Persistent saving is
 * phase04; nothing here touches localStorage. Settlement intake is guarded by
 * transactionId so a run's reward and weapon are granted exactly once.
 */
export interface SessionMeta {
  readonly inventory: readonly WeaponInstance[];
  readonly equipment: readonly (WeaponInstance | null)[];
  readonly totalCurrency: Magnitude;
}
export function createSession(onFrame:(state:BattleState|null,meta:SessionMeta)=>void,onError:(message:string)=>void) {
 let state:BattleState|null=null,previous:number|null=null,elapsed=0,frameId=0,nextId=1;
 let fault=false;
 let queue:Command[]=[],frames:{tick:number;commands:Command[]}[]=[];
 let inventory:WeaponInstance[]=[];
 let equipment:(WeaponInstance|null)[]=Array.from({length:SLOT_COUNT},()=>null);
 let totalCurrency:Magnitude=ZERO;
 const settledTransactions=new Set<string>();
 let nextInstanceId=1;
 const meta=():SessionMeta=>({inventory,equipment,totalCurrency});
 function intakeSettlement(){
  const settlement=state?.settlement;
  if(!settlement||settledTransactions.has(settlement.transactionId))return;
  settledTransactions.add(settlement.transactionId);
  totalCurrency=add(totalCurrency,settlement.currency);
  inventory=[...inventory,{...settlement.weapon,id:nextInstanceId++}];
 }
 function start(config:BattleConfig){
  state=createBattle({...config,weapons:equipment});fault=false;onError('');queue=[];frames=[];nextId=1;previous=null;elapsed=0;onFrame(state,meta());
 }
 function enqueue(command:Command){if(state?.status==='battle'&&!fault)queue.push(command);}
 function fixture(kind:FixtureKind){
  if(!state||state.status!=='battle'||fault)return;
  const fixtures=createFixtures(kind,state,nextId);nextId+=fixtures.length;
  fixtures.forEach(enemy=>enqueue({type:'spawn-test',enemy}));
 }
 function equip(instanceId:number,slot:number){
  if(state?.status==='battle')return; // equipment changes are a between-runs UI path
  const instance=inventory.find(w=>w.id===instanceId);
  if(!instance||slot<0||slot>=SLOT_COUNT)return;
  const next=equipment.map((w,i)=>i===slot?instance:w);
  const errors=validateEquipment(next);
  if(errors.length){onError(`装備できません: ${errors.join('; ')}`);return;}
  onError('');equipment=next;onFrame(state,meta());
 }
 function unequip(slot:number){
  if(state?.status==='battle'||slot<0||slot>=SLOT_COUNT)return;
  equipment=equipment.map((w,i)=>i===slot?null:w);onFrame(state,meta());
 }
 const reset=()=>{previous=null;elapsed=0;};
 function frame(now:number){
  if(document.hidden)reset();
  else {if(previous!==null&&state?.status==='battle'&&!fault)elapsed+=(now-previous)/1000;previous=now;
   while(elapsed>=FIXED_STEP_SECONDS&&state?.status==='battle'&&!fault){
    const commands=queue;queue=[];const tick=state.tick;
    try {const next=advanceBattle(state,commands);if(commands.length)frames.push({tick,commands:structuredClone(commands)});state=next;elapsed-=FIXED_STEP_SECONDS;} catch(error){fault=true;elapsed=0;onError(error instanceof Error?error.message:String(error));}
   }
   intakeSettlement();
   onFrame(state,meta());
  }
  frameId=requestAnimationFrame(frame);
 }
 document.addEventListener('visibilitychange',reset);frameId=requestAnimationFrame(frame);
 return {start,enqueue,fixture,equip,unequip,restart:()=>{if(state)start(state.config);},
  prepare:()=>{fault=false;onError('');state=null;queue=[];frames=[];reset();onFrame(null,meta());},
  replay:():Replay|null=>state?{version:4,config:state.config,frames,finalTick:state.tick}:null,
  dispose:()=>{cancelAnimationFrame(frameId);document.removeEventListener('visibilitychange',reset);},
 };
}
export function downloadReplay(replay:Replay|null):void {
 if(!replay)return;const url=URL.createObjectURL(new Blob([JSON.stringify(replay,null,2)],{type:'application/json'}));
 const a=document.createElement('a');a.href=url;a.download='reaction-td-replay.json';a.click();URL.revokeObjectURL(url);
}
