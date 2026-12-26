import { expect,test } from '@playwright/test';
import { mkdir,readFile,writeFile } from 'node:fs/promises';
import { replayBattle,type Replay } from '../src/sim/replay';
test('phase01 battle controls, recovery, failure, restart and screenshot',async({page},testInfo)=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('/');
 await expect(page.getByRole('heading',{name:'反応TD',exact:true})).toBeVisible();
 const canvas=page.locator('canvas');await expect(canvas).toHaveAttribute('data-status','prepare');
 await page.getByLabel('モード').selectOption('test');await page.getByLabel('ティア').selectOption('6');await page.getByLabel('開始属性').selectOption('water');await page.getByRole('button',{name:'開始',exact:true}).click();
 await expect(page.locator('#status')).toHaveText('戦闘中');await expect.poll(async()=>Number(await canvas.getAttribute('data-tick'))).toBeGreaterThan(0);
 await page.getByRole('button',{name:'試験：静止□を2体配置',exact:true}).click();
 // Bullet speed is 1,300 U/s since phase02, so click before the first hit lands.
 const rect=await canvas.boundingBox();if(!rect)throw new Error('Canvas missing');const scale=Math.min(rect.width,rect.height)/1250;
 await canvas.click({position:{x:rect.width/2+350*scale,y:rect.height/2-100*scale}});
 await expect(page.locator('#priority')).toHaveText('優先対象 1');
 await expect.poll(async()=>Number((await page.locator('#counts').innerText()).match(/射撃 (\d+)/)?.[1])).toBeGreaterThan(0);
 await page.getByRole('button',{name:'火 [2]',exact:true}).click();await expect(page.locator('#element')).toHaveText('属性 火');
 await expect(page.locator('#priority')).toHaveText('優先対象 1');
 await canvas.click({position:{x:10,y:10}});await expect(page.locator('#priority')).toHaveText('優先対象 なし');
 await mkdir('artifacts',{recursive:true});await page.screenshot({path:'artifacts/phase01-battle.png',fullPage:true});await testInfo.attach('phase01-battle',{path:'artifacts/phase01-battle.png',contentType:'image/png'});
 await expect.poll(async()=>Number((await page.locator('#counts').innerText()).match(/命中 (\d+)/)?.[1])).toBeGreaterThan(0);
 await page.getByRole('button',{name:'再開始',exact:true}).click();
 await page.getByRole('button',{name:'試験：現在HPの25%被弾',exact:true}).click();await expect(page.locator('#counts')).toContainText('被弾 1');
 await expect(page.locator('#hp')).not.toHaveText('HP 001.000×10^0 / 001.000×10^0');await expect(page.locator('#hp')).toHaveText('HP 001.000×10^0 / 001.000×10^0');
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

test('phase03 settlement, equip acquired weapon and restart',async({page},testInfo)=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('/');
 await page.getByLabel('開始属性').selectOption('fire');
 await page.getByRole('button',{name:'開始',exact:true}).click();
 await expect(page.locator('#status')).toHaveText('戦闘中');
 await expect(page.locator('#weapon-slot-0')).toContainText('空き');
 await expect(page.locator('#reward')).toContainText('報酬倍率');
 await page.getByRole('button',{name:'撤退',exact:true}).click();
 await expect(page.locator('#status')).toHaveText('撤退完了');
 await expect(page.locator('#settlement')).toBeVisible();
 await expect(page.locator('#settlement')).toContainText('取得：');
 await page.getByText('所持超兵器・装備・売却',{exact:true}).click();
 await expect(page.locator('#inventory')).toContainText('P');
 await page.locator('[data-equip]').first().click();
 await page.getByRole('button',{name:'再開始',exact:true}).click();
 await expect(page.locator('#status')).toHaveText('戦闘中');
 await expect(page.locator('#weapon-slot-0')).not.toContainText('空き');
 await page.locator('#weapon-slot-0').click();
 await mkdir('artifacts',{recursive:true});
 await page.screenshot({path:'artifacts/phase03-weapons.png',fullPage:true});
 await testInfo.attach('phase03-weapons',{path:'artifacts/phase03-weapons.png',contentType:'image/png'});
 await page.getByRole('button',{name:'撤退',exact:true}).click();
 await expect(page.locator('#status')).toHaveText('撤退完了');
 await expect(page.locator('#settlement')).toContainText('取得：');
 expect(errors).toEqual([]);
});

test('phase04 import, buy upgrade, sell weapon, reload restores profile',async({page},testInfo)=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('/');
 const {createProfile}=await import('../src/sim/profile');
 const {serializeProfile}=await import('../src/platform/save');
 const {magnitude}=await import('../src/sim/numeric');
 const profile={...createProfile(),currency:magnitude(100000),
  inventory:[{id:1,entryId:'railgun' as const,element:'fire' as const,points:100,shares:[0.25,0.25,0.25,0.25] as const,linkedSlot:null,decoration:null}],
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

test('phase05 all-weapon equipment, coordinate weapons, aegis bits and unify timescale',async({page},testInfo)=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('/');
 const {createProfile}=await import('../src/sim/profile');
 const {serializeProfile}=await import('../src/platform/save');
 const entries=['vortex','blackhole','aegis','branch-cd','unify-accelerate'] as const;
 const profile={...createProfile(),
  inventory:entries.map((entryId,i)=>({id:i+1,entryId,element:'fire' as const,points:400,
   shares:[0.25,0.25,0.25,0.25] as const,linkedSlot:null,decoration:null})),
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
 await page.locator('#weapon-slot-1').click();
 await canvas.click({position:{x:rect.width/2-80,y:rect.height/2+40}});
 await expect.poll(async()=>Number(await canvas.getAttribute('data-blackholes'))).toBe(1);
 await page.locator('#weapon-slot-4').click();
 await expect(page.locator('#timescale')).toContainText('時間倍率');
 await expect.poll(async()=>Number(await canvas.getAttribute('data-time-scale'))).toBeGreaterThan(1);
 await mkdir('artifacts',{recursive:true});
 await page.screenshot({path:'artifacts/phase05-weapons.png',fullPage:true});
 await testInfo.attach('phase05-weapons',{path:'artifacts/phase05-weapons.png',contentType:'image/png'});
 await page.getByRole('button',{name:'撤退',exact:true}).click();
 await expect(page.locator('#settlement')).toContainText('取得：');
 expect(errors).toEqual([]);
});
