import type { BattleConfig, BattleState, Command } from '../sim/battle';
import { COMBAT_RULES, upgradeCatalog, type CombatLevels, type UpgradeKey } from '../sim/catalog';
import type { FixtureKind } from '../sim/fixtures';
import { formatMagnitude } from '../sim/numeric';
import { additionalChance, additionalCount, au20ReplacementChance, baseDamage, enemyBase, health, shotsPerSecond, spreadDegrees } from '../sim/formulas';
import { WAVE_TICKS } from '../sim/spawn';
import type { Magnitude } from '../sim/numeric';
import { linkWarnings, SLOT_COUNT, weaponEntry, type WeaponInstance } from '../sim/weapons';
import { profileEquipment, sellPrice, type Profile } from '../sim/profile';
import { UPGRADE_FIELDS } from '../sim/upgrades';
import { compare } from '../sim/numeric';
import { upgradeCost } from '../sim/formulas';
export interface SessionMetaView {
  readonly profile: Profile;
  readonly saveMessage: string;
  readonly savePending: boolean;
  readonly saveCorrupt: boolean;
}
export interface StartRequest {
  readonly mode:'test'|'normal'; readonly seed:number; readonly tier:number;
  readonly element:'water'|'fire'|'lightning'; readonly testConfig:BattleConfig|null;
}
export interface Actions {
  start(request:StartRequest):void; command(command:Command):void; fixture(kind:FixtureKind):void;
  restart():void; prepare():void; exportReplay():void;
  equip(instanceId:number,slot:number):void; unequip(slot:number):void;
  buy(fieldId:string):void; sell(instanceId:number):void;
  retrySave():void; exportSave():void; importSave(text:string):void; resetSave():void;
}
const ELEMENT_NAME={water:'水',fire:'火',lightning:'雷'} as const;
function weaponLabel(instance:WeaponInstance):string{
  const entry=weaponEntry(instance.entryId);
  const link=instance.linkedSlot!==null?` 連接先→${instance.linkedSlot}`:'';
  return `${entry.name}（${ELEMENT_NAME[instance.element]}）P${instance.points.toFixed(1)}${link}`;
}
export function mountShell(root:HTMLElement,actions:Actions){
  root.innerHTML=`<main class="shell">
  <header class="topbar"><div class="identity"><span class="mark">反</span><div><p class="eyebrow">REACTION TOWER DEFENSE</p><h1>反応TD</h1></div></div><span class="badge">フェーズ05 / 超兵器10種の統合</span></header>
  <section class="workspace"><div class="section-heading"><div><p class="eyebrow">01 / COMBAT LAB</p><h2>中央タワー戦闘</h2></div><span id="status" role="status">準備</span></div>
  <form id="setup"><div class="controls"><label>モード<select name="mode"><option value="normal">通常（ウェーブ）</option><option value="test">戦闘試験</option></select></label>
  <label>ティア<select name="tier">${[1,2,3,4,5,6].map(x=>`<option value="${x}">T${x}</option>`).join('')}</select></label>
  <label>再現シード<input name="seed" type="number" min="0" max="4294967295" step="1" value="1" required></label>
  <label>開始属性<select name="element" required><option value="">選択してください</option><option value="water">水</option><option value="fire">火</option><option value="lightning">雷</option></select></label><button type="submit">開始</button></div>
  <details><summary>試験用の強化レベル（戦闘試験モードのみ。通常モードは保存された強化を使用）</summary><div class="level-grid">${upgradeCatalog.map(([key,name,cap])=>`<label>${name}<input name="${key}" type="number" min="0" ${cap===null?'':`max="${cap}"`} step="1" value="0" required></label>`).join('')}</div></details></form>
  <p id="error" role="alert" hidden></p>
  <div class="hud">
    <div class="hud-row"><span id="tier-wave">T— · W—</span><span id="enemy-base">敵基本HP — · 基本ダメージ —</span><span id="au20">Au20置換 —</span><span id="element">属性 —</span><span id="priority">優先対象 なし</span></div>
    <div class="tower-hp"><div class="gauge" id="tower-hp-gauge" role="img" aria-label="タワーHPゲージ"><div class="gauge-ghost" id="tower-hp-ghost"></div><div class="gauge-fill" id="tower-hp-fill"></div></div><span id="hp">HP —</span></div>
    <div class="hud-row"><span id="basic-damage">基本ダメージ（1ヒット） —</span></div>
    <div class="wave-progress"><div class="gauge" id="wave-progress-bar" role="img" aria-label="ウェーブプログレスバー"><div class="gauge-fill wave-fill" id="wave-progress-fill"></div></div><span id="wave">W —</span></div>
    <div class="hud-row"><span id="reward">報酬倍率 — · 獲得通貨 — · 所持通貨 —</span><span id="aiming"></span><span id="timescale"></span></div>
    <div class="weapon-slots" id="weapon-slots" aria-label="超兵器スロット">${Array.from({length:SLOT_COUNT},(_,i)=>`<button type="button" id="weapon-slot-${i}" data-weapon-slot="${i}">${i+1} 空き</button>`).join('')}</div>
  </div>
  <div id="settlement" class="settlement" hidden></div>
  <details id="upgrade-box"><summary>永続強化（ラン外のみ・次のランへ反映）</summary>
    <p class="hint" id="upgrade-currency"></p><div id="upgrades"></div></details>
  <details id="inventory-box"><summary>所持超兵器・装備・売却</summary><div id="inventory"></div></details>
  <details id="save-box"><summary>保存データ（エクスポート／インポート）</summary>
    <p class="hint" id="save-status" role="status"></p>
    <div class="controls">
      <button type="button" id="save-retry" hidden>保存を再試行</button>
      <button type="button" id="save-export">エクスポート</button>
      <label>インポート<input type="file" id="save-import" accept="application/json,.json"></label>
      <button type="button" id="save-reset">保存データを初期化</button>
    </div>
    <p class="hint">保存はlocalStorage（本体＋直前の正常バックアップ）。破損時はバックアップから復旧し、黙って初期化しません。</p></details>
  <div class="field"><canvas aria-label="射撃・優先対象選択の戦場"></canvas><div class="field-label">60 Hz / XY PLANE</div></div>
  <div class="controls" id="battle-controls"><button type="button" data-element="water">水 [1]</button><button type="button" data-element="fire">火 [2]</button><button type="button" data-element="lightning">雷 [3]</button><button type="button" id="withdraw">撤退</button><button type="button" id="restart">再開始</button><button type="button" id="prepare">準備へ</button></div>
  <p id="counts" class="hint">射撃 0 · 追加弾 0 · 命中 0 · 撃破 0 · 被弾 0</p><p id="shot-stats" class="hint"></p>
  <details open><summary>開発用の試験条件</summary><p>W1固定・自動スポーンなし。初弾は対象取得時、通常弾は点状。命中・撃破 → 接触 → 回復の順で処理します。</p>
  <div class="controls"><button type="button" data-fixture="targets">試験：静止□を2体配置</button><button type="button" data-fixture="approach">試験：接近□を2体配置</button><button type="button" data-fixture="contact">試験：現在HPの25%被弾</button><button type="button" data-fixture="failure">試験：致死被弾</button><button type="button" data-fixture="swarm">試験：150体配置</button><button type="button" id="replay">再現ログ保存</button></div>
  <p>敵クリックで優先、空白クリックで解除。水・火・雷は次弾から。敵の被弾円は20U、タワーは${COMBAT_RULES.towerRadius}U、回復は毎秒。静止・被弾・150体は専用データです。被弾/150体試験の敵HPは1e100。接近□には確定したT/W速度補正を適用します。</p>
  <p>追加弾は発射ごとに判定し、奇数IDは＋散布角・偶数IDは－散布角。同方向の弾は重なります。通常モードは18秒ウェーブ・13プリセット・化学反応が接続済みです。超兵器はラン終了時の抽選で取得し、装備して次のランで使えます。</p></details>
  </section><footer class="page-footer">Web / K00–K11 · フェーズ05の検証画面（ボス未実装の周回試作）</footer></main>`;
  const find=<T extends HTMLElement>(selector:string)=>{const el=root.querySelector<T>(selector);if(!el)throw new Error(selector);return el;};
  const canvas=find<HTMLCanvasElement>('canvas'),form=find<HTMLFormElement>('#setup');
  const reportError=(message:string)=>{const el=find('#error');el.textContent=message?`実装上の制限により進行を停止しました。値は切り捨てていません。${message}`:'';el.hidden=!message;};
  form.addEventListener('submit',event=>{
    event.preventDefault();if(!form.reportValidity())return;
    const data=new FormData(form),element=data.get('element');
    if(element!=='water'&&element!=='fire'&&element!=='lightning')return;
    const levels=Object.fromEntries(upgradeCatalog.map(([key])=>[key,Number(data.get(key))])) as Record<UpgradeKey,number>;
    const mode=data.get('mode')==='test'?'test':'normal';
    const testConfig:BattleConfig={...levels as CombatLevels,mode,seed:Number(data.get('seed')),tier:Number(data.get('tier')),element};
    try{actions.start({mode,seed:Number(data.get('seed')),tier:Number(data.get('tier')),element,testConfig:mode==='test'?testConfig:null});}catch(error){reportError(error instanceof Error?error.message:String(error));}
  });
  root.querySelectorAll<HTMLButtonElement>('[data-element]').forEach(button=>button.addEventListener('click',()=>{
    const element=button.dataset.element;if(element==='water'||element==='fire'||element==='lightning')actions.command({type:'element',element});
  }));
  root.querySelectorAll<HTMLButtonElement>('[data-fixture]').forEach(button=>button.addEventListener('click',()=>{
    const kind=button.dataset.fixture;if(kind==='targets'||kind==='approach'||kind==='contact'||kind==='failure'||kind==='swarm')actions.fixture(kind);
  }));
  root.querySelectorAll<HTMLButtonElement>('[data-weapon-slot]').forEach(button=>button.addEventListener('click',()=>{
    actions.command({type:'weapon',slot:Number(button.dataset.weaponSlot)});
  }));
  find('#withdraw').addEventListener('click',()=>actions.command({type:'withdraw'}));find('#restart').addEventListener('click',actions.restart);
  find('#prepare').addEventListener('click',actions.prepare);find('#replay').addEventListener('click',actions.exportReplay);
  find('#save-retry').addEventListener('click',actions.retrySave);
  find('#save-export').addEventListener('click',actions.exportSave);
  find<HTMLInputElement>('#save-import').addEventListener('change',event=>{
    const file=(event.target as HTMLInputElement).files?.[0];
    if(file)void file.text().then(text=>actions.importSave(text));
  });
  find('#save-reset').addEventListener('click',()=>{
    if(window.confirm('保存データを初期化しますか？（直前のデータはバックアップに残ります）'))actions.resetSave();
  });
  const set=(id:string,text:string)=>{const el=find(id);if(el.textContent!==text)el.textContent=text;};
  const setWidth=(id:string,ratio:number)=>{find<HTMLElement>(id).style.width=`${Math.max(0,Math.min(1,ratio))*100}%`;};
  const magnitudeRatio=(value:Magnitude,max:Magnitude):number=>max.m===0?0:Math.max(0,Math.min(1,(value.m/max.m)*10**(value.e-max.e)));
  let ghostRatio=1,ghostAt=0;
  let inventorySignature='';
  const renderInventory=(meta:SessionMetaView,active:boolean)=>{
    const profile=meta.profile;
    const signature=JSON.stringify([profile.inventory.map(w=>w.id),profile.equipment,
      profile.sellMultiplier.coefficient,profile.sellMultiplier.scale,active]);
    if(signature===inventorySignature)return;
    inventorySignature=signature;
    const box=find('#inventory');
    if(profile.inventory.length===0){box.innerHTML='<p class="hint">まだ所持していません。ランを終了すると1個抽選します。</p>';return;}
    box.innerHTML=profile.inventory.map(instance=>{
      const equippedSlot=profile.equipment.findIndex(id=>id===instance.id);
      const options=Array.from({length:SLOT_COUNT},(_,i)=>`<option value="${i}">スロット${i+1}</option>`).join('');
      const price=formatMagnitude(sellPrice(instance,profile.sellMultiplier));
      return `<div class="inventory-row"><span>${weaponLabel(instance)}${equippedSlot>=0?` · 装備中（スロット${equippedSlot+1}）`:''} · 売却価格 ${price}</span>`
        +`<select id="equip-slot-${instance.id}" aria-label="装備先スロット">${options}</select>`
        +`<button type="button" data-equip="${instance.id}" ${active?'disabled':''}>装備</button>`
        +(equippedSlot>=0?`<button type="button" data-unequip="${equippedSlot}" ${active?'disabled':''}>外す</button>`:'')
        +`<button type="button" data-sell="${instance.id}" ${active||equippedSlot>=0?'disabled':''}>売却</button>`
        +'</div>';
    }).join('');
    box.querySelectorAll<HTMLButtonElement>('[data-equip]').forEach(button=>button.addEventListener('click',()=>{
      const id=Number(button.dataset.equip);
      const select=find<HTMLSelectElement>(`#equip-slot-${id}`);
      actions.equip(id,Number(select.value));
    }));
    box.querySelectorAll<HTMLButtonElement>('[data-unequip]').forEach(button=>button.addEventListener('click',()=>{
      actions.unequip(Number(button.dataset.unequip));
    }));
    box.querySelectorAll<HTMLButtonElement>('[data-sell]').forEach(button=>button.addEventListener('click',()=>{
      actions.sell(Number(button.dataset.sell));
    }));
  };
  let upgradeSignature='';
  const renderUpgrades=(meta:SessionMetaView,active:boolean)=>{
    const profile=meta.profile;
    set('#upgrade-currency',`所持通貨 ${formatMagnitude(profile.currency)}${active?'（戦闘中は購入できません）':''}`);
    const signature=JSON.stringify([profile.levels,profile.currency.coefficient,profile.currency.scale,active]);
    if(signature===upgradeSignature)return;
    upgradeSignature=signature;
    const box=find('#upgrades');
    let group='';
    box.innerHTML=UPGRADE_FIELDS.map(field=>{
      const level=profile.levels[field.id]??0;
      const cost=upgradeCost(level);
      const capped=field.cap!==null&&level>=field.cap;
      const affordable=compare(profile.currency,cost)>=0;
      const disabled=active||capped||!affordable||field.disabledReason!==null;
      const heading=field.group!==group?`<h3>${field.group}</h3>`:'';
      group=field.group;
      const note=field.disabledReason?` <span class="hint">${field.disabledReason}</span>`
        :capped?' <span class="hint">上限レベル</span>':'';
      return `${heading}<div class="inventory-row"><span>${field.name} Lv${level}${field.cap!==null?`/${field.cap}`:''} · 次のコスト ${formatMagnitude(cost)}${note}</span>`
        +`<button type="button" data-buy="${field.id}" ${disabled?'disabled':''}>購入</button></div>`;
    }).join('');
    box.querySelectorAll<HTMLButtonElement>('[data-buy]').forEach(button=>button.addEventListener('click',()=>{
      actions.buy(button.dataset.buy!);
    }));
  };
  return {canvas,reportError,update(state:BattleState|null,meta:SessionMetaView){
    const active=state?.status==='battle';form.hidden=!!state;
    set('#status',!state?'準備':state.status==='battle'?'戦闘中':state.status==='failed'?'失敗':'撤退完了');
    const maxHp=state?health(state.config.healthLevel):null;
    set('#hp',state&&maxHp?`HP ${formatMagnitude(state.hp)} / ${formatMagnitude(maxHp)}`:'HP —');
    const hpRatio=state&&maxHp?magnitudeRatio(state.hp,maxHp):1;
    const nowMs=performance.now();
    if(!state||hpRatio>=ghostRatio)ghostRatio=hpRatio;
    else ghostRatio=Math.max(hpRatio,ghostRatio-(nowMs-ghostAt)/1000*0.5);
    ghostAt=nowMs;
    setWidth('#tower-hp-fill',hpRatio);setWidth('#tower-hp-ghost',ghostRatio);
    set('#tier-wave',state?`T${state.config.tier} · W${state.wave}`:'T— · W—');
    set('#enemy-base',state?`敵基本HP ${formatMagnitude(enemyBase(state.config.tier,state.wave))} · 基本ダメージ ${formatMagnitude(enemyBase(state.config.tier,state.wave))}`:'敵基本HP — · 基本ダメージ —');
    set('#au20',state?`Au20置換 ${Number((au20ReplacementChance(state.config.enchantA??0,state.config.enchantB??0,state.waveSpawnCount)*100).toPrecision(3))}%`:'Au20置換 —');
    set('#basic-damage',state?`基本ダメージ（1ヒット） ${formatMagnitude(baseDamage(state.config.damageLevel))}`:'基本ダメージ（1ヒット） —');
    setWidth('#wave-progress-fill',state&&state.config.mode==='normal'?state.waveTick/WAVE_TICKS:0);
    set('#element',state?`属性 ${state.element==='water'?'水':state.element==='fire'?'火':'雷'}`:'属性 —');
    set('#priority',`優先対象 ${state?.priority??'なし'}`);
    set('#wave',state?(state.config.mode==='normal'?`W${state.wave} · ${state.presetId??''} · 敵${state.enemies.length} · 反応${state.reactions}`:'W1（固定試験）'):'W —');
    set('#counts',state?`射撃 ${state.shots} · 追加弾 ${state.additionalShots} · 命中 ${state.hits} · 撃破 ${state.kills} · 被弾 ${state.contacts}`:'射撃 0 · 追加弾 0 · 命中 0 · 撃破 0 · 被弾 0');
    const cfg=state?.config;
    set('#shot-stats',cfg?`${shotsPerSecond(cfg.shotA,cfg.shotB).toFixed(3)}発/秒 · 追加弾 ${additionalCount(cfg.countA,cfg.countB).toFixed(3)}発 · 発生率 ${(additionalChance(cfg.chanceA,cfg.chanceB)*100).toFixed(3)}% · 散布角 ${spreadDegrees(cfg.spreadA,cfg.spreadB).toFixed(3)}°`:'');
    set('#reward',state?`報酬倍率 ${formatMagnitude(state.rewardMultiplier)} · 獲得通貨 ${formatMagnitude(state.currency)} · 所持通貨 ${formatMagnitude(meta.profile.currency)}`:`所持通貨 ${formatMagnitude(meta.profile.currency)}`);
    set('#aiming',state?.aimingSlot!==null&&state?.aimingSlot!==undefined?`座標指定中（スロット${state.aimingSlot+1}）`:'');
    set('#timescale',state&&state.unify?`時間倍率 ×${state.timeScale.toFixed(2)}（統一 ${ELEMENT_NAME[state.unify.element]} · 残り${(state.unify.remainingTicks/60).toFixed(1)}s）`:'');
    const warnings=new Map(linkWarnings((state?.weaponSlots.map(w=>w.instance)??profileEquipment(meta.profile))).map(w=>[w.slot,w.reason]));
    for(let i=0;i<SLOT_COUNT;i++){
      const button=find<HTMLButtonElement>(`#weapon-slot-${i}`);
      const slotState=state?.weaponSlots[i];
      const instance=slotState?.instance??profileEquipment(meta.profile)[i]??null;
      let text=`${i+1} 空き`;
      if(instance){
        const entry=weaponEntry(instance.entryId);
        text=`${i+1} ${entry.name} ${ELEMENT_NAME[instance.element]}`;
        if(instance.linkedSlot!==null)text+=` 連接先→${instance.linkedSlot}`;
        if(slotState&&entry.activation!=='linked'&&entry.activation!=='passive'){
          text+=slotState.cooldownRemaining>0?` CD ${slotState.cooldownRemaining.toFixed(1)}s`:' 発射可';
        }
        if(entry.activation==='passive')text+=' 常時';
        if(entry.activation==='linked')text+=' 連接';
        if(warnings.has(i))text+=' ⚠起点なし';
        if(state?.aimingSlot===i)text+=' 座標指定中';
      }
      if(button.textContent!==text)button.textContent=text;
      button.classList.toggle('warning',warnings.has(i));
      button.classList.toggle('aiming',state?.aimingSlot===i);
      button.disabled=!active||!instance;
    }
    const settlementBox=find('#settlement');
    if(state?.settlement){
      const st=state.settlement;
      settlementBox.hidden=false;
      const text=`ラン終了（${st.reason==='failed'?'失敗':'撤退'}）· 到達W${st.reachedWave} · 報酬倍率 ${formatMagnitude(st.rewardMultiplier)} · 獲得通貨 ${formatMagnitude(st.currency)} · 取得：${weaponLabel(st.weapon)}`;
      if(settlementBox.textContent!==text)settlementBox.textContent=text;
    }else settlementBox.hidden=true;
    renderInventory(meta,active);
    renderUpgrades(meta,active);
    set('#save-status',meta.saveMessage+(meta.savePending?'（未保存の変更があります）':''));
    find<HTMLButtonElement>('#save-retry').hidden=!meta.savePending;
    find<HTMLButtonElement>('#save-export').disabled=active;
    find<HTMLInputElement>('#save-import').disabled=active;
    find<HTMLButtonElement>('#save-reset').disabled=active;
    root.querySelectorAll<HTMLButtonElement>('[data-fixture],[data-element],#withdraw').forEach(b=>{b.disabled=!active;});
    find<HTMLButtonElement>('#restart').disabled=!state;find<HTMLButtonElement>('#replay').disabled=!state;
  },dispose:()=>root.replaceChildren()};
}
