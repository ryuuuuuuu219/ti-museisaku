import { advanceBattle, createBattle, type BattleConfig, type BattleState, type Command } from '../sim/battle';
import { FIXED_STEP_SECONDS } from '../sim/step';
import { createFixtures, type FixtureKind } from '../sim/fixtures';
import type { Replay } from '../sim/replay';
import {
  battleConfigFromProfile, buyUpgrade, createProfile, equipWeapon, grantSettlement,
  profileEquipment, sellWeapon, unequipWeapon, type Profile,
} from '../sim/profile';
import { SaveStore, localStorageLike } from './save';
import { effectiveTimeScale, qolTimeMultiplier, type TimeMode } from '../sim/time-control';

/**
 * Session: battle loop plus persistent profile (phase04 / K09).
 * Settlement intake grants exactly once per transaction key and keeps the
 * result pending until the save succeeds; retrying only re-saves, it never
 * re-grants (N15). Upgrades, sales and equipment changes are between-runs
 * only and are reflected in the next run's config.
 *
 * Time control (phase09 / K17): pause / normal / fast buttons drive the
 * single game clock through effectiveTimeScale(mode, QoL multiplier from
 * the run config's time levels, unify acceleration). The mode resets to
 * normal on start, restart, preparation and run end, so no multiplier
 * carries over. Commands issued while paused queue for the first tick
 * after resuming; withdraw resumes first (provisional reading).
 */
export interface SessionMeta {
  readonly profile: Profile;
  readonly saveMessage: string;
  readonly savePending: boolean;
  readonly saveCorrupt: boolean;
  readonly timeMode: TimeMode;
  /** QoL fast multiplier for the current run config (1 before any run). */
  readonly qolMultiplier: number;
}

interface StartParams {
  readonly mode: 'test' | 'normal';
  readonly seed: number;
  readonly tier: number;
  readonly element: BattleConfig['element'];
  /** Test-mode level overrides from the setup form; normal mode uses profile. */
  readonly testConfig: BattleConfig | null;
  /** Canvas aspect ratio at start (chain wrap boundary, 2026-12-27). */
  readonly viewAspect: number;
}

export function createSession(onFrame:(state:BattleState|null,meta:SessionMeta)=>void,onError:(message:string)=>void) {
 const store=new SaveStore(localStorageLike());
 const loaded=store.load();
 let profile:Profile=loaded.profile??createProfile();
 let saveMessage=loaded.message;
 let savePending=false;
 const saveCorrupt=loaded.status==='corrupt';
 let state:BattleState|null=null,previous:number|null=null,elapsed=0,frameId=0,nextId=1;
 let fault=false;
 let queue:Command[]=[],frames:{tick:number;commands:Command[]}[]=[];
 let lastStart:StartParams|null=null;
 let timeMode:TimeMode='normal';
 let runSerial=0;
 const meta=():SessionMeta=>({profile,saveMessage,savePending,saveCorrupt,timeMode,
  qolMultiplier:state?qolTimeMultiplier(state.config.timeA??0,state.config.timeB??0):1});
 function persist(){
  const result=store.save(profile);
  savePending=!result.ok;
  saveMessage=result.message;
  return result.ok;
 }
 function intakeSettlement(){
  const settlement=state?.settlement;
  if(!settlement)return;
  const key=`${runSerial}:${settlement.transactionId}`;
  if(profile.settledTransactions.includes(key))return;
  const result=grantSettlement(profile,key,settlement);
  if(result.granted){
   profile=result.profile;
   // Held pending until the save succeeds; retry re-saves without re-granting.
   persist();
  }
 }
 function start(params:StartParams){
  lastStart=params;
  runSerial=profile.nextRunSerial;
  profile={...profile,nextRunSerial:profile.nextRunSerial+1};
  persist();
  const baseConfig=params.mode==='normal'||!params.testConfig
   ? battleConfigFromProfile(profile,params)
   : {...params.testConfig,weapons:profileEquipment(profile)};
  const config={...baseConfig,viewAspect:params.viewAspect};
  state=createBattle(config);fault=false;onError('');queue=[];frames=[];nextId=1;previous=null;elapsed=0;timeMode='normal';onFrame(state,meta());
 }
 function enqueue(command:Command){
  if(state?.status!=='battle'||fault)return;
  // Withdraw while paused resumes first so the run can always end.
  if(command.type==='withdraw'&&timeMode==='pause')timeMode='normal';
  queue.push(command);
 }
 function setTimeMode(mode:TimeMode){
  if(state?.status!=='battle')return;
  timeMode=mode;elapsed=0;previous=null;onFrame(state,meta());
 }
 function fixture(kind:FixtureKind){
  if(!state||state.status!=='battle'||fault)return;
  const fixtures=createFixtures(kind,state,nextId);nextId+=fixtures.length;
  fixtures.forEach(enemy=>enqueue({type:'spawn-test',enemy}));
 }
 const betweenRuns=()=>state?.status!=='battle';
 function applyProfile(result:{profile:Profile;ok:boolean;reason:string}){
  if(!result.ok){onError(result.reason);onFrame(state,meta());return;}
  onError('');profile=result.profile;persist();onFrame(state,meta());
 }
 function equip(instanceId:number,slot:number){
  if(!betweenRuns())return;
  applyProfile(equipWeapon(profile,instanceId,slot));
 }
 function unequip(slot:number){
  if(!betweenRuns())return;
  applyProfile(unequipWeapon(profile,slot));
 }
 function buy(fieldId:string){
  if(!betweenRuns())return;
  applyProfile(buyUpgrade(profile,fieldId));
 }
 function sell(instanceId:number){
  if(!betweenRuns())return;
  applyProfile(sellWeapon(profile,instanceId));
 }
 function retrySave(){
  persist();onFrame(state,meta());
 }
 function exportSave():string{
  return store.exportText(profile);
 }
 function importSave(text:string){
  if(!betweenRuns())return;
  try{
   profile=store.importText(text);
   onError('');persist();
   saveMessage='インポートしました';
  }catch(error){
   onError(`インポートできません: ${error instanceof Error?error.message:String(error)}`);
  }
  onFrame(state,meta());
 }
 function resetSave(){
  if(!betweenRuns())return;
  profile=createProfile();
  onError('');persist();
  saveMessage='保存データを初期化しました';
  onFrame(state,meta());
 }
 const reset=()=>{previous=null;elapsed=0;};
 function frame(now:number){
  if(document.hidden)reset();
  else {if(previous!==null&&state?.status==='battle'&&!fault){
    const rate=effectiveTimeScale(timeMode,
      qolTimeMultiplier(state.config.timeA??0,state.config.timeB??0),state.timeScale||1);
    elapsed+=(now-previous)/1000*rate;
   }previous=now;
   while(elapsed>=FIXED_STEP_SECONDS&&state?.status==='battle'&&!fault){
    const commands=queue;queue=[];const tick=state.tick;
    try {const next=advanceBattle(state,commands);if(commands.length)frames.push({tick,commands:structuredClone(commands)});state=next;elapsed-=FIXED_STEP_SECONDS;} catch(error){fault=true;elapsed=0;onError(error instanceof Error?error.message:String(error));}
   }
   intakeSettlement();
   // Run end releases the time multiplier (K17).
   if(state&&state.status!=='battle'&&timeMode!=='normal'){timeMode='normal';elapsed=0;}
   onFrame(state,meta());
  }
  frameId=requestAnimationFrame(frame);
 }
 document.addEventListener('visibilitychange',reset);frameId=requestAnimationFrame(frame);
 return {start,enqueue,setTimeMode,fixture,equip,unequip,buy,sell,retrySave,exportSave,importSave,resetSave,
  restart:()=>{if(lastStart)start(lastStart);},
  prepare:()=>{fault=false;onError('');state=null;queue=[];frames=[];timeMode='normal';reset();onFrame(null,meta());},
  replay:():Replay|null=>state?{version:19,config:state.config,frames,finalTick:state.tick}:null,
  meta,
  dispose:()=>{cancelAnimationFrame(frameId);document.removeEventListener('visibilitychange',reset);},
 };
}
export function downloadReplay(replay:Replay|null):void {
 if(!replay)return;downloadText(JSON.stringify(replay,null,2),'reaction-td-replay.json');
}
export function downloadSave(text:string):void {
 downloadText(text,'reaction-td-save.json');
}
function downloadText(text:string,filename:string):void {
 const url=URL.createObjectURL(new Blob([text],{type:'application/json'}));
 const a=document.createElement('a');a.href=url;a.download=filename;a.click();URL.revokeObjectURL(url);
}
