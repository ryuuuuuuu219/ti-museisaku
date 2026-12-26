import { barrierRadius, categoryValues, speedMultiplier, type categories } from './formulas';
import { ZERO } from './numeric';
import type { NormalEnemyKind } from './spawn';
import { ENEMY_RADIUS, glyphs, type Definition } from './definitions';
import type { Enemy, Point } from './battle';
export const COMBAT_RULES = Object.freeze({ towerRadius: 50, recoveryPeriodSeconds: 1, bulletRadius: 0, initialShotDelay: 0 });
const source = '01_基本構想/03_敵目録.txt';
export const enemyCatalog = [
 ['square',glyphs.square,'shape',200,10,2],
 ['triangle',glyphs.triangle,'shape',400,1,2],
 ['cross',glyphs.cross,'shape',80,1,2],
 ['tesseract',glyphs.tesseract,'special',80,1,4],
 ['adapter',glyphs.adapter,'special',80,1,4],
 ['caloric',glyphs.caloric,'elemental',200,1,2],
 ['fire',glyphs.fire,'elemental',200,1,2],
 ['water',glyphs.water,'elemental',200,1,2],
 ['lightning',glyphs.lightning,'elemental',200,1,2],
 ['gold',glyphs.gold,'gold',-120,1,4],
] as const;
export const enemyDefinitions:readonly Definition<unknown>[]=enemyCatalog.map(([id,glyph,category,speed,baseShotMultiplier,runtimePhase])=>({
 id:`enemy.${id}`,kind:'enemy',source,status:'confirmed',data:{glyph,radius:ENEMY_RADIUS,category,speed,baseShotMultiplier,runtimePhase,origin:'preset',tiers:[1,2,3,4,5,6]},missing:[],
}));
/** The Phase01 test host can explicitly introduce a basic enemy. */
export function basicEnemy(id:number,kind:'square'|'triangle'|'cross',tier:number,wave:number,position:Point):Enemy {
 const row=enemyCatalog.find(e=>e[0]===kind)!;
 const values=categoryValues(tier,wave,'shape');
 return {id,kind,position:{...position},glyph:row[1],hp:values.hp,maxHp:values.hp,damage:values.damage,speed:row[3]*speedMultiplier(tier,wave),baseShotMultiplier:row[4],spawnClass:1,rewardCategory:'shape',capacity:{water:ZERO,fire:ZERO,lightning:ZERO}};
}
const vulnerability:Partial<Record<NormalEnemyKind,'water'|'fire'|'lightning'>>={caloric:'fire',fire:'fire',water:'water',lightning:'lightning'};

/**
 * Au20 (phase04 / K10, U10, N16, N17): HP-shared 20-core regular tetrahedron
 * lattice, 1 edge = 4 points, node spacing 95, fixed IDs ordered by Y desc,
 * X asc, Z desc, ID0 on the Y axis, origin at the centroid. Coordinates are
 * the 2026-12-24 user-specified table. Rotation is Euler(-8t, 15t, 19t)
 * degrees then projection to z=0; z<0 nodes render at alpha 0.4.
 * Provisional reading: Euler angles are degrees per second, applied X->Y->Z.
 */
export interface Au20Node { readonly x:number; readonly y:number; readonly z:number }
export const AU20_NODES: readonly Au20Node[] = Object.freeze([
  {x:0,y:174.53,z:0},
  {x:-27.42,y:96.96,z:47.5},{x:-27.42,y:96.96,z:-47.5},{x:54.85,y:96.96,z:0},
  {x:-54.85,y:19.39,z:95},{x:-54.85,y:19.39,z:0},{x:-54.85,y:19.39,z:-95},
  {x:27.42,y:19.39,z:47.5},{x:27.42,y:19.39,z:-47.5},{x:109.70,y:19.39,z:0},
  {x:-82.27,y:-58.18,z:142.5},{x:-82.27,y:-58.18,z:47.5},{x:-82.27,y:-58.18,z:-47.5},{x:-82.27,y:-58.18,z:-142.5},
  {x:0,y:-58.18,z:95},{x:0,y:-58.18,z:0},{x:0,y:-58.18,z:-95},
  {x:82.27,y:-58.18,z:47.5},{x:82.27,y:-58.18,z:-47.5},{x:164.55,y:-58.18,z:0},
].map(node=>Object.freeze(node)));

/** Projected node positions (world) plus depth z at a battle time in seconds. */
export function au20NodePositions(center:Point,timeSeconds:number):readonly Au20Node[] {
  const ax=-8*timeSeconds*Math.PI/180, ay=15*timeSeconds*Math.PI/180, az=19*timeSeconds*Math.PI/180;
  const cx=Math.cos(ax),sx=Math.sin(ax),cy=Math.cos(ay),sy=Math.sin(ay),cz=Math.cos(az),sz=Math.sin(az);
  return AU20_NODES.map(node=>{
    const y1=node.y*cx-node.z*sx, z1=node.y*sx+node.z*cx;
    const x2=node.x*cy+z1*sy, z2=-node.x*sy+z1*cy;
    const x3=x2*cz-y1*sz, y3=x2*sz+y1*cz;
    return {x:center.x+x3,y:center.y+y3,z:z2};
  });
}

/** Au20 replacement spawn: inner area, flees at -120 U/s, HP x10, damage x0. */
export function goldEnemy(id:number,tier:number,wave:number,position:Point):Enemy {
  const values=categoryValues(tier,wave,'gold');
  return {id,kind:'gold',position:{...position},glyph:glyphs.gold,hp:values.hp,maxHp:values.hp,
    damage:values.damage,speed:-120*speedMultiplier(tier,wave),baseShotMultiplier:1,spawnClass:1,
    rewardCategory:'gold',capacity:{water:ZERO,fire:ZERO,lightning:ZERO},au20Nodes:AU20_NODES};
}
/** Normal enemy from the catalog. All 9 kinds are unlocked from the start (2026-12-25). */
export function normalEnemy(id:number,kind:NormalEnemyKind,tier:number,wave:number,position:Point):Enemy {
 const row=enemyCatalog.find(e=>e[0]===kind)!;
 const values=categoryValues(tier,wave,row[2] as keyof typeof categories);
 return {id,kind,position:{...position},glyph:row[1],hp:values.hp,maxHp:values.hp,damage:values.damage,
  speed:row[3]*speedMultiplier(tier,wave),baseShotMultiplier:row[4],spawnClass:1,
  rewardCategory:row[2] as 'shape'|'special'|'elemental'|'gold',
  capacity:{water:ZERO,fire:ZERO,lightning:ZERO},
  ...(vulnerability[kind]?{vulnerableTo:vulnerability[kind]}:{}),
  ...(kind==='tesseract'?{barrierRadius:barrierRadius(tier)}:{}),
  ...(kind==='adapter'?{adaptedTo:null}:{})};
}
export const upgradeCatalog = [
 ['healthLevel','ヘルス',null,'health'],['recoveryLevel','回復力',null,'health'],['rangeLevel','射程',null,'range'],
 ['damageLevel','基本ダメージ',null,'health'],['speedLevel','弾速',null,'bulletSpeed'],
 ['criticalLevel','クリティカル率',null,'criticalChance'],['criticalPowerLevel','クリティカル威力',null,'criticalMultiplier'],
 ['shotA','秒間ショット数 a',400,'shotsPerSecond'],['shotB','秒間ショット数 b',500,'shotsPerSecond'],
 ['countA','追加弾数 a',400,'additionalCount'],['countB','追加弾数 b',500,'additionalCount'],
 ['chanceA','追加弾確率 a',500,'additionalChance'],['chanceB','追加弾確率 b',500,'additionalChance'],
 ['spreadA','散布角 a',500,'spreadDegrees'],['spreadB','散布角 b',500,'spreadDegrees'],
] as const;
export type UpgradeKey=typeof upgradeCatalog[number][0];
export type CombatLevels=Readonly<Record<UpgradeKey,number>>;
export const ZERO_LEVELS:CombatLevels=Object.freeze(Object.fromEntries(upgradeCatalog.map(([key])=>[key,0])) as Record<UpgradeKey,number>);
export const upgradeDefinitions:readonly Definition<unknown>[]=upgradeCatalog.map(([key,name,cap,formula])=>({
 id:`upgrade.${key}`,kind:'upgrade',source:`03_強化要素/${key==='healthLevel'||key==='recoveryLevel'||key==='rangeLevel'?'02_タワー.txt':'03_ベースショット.txt'}; latest chat / A01 adoption`,
 status:key==='chanceA'||key==='chanceB'?'confirmed':'foundation',data:{name,cap,formula,cost:'100*10^(level/100)',independent:true},missing:[],
}));
