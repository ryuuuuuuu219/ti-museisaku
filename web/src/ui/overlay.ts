import type { BattleConfig, BattleState, Command } from '../sim/battle';
import { formatMagnitude } from '../sim/numeric';
import { health } from '../sim/formulas';
export interface Actions {start(config:BattleConfig):void;command(command:Command):void;fixture(kind:'targets'|'approach'|'contact'|'failure'):void;restart():void;prepare():void;exportReplay():void}
export function mountShell(root:HTMLElement,actions:Actions){
 root.innerHTML=`<main class="shell">
 <header class="topbar"><div class="identity"><span class="mark">反</span><div><p class="eyebrow">REACTION TOWER DEFENSE</p><h1>反応TD</h1></div></div><span class="badge">フェーズ01 / 戦闘試験</span></header>
 <section class="workspace"><div class="section-heading"><div><p class="eyebrow">01 / COMBAT LAB</p><h2>中央タワー戦闘試験</h2></div><span id="status" role="status">準備</span></div>
 <form id="setup" class="controls"><label>ティア<select name="tier">${[1,2,3,4,5,6].map(x=>`<option value="${x}">T${x}</option>`).join('')}</select></label>
 <label>再現シード<input name="seed" type="number" min="0" max="4294967295" step="1" value="1" required></label>
 <label>開始属性<select name="element" required><option value="">選択してください</option><option value="water">水</option><option value="fire">火</option><option value="lightning">雷</option></select></label><button type="submit">試験開始</button></form>
 <div class="hud"><span id="hp">HP —</span><span id="element">属性 —</span><span>W1（固定試験）</span><span id="priority">優先対象 なし</span></div>
 <div class="field"><canvas aria-label="射撃・優先対象選択の戦場"></canvas><div class="field-label">60 Hz / XY PLANE</div></div>
 <div class="controls" id="battle-controls"><button type="button" data-element="water">水 [1]</button><button type="button" data-element="fire">火 [2]</button><button type="button" data-element="lightning">雷 [3]</button><button type="button" id="withdraw">撤退</button><button type="button" id="restart">再開始</button><button type="button" id="prepare">準備へ</button></div>
 <p id="counts" class="hint">射撃 0 · 命中 0 · 撃破 0 · 被弾 0</p>
 <details open><summary>開発用の試験条件</summary><p>全強化Lv0・追加弾なし。W1固定で自動スポーンなし。初弾待ち0秒・点状の弾は試験条件です。通常プレイ設定ではありません。被弾試験の敵はHP=1e100、接触後消滅です。</p>
 <div class="controls"><button type="button" data-fixture="targets">試験：静止□を2体配置</button><button type="button" data-fixture="approach">試験：接近□を2体配置</button><button type="button" data-fixture="contact">試験：現在HPの25%被弾</button><button type="button" data-fixture="failure">試験：致死被弾</button><button type="button" id="replay">再現ログ保存</button></div>
 <p>敵クリックで優先、空白クリックで解除。水・火・雷は次の弾から適用。被弾円は20U、タワーは50U。回復は毎秒。追加弾の確率接続・化学反応・報酬・ウェーブ進行は未実装。</p></details>
 </section><footer class="page-footer">Web / K00–K02 · 試験中（フェーズ全体の完了ではありません）</footer></main>`;
 const find=<T extends HTMLElement>(selector:string)=>{const el=root.querySelector<T>(selector);if(!el)throw new Error(selector);return el;};
 const canvas=find<HTMLCanvasElement>('canvas'),form=find<HTMLFormElement>('#setup');
 form.addEventListener('submit',e=>{e.preventDefault();if(!form.reportValidity())return;const data=new FormData(form);const element=data.get('element');if(element!=='water'&&element!=='fire'&&element!=='lightning')return;
 actions.start({mode:'test',seed:Number(data.get('seed')),tier:Number(data.get('tier')),element,towerRadius:50,recoveryPeriodSeconds:1,firstShotDelaySeconds:0,healthLevel:0,recoveryLevel:0,damageLevel:0,rangeLevel:0,speedLevel:0,criticalLevel:0,criticalPowerLevel:0,shotA:0,shotB:0});});
 root.querySelectorAll<HTMLButtonElement>('[data-element]').forEach(b=>b.addEventListener('click',()=>{const element=b.dataset.element;if(element==='water'||element==='fire'||element==='lightning')actions.command({type:'element',element});}));
 root.querySelectorAll<HTMLButtonElement>('[data-fixture]').forEach(b=>b.addEventListener('click',()=>{const kind=b.dataset.fixture;if(kind==='targets'||kind==='approach'||kind==='contact'||kind==='failure')actions.fixture(kind);}));
 find('#withdraw').addEventListener('click',()=>actions.command({type:'withdraw'}));find('#restart').addEventListener('click',actions.restart);find('#prepare').addEventListener('click',actions.prepare);find('#replay').addEventListener('click',actions.exportReplay);
 const set=(id:string,text:string)=>{const el=find(id);if(el.textContent!==text)el.textContent=text;};
 return {canvas,update(state:BattleState|null){
  const active=state?.status==='battle';form.hidden=!!state;
  set('#status',!state?'準備':state.status==='battle'?'戦闘中':state.status==='failed'?'失敗':'撤退完了');
  set('#hp',state?`HP ${formatMagnitude(state.hp)} / ${formatMagnitude(health(state.config.healthLevel))}`:'HP —');
  set('#element',state?`属性 ${state.element==='water'?'水':state.element==='fire'?'火':'雷'}`:'属性 —');
  set('#priority',`優先対象 ${state?.priority??'なし'}`);
  set('#counts',state?`射撃 ${state.shots} · 命中 ${state.hits} · 撃破 ${state.kills} · 被弾 ${state.contacts}`:'射撃 0 · 命中 0 · 撃破 0 · 被弾 0');
  root.querySelectorAll<HTMLButtonElement>('[data-fixture],[data-element],#withdraw').forEach(b=>{b.disabled=!active;});
  find<HTMLButtonElement>('#restart').disabled=!state;find<HTMLButtonElement>('#replay').disabled=!state;
 },dispose:()=>root.replaceChildren()};
}
