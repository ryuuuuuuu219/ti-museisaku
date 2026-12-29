import type { BattleConfig, BattleState, Command } from '../sim/battle';
import { COMBAT_RULES, upgradeCatalog, type CombatLevels, type UpgradeKey } from '../sim/catalog';
import type { FixtureKind } from '../sim/fixtures';
import { formatMagnitude } from '../sim/numeric';
import { additionalChance, additionalCount, au20ReplacementChance, baseDamage, enchantChance, enemyBase, health, interferenceMultiplier, reactionCoefficient, reactionMultiplier, shotsPerSecond, spreadDegrees, timeMultiplier } from '../sim/formulas';
import { effectiveTimeScale, type TimeMode } from '../sim/time-control';
import { WAVE_TICKS } from '../sim/spawn';
import type { Magnitude } from '../sim/numeric';
import { linkWarnings, SLOT_COUNT, WEAPON_ENTRIES, WEAPON_STAT_FIELDS, weaponEntry, weaponPerformance, type WeaponEntryId, type WeaponInstance, type WeaponStatPreset } from '../sim/weapons';
import { profileEquipment, sellPrice, type Profile } from '../sim/profile';
import { reactionLevelsFrom, UPGRADE_FIELDS } from '../sim/upgrades';
import { compare } from '../sim/numeric';
import { upgradeCost } from '../sim/formulas';
export interface SessionMetaView {
  readonly profile: Profile;
  readonly saveMessage: string;
  readonly savePending: boolean;
  readonly saveCorrupt: boolean;
  readonly timeMode: TimeMode;
  readonly qolMultiplier: number;
}
export interface StartRequest {
  readonly mode:'test'|'normal'; readonly seed:number; readonly tier:number;
  readonly element:'water'|'fire'|'lightning'; readonly testConfig:BattleConfig|null;
  /** Canvas aspect ratio (width / height) at start; the chain per-node
   *  wrap boundary follows the actual visible extent (2026-12-27). */
  readonly viewAspect:number;
}
export interface Actions {
  start(request:StartRequest):void; command(command:Command):void; fixture(kind:FixtureKind):void;
  setTimeMode(mode:TimeMode):void;
  restart():void; prepare():void; exportReplay():void;
  equip(instanceId:number,slot:number):void; unequip(slot:number):void;
  buy(fieldId:string):void; sell(instanceId:number):void;
  retrySave():void; exportSave():void; importSave(text:string):void; resetSave():void;
}
const ELEMENT_NAME={water:'水',fire:'火',lightning:'雷'} as const;
// Individual performance display (2026-12-29 redesign; format is a
// reading): power from P (damage multiplier or bit count), then the
// individual's fixed rotation/scale/count values with units. Link
// probability shows as percent, ratios with 2 decimals, other reals with
// 1 decimal, integers as-is.
function weaponStatsLabel(instance:WeaponInstance):string{
  const perf=weaponPerformance(instance);
  const power=perf.bits!==undefined?`ビット${perf.bits}個`
    :`威力×${perf.damageMultiplier!>=100?perf.damageMultiplier!.toExponential(2):perf.damageMultiplier!.toFixed(2)}`;
  const stats=WEAPON_STAT_FIELDS[instance.entryId].map(f=>{
    const v=instance.stats[f.key]!;
    const text=f.key==='linkProbability'?`${Math.round(v*100)}`
      :f.integer?`${v}`:f.unit===''?v.toFixed(2):v.toFixed(1);
    return `${f.label}${text}${f.unit}`;
  }).join('・');
  return `${power} ${stats}`;
}
function weaponLabel(instance:WeaponInstance):string{
  const entry=weaponEntry(instance.entryId);
  const link=instance.linkedSlot!==null?` 連接先→${instance.linkedSlot}`:'';
  return `${entry.name}（${ELEMENT_NAME[instance.element]}）P${instance.points.toFixed(1)} ${weaponStatsLabel(instance)}${link}`;
}
export function mountShell(root:HTMLElement,actions:Actions){
  root.innerHTML=`<main class="shell">
  <header class="topbar"><div class="identity"><span class="mark">反</span><div><p class="eyebrow">REACTION TOWER DEFENSE</p><h1>反応TD</h1></div></div><span id="status" role="status">準備</span><span class="badge">フェーズ09 / 全強化・時間制御・正式UI</span></header>
  <section class="workspace"><div class="layout">
  <aside class="left">
  <form id="setup"><div class="controls"><label>モード<select name="mode"><option value="normal">通常（ウェーブ）</option><option value="test">戦闘試験</option></select></label>
  <label>ティア<select name="tier">${[1,2,3,4,5,6].map(x=>`<option value="${x}">T${x}</option>`).join('')}</select></label>
  <label>再現シード<input name="seed" type="number" min="0" max="4294967295" step="1" value="1" required></label>
  <label>開始属性<select name="element" required><option value="">選択してください</option><option value="water">水</option><option value="fire">火</option><option value="lightning">雷</option></select></label><button type="submit">開始</button></div>
  <details><summary>試験用の強化レベル（戦闘試験モードのみ。通常モードは保存された強化を使用）</summary><div class="level-grid">${upgradeCatalog.map(([key,name,cap])=>`<label>${name}<input name="${key}" type="number" min="0" ${cap===null?'':`max="${cap}"`} step="1" value="0" required></label>`).join('')}</div></details></form>
  <p id="error" role="alert" hidden></p>
  <div class="hud" aria-label="戦闘情報">
    <div class="hud-row"><span id="tier-wave">T— · W—</span><span id="enemy-base">敵基本HP — · 基本ダメージ —</span><span id="au20">Au20置換 —</span><span id="element">属性 —</span><span id="priority">優先対象 なし</span></div>
    <div class="tower-hp"><div class="gauge" id="tower-hp-gauge" role="img" aria-label="タワーHPゲージ"><div class="gauge-ghost" id="tower-hp-ghost"></div><div class="gauge-fill" id="tower-hp-fill"></div></div><span id="hp">HP —</span></div>
    <div class="hud-row basic-damage-row"><span id="basic-damage">基本ダメージ（1ヒット） —</span></div>
    <div class="wave-progress"><div class="gauge" id="wave-progress-bar" role="img" aria-label="ウェーブプログレスバー"><div class="gauge-fill wave-fill" id="wave-progress-fill"></div></div><span id="wave">W —</span></div>
    <div class="hud-row"><span id="boss">ボス —</span><span id="reward">報酬倍率 — · 獲得通貨 — · 所持通貨 —</span><span id="aiming"></span><span id="timescale"></span></div>
  </div>
  <p class="stage-stats"><span id="counts" class="hint">射撃 0 · 追加弾 0 · 命中 0 · 撃破 0 · 被弾 0</span> <span id="shot-stats" class="hint"></span></p>
  </aside>
  <div class="stage">
  <div class="field"><canvas aria-label="射撃・優先対象選択の戦場"></canvas></div>
  </div>
  <aside class="side">
  <div class="battle-bar">
    <div class="weapon-slots" id="weapon-slots" aria-label="超兵器スロット">${Array.from({length:SLOT_COUNT},(_,i)=>`<button type="button" id="weapon-slot-${i}" data-weapon-slot="${i}">${i+1} 空き</button>`).join('')}</div>
    <div class="battle-actions">
      <div class="controls" id="battle-controls"><button type="button" data-element="water">水 [1]</button><button type="button" data-element="fire">火 [2]</button><button type="button" data-element="lightning">雷 [3]</button><button type="button" id="withdraw">撤退</button><button type="button" id="restart">再開始</button><button type="button" id="prepare">準備へ</button></div>
      <div class="controls" id="time-controls" aria-label="時間操作"><button type="button" data-time-mode="pause" aria-pressed="false">一時停止</button><button type="button" data-time-mode="normal" aria-pressed="true">等速</button><button type="button" data-time-mode="fast" aria-pressed="false">強化倍速</button><button type="button" id="debug-wave-skip">W+10（デバッグ）</button></div>
    </div>
  </div>
  <div class="management">
  <div id="settlement" class="settlement" hidden></div>
  <details id="upgrade-box"><summary>永続強化（ラン外のみ・次のランへ反映）</summary>
    <p class="hint" id="upgrade-currency"></p><div id="upgrades"></div></details>
  <details id="inventory-box"><summary>所持超兵器・装備・売却</summary><p class="hint" id="equipped-summary"></p><div id="inventory"></div></details>
  <details id="save-box"><summary>保存データ（エクスポート／インポート）</summary>
    <p class="hint" id="save-status" role="status"></p>
    <div class="controls">
      <button type="button" id="save-retry" hidden>保存を再試行</button>
      <button type="button" id="save-export">エクスポート</button>
      <label>インポート<input type="file" id="save-import" accept="application/json,.json"></label>
      <button type="button" id="save-reset">保存データを初期化</button>
    </div>
    <p class="hint">保存はlocalStorage（本体＋直前の正常バックアップ）。破損時はバックアップから復旧し、黙って初期化しません。</p></details>
  <details open><summary>開発用の試験条件</summary><p>W1固定・自動スポーンなし。初弾は対象取得時、通常弾は点状。命中・撃破 → 接触 → 回復の順で処理します。</p>
  <div class="controls"><button type="button" data-fixture="targets">試験：静止□を2体配置</button><button type="button" data-fixture="approach">試験：接近□を2体配置</button><button type="button" data-fixture="contact">試験：現在HPの25%被弾</button><button type="button" data-fixture="failure">試験：致死被弾</button><button type="button" data-fixture="swarm">試験：150体配置</button><button type="button" id="spawn-methyl">試験：メチルオレンジ出現</button><button type="button" id="spawn-heme">試験：ヘム出現</button><button type="button" id="spawn-polyethylene">試験：ポリエチレン出現</button><button type="button" id="spawn-rna">試験：RNA出現</button><button type="button" id="spawn-fullerene">試験：(C59N)2出現</button><button type="button" id="spawn-dna">試験：DNA出現</button><button type="button" id="spawn-unknown">試験：Unknown出現</button><button type="button" id="replay">再現ログ保存</button></div>
  <div id="weapon-test-panel">
  <p><strong>超兵器試験</strong>（戦闘試験モードの戦闘中のみ有効。生成した試験用インスタンスは所持品・保存データに残りません）</p>
  <div class="controls">
  <label>エントリ<select id="wt-entry">${WEAPON_ENTRIES.map(entry=>`<option value="${entry.id}">${entry.name}</option>`).join('')}</select></label>
  <label>属性<select id="wt-element"><option value="water">水</option><option value="fire">火</option><option value="lightning">雷</option></select></label>
  <label>参照T<select id="wt-tier">${[1,2,3,4,5,6].map(x=>`<option value="${x}">T${x}</option>`).join('')}</select></label>
  <label>参照ウェーブ<input id="wt-wave" type="number" min="0" max="100000" step="1" value="10" required></label>
  <label>乱数プリセット<select id="wt-preset"><option value="weak">弱い個体</option><option value="central" selected>中央</option><option value="strong">強い個体</option><option value="random">ランダム</option></select></label>
  <label>連接先スロット<select id="wt-linked-slot">${[1,2,3,4,5].map(x=>`<option value="${x}">スロット${x}</option>`).join('')}</select></label>
  <label>装備先スロット<select id="wt-slot">${[1,2,3,4,5].map(x=>`<option value="${x}">スロット${x}</option>`).join('')}</select></label>
  <button type="button" id="wt-equip">生成して装備</button>
  <button type="button" id="wt-reset-cd">CDリセット</button>
  <label class="check"><input type="checkbox" id="wt-link-always">連接確率100%</label>
  <label class="check"><input type="checkbox" id="wt-base-shot-off">ベースショットOFF</label>
  </div>
  <p class="hint" id="wt-status" role="status"></p>
  </div>
  <p>敵クリックで優先、空白クリックで解除。水・火・雷は次弾から。敵の被弾円は20U、タワーは${COMBAT_RULES.towerRadius}U、回復は毎秒。静止・被弾・150体は専用データです。被弾/150体試験の敵HPは1e100。接近□には確定したT/W速度補正を適用します。</p>
  <p>追加弾は発射ごとに判定し、奇数IDは＋散布角・偶数IDは－散布角。同方向の弾は重なります。通常モードは18秒ウェーブ・13プリセット・化学反応が接続済みです。超兵器は到達W10以上・報酬倍率1以上でランを終了したときの抽選で取得し、装備して次のランで使えます。</p></details>
  <footer class="page-footer">Web / K00–K18 · フェーズ09の検証画面（エリート実体は白金以外）</footer>
  </div>
  </aside></div></section></main>`;
  const find=<T extends HTMLElement>(selector:string)=>{const el=root.querySelector<T>(selector);if(!el)throw new Error(selector);return el;};
  const canvas=find<HTMLCanvasElement>('canvas'),form=find<HTMLFormElement>('#setup');
  let lastMeta:SessionMetaView|null=null;
  let lastState:BattleState|null=null;
  // Test-panel toggles are sim commands: while paused they apply on the
  // first tick after resuming, so the checkbox shows the pending value
  // until the state catches up. Cleared when a battle (re)starts.
  let pendingLinkAlways:boolean|null=null;
  let pendingBaseShotOff:boolean|null=null;
  const reportError=(message:string)=>{const el=find('#error');el.textContent=message?`実装上の制限により進行を停止しました。値は切り捨てていません。${message}`:'';el.hidden=!message;};
  form.addEventListener('submit',event=>{
    event.preventDefault();if(!form.reportValidity())return;
    const data=new FormData(form),element=data.get('element');
    if(element!=='water'&&element!=='fire'&&element!=='lightning')return;
    const levels=Object.fromEntries(upgradeCatalog.map(([key])=>[key,Number(data.get(key))])) as Record<UpgradeKey,number>;
    const mode=data.get('mode')==='test'?'test':'normal';
    const saved=lastMeta?.profile.levels??{};
    const testConfig:BattleConfig={...levels as CombatLevels,mode,seed:Number(data.get('seed')),tier:Number(data.get('tier')),element,
      reactionCoefficientLevel:saved.reactionCoefficientLevel??0,
      reactionLevels:reactionLevelsFrom(saved),
      enchantA:saved.enchantA??0,enchantB:saved.enchantB??0,
      interferenceHpA:saved.interferenceHpA??0,interferenceHpB:saved.interferenceHpB??0,
      interferenceCapacityA:saved.interferenceCapacityA??0,interferenceCapacityB:saved.interferenceCapacityB??0,
      timeA:saved.timeA??0,timeB:saved.timeB??0};
    const rect=canvas.getBoundingClientRect();
    const viewAspect=rect.height>0?rect.width/rect.height:1;
    try{actions.start({mode,seed:Number(data.get('seed')),tier:Number(data.get('tier')),element,testConfig:mode==='test'?testConfig:null,viewAspect});}catch(error){reportError(error instanceof Error?error.message:String(error));}
  });
  root.querySelectorAll<HTMLButtonElement>('[data-element]').forEach(button=>button.addEventListener('click',()=>{
    const element=button.dataset.element;if(element==='water'||element==='fire'||element==='lightning')actions.command({type:'element',element});
  }));
  root.querySelectorAll<HTMLButtonElement>('[data-fixture]').forEach(button=>button.addEventListener('click',()=>{
    const kind=button.dataset.fixture;if(kind==='targets'||kind==='approach'||kind==='contact'||kind==='failure'||kind==='swarm')actions.fixture(kind);
  }));
  root.querySelectorAll<HTMLButtonElement>('[data-time-mode]').forEach(button=>button.addEventListener('click',()=>{
    const mode=button.dataset.timeMode;
    if(mode==='pause'||mode==='normal'||mode==='fast')actions.setTimeMode(mode);
  }));
  root.querySelectorAll<HTMLButtonElement>('[data-weapon-slot]').forEach(button=>button.addEventListener('click',()=>{
    actions.command({type:'weapon',slot:Number(button.dataset.weaponSlot)});
  }));
  find('#spawn-methyl').addEventListener('click',()=>actions.command({type:'spawn-graph',kind:'methyl-orange',angle:0.8,distance:600}));
  find('#spawn-heme').addEventListener('click',()=>actions.command({type:'spawn-graph',kind:'heme',angle:2.4,distance:600}));
  find('#spawn-polyethylene').addEventListener('click',()=>actions.command({type:'spawn-graph',kind:'polyethylene',angle:0.8,distance:600}));
  find('#spawn-rna').addEventListener('click',()=>actions.command({type:'spawn-graph',kind:'rna',angle:2.4,distance:600}));
  find('#spawn-fullerene').addEventListener('click',()=>actions.command({type:'spawn-graph',kind:'fullerene-c59n2',angle:1.6,distance:600}));
  find('#spawn-dna').addEventListener('click',()=>actions.command({type:'spawn-graph',kind:'dna',angle:0.8,distance:900}));
  find('#spawn-unknown').addEventListener('click',()=>actions.command({type:'spawn-graph',kind:'unknown',angle:2.4,distance:900}));
  find('#debug-wave-skip').addEventListener('click',()=>actions.command({type:'debug-wave-skip'}));
  // Superweapon test panel (2026-12-29): controls are disabled unless a
  // test-mode battle is running (see update); the sim also ignores
  // these commands outside test mode.
  const wtStatus=find('#wt-status');
  find('#wt-equip').addEventListener('click',()=>{
    const waveInput=find<HTMLInputElement>('#wt-wave');
    if(!waveInput.reportValidity())return;
    const entryId=find<HTMLSelectElement>('#wt-entry').value as WeaponEntryId;
    const element=find<HTMLSelectElement>('#wt-element').value;
    if(element!=='water'&&element!=='fire'&&element!=='lightning')return;
    const slot=Number(find<HTMLSelectElement>('#wt-slot').value)-1;
    // One-per-kind still applies in the test panel; surface it here
    // because the sim's equip-rejected warning has no UI display.
    const kind=weaponEntry(entryId).kind;
    const duplicate=lastState?.weaponSlots.findIndex((w,i)=>
      i!==slot&&w.instance!==null&&weaponEntry(w.instance.entryId).kind===kind)??-1;
    if(duplicate>=0){
      wtStatus.textContent=`同種の超兵器がスロット${duplicate+1}にあるため装備できません（1種1個まで）。装備先をそのスロットにするか、別のエントリを選んでください。`;
      return;
    }
    actions.command({type:'test-equip-weapon',slot,entryId,element,
      tier:Number(find<HTMLSelectElement>('#wt-tier').value),
      wave:Number(waveInput.value),
      preset:find<HTMLSelectElement>('#wt-preset').value as WeaponStatPreset,
      linkedSlot:Number(find<HTMLSelectElement>('#wt-linked-slot').value)});
    wtStatus.textContent=`${weaponEntry(entryId).name}をスロット${slot+1}へ生成して装備します（一時停止中は再開後の最初のtickで反映）。`;
  });
  find('#wt-reset-cd').addEventListener('click',()=>{
    actions.command({type:'test-reset-cooldowns'});
    wtStatus.textContent='全スロットのCDをリセットします（一時停止中は再開後の最初のtickで反映）。';
  });
  find<HTMLInputElement>('#wt-link-always').addEventListener('change',event=>{
    const enabled=(event.target as HTMLInputElement).checked;
    pendingLinkAlways=enabled;
    actions.command({type:'test-link-always',enabled});
  });
  find<HTMLInputElement>('#wt-base-shot-off').addEventListener('change',event=>{
    const enabled=(event.target as HTMLInputElement).checked;
    pendingBaseShotOff=enabled;
    actions.command({type:'test-base-shot-off',enabled});
  });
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
  // Cached element lookups: update() runs every frame, and repeated
  // querySelectorAll over the whole shell measurably costs frame time
  // when hundreds of boss nodes are on screen (2026-12-28).
  const elementCache=new Map<string,HTMLElement>();
  const cached=(id:string):HTMLElement=>{
    let el=elementCache.get(id);
    if(!el){el=find(id);elementCache.set(id,el);}
    return el;
  };
  const timeButtons=[...root.querySelectorAll<HTMLButtonElement>('[data-time-mode]')];
  const elementButtons=[...root.querySelectorAll<HTMLButtonElement>('[data-element]')];
  const weaponButtons=Array.from({length:SLOT_COUNT},(_,i)=>find<HTMLButtonElement>(`#weapon-slot-${i}`));
  const activeOnlyButtons=[...root.querySelectorAll<HTMLButtonElement>('[data-fixture],[data-element],#withdraw,#spawn-methyl,#spawn-heme,#spawn-polyethylene,#spawn-rna,#spawn-fullerene,#spawn-dna,#spawn-unknown')];
  const weaponTestControls=[...root.querySelectorAll<HTMLInputElement|HTMLSelectElement|HTMLButtonElement>('#weapon-test-panel select,#weapon-test-panel input,#weapon-test-panel button')];
  const set=(id:string,text:string)=>{const el=cached(id);if(el.textContent!==text)el.textContent=text;};
  const setWidth=(id:string,ratio:number)=>{cached(id).style.width=`${Math.max(0,Math.min(1,ratio))*100}%`;};
  const magnitudeRatio=(value:Magnitude,max:Magnitude):number=>max.m===0?0:Math.max(0,Math.min(1,(value.m/max.m)*10**(value.e-max.e)));
  let ghostRatio=1,ghostAt=0;
  let inventorySignature='';
  const renderInventory=(meta:SessionMetaView,active:boolean)=>{
    const profile=meta.profile;
    const signature=JSON.stringify([profile.inventory,profile.equipment,
      profile.sellMultiplier.coefficient,profile.sellMultiplier.scale,active]);
    if(signature===inventorySignature)return;
    inventorySignature=signature;
    const equipped=profileEquipment(profile);
    set('#equipped-summary','装備中：'+equipped.map((instance,i)=>
      `スロット${i+1} ${instance?weaponLabel(instance):'空き'}`).join(' ／ '));
    const box=find('#inventory');
    if(profile.inventory.length===0){box.innerHTML='<p class="hint">まだ所持していません。到達W10以上・報酬倍率1以上でランを終了すると1個抽選します。</p>';return;}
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
      const levels=profile.levels;
      const effect=field.id.startsWith('interferenceHp')
        ?` 現在 -${((1-interferenceMultiplier(levels.interferenceHpA??0,levels.interferenceHpB??0))*100).toFixed(3)}%`
        :field.id.startsWith('interferenceCapacity')
        ?` 現在 -${((1-interferenceMultiplier(levels.interferenceCapacityA??0,levels.interferenceCapacityB??0))*100).toFixed(3)}%`
        :field.id.startsWith('enchant')
        ?` 現在 ${(enchantChance(levels.enchantA??0,levels.enchantB??0)*100).toFixed(4)}%`
        :field.id.startsWith('time')
        ?` 現在 ×${timeMultiplier(levels.timeA??0,levels.timeB??0).toFixed(3)}`
        :field.id==='reactionCoefficientLevel'
        ?` 現在 ×${reactionCoefficient(level).toFixed(3)}`
        :field.id.startsWith('reaction.')
        ?` 現在 m×${reactionMultiplier(levels[field.id.replace(/\.[ab]$/,'.a')]??0,levels[field.id.replace(/\.[ab]$/,'.b')]??0).toFixed(1)}`
        :'';
      const note=(field.disabledReason?` <span class="hint">${field.disabledReason}</span>`
        :capped?' <span class="hint">上限レベルです</span>'
        :active?' <span class="hint">戦闘中は購入できません</span>'
        :!affordable?' <span class="hint">通貨が不足しています</span>':'')
        +(effect?` <span class="hint">${effect}</span>`:'');
      return `${heading}<div class="inventory-row"><span>${field.name} Lv${level}${field.cap!==null?`/${field.cap}`:''} · 次のコスト ${formatMagnitude(cost)}${note}</span>`
        +`<button type="button" data-buy="${field.id}" ${disabled?'disabled':''}>購入</button></div>`;
    }).join('');
    box.querySelectorAll<HTMLButtonElement>('[data-buy]').forEach(button=>button.addEventListener('click',()=>{
      actions.buy(button.dataset.buy!);
    }));
  };
  return {canvas,reportError,update(state:BattleState|null,meta:SessionMetaView){
    lastMeta=meta;lastState=state;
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
    const priorityEnemy=state?.priority!=null?state.enemies.find(e=>e.id===state.priority):undefined;
    set('#priority',priorityEnemy
      ?`優先対象 ${priorityEnemy.symbol??priorityEnemy.glyph}${priorityEnemy.part?`（${priorityEnemy.part}）`:''} HP${priorityEnemy.maxHp&&priorityEnemy.maxHp.m>0?Math.floor(magnitudeRatio(priorityEnemy.hp,priorityEnemy.maxHp)*100):100}%`
      :'優先対象 なし');
    set('#wave',state?(state.config.mode==='normal'?`W${state.wave} · ${state.presetId??''} · 敵${state.enemies.length} · 反応${state.reactions}`:'W1（固定試験）'):'W —');
    set('#boss',state&&state.bosses.length>0?state.bosses.map(boss=>{
      const phase=boss.phase==='approach'?'接近':boss.phase==='stationary'?'静止':'突撃';
      const methyl=boss.methyl?` · 属性状態${{basic:'基本',changed:'変化後',third:'第3'}[boss.methyl.state]}`:'';
      const nodes=state.enemies.filter(e=>e.graphId===boss.id);
      const core=nodes.find(e=>e.role==='core');
      const coreHp=core?.maxHp&&core.maxHp.m>0?`・コアHP${Math.floor(magnitudeRatio(core.hp,core.maxHp)*100)}%`:'';
      return `${boss.name}（${phase}・W${boss.spawnWave}出現・ノード残存${nodes.length}/${boss.nodeEnemyIds.length}${coreHp}${methyl}）`;
    }).join(' / '):state&&state.bossSchedule.length>0
      ?`直近の抽選 W${state.bossSchedule[state.bossSchedule.length-1]!.wave} ${state.bossSchedule[state.bossSchedule.length-1]!.name}${state.bossSchedule[state.bossSchedule.length-1]!.spawned?'':'（未実装・出現なし）'}`
      :'ボス —');
    set('#counts',state?`射撃 ${state.shots} · 追加弾 ${state.additionalShots} · 命中 ${state.hits} · 撃破 ${state.kills} · 被弾 ${state.contacts}`:'射撃 0 · 追加弾 0 · 命中 0 · 撃破 0 · 被弾 0');
    const cfg=state?.config;
    set('#shot-stats',cfg?`${shotsPerSecond(cfg.shotA,cfg.shotB).toFixed(3)}発/秒 · 追加弾 ${additionalCount(cfg.countA,cfg.countB).toFixed(3)}発 · 発生率 ${(additionalChance(cfg.chanceA,cfg.chanceB)*100).toFixed(3)}% · 散布角 ${spreadDegrees(cfg.spreadA,cfg.spreadB).toFixed(3)}°`:'');
    set('#reward',state?`報酬倍率 ${formatMagnitude(state.rewardMultiplier)} · 獲得通貨 ${formatMagnitude(state.currency)} · 所持通貨 ${formatMagnitude(meta.profile.currency)}`:`所持通貨 ${formatMagnitude(meta.profile.currency)}`);
    set('#aiming',state?.aimingSlot!==null&&state?.aimingSlot!==undefined?`座標指定中（スロット${state.aimingSlot+1}）`:'');
    const effective=state?effectiveTimeScale(meta.timeMode,meta.qolMultiplier):1;
    const modeName=meta.timeMode==='pause'?'一時停止':meta.timeMode==='fast'?`強化倍速 ×${meta.qolMultiplier.toFixed(2)}`:'等速';
    set('#timescale',state
      ?`時間倍率 ×${effective.toFixed(2)}（${modeName}）`
      :'');
    canvas.dataset.timeMode=meta.timeMode;
    canvas.dataset.effectiveTimeScale=String(effective);
    timeButtons.forEach(button=>{
      const selected=button.dataset.timeMode===meta.timeMode;
      button.setAttribute('aria-pressed',String(selected));
      button.classList.toggle('active',selected);
      button.disabled=!active;
    });
    (cached('#debug-wave-skip') as HTMLButtonElement).disabled=!active||state?.config.mode!=='normal';
    elementButtons.forEach(button=>{
      const selected=state!==null&&button.dataset.element===state.element;
      button.setAttribute('aria-pressed',String(selected));
      button.classList.toggle('active',selected);
    });
    const warnings=new Map(linkWarnings((state?.weaponSlots.map(w=>w.instance)??profileEquipment(meta.profile))).map(w=>[w.slot,w.reason]));
    for(let i=0;i<SLOT_COUNT;i++){
      const button=weaponButtons[i]!;
      const slotState=state?.weaponSlots[i];
      const instance=slotState?.instance??profileEquipment(meta.profile)[i]??null;
      let text=`${i+1} 空き`;
      if(instance){
        const entry=weaponEntry(instance.entryId);
        text=`${i+1} ${entry.name} ${ELEMENT_NAME[instance.element]} ${weaponStatsLabel(instance)}`;
        if(instance.linkedSlot!==null)text+=` 連接先→${instance.linkedSlot}`;
        if(slotState&&entry.activation!=='linked'&&entry.activation!=='passive'){
          text+=slotState.cooldownRemaining>0?` CD ${slotState.cooldownRemaining.toFixed(1)}s`:' 発射可';
        }
        if(entry.activation==='passive')text+=' 常時';
        if(entry.activation==='linked')text+=' 連接';
        if(warnings.has(i))text+=' ⚠起点なし';
        if(state?.aimingSlot===i)text+=' 座標指定中';
      }
      if(button.textContent!==text){button.textContent=text;button.title=text;}
      button.classList.toggle('warning',warnings.has(i));
      button.classList.toggle('aiming',state?.aimingSlot===i);
      button.disabled=!active||!instance;
    }
    const settlementBox=cached('#settlement');
    if(state?.settlement){
      const st=state.settlement;
      settlementBox.hidden=false;
      const acquired=st.weapon?weaponLabel(st.weapon):'なし（ドロップ条件未達：到達W10以上・報酬倍率1以上）';
      const text=`ラン終了（${st.reason==='failed'?'失敗':'撤退'}）· 到達W${st.reachedWave} · 報酬倍率 ${formatMagnitude(st.rewardMultiplier)} · 獲得通貨 ${formatMagnitude(st.currency)} · 取得：${acquired}`;
      if(settlementBox.textContent!==text)settlementBox.textContent=text;
    }else settlementBox.hidden=true;
    renderInventory(meta,active);
    renderUpgrades(meta,active);
    set('#save-status',meta.saveMessage+(meta.savePending?'（未保存の変更があります）':''));
    (cached('#save-retry') as HTMLButtonElement).hidden=!meta.savePending;
    (cached('#save-export') as HTMLButtonElement).disabled=active;
    (cached('#save-import') as HTMLInputElement).disabled=active;
    (cached('#save-reset') as HTMLButtonElement).disabled=active;
    activeOnlyButtons.forEach(b=>{b.disabled=!active;});
    // Superweapon test panel: only during a test-mode battle. Toggle
    // checkboxes mirror sim state (pending value while paused), and a
    // fresh battle always starts with both toggles OFF, so nothing
    // carries into normal mode.
    const weaponTestEnabled=active&&state?.config.mode==='test';
    weaponTestControls.forEach(control=>{control.disabled=!weaponTestEnabled;});
    if(!state||state.tick===0){pendingLinkAlways=null;pendingBaseShotOff=null;}
    if(state&&pendingLinkAlways===state.testLinkAlways)pendingLinkAlways=null;
    if(state&&pendingBaseShotOff===state.testBaseShotOff)pendingBaseShotOff=null;
    (cached('#wt-link-always') as HTMLInputElement).checked=
      pendingLinkAlways??state?.testLinkAlways??false;
    (cached('#wt-base-shot-off') as HTMLInputElement).checked=
      pendingBaseShotOff??state?.testBaseShotOff??false;
    (cached('#restart') as HTMLButtonElement).disabled=!state;(cached('#replay') as HTMLButtonElement).disabled=!state;
  },dispose:()=>root.replaceChildren()};
}
