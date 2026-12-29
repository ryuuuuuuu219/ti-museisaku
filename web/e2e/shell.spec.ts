import { expect,test } from '@playwright/test';
import { mkdir,readFile,writeFile } from 'node:fs/promises';
import { replayBattle,type Replay } from '../src/sim/replay';
test('phase01 battle controls, recovery, failure, restart and screenshot',async({page},testInfo)=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('/');
 await expect(page.getByRole('heading',{name:'反応TD',exact:true})).toBeVisible();
 const canvas=page.locator('canvas');await expect(canvas).toHaveAttribute('data-status','prepare');
 await page.getByLabel('モード').selectOption('test');await page.getByLabel('ティア').selectOption('6');await page.getByLabel('開始属性').selectOption('water');await page.getByRole('button',{name:'開始',exact:true}).click();
 await expect(page.locator('#status')).toHaveText('戦闘中');await expect.poll(async()=>Number(await canvas.getAttribute('data-tick'))).toBeGreaterThan(0);
 await expect(page.locator('#debug-wave-skip')).toBeDisabled();
 await page.getByRole('button',{name:'試験：静止□を2体配置',exact:true}).click();
 // Bullet speed is 1,300 U/s since phase02, so click before the first hit lands.
 const rect=await canvas.boundingBox();if(!rect)throw new Error('Canvas missing');
 // Square-root display (2026-12-28): click the fixture enemy at world
 // (350,100) through the mapping; r<R so rho=(r/R)/sqrt(3), R=500.
 const displayRadius=Number(await canvas.getAttribute('data-display-radius'));
 const worldR=Math.hypot(350,100);
 const shown=worldR/(Math.sqrt(3)*500)*displayRadius;
 await canvas.click({position:{x:rect.width/2+shown*350/worldR,y:rect.height/2-shown*100/worldR}});
 await expect(page.locator('#priority')).toContainText('優先対象 □');
 await expect.poll(async()=>Number((await page.locator('#counts').innerText()).match(/射撃 (\d+)/)?.[1])).toBeGreaterThan(0);
 await page.getByRole('button',{name:'火 [2]',exact:true}).click();await expect(page.locator('#element')).toHaveText('属性 火');
 await expect(page.locator('#priority')).toContainText('優先対象 □');
 await canvas.click({position:{x:10,y:10}});await expect(page.locator('#priority')).toHaveText('優先対象 なし');
 await mkdir('artifacts',{recursive:true});await page.screenshot({path:'artifacts/phase01-battle.png',fullPage:true});await testInfo.attach('phase01-battle',{path:'artifacts/phase01-battle.png',contentType:'image/png'});
 await expect.poll(async()=>Number((await page.locator('#counts').innerText()).match(/命中 (\d+)/)?.[1])).toBeGreaterThan(0);
 await page.getByRole('button',{name:'再開始',exact:true}).click();
 await page.getByRole('button',{name:'試験：現在HPの25%被弾',exact:true}).click();await expect(page.locator('#counts')).toContainText('被弾 1');
 await expect(page.locator('#hp')).not.toHaveText('HP 001.000 / 001.000');await expect(page.locator('#hp')).toHaveText('HP 001.000 / 001.000');
 await page.getByRole('button',{name:'試験：致死被弾',exact:true}).click();await expect(page.locator('#status')).toHaveText('失敗');
 await page.getByRole('button',{name:'再開始',exact:true}).click();await expect(page.locator('#status')).toHaveText('戦闘中');
 await page.getByRole('button',{name:'撤退',exact:true}).click();await expect(page.locator('#status')).toHaveText('撤退完了');
 const download=page.waitForEvent('download');await page.getByRole('button',{name:'再現ログ保存'}).click();const downloaded=await download;expect(downloaded.suggestedFilename()).toContain('replay');const path=await downloaded.path();if(!path)throw new Error('No replay file');const replay=replayBattle(JSON.parse(await readFile(path,'utf8')) as Replay);expect(replay.status).toBe('withdrawn');
 await page.getByRole('button',{name:'準備へ',exact:true}).click();await expect(page.locator('#status')).toHaveText('準備');
 for(const size of [{width:1920,height:1080},{width:1280,height:720},{width:2560,height:1440},{width:390,height:844}]){
  await page.setViewportSize(size);await expect(canvas).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 }
 const pixel=await canvas.evaluate(el=>{const c=(el as HTMLCanvasElement).getContext('2d')!;return Array.from(c.getImageData(0,0,1,1).data);});expect(pixel).toEqual([16,26,35,255]);expect(errors).toEqual([]);
});


test('upgraded additional shots, replay and short 150-enemy frame measurements',async({page},testInfo)=>{
 test.setTimeout(60000);
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('/');
 await page.getByLabel('モード').selectOption('test');await page.getByLabel('開始属性').selectOption('lightning');
 await page.getByText('試験用の強化レベル（戦闘試験モードのみ。通常モードは保存された強化を使用）',{exact:true}).click();
 for(const name of ['countA','countB','chanceA','chanceB'])await page.locator(`[name="${name}"]`).fill(name==='countA'?'400':'500');
 await page.getByRole('button',{name:'開始',exact:true}).click();
 await page.getByRole('button',{name:'試験：150体配置',exact:true}).click();
 await expect.poll(async()=>Number((await page.locator('#counts').innerText()).match(/追加弾 (\d+)/)?.[1])).toBeGreaterThan(0);
 await expect(page.locator('#shot-stats')).toContainText('発生率 100.000%');
 const canvas=page.locator('canvas');
 await mkdir('artifacts',{recursive:true});
 await page.screenshot({path:'artifacts/phase01-additional-shots.png',fullPage:true});
 await testInfo.attach('additional-shots',{path:'artifacts/phase01-additional-shots.png',contentType:'image/png'});
 const measurements=[];
 for(const size of [{width:1920,height:1080},{width:1280,height:720},{width:2560,height:1440}]){
  await page.setViewportSize(size);await expect(canvas).toBeVisible();
  const ticksBefore=Number(await canvas.getAttribute('data-tick'));
  const frames=await page.evaluate(()=>new Promise<number[]>(resolve=>{
   let previous:number|null=null;const result:number[]=[];
   const collect=(time:number)=>{if(previous!==null)result.push(time-previous);previous=time;if(result.length===120)resolve(result);else requestAnimationFrame(collect);};requestAnimationFrame(collect);
  }));
  frames.sort((a,b)=>a-b);measurements.push({...size,samples:frames.length,medianMs:frames[60],p99Ms:frames[118],ticksAdvanced:Number(await canvas.getAttribute('data-tick'))-ticksBefore});
  expect(measurements.at(-1)!.ticksAdvanced).toBeGreaterThan(0);
 }
 await writeFile('artifacts/phase01-frame-measurements.json',JSON.stringify({scenario:'150 stationary fixture enemies, 3 base shots/s, 8 additional shots, chance 100%, headless Chromium; not target-device certification',measurements},null,2));
 const download=page.waitForEvent('download');await page.getByRole('button',{name:'再現ログ保存'}).click();const path=await (await download).path();if(!path)throw new Error('Missing replay');
 const replay=replayBattle(JSON.parse(await readFile(path,'utf8')) as Replay);expect(replay.additionalShots).toBe(replay.shots*8);expect(replay.enemies).toHaveLength(150);
 await expect(page.getByRole('alert')).toBeHidden();expect(errors).toEqual([]);
});

test('phase02 normal wave mode spawns enemies and shows wave',async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('/');
 await page.getByLabel('開始属性').selectOption('fire');
 await page.getByRole('button',{name:'開始',exact:true}).click();
 await expect(page.locator('#status')).toHaveText('戦闘中');
 await expect(page.locator('#wave')).toContainText('W1');
 await expect(page.locator('#tier-wave')).toHaveText('T1 · W1');
 await expect(page.locator('#enemy-base')).toContainText('敵基本HP');
 await expect(page.locator('#au20')).toContainText('Au20置換');
 await expect(page.locator('#tower-hp-gauge')).toBeVisible();
 await expect(page.locator('#basic-damage')).toContainText('基本ダメージ（1ヒット）');
 await expect(page.locator('#wave-progress-bar')).toBeVisible();
 await expect.poll(async()=>Number(await page.locator('canvas').getAttribute('data-popups'))).toBeGreaterThanOrEqual(0);
 await expect.poll(async()=>Number((await page.locator('#wave').innerText()).match(/敵(\d+)/)?.[1]),{timeout:15000}).toBeGreaterThan(0);
 await page.screenshot({path:'artifacts/phase02-wave.png',fullPage:true});
 expect(errors).toEqual([]);
});

test('phase03 settlement without drop below conditions, and restart',async({page},testInfo)=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('/');
 await page.getByLabel('開始属性').selectOption('fire');
 await page.getByRole('button',{name:'開始',exact:true}).click();
 await expect(page.locator('#status')).toHaveText('戦闘中');
 await expect(page.locator('#weapon-slot-0')).toContainText('空き');
 await expect(page.locator('#reward')).toContainText('報酬倍率');
 await page.getByRole('button',{name:'撤退',exact:true}).click();
 await expect(page.locator('#status')).toHaveText('撤退完了');
 await expect(page.locator('#settlement')).toBeVisible();
 // Drop conditions (2026-12-27): reached W>=10 and reward multiplier>=1.
 await expect(page.locator('#settlement')).toContainText('取得：なし（ドロップ条件未達');
 await page.getByText('所持超兵器・装備・売却',{exact:true}).click();
 await expect(page.locator('#inventory')).toContainText('まだ所持していません');
 await page.getByRole('button',{name:'再開始',exact:true}).click();
 await expect(page.locator('#status')).toHaveText('戦闘中');
 await expect(page.locator('#weapon-slot-0')).toContainText('空き');
 await mkdir('artifacts',{recursive:true});
 await page.screenshot({path:'artifacts/phase03-weapons.png',fullPage:true});
 await testInfo.attach('phase03-weapons',{path:'artifacts/phase03-weapons.png',contentType:'image/png'});
 await page.getByRole('button',{name:'撤退',exact:true}).click();
 await expect(page.locator('#status')).toHaveText('撤退完了');
 await expect(page.locator('#settlement')).toContainText('取得：なし（ドロップ条件未達');
 expect(errors).toEqual([]);
});

test('phase04 import, buy upgrade, sell weapon, reload restores profile',async({page},testInfo)=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('/');
 const {createProfile}=await import('../src/sim/profile');
 const {serializeProfile}=await import('../src/platform/save');
 const {magnitude}=await import('../src/sim/numeric');
 const {weaponStatPresetStats}=await import('../src/sim/weapons');
 const profile={...createProfile(),currency:magnitude(100000),
  inventory:[{id:1,entryId:'railgun' as const,element:'fire' as const,points:100,stats:weaponStatPresetStats('railgun','central',()=>0),linkedSlot:null,decoration:null}],
  nextInstanceId:2};
 await page.getByText('保存データ（エクスポート／インポート）',{exact:true}).click();
 await page.locator('#save-import').setInputFiles({name:'save.json',mimeType:'application/json',buffer:Buffer.from(serializeProfile(profile))});
 await expect(page.locator('#save-status')).toContainText('インポートしました');
 await page.getByText('永続強化（ラン外のみ・次のランへ反映）',{exact:true}).click();
 await expect(page.locator('#upgrade-currency')).toContainText('所持通貨');
 const damageRow=page.locator('#upgrades .inventory-row',{hasText:'基本ダメージ Lv0'});
 await damageRow.getByRole('button',{name:'購入'}).click();
 await expect(page.locator('#upgrades .inventory-row',{hasText:'基本ダメージ Lv1'})).toBeVisible();
 await page.getByText('所持超兵器・装備・売却',{exact:true}).click();
 await expect(page.locator('#inventory')).toContainText('売却価格');
 await page.locator('[data-sell]').first().click();
 await expect(page.locator('#inventory')).toContainText('まだ所持していません');
 await page.reload();
 await page.getByText('永続強化（ラン外のみ・次のランへ反映）',{exact:true}).click();
 await expect(page.locator('#upgrades .inventory-row',{hasText:'基本ダメージ Lv1'})).toBeVisible();
 await page.getByLabel('開始属性').selectOption('fire');
 await page.getByRole('button',{name:'開始',exact:true}).click();
 await expect(page.locator('#status')).toHaveText('戦闘中');
 await expect(page.locator('#basic-damage')).toContainText('002.051');
 await mkdir('artifacts',{recursive:true});
 await page.screenshot({path:'artifacts/phase04-profile.png',fullPage:true});
 await testInfo.attach('phase04-profile',{path:'artifacts/phase04-profile.png',contentType:'image/png'});
 await page.getByRole('button',{name:'撤退',exact:true}).click();
 await expect(page.locator('#settlement')).toContainText('取得：');
 expect(errors).toEqual([]);
});

test('phase05 all-weapon equipment, coordinate weapon and aegis bits',async({page},testInfo)=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('/');
 const {createProfile}=await import('../src/sim/profile');
 const {serializeProfile}=await import('../src/platform/save');
 const {weaponStatPresetStats}=await import('../src/sim/weapons');
 const entries=['vortex','missile','aegis','branch-cd','railgun'] as const;
 const profile={...createProfile(),
  inventory:entries.map((entryId,i)=>({id:i+1,entryId,element:'fire' as const,points:400,
   stats:weaponStatPresetStats(entryId,'central',()=>0),linkedSlot:null,decoration:null})),
  equipment:[1,2,3,4,5],nextInstanceId:6};
 await page.getByText('保存データ（エクスポート／インポート）',{exact:true}).click();
 await page.locator('#save-import').setInputFiles({name:'save.json',mimeType:'application/json',buffer:Buffer.from(serializeProfile(profile))});
 await expect(page.locator('#save-status')).toContainText('インポートしました');
 await page.getByLabel('開始属性').selectOption('fire');
 await page.getByRole('button',{name:'開始',exact:true}).click();
 await expect(page.locator('#status')).toHaveText('戦闘中');
 const canvas=page.locator('canvas');
 await expect.poll(async()=>Number(await canvas.getAttribute('data-orbit-bits'))).toBeGreaterThan(0);
 await expect(page.locator('#weapon-slot-2')).toContainText('イージスビット');
 const rect=await canvas.boundingBox();if(!rect)throw new Error('Canvas missing');
 await page.locator('#weapon-slot-0').click();
 await expect(page.locator('#aiming')).toContainText('座標指定中');
 await canvas.click({position:{x:rect.width/2+80,y:rect.height/2-40}});
 await expect.poll(async()=>Number(await canvas.getAttribute('data-vortexes'))).toBe(1);
 await expect(page.locator('#weapon-slot-4')).toContainText('レールガン');
 await expect(page.locator('#weapon-slot-4')).toContainText('CD32.5秒');
 await expect(page.locator('#timescale')).toContainText('時間倍率 ×1.00（等速）');
 await mkdir('artifacts',{recursive:true});
 await page.screenshot({path:'artifacts/phase05-weapons.png',fullPage:true});
 await testInfo.attach('phase05-weapons',{path:'artifacts/phase05-weapons.png',contentType:'image/png'});
 await page.getByRole('button',{name:'撤退',exact:true}).click();
 await expect(page.locator('#settlement')).toContainText('取得：');
 expect(errors).toEqual([]);
});

test('phase06 methyl orange and heme graph bosses spawn and render',async({page},testInfo)=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('/');
 await page.getByLabel('モード').selectOption('test');
 await page.getByLabel('開始属性').selectOption('water');
 await page.getByRole('button',{name:'開始',exact:true}).click();
 await expect(page.locator('#status')).toHaveText('戦闘中');
 const canvas=page.locator('canvas');
 await page.getByRole('button',{name:'試験：メチルオレンジ出現',exact:true}).click();
 await expect.poll(async()=>Number(await canvas.getAttribute('data-bosses'))).toBe(1);
 await expect.poll(async()=>Number(await canvas.getAttribute('data-boss-nodes'))).toBe(39);
 await expect(page.locator('#boss')).toContainText('メチルオレンジ');
 await page.getByRole('button',{name:'試験：ヘム出現',exact:true}).click();
 await expect.poll(async()=>Number(await canvas.getAttribute('data-bosses'))).toBe(2);
 await expect.poll(async()=>Number(await canvas.getAttribute('data-boss-nodes'))).toBe(39+75);
 await expect(page.locator('#boss')).toContainText('ヘム');
 await page.waitForTimeout(500);
 await mkdir('artifacts',{recursive:true});
 await page.screenshot({path:'artifacts/phase06-bosses.png',fullPage:true});
 await testInfo.attach('phase06-bosses',{path:'artifacts/phase06-bosses.png',contentType:'image/png'});
 await page.getByRole('button',{name:'撤退',exact:true}).click();
 await expect(page.locator('#settlement')).toContainText('取得：');
 expect(errors).toEqual([]);
});

test('phase07 chain and fullerene bosses spawn and render',async({page},testInfo)=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('/');
 await page.getByLabel('モード').selectOption('test');
 // Raise tower health so projectile/summon contact cannot end the run
 // while waiting for the first group loop.
 await page.locator('summary').filter({hasText:'試験用の強化レベル'}).click();
 await page.locator('input[name="healthLevel"]').fill('10000');
 await page.getByLabel('開始属性').selectOption('water');
 await page.getByRole('button',{name:'開始',exact:true}).click();
 await expect(page.locator('#status')).toHaveText('戦闘中');
 const canvas=page.locator('canvas');
 // Base shot OFF (superweapon test panel) so reaction chains cannot
 // kill boss nodes while the test waits; node counts stay stable.
 await page.locator('#wt-base-shot-off').check();
 await page.getByRole('button',{name:'試験：ポリエチレン出現',exact:true}).click();
 await expect.poll(async()=>Number(await canvas.getAttribute('data-bosses'))).toBe(1);
 // Chain length is screen-derived (2026-12-27): node count depends on
 // canvas aspect and spawn angle, so only positivity/stability hold.
 await expect.poll(async()=>Number(await canvas.getAttribute('data-boss-nodes'))).toBeGreaterThan(0);
 const polyethyleneNodes=Number(await canvas.getAttribute('data-boss-nodes'));
 expect(polyethyleneNodes%3).toBe(0);
 await expect(page.locator('#boss')).toContainText('ポリエチレン');
 // Group loop (2026-12-27): groups loop whole off-screen; the
 // cumulative loop count advances while node count stays put.
 await expect.poll(async()=>Number(await canvas.getAttribute('data-group-wraps')),{timeout:5000}).toBeGreaterThan(0);
 await expect.poll(async()=>Number(await canvas.getAttribute('data-boss-nodes'))).toBe(polyethyleneNodes);
 await mkdir('artifacts',{recursive:true});
 await page.screenshot({path:'artifacts/chain-group-loop.png',fullPage:true});
 await testInfo.attach('chain-group-loop',{path:'artifacts/chain-group-loop.png',contentType:'image/png'});
 // Square-root-display check shot (2026-12-28): guide circles, chain distortion.
 await page.screenshot({path:'artifacts/sqrt-view-chain.png'});
 await testInfo.attach('sqrt-view-chain',{path:'artifacts/sqrt-view-chain.png',contentType:'image/png'});
 await page.getByRole('button',{name:'試験：RNA出現',exact:true}).click();
 await expect.poll(async()=>Number(await canvas.getAttribute('data-bosses'))).toBe(2);
 await expect.poll(async()=>Number(await canvas.getAttribute('data-boss-nodes'))).toBeGreaterThan(polyethyleneNodes);
 const chainNodes=Number(await canvas.getAttribute('data-boss-nodes'));
 await expect(page.locator('#boss')).toContainText('RNA');
 await page.getByRole('button',{name:'試験：(C59N)2出現',exact:true}).click();
 await expect.poll(async()=>Number(await canvas.getAttribute('data-bosses'))).toBe(3);
 await expect.poll(async()=>Number(await canvas.getAttribute('data-boss-nodes'))).toBeGreaterThan(chainNodes);
 await expect(page.locator('#boss')).toContainText('(C59N)2');
 await page.waitForTimeout(500);
 await mkdir('artifacts',{recursive:true});
 await page.screenshot({path:'artifacts/phase07-bosses.png',fullPage:true});
 await testInfo.attach('phase07-bosses',{path:'artifacts/phase07-bosses.png',contentType:'image/png'});
 await page.getByRole('button',{name:'撤退',exact:true}).click();
 await expect(page.locator('#settlement')).toContainText('取得：');
 expect(errors).toEqual([]);
});

test('phase08 DNA and Unknown big bosses spawn and render',async({page},testInfo)=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('/');
 await page.getByLabel('モード').selectOption('test');
 // Screen-derived chain length means more bases summoning; raise tower
 // health so summon contact cannot end the run before withdrawal.
 await page.locator('summary').filter({hasText:'試験用の強化レベル'}).click();
 await page.locator('input[name="healthLevel"]').fill('10000');
 await page.getByLabel('開始属性').selectOption('water');
 await page.getByRole('button',{name:'開始',exact:true}).click();
 await expect(page.locator('#status')).toHaveText('戦闘中');
 const canvas=page.locator('canvas');
 // Reaction cascades can collapse a chain boss within seconds of sim
 // time, so freeze the run in-page the moment each boss appears, assert
 // while paused, then resume only to spawn the next one.
 const spawnAndFreeze=async(buttonName:string,bossCount:number)=>{
  await page.getByRole('button',{name:buttonName,exact:true}).click();
  await page.waitForFunction((count)=>{
   const el=document.querySelector('canvas');
   if(el?.dataset.bosses!==String(count))return false;
   document.querySelector<HTMLButtonElement>('[data-time-mode="pause"]')?.click();
   return true;
  },bossCount);
 };
 await spawnAndFreeze('試験：DNA出現',1);
 // Screen-derived chain length: 12 nodes per group, count varies.
 const dnaNodes=Number(await canvas.getAttribute('data-boss-nodes'));
 expect(dnaNodes).toBeGreaterThan(0);
 expect(dnaNodes%12).toBe(0);
 await expect(page.locator('#boss')).toContainText('DNA');
 await page.getByRole('button',{name:'等速',exact:true}).click();
 await spawnAndFreeze('試験：Unknown出現',2);
 await expect.poll(async()=>Number(await canvas.getAttribute('data-boss-nodes'))).toBeGreaterThan(dnaNodes);
 await expect(page.locator('#boss')).toContainText('Unknown');
 await page.waitForTimeout(500);
 await mkdir('artifacts',{recursive:true});
 await page.screenshot({path:'artifacts/phase08-bosses.png',fullPage:true});
 await testInfo.attach('phase08-bosses',{path:'artifacts/phase08-bosses.png',contentType:'image/png'});
 await page.getByRole('button',{name:'撤退',exact:true}).click();
 await expect(page.locator('#settlement')).toContainText('取得：');
 expect(errors).toEqual([]);
});

test('phase09 interference/QoL purchase, time control, weapon compare and hover panel',async({page},testInfo)=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('/');
 const {createProfile}=await import('../src/sim/profile');
 const {serializeProfile}=await import('../src/platform/save');
 const {magnitude}=await import('../src/sim/numeric');
 const {weaponStatPresetStats}=await import('../src/sim/weapons');
 const base=createProfile();
 const profile={...base,currency:magnitude(100000),
  levels:{...base.levels,timeA:1000,timeB:1000},
  inventory:[
   {id:1,entryId:'railgun' as const,element:'fire' as const,points:400,
    stats:weaponStatPresetStats('railgun','strong',()=>0),linkedSlot:null,decoration:null},
   {id:2,entryId:'missile' as const,element:'water' as const,points:100,
    stats:weaponStatPresetStats('missile','central',()=>0),linkedSlot:null,decoration:null}],
  equipment:[1,null,null,null,null],nextInstanceId:3};
 await page.getByText('保存データ（エクスポート／インポート）',{exact:true}).click();
 await page.locator('#save-import').setInputFiles({name:'save.json',mimeType:'application/json',buffer:Buffer.from(serializeProfile(profile))});
 await expect(page.locator('#save-status')).toContainText('インポートしました');
 await page.getByText('永続強化（ラン外のみ・次のランへ反映）',{exact:true}).click();
 const hpRow=page.locator('#upgrades .inventory-row',{hasText:'HP補正 a Lv0'});
 await hpRow.getByRole('button',{name:'購入'}).click();
 await expect(page.locator('#upgrades .inventory-row',{hasText:'HP補正 a Lv1'})).toBeVisible();
 await expect(page.locator('#upgrades')).toContainText('敵ステータス干渉');
 await expect(page.locator('#upgrades')).toContainText('QoL');
 await expect(page.locator('#upgrades')).toContainText('急冷破砕には反応時ダメージ倍率が掛からないため');
 const quenchRow=page.locator('#upgrades .inventory-row',{hasText:'火＞水（急冷破砕） a'});
 await expect(quenchRow.getByRole('button',{name:'購入'})).toBeDisabled();
 await page.getByText('所持超兵器・装備・売却',{exact:true}).click();
 await expect(page.locator('#equipped-summary')).toContainText('スロット1');
 await expect(page.locator('#inventory')).toContainText('CD20.0秒・半幅80.0U・貫通8');
 await page.getByLabel('開始属性').selectOption('fire');
 await page.getByRole('button',{name:'開始',exact:true}).click();
 await expect(page.locator('#status')).toHaveText('戦闘中');
 const canvas=page.locator('canvas');
 await expect(page.locator('#timescale')).toContainText('時間倍率 ×1.00（等速）');
 await page.getByRole('button',{name:'一時停止',exact:true}).click();
 await expect(canvas).toHaveAttribute('data-time-mode','pause');
 await expect(page.locator('#timescale')).toContainText('一時停止');
 const pausedTick=Number(await canvas.getAttribute('data-tick'));
 await page.waitForTimeout(500);
 expect(Number(await canvas.getAttribute('data-tick'))).toBe(pausedTick);
 await page.getByRole('button',{name:'強化倍速',exact:true}).click();
 await expect(canvas).toHaveAttribute('data-time-mode','fast');
 await expect(page.locator('#timescale')).toContainText('強化倍速 ×10.00');
 await expect.poll(async()=>Number(await canvas.getAttribute('data-tick'))).toBeGreaterThan(pausedTick+30);
 await page.locator('#weapon-slot-0').click();
 await expect(page.locator('#timescale')).toContainText('強化倍速 ×10.00');
 await expect.poll(async()=>Number(await canvas.getAttribute('data-effective-time-scale'))).toBe(10);
 await page.getByRole('button',{name:'一時停止',exact:true}).click();
 await page.getByRole('button',{name:'撤退',exact:true}).click();
 await expect(page.locator('#status')).toHaveText('撤退完了');
 await expect(canvas).toHaveAttribute('data-time-mode','normal');
 await expect(page.locator('#settlement')).toContainText('取得：');
 // Hover panel: test-mode methyl orange, scan for a node under the cursor.
 await page.getByRole('button',{name:'準備へ',exact:true}).click();
 await page.getByLabel('モード').selectOption('test');
 await page.getByLabel('開始属性').selectOption('water');
 await page.getByRole('button',{name:'開始',exact:true}).click();
 await page.getByRole('button',{name:'試験：メチルオレンジ出現',exact:true}).click();
 await expect.poll(async()=>Number(await canvas.getAttribute('data-bosses'))).toBe(1);
 await page.getByRole('button',{name:'一時停止',exact:true}).click();
 const hoverPoint=await canvas.evaluate(async(el)=>{
  const rect=el.getBoundingClientRect();
  for(let y=20;y<rect.height-20;y+=14){
   for(let x=20;x<rect.width-20;x+=14){
    el.dispatchEvent(new MouseEvent('mousemove',{clientX:rect.left+x,clientY:rect.top+y,bubbles:true}));
    await new Promise(resolve=>requestAnimationFrame(resolve));
    if((el as HTMLCanvasElement).dataset.hoverNode)return {x,y};
   }
  }
  return null;
 });
 expect(hoverPoint).not.toBeNull();
 const rect=await canvas.boundingBox();if(!rect||!hoverPoint)throw new Error('Canvas missing');
 await page.mouse.move(rect.x+hoverPoint.x,rect.y+hoverPoint.y);
 await expect.poll(async()=>await canvas.getAttribute('data-hover-node')).not.toBe('');
 await mkdir('artifacts',{recursive:true});
 await page.screenshot({path:'artifacts/phase09-ui.png',fullPage:true});
 await testInfo.attach('phase09-ui',{path:'artifacts/phase09-ui.png',contentType:'image/png'});
 await page.getByRole('button',{name:'撤退',exact:true}).click();
 await expect(page.locator('#settlement')).toContainText('取得：');
 expect(errors).toEqual([]);
});

test('battle buttons stay inside the viewport at target resolutions',async({page})=>{
 await page.goto('/');
 await page.getByLabel('開始属性').selectOption('water');
 await page.getByRole('button',{name:'開始',exact:true}).click();
 await expect(page.locator('#status')).toHaveText('戦闘中');
 const targets=['#weapon-slot-0','#weapon-slot-4','[data-element="water"]','[data-element="lightning"]','#withdraw','#time-controls [data-time-mode="pause"]','#debug-wave-skip'];
 for(const size of [{width:1920,height:1080},{width:1280,height:720},{width:2560,height:1440},{width:1920,height:1200},{width:1280,height:800}]){
  await page.setViewportSize(size);
  for(const selector of targets){
   const box=await page.locator(selector).boundingBox();
   if(!box)throw new Error(`Missing ${selector}`);
   expect(box.x,`left ${selector} @${size.width}x${size.height}`).toBeGreaterThanOrEqual(0);
   expect(box.y,`top ${selector} @${size.width}x${size.height}`).toBeGreaterThanOrEqual(0);
   expect(box.x+box.width,`right ${selector} @${size.width}x${size.height}`).toBeLessThanOrEqual(size.width);
   expect(box.y+box.height,`bottom ${selector} @${size.width}x${size.height}`).toBeLessThanOrEqual(size.height);
  }
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.documentElement.scrollHeight<=innerHeight)).toBe(true);
 }
 // Left/right layout + square-root display (2026-12-28): HUD in the left
 // column, battle controls at the top of the right column, canvas alone
 // in the center; weapon slots stack vertically; the 3R guide circle
 // (diameter = 2 * data-display-radius) fits the canvas short side.
 await page.setViewportSize({width:1920,height:1080});
 const canvasBox=await page.locator('canvas').boundingBox();
 const hudBox=await page.locator('.left .hud').boundingBox();
 const barBox=await page.locator('.side .battle-bar').boundingBox();
 const slot0Box=await page.locator('#weapon-slot-0').boundingBox();
 const slot1Box=await page.locator('#weapon-slot-1').boundingBox();
 if(!canvasBox||!hudBox||!barBox||!slot0Box||!slot1Box)throw new Error('Layout boxes missing');
 expect(hudBox.x+hudBox.width).toBeLessThanOrEqual(canvasBox.x+1);
 expect(barBox.x).toBeGreaterThanOrEqual(canvasBox.x+canvasBox.width-1);
 expect(slot1Box.y).toBeGreaterThan(slot0Box.y+slot0Box.height-1);
 const displayRadius=Number(await page.locator('canvas').getAttribute('data-display-radius'));
 const shotRange=Number(await page.locator('canvas').getAttribute('data-shot-range'));
 expect(shotRange).toBe(500);
 expect(displayRadius*2).toBeLessThanOrEqual(Math.min(canvasBox.width,canvasBox.height));
 expect(displayRadius*2).toBeGreaterThan(Math.min(canvasBox.width,canvasBox.height)-30);
 const skipBox=await page.locator('#debug-wave-skip').boundingBox();
 if(!skipBox)throw new Error('W+10 button missing');
 const hitAt=async(x:number,y:number)=>page.evaluate(([px,py])=>{
  const el=document.elementFromPoint(px,py);
  return el?el.tagName+(el.id?'#'+el.id:''):null;
 },[x,y] as const);
 expect(await hitAt(skipBox.x+skipBox.width/2,skipBox.y+skipBox.height/2))
  .toBe('BUTTON#debug-wave-skip');
 expect(await hitAt(canvasBox.x+canvasBox.width/2,canvasBox.y+canvasBox.height/2)).toBe('CANVAS');
 await mkdir('artifacts',{recursive:true});
 await page.screenshot({path:'artifacts/layout-1920x1080.png'});
 await page.setViewportSize({width:1280,height:720});
 await page.screenshot({path:'artifacts/layout-1280x720.png'});
 // Debug W+10: W1 -> W11 in normal mode.
 await expect(page.locator('#debug-wave-skip')).toBeEnabled();
 await page.locator('#debug-wave-skip').click();
 await expect(page.locator('#tier-wave')).toHaveText('T1 · W11');
});

test('superweapon test panel equips, fires and resets CD in test mode only',async({page},testInfo)=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('/');
 // Disabled before any battle and during a normal-mode battle.
 await expect(page.locator('#wt-equip')).toBeDisabled();
 await expect(page.locator('#wt-entry')).toBeDisabled();
 await page.getByLabel('開始属性').selectOption('water');
 await page.getByRole('button',{name:'開始',exact:true}).click();
 await expect(page.locator('#status')).toHaveText('戦闘中');
 await expect(page.locator('#wt-equip')).toBeDisabled();
 await expect(page.locator('#wt-link-always')).toBeDisabled();
 await expect(page.locator('#wt-link-always')).not.toBeChecked();
 await expect(page.locator('#wt-base-shot-off')).not.toBeChecked();
 await page.getByRole('button',{name:'準備へ',exact:true}).click();
 await expect(page.locator('#status')).toHaveText('準備');
 // Test mode: panel enabled, toggles start OFF.
 await page.getByLabel('モード').selectOption('test');
 await page.getByLabel('開始属性').selectOption('water');
 await page.getByRole('button',{name:'開始',exact:true}).click();
 await expect(page.locator('#status')).toHaveText('戦闘中');
 await expect(page.locator('#wt-equip')).toBeEnabled();
 await expect(page.locator('#wt-link-always')).not.toBeChecked();
 await expect(page.locator('#wt-base-shot-off')).not.toBeChecked();
 await page.locator('#wt-base-shot-off').check();
 await page.locator('#wt-link-always').check();
 await page.locator('#wt-entry').selectOption('railgun');
 await page.locator('#wt-element').selectOption('fire');
 await page.locator('#wt-tier').selectOption('6');
 await page.locator('#wt-wave').fill('50');
 await page.locator('#wt-preset').selectOption('strong');
 await page.locator('#wt-slot').selectOption('1');
 await page.locator('#wt-equip').click();
 await expect(page.locator('#weapon-slot-0')).toContainText('レールガン');
 await expect(page.locator('#weapon-slot-0')).toContainText('発射可');
 await expect(page.locator('#wt-status')).toContainText('スロット1へ生成して装備');
 // Place targets and fire; CD appears, then CD reset makes it ready.
 await page.getByRole('button',{name:'試験：静止□を2体配置',exact:true}).click();
 await page.locator('#weapon-slot-0').click();
 await expect(page.locator('#weapon-slot-0')).toContainText('CD');
 await page.locator('#wt-reset-cd').click();
 await expect(page.locator('#weapon-slot-0')).toContainText('発射可');
 // The test instance is not in the profile inventory.
 await page.getByText('所持超兵器・装備・売却',{exact:true}).click();
 await expect(page.locator('#inventory')).toContainText('まだ所持していません');
 await page.setViewportSize({width:1920,height:1080});
 await page.locator('#weapon-test-panel').scrollIntoViewIfNeeded();
 await expect(page.locator('#weapon-test-panel')).toBeVisible();
 await mkdir('artifacts',{recursive:true});
 await page.screenshot({path:'artifacts/weapon-test-panel.png'});
 await testInfo.attach('weapon-test-panel',{path:'artifacts/weapon-test-panel.png',contentType:'image/png'});
 expect(errors).toEqual([]);
});
