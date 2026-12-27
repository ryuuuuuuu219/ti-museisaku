import { createBattleRenderer } from './render/battle';
import { mountShell } from './ui/overlay';
import { createSession, downloadReplay, downloadSave } from './platform/session';
import { bindBattleInput } from './platform/battle-input';
import './style.css';
const root=document.querySelector<HTMLElement>('#app');if(!root)throw new Error('Missing app root');
const shell=mountShell(root,{start:c=>session.start(c),command:c=>session.enqueue(c),setTimeMode:m=>session.setTimeMode(m),fixture:k=>session.fixture(k),restart:()=>session.restart(),prepare:()=>session.prepare(),exportReplay:()=>downloadReplay(session.replay()),equip:(id,slot)=>session.equip(id,slot),unequip:slot=>session.unequip(slot),buy:id=>session.buy(id),sell:id=>session.sell(id),retrySave:()=>session.retrySave(),exportSave:()=>downloadSave(session.exportSave()),importSave:text=>session.importSave(text),resetSave:()=>session.resetSave()});
const renderer=createBattleRenderer(shell.canvas);
const session=createSession((state,meta)=>{renderer.draw(state);shell.update(state,meta);},shell.reportError);
renderer.draw(null);shell.update(null,session.meta());
const unbind=bindBattleInput(shell.canvas,renderer.project,session.enqueue);
// Chain per-node wrap boundary follows the actual visible extent
// (2026-12-27): report canvas aspect changes to the sim as commands so
// replays stay deterministic. The session drops them outside a battle.
let lastAspect=0;
const aspectObserver=new ResizeObserver(entries=>{
  const rect=entries[0]?.contentRect;
  if(!rect||rect.height<=0)return;
  const aspect=rect.width/rect.height;
  if(Math.abs(aspect-lastAspect)<0.001)return;
  lastAspect=aspect;
  session.enqueue({type:'view-aspect',aspect});
});
aspectObserver.observe(shell.canvas);
if(import.meta.hot)import.meta.hot.dispose(()=>{unbind();aspectObserver.disconnect();session.dispose();shell.dispose();});
