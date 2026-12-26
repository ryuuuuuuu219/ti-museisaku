import {advanceBattle,createBattle,type BattleConfig,type BattleState,type Command} from './battle';
export interface Replay {readonly version:10;readonly config:BattleConfig;readonly frames:readonly {readonly tick:number;readonly commands:readonly Command[]}[];readonly finalTick:number}
/** Developer replay of a trusted locally exported record, not a save-data importer. */
export function replayBattle(record:Replay):BattleState {
 if(record.version!==10||!Number.isSafeInteger(record.finalTick)||record.finalTick<0)throw new Error('Unsupported replay');
 let last=-1;
 for(const frame of record.frames){if(!Number.isSafeInteger(frame.tick)||frame.tick<=last||frame.tick>record.finalTick)throw new Error('Invalid replay order');last=frame.tick;}
 let state=createBattle(record.config),index=0;
 for(let tick=0;tick<=record.finalTick;tick++){
  const frame=record.frames[index];const commands=frame?.tick===tick?frame.commands:[];
  if(frame?.tick===tick)index++;
  if(tick===record.finalTick&&commands.length===0)break;
  if(state.status!=='battle')throw new Error('Replay continues after terminal state');
  state=advanceBattle(state,commands);
 }
 if(state.tick!==record.finalTick)throw new Error('Replay tick mismatch');
 return state;
}
