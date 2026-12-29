import type { Element } from './input';
import { FIXED_STEP_SECONDS as DT } from './step';
import { createSeededRandom } from './random';
import { ENEMY_RADIUS } from './definitions';
import { au20NodePositions, COMBAT_RULES, goldEnemy, normalEnemy, upgradeCatalog, type Au20Node, type CombatLevels } from './catalog';
import { additionalBurst, additionalChance, additionalCount, barrierResistancePercent, baseDamage, bossPartHpMultipliers, bulletSpeed, criticalChance, criticalMultiplier, enchantChance, health, interferenceMultiplier, level, range, reactionCoefficient, reactionDamageReference, reactionMultiplier, recovery, shotsPerSecond, spreadDegrees, tier } from './formulas';
import { add, compare, magnitude, minimum, multiply, power10, subtract, ZERO, type Magnitude } from './numeric';
import { categories } from './formulas';
import {
  createTestWeaponInstance, drawWeaponInstance, PROVISIONAL_WEAPON_READINGS, SLOT_COUNT,
  validateEquipment, weaponDropEligible, weaponEntry, weaponPerformance,
  type WeaponEntryId, type WeaponInstance, type WeaponStatPreset,
} from './weapons';
import { canSpawn, planWave, SPAWN_PRESETS, WAVE_TICKS, type NormalEnemyKind, type PlannedSpawn, type SpawnClass } from './spawn';
import {
  bigBossKind, chainGroupLocalX, chainLayout, drawElite, fullereneProject, graphDefinition,
  hemeTeleportIntervalSeconds, helixDisplacement, isChainKind,
  isFullereneKind, isHelixKind, PROVISIONAL_GRAPH_READINGS,
  type GraphKind, type NodeRole,
} from './graph';
import { speedMultiplier } from './formulas';
import { categoryValues } from './formulas';
import { aoeContains } from './projection';

export interface Point { readonly x:number; readonly y:number }
export type ReactionKind = 'water'|'fire'|'lightning'|'water>fire'|'fire>water'|'fire>lightning'|'lightning>fire'|'lightning>water'|'water>lightning';
export interface BattleConfig extends CombatLevels {
  readonly mode:'test'|'normal'; readonly seed:number; readonly tier:number; readonly element:Element;
  /** Reaction coefficient level and per-reaction multiplier levels (a,b). Default 0. */
  readonly reactionCoefficientLevel?:number;
  readonly reactionLevels?:Readonly<Partial<Record<ReactionKind,readonly [number,number]>>>;
  readonly enchantA?:number; readonly enchantB?:number;
  /** Enemy interference levels (K17): HP / capacity correction a/b.
   *  Default 0 (no correction). The ^(2/3) candidate (N62) is not adopted. */
  readonly interferenceHpA?:number; readonly interferenceHpB?:number;
  readonly interferenceCapacityA?:number; readonly interferenceCapacityB?:number;
  /** QoL time levels (K17 / S02); the platform reads the fast multiplier
   *  from these. Recorded in the config so HUD and replay carry them. */
  readonly timeA?:number; readonly timeB?:number;
  /** Equipped superweapons, up to 5 slots (null = empty). */
  readonly weapons?:readonly (WeaponInstance|null)[];
  /** Canvas aspect ratio (width / height) at battle start. Chain length
   *  and the group loop threshold derive from the visible screen size
   *  (2026-12-27 owner design); later resizes arrive as 'view-aspect'
   *  commands so replays stay deterministic. Default 1. */
  readonly viewAspect?:number;
}
export type RewardCategory = keyof typeof categories | 'none';
export interface WeaponSlotState {
  readonly instance:WeaponInstance|null;
  readonly cooldownRemaining:number;
  /** Aegis only: next volley time in simulation seconds. */
  readonly aegisNextShot:number;
}
export interface VortexState {
  readonly id:number; readonly slot:number; readonly element:Element;
  readonly position:Point; readonly radius:number; readonly damage:Magnitude;
  readonly remainingTicks:number; readonly intervalTicks:number; readonly ticksUntilNext:number;
}
/**
 * Zanpa arc (2026-12-29 owner revision): one of `count` copies of the
 * full -45..+45 degree (90 degree) arc around the target direction at
 * radius = slashLength. All copies spawn overlapped at the same place
 * and separate by their velocity differences. Each arc draws its own
 * radial speed (100..500
 * U/s) and tangential ratio (-1..1) at spawn from the sim RNG, then
 * translates with that fixed velocity (no normalization) until its
 * lifetime runs out. Thickness is fixed at spawn (0.08 x tower range).
 */
/** Zanpa per-enemy re-hit interval (2026-12-29 owner decision):
 *  0.5 seconds = 30 ticks at 60Hz. After any zanpa arc hits an enemy,
 *  that enemy takes no further zanpa hit (damage or teleport) until
 *  this many ticks have passed, across arcs and activations. */
export const ZANPA_REHIT_INTERVAL_TICKS = 30;
export interface ZanpaArcState {
  readonly id:number; readonly slot:number; readonly element:Element;
  readonly center:Point; readonly radius:number;
  readonly startAngle:number; readonly endAngle:number;
  readonly velocity:Point; readonly thickness:number;
  readonly damage:Magnitude;
  readonly remainingTicks:number; readonly ageTicks:number;
}
export interface OrbitBit {
  readonly slot:number; readonly entryId:WeaponEntryId; readonly element:Element;
  readonly position:Point;
}
export interface MissileState {
  readonly id:number; readonly slot:number; readonly element:Element;
  readonly targetId:number; readonly position:Point; readonly start:Point;
  readonly control1:Point; readonly control2:Point; readonly lastKnown:Point;
  readonly elapsedTicks:number; readonly damage:Magnitude; readonly blastRadius:number;
}
/** Missile flight time is fixed at 0.8s (48 ticks at 60Hz). */
export const MISSILE_FLIGHT_TICKS = 48;
export interface Settlement {
  readonly transactionId:string; readonly reason:'failed'|'withdrawn';
  readonly reachedWave:number; readonly rewardMultiplier:Magnitude;
  readonly currency:Magnitude;
  /** Drawn superweapon, or null when the drop conditions (reached wave
   *  >= 10 and reward multiplier >= 1; 2026-12-27 owner decision) were
   *  not met and no draw happened. */
  readonly weapon:WeaponInstance|null;
}
export interface Capacity { readonly water:Magnitude; readonly fire:Magnitude; readonly lightning:Magnitude }
export interface Enemy {
  readonly id:number; readonly position:Point; readonly hp:Magnitude; readonly damage:Magnitude;
  readonly speed:number; readonly glyph:string; readonly baseShotMultiplier:number;
  readonly kind?:string; readonly maxHp?:Magnitude; readonly spawnClass?:SpawnClass;
  readonly capacity?:Capacity; readonly vulnerableTo?:Element|undefined;
  /** Capacity threshold H after interference (K17). Defaults to maxHp
   *  (shared core group: pool max HP). Capacity correction lowers only
   *  this threshold. Reaction damage bases on the wave reference R and
   *  the accumulation ratio x/H (2026-12-26 owner decision). */
  readonly capacityLimit?:Magnitude;
  readonly barrierRadius?:number; readonly adaptedTo?:Element|null; readonly generation?:number;
  readonly rewardCategory?:RewardCategory;
  /** Au20 only: 20 shared-HP cores; hit circles are the projected nodes. */
  readonly au20Nodes?:readonly Au20Node[];
  /** Graph boss node fields (phase06). Nodes are enemies so bullets, weapons,
   *  reactions and AoE share one path; the graph state owns movement. */
  readonly graphId?:number; readonly nodeId?:number; readonly role?:NodeRole;
  /** Chain boss loop group ID (2026-12-27 group-unit loop). */
  readonly groupId?:number;
  readonly symbol?:string; readonly part?:string; readonly formula?:string;
  readonly sharedGroupId?:string; readonly canisterElement?:Element|null;
  readonly independentNode?:boolean;
  /** Draw depth: fullerene rotated z (phase07, z<0 back side alpha 0.4,
   *  wall) or helix sin(theta) (phase08, draw order only, opacity
   *  constant, N29). */
  readonly depthZ?:number;
  /** Dimer monomer label I/II (phase07). */
  readonly monomer?:'I'|'II'|null;
  /** Hover additional info (fullerene initial lat/lon). */
  readonly additionalInfo?:string;
  /** RNA base letter for actuator nodes. */
  readonly baseKind?:string;
  /** Teleport shrink/grow: collider invalid (heme). */
  readonly colliderDisabled?:boolean;
  /** Enemy projectiles are conduction targets but never accumulate. */
  readonly noCapacity?:boolean;
}
export interface Bullet {
  readonly id:number; readonly position:Point; readonly velocity:Point; readonly remaining:number;
  readonly damage:Magnitude; element:Element; readonly shotId:number; readonly branchId:number; readonly critical:boolean;
}
export type Command = {readonly type:'element';readonly element:Element}
  | {readonly type:'select';readonly point:Point} | {readonly type:'withdraw'} | {readonly type:'spawn-test';readonly enemy:Enemy}
  | {readonly type:'weapon';readonly slot:number}
  | {readonly type:'equip';readonly slot:number;readonly instance:WeaponInstance|null}
  | {readonly type:'view-aspect';readonly aspect:number}
  /** Debug only (2026-12-28): advance the wave counter by 10 at once.
   *  Ignored outside normal mode; recorded in the replay. */
  | {readonly type:'debug-wave-skip'}
  /** Superweapon test panel (2026-12-29, owner-approved minimal panel).
   *  Test mode only: ignored in normal mode. Recorded in the replay
   *  (v19). The generated instance lives only in this battle and is
   *  never added to the profile inventory or save data. */
  | {readonly type:'test-equip-weapon';readonly slot:number;readonly entryId:WeaponEntryId;
     readonly element:Element;readonly tier:number;readonly wave:number;
     readonly preset:WeaponStatPreset;readonly linkedSlot:number}
  | {readonly type:'test-reset-cooldowns'}
  | {readonly type:'test-link-always';readonly enabled:boolean}
  | {readonly type:'test-base-shot-off';readonly enabled:boolean}
  | {readonly type:'spawn-graph';readonly kind:GraphKind;readonly angle?:number;readonly distance?:number;readonly spawnWave?:number};

/** One determined attack inside a reaction generation. */
export interface Attack {
  readonly sourceId:number; readonly effect:number; readonly targetId:number;
  readonly element:Element|null; readonly kind:'base'|'aoe'|'single';
  readonly amount:Magnitude; readonly position:Point; readonly critical?:boolean;
  /** Quench: damage = this fraction of current HP instead of amount. */
  readonly currentHpFraction?:number;
  /** Set for superweapon attacks: direct-hit popup applies, base-shot
   *  multipliers do not (AoE multipliers still apply to kind 'aoe'). */
  readonly weaponSlot?:number;
  /** Shared-core AoE dedup scope override: branch hits dedup per
   *  generation and zanpa hits per arc, instead of once per activation
   *  (2026-12-29 owner revision). */
  readonly groupHitKey?:string;
}
interface PendingEffect { readonly tick:number; readonly attacks:readonly Attack[] }

/**
 * Facts that happened during one tick, for presentation only. Effects and
 * popups read these; they never feed back into the simulation or its RNG.
 * Direct-hit events are base shots only: capacity reactions, death
 * reactions and chain reactions produce no direct-hit event.
 */
export type BattleEvent =
  | { readonly type:'direct-hit'; readonly position:Point; readonly amount:Magnitude; readonly critical:boolean; readonly element:Element }
  | { readonly type:'enemy-hit'; readonly enemyId:number; readonly position:Point }
  | { readonly type:'enemy-death'; readonly position:Point; readonly glyph:string }
  | { readonly type:'reaction'; readonly kind:ReactionKind; readonly origin:Point; readonly targets:readonly Point[] }
  | { readonly type:'conduction'; readonly from:Point; readonly targets:readonly Point[] }
  | { readonly type:'explosion'; readonly position:Point; readonly element:Element; readonly radius:number }
  | { readonly type:'spawn'; readonly position:Point; readonly spawnClass:SpawnClass }
  | { readonly type:'tower-hit'; readonly amount:Magnitude }
  | { readonly type:'element-change'; readonly element:Element }
  | { readonly type:'weapon-fire'; readonly slot:number; readonly entryId:WeaponEntryId; readonly element:Element; readonly from:Point; readonly to:Point }
  | { readonly type:'weapon-warning'; readonly slot:number; readonly reason:string }
  | { readonly type:'settlement'; readonly reason:'failed'|'withdrawn' }
  | { readonly type:'enemy-escape'; readonly position:Point }
  | { readonly type:'branch'; readonly segments:readonly {readonly from:Point;readonly to:Point}[]; readonly element:Element }
  | { readonly type:'vortex'; readonly position:Point; readonly radius:number; readonly element:Element }
  | { readonly type:'boss-spawn'; readonly graphId:number; readonly kind:GraphKind; readonly name:string; readonly position:Point }
  | { readonly type:'boss-collapse'; readonly graphId:number; readonly kind:GraphKind; readonly position:Point }
  | { readonly type:'boss-charge'; readonly graphId:number; readonly kind:GraphKind; readonly position:Point }
  | { readonly type:'boss-self-destruct'; readonly graphId:number; readonly kind:GraphKind; readonly position:Point }
  | { readonly type:'elite-unimplemented'; readonly wave:number; readonly kind:string }
  | { readonly type:'methyl-transition'; readonly graphId:number; readonly state:'basic'|'changed'|'third'; readonly element:Element; readonly position:Point }
  | { readonly type:'teleport'; readonly from:Point; readonly to:Point; readonly actuators:readonly Point[] }
  | { readonly type:'turret-fire'; readonly from:Point }
  | { readonly type:'boss-group-wrap'; readonly graphId:number; readonly kind:GraphKind; readonly groupId:number }
  | { readonly type:'summon'; readonly graphId:number; readonly position:Point; readonly enemyKind:string };

export type MethylState = 'basic'|'changed'|'third';
export interface MethylBossState {
  readonly basic:Element; readonly changed:Element; readonly third:Element;
  readonly state:MethylState;
  /** Attached independent H enemy IDs per azo side. */
  readonly attachedSulfonic:number|null; readonly attachedDimethyl:number|null;
  readonly transitionTick:number;
  readonly transitionFrom:Readonly<Record<number,Point>>;
}
export interface TeleportPending {
  readonly enemyId:number; readonly startTick:number;
  readonly from:Point; readonly to:Point;
}
export interface NucleicBossState {
  /** Base letter per chain-unit (same letter for the unit's base nodes,
   *  N26; DNA/Unknown correspondence table is a 残件, RNA sharing reading). */
  readonly unitBases:readonly string[];
  /** Two assigned shape kinds per base letter (U17, no duplication). */
  readonly glyphKinds:Readonly<Record<string,readonly string[]>>;
}
export interface GraphBossState {
  readonly id:number; readonly kind:GraphKind; readonly name:string; readonly formula:string;
  readonly spawnWave:number; readonly phase:'approach'|'stationary'|'charge';
  readonly center:Point; readonly angle:number; readonly distance:number;
  /** Sum of part HP maxima (shared groups counted once). Since
   *  2026-12-27 there is no boss total HP to allocate; this is only the
   *  arithmetic sum of the part-HP design values. */
  readonly totalHp:Magnitude; readonly damage:Magnitude;
  readonly nodeEnemyIds:readonly number[];
  readonly edges:readonly (readonly [number,number])[];
  readonly turretNextTicks:Readonly<Record<number,number>>;
  readonly methyl:MethylBossState|null;
  readonly hemeNextTeleportTick:number|null;
  readonly teleports:readonly TeleportPending[];
  /** Phase07: spawn tick (fullerene Euler elapsed / chain bobbing origin). */
  readonly spawnTick:number;
  /** Chain tangent scroll offset (decreases: scroll toward -tangent);
   *  logical node IDs never change on loop. */
  readonly chainOffset:number;
  /** Spawn-time chain length in groups (2026-12-27 owner design:
   *  screen-derived, see chainLayout). Null for non-chain bosses.
   *  Fixed at spawn; resizes never add or remove nodes. */
  readonly chainLength:number|null;
  /** Group loop shift by group ID: a group whose local X reaches the
   *  loop threshold (-diagonal/2) moves as a whole to the destination
   *  (+crossingLength/2). HP, missing nodes and summon timers stay on
   *  the same enemies. */
  readonly groupWrapShifts:Readonly<Record<number,number>>;
  /** Cumulative group loop count (presentation / verification). */
  readonly groupWrapCount:number;
  /** Actuator next-fire ticks by enemy ID (polyethylene H / RNA bases). */
  readonly actuatorNextTicks:Readonly<Record<number,number>>;
  /** Polyethylene shared 3s normal-enemy summon next tick. */
  readonly nextSummonTick:number|null;
  /** Nucleic-acid summon state (RNA / DNA / Unknown share the RNA way). */
  readonly nucleic:NucleicBossState|null;
  /** Helix base phase in degrees, uniform in [0,360) at spawn (K16). */
  readonly baseDeg:number|null;
}
export interface BossScheduleEntry {
  readonly wave:number; readonly kind:'elite'|'bigboss'; readonly name:string;
  readonly implemented:boolean; readonly spawned:boolean;
}
export interface BattleState {
  readonly config:BattleConfig; readonly tick:number; readonly status:'battle'|'failed'|'withdrawn';
  readonly hp:Magnitude; readonly element:Element; readonly priority:number|null;
  readonly enemies:readonly Enemy[]; readonly bullets:readonly Bullet[]; readonly nextShot:number;
  readonly shots:number; readonly additionalShots:number; readonly projectiles:number;
  readonly hits:number; readonly contacts:number; readonly kills:number; readonly rng:number;
  readonly wave:number; readonly waveTick:number; readonly presetId:string|null;
  readonly pendingSpawns:readonly PlannedSpawn[]; readonly nextEnemyId:number;
  readonly reactions:number; readonly pendingEffects:readonly PendingEffect[];
  readonly pendingAttacks:readonly Attack[];
  /** Events of the most recent tick only; empty before the first advance. */
  readonly events:readonly BattleEvent[];
  /** Final spawn count planned for the current wave (Au20 probability display). */
  readonly waveSpawnCount:number;
  readonly weaponSlots:readonly WeaponSlotState[];
  readonly missiles:readonly MissileState[];
  readonly vortexes:readonly VortexState[];
  readonly zanpaArcs:readonly ZanpaArcState[];
  /** Next tick at which each enemy may be hit by zanpa again
   *  (2026-12-29 owner decision: 0.5s per-enemy re-hit interval).
   *  Keyed by shared-core group ID when present, else `enemy:<id>`,
   *  matching the shared-core AoE dedup unit (reading). Entries are
   *  pruned once their tick passes. Sim state, so replays reproduce
   *  it; replay format is v22. */
  readonly zanpaRehitReadyTicks:Readonly<Record<string,number>>;
  /** Duplicator / aegis orbit bits at the current tick (presentation and
   *  duplicate-copy origins read these). */
  readonly orbitBits:readonly OrbitBit[];
  readonly aimingSlot:number|null;
  /** Reward multiplier starts at 0 each run; currency is this run's total. */
  readonly rewardMultiplier:Magnitude; readonly currency:Magnitude;
  /** Set exactly once when the run ends (failure or withdrawal). */
  readonly settlement:Settlement|null;
  /** Graph bosses (elite entities) and the elite/big-boss schedule frame. */
  readonly bosses:readonly GraphBossState[];
  readonly bossSchedule:readonly BossScheduleEntry[];
  readonly nextGraphId:number;
  /** Current canvas aspect ratio (width / height); drives the chain
   *  length at spawn and the group loop threshold. Updated by
   *  'view-aspect' commands. */
  readonly viewAspect:number;
  /** Superweapon test panel toggles (2026-12-29). Both start OFF in
   *  every battle, so nothing carries into a normal-mode run; the
   *  commands that set them are ignored outside test mode.
   *  testLinkAlways makes every link judgment succeed (the duplicator
   *  copy judgment shares the same triggerLinked path, so it is
   *  included). testBaseShotOff stops only the tower base shot;
   *  aegis bits are a superweapon and keep firing. */
  readonly testLinkAlways:boolean;
  readonly testBaseShotOff:boolean;
  /** Next id for a test-panel instance: negative, decreasing, so test
   *  instances never collide with profile instance ids. */
  readonly nextTestWeaponId:number;
}
/** Active spawn count: shared core group counts 1, non-core nodes 0,
 *  projectiles 0 (スポーン区分). Normal enemies and Au20 count 1. */
export function countedActiveCount(enemies:readonly Enemy[],bosses:readonly GraphBossState[]):number {
  return enemies.filter(e=>e.graphId===undefined&&e.spawnClass!==4).length+bosses.length;
}
export function freeze<T>(value:T):T {
  if(value&&typeof value==='object'){Object.freeze(value);for(const child of Object.values(value))freeze(child);}
  return value;
}
function point(p:Point):boolean { return Number.isFinite(p.x)&&Number.isFinite(p.y); }
/** Orbit bits for duplicator / aegis slots at a simulation time. Radius and
 *  angular speed come from the scale item; initial phase is fixed and bits
 *  are equally angled (no decoration fluctuation, N13). */
export function orbitBitsAt(slots:readonly WeaponSlotState[],shotRange:number,timeSeconds:number):OrbitBit[] {
  const bits:OrbitBit[]=[];
  slots.forEach((slotState,slot)=>{
    const instance=slotState.instance;
    if(!instance||(instance.entryId!=='duplicator'&&instance.entryId!=='aegis'))return;
    const perf=weaponPerformance(instance);
    const radius=perf.orbitRadiusRatio!*shotRange;
    const baseAngle=(PROVISIONAL_WEAPON_READINGS.orbitInitialPhaseDegrees
      +perf.angularSpeedDegrees!*timeSeconds)*Math.PI/180;
    for(let i=0;i<perf.bits!;i++){
      const angle=baseAngle+i*2*Math.PI/perf.bits!;
      bits.push({slot,entryId:instance.entryId,element:instance.element,
        position:{x:Math.cos(angle)*radius,y:Math.sin(angle)*radius}});
    }
  });
  return bits;
}
export function createBattle(config:BattleConfig):BattleState {
  tier(config.tier);createSeededRandom(config.seed);
  if((config.mode!=='test'&&config.mode!=='normal')||!['water','fire','lightning'].includes(config.element))throw new Error('Explicit battle configuration required');
  for(const [key,,cap] of upgradeCatalog){level(config[key]);if(cap!==null&&config[key]>cap)throw new RangeError(`${key}: adopted level cap exceeded`);}
  level(config.reactionCoefficientLevel??0);level(config.enchantA??0);level(config.enchantB??0);
  level(config.interferenceHpA??0);level(config.interferenceHpB??0);
  level(config.interferenceCapacityA??0);level(config.interferenceCapacityB??0);
  level(config.timeA??0);level(config.timeB??0);
  const viewAspect=config.viewAspect??1;
  if(!Number.isFinite(viewAspect)||viewAspect<=0||viewAspect>10)throw new RangeError('viewAspect must be in (0, 10]');
  for(const pair of Object.values(config.reactionLevels??{})){level(pair[0]);level(pair[1]);}
  const equipped:readonly (WeaponInstance|null)[]=
    Array.from({length:SLOT_COUNT},(_,i)=>config.weapons?.[i]??null);
  const equipmentErrors=validateEquipment(equipped);
  if(equipmentErrors.length)throw new Error(`Invalid equipment: ${equipmentErrors.join('; ')}`);
  const base:BattleState={config:{...config},tick:0,status:'battle',hp:health(config.healthLevel),element:config.element,
    priority:null,enemies:[],bullets:[],nextShot:COMBAT_RULES.initialShotDelay,shots:0,additionalShots:0,projectiles:0,hits:0,contacts:0,kills:0,rng:config.seed,
    wave:1,waveTick:0,presetId:null,pendingSpawns:[],nextEnemyId:1,reactions:0,pendingEffects:[],pendingAttacks:[],events:[],waveSpawnCount:0,
    weaponSlots:equipped.map(instance=>({instance,cooldownRemaining:0,aegisNextShot:COMBAT_RULES.initialShotDelay})),
    missiles:[],vortexes:[],zanpaArcs:[],zanpaRehitReadyTicks:{},
    orbitBits:orbitBitsAt(equipped.map(instance=>({instance,cooldownRemaining:0,aegisNextShot:0})),range(config.rangeLevel),0),
    aimingSlot:null,rewardMultiplier:ZERO,currency:ZERO,settlement:null,bosses:[],bossSchedule:[],nextGraphId:1,viewAspect,
    testLinkAlways:false,testBaseShotOff:false,nextTestWeaponId:-1};
  if(config.mode!=='normal')return freeze(base);
  let rng=config.seed;
  const draw=()=>{const value=createSeededRandom(rng)();rng=value*0x1_0000_0000;return value;};
  const plan=planWave(config.tier,1,0,draw);
  return freeze({...base,rng,presetId:plan.presetId,pendingSpawns:plan.spawns,waveSpawnCount:plan.spawns.length});
}
function distance(p:Point):number { return Math.hypot(p.x,p.y); }
/** Distance to an enemy body: Au20 uses its nearest projected node circle. */
export function enemyDistance(enemy:Enemy,from:Point,timeSeconds:number):number {
  if(enemy.au20Nodes)return Math.min(...au20NodePositions(enemy.position,timeSeconds)
    .map(node=>Math.hypot(node.x-from.x,node.y-from.y)));
  return Math.hypot(enemy.position.x-from.x,enemy.position.y-from.y);
}
export function selectTarget(enemies:readonly Enemy[],priority:number|null,radius:number,timeSeconds=0):Enemy|undefined {
  const candidates=enemies.filter(e=>enemyDistance(e,{x:0,y:0},timeSeconds)<=radius&&e.hp.m>0&&!e.colliderDisabled);
  return candidates.find(e=>e.id===priority)
    ??[...candidates].sort((a,b)=>enemyDistance(a,{x:0,y:0},timeSeconds)-enemyDistance(b,{x:0,y:0},timeSeconds)
      ||(b.depthZ??0)-(a.depthZ??0)||a.id-b.id)[0];
}
/** Earliest point-segment / circle intersection; inclusive boundary. */
export function intersect(start:Point,end:Point,center:Point,radius:number):number|null {
  const x=start.x-center.x,y=start.y-center.y,dx=end.x-start.x,dy=end.y-start.y;
  const c=x*x+y*y-radius*radius;if(c<=0)return 0;
  const a=dx*dx+dy*dy;if(a===0)return null;
  const b=2*(x*dx+y*dy),d=b*b-4*a*c;if(d<0)return null;
  const t=(-b-Math.sqrt(d))/(2*a);return t>=0&&t<=1?t:null;
}
const ELEMENTS:readonly Element[]=['water','fire','lightning'];
const zeroCapacity=():Capacity=>({water:ZERO,fire:ZERO,lightning:ZERO});
const capacityTotal=(c:Capacity):Magnitude=>add(add(c.water,c.fire),c.lightning);

export function advanceBattle(previous:BattleState,commands:readonly Command[]):BattleState {
  if(previous.status!=='battle')return previous;
  if(!Number.isSafeInteger(previous.tick+1))throw new RangeError('Simulation tick exceeds implementation capacity');
  type MutableEnemy={-readonly [K in keyof Enemy]:Enemy[K]}&{capacity:Capacity;maxHp:Magnitude};
  let state={...previous,
    enemies:previous.enemies.map(e=>({...e,position:{...e.position},capacity:e.capacity?{...e.capacity}:zeroCapacity(),maxHp:e.maxHp??e.hp})) as MutableEnemy[],
    bullets:previous.bullets.map(b=>({...b,position:{...b.position},velocity:{...b.velocity}})),
    weaponSlots:previous.weaponSlots.map(w=>({...w})),
    missiles:previous.missiles.map(m=>({...m,position:{...m.position},start:{...m.start},control1:{...m.control1},control2:{...m.control2},lastKnown:{...m.lastKnown}})),
    vortexes:previous.vortexes.map(v=>({...v,position:{...v.position}})),
    zanpaArcs:previous.zanpaArcs.map(a=>({...a,center:{...a.center},velocity:{...a.velocity}})),
    zanpaRehitReadyTicks:Object.fromEntries(Object.entries(previous.zanpaRehitReadyTicks)
      .filter(([,readyTick])=>readyTick>previous.tick)),
    orbitBits:previous.orbitBits.map(b=>({...b,position:{...b.position}})),
    pendingSpawns:[...previous.pendingSpawns] as PlannedSpawn[],pendingEffects:[...previous.pendingEffects],pendingAttacks:[...previous.pendingAttacks],
    bosses:previous.bosses.map(b=>({...b,center:{...b.center},turretNextTicks:{...b.turretNextTicks},
      actuatorNextTicks:{...b.actuatorNextTicks},groupWrapShifts:{...b.groupWrapShifts},
      nucleic:b.nucleic?{unitBases:[...b.nucleic.unitBases],
        glyphKinds:Object.fromEntries(Object.entries(b.nucleic.glyphKinds).map(([k,v])=>[k,[...v]]))}:null,
      methyl:b.methyl?{...b.methyl,transitionFrom:Object.fromEntries(Object.entries(b.methyl.transitionFrom).map(([k,v])=>[k,{...v}]))}:null,
      teleports:b.teleports.map(t=>({...t,from:{...t.from},to:{...t.to}}))})),
    bossSchedule:[...previous.bossSchedule]};
  const cfg=state.config;
  const events:BattleEvent[]=[];
  const draw=()=>{const value=createSeededRandom(state.rng)();state.rng=value*0x1_0000_0000;return value;};
  const time=state.tick*DT,shotRange=range(cfg.rangeLevel),speed=bulletSpeed(cfg.speedLevel);
  // Enemy interference (K17): HP correction scales hp/maxHp at spawn;
  // capacity correction then lowers the capacity threshold H. Applied to
  // wave, summoned, Au20 and graph-node spawns. Explicit test fixtures
  // (spawn-test) keep their stated values. Provisional readings: graph
  // total HP scales as a whole, enemy projectiles take HP correction
  // only (they have no capacity). Reaction damage bases on the wave
  // reference R with x converted by the ratio x/H (2026-12-26).
  const hpInterference=interferenceMultiplier(cfg.interferenceHpA??0,cfg.interferenceHpB??0);
  const capacityInterference=interferenceMultiplier(
    cfg.interferenceCapacityA??0,cfg.interferenceCapacityB??0);
  const withInterference=<T extends Enemy>(enemy:T):T=>{
    const maxHp=multiply(enemy.maxHp??enemy.hp,magnitude(hpInterference));
    return {...enemy,hp:multiply(enemy.hp,magnitude(hpInterference)),maxHp,
      capacityLimit:multiply(maxHp,magnitude(capacityInterference))};
  };
  for(const slotState of state.weaponSlots)slotState.cooldownRemaining=Math.max(0,slotState.cooldownRemaining-DT);
  // Attacks determined before the generation loop (weapon fire, missile impacts).
  const weaponAttacks:Attack[]=[];
  let pendingEnd:'withdrawn'|null=null;
  let debugWaveSkips=0;
  let nextMissileId=state.missiles.reduce((max,m)=>Math.max(max,m.id+1),0);
  let nextVortexId=state.vortexes.reduce((max,v)=>Math.max(max,v.id+1),0);
  let nextZanpaArcId=state.zanpaArcs.reduce((max,a)=>Math.max(max,a.id+1),0);
  let nextWeaponActivationSerial=0;

  const warn=(slot:number,reason:string)=>events.push({type:'weapon-warning',slot,reason});
  const aliveEnemies=()=>state.enemies.filter(e=>e.hp.m>0&&!e.colliderDisabled);
  // Circular AoE判定 in square-root mapped coordinates (2026-12-28
  // owner-approved out-of-range bonus; see ./projection). Reading for
  // the scope: capacity-reaction AoE, canister explosion, caloric /
  // water death explosion, missile blast and vortex use this判定.
  // Branch segment判定, zanpa arc判定, conduction
  // chain, single-target判定 and the tesseract barrier do not.
  // Au20 is judged per node position (nearest node in mapped space).
  const enemyInAoe=(enemy:Enemy,center:Point,radius:number):boolean=>
    enemy.au20Nodes
      ? au20NodePositions(enemy.position,time)
        .some(node=>aoeContains(center,node,radius,shotRange))
      : aoeContains(center,enemy.position,radius,shotRange);
  const priorityOrNearest=():MutableEnemy|undefined=>{
    const alive=aliveEnemies();
    return alive.find(e=>e.id===state.priority)
      ??[...alive].sort((a,b)=>distance(a.position)-distance(b.position)||a.id-b.id)[0];
  };

  // --- Graph bosses (phase06 / K12, K13) ---
  type MutableBoss={-readonly [K in keyof GraphBossState]:GraphBossState[K]}&{
    methyl:MethylBossState|null;turretNextTicks:Record<number,number>;
    actuatorNextTicks:Record<number,number>;teleports:TeleportPending[];
    groupWrapShifts:Record<number,number>};
  const bosses=state.bosses as MutableBoss[];
  const countedActive=()=>countedActiveCount(state.enemies.filter(e=>e.hp.m>0),bosses);
  const graphNodePosition=(boss:GraphBossState,nodeId:number,atTime:number):Point=>{
    const definition=graphDefinition(boss.kind,boss.chainLength??undefined);
    const node=definition.nodes[nodeId]!;
    const radial={x:Math.cos(boss.angle),y:Math.sin(boss.angle)};
    const tangent={x:-Math.sin(boss.angle),y:Math.cos(boss.angle)};
    if(node.independent){
      // Methyl orbiting H: azo midpoint (graph center), radius 500,
      // 180 degrees/s, phase 60*id. Attached H mounts at the azo node.
      const methyl=boss.methyl!;
      const enemyId=boss.nodeEnemyIds[nodeId]!;
      const side=methyl.attachedSulfonic===enemyId?-1:methyl.attachedDimethyl===enemyId?1:0;
      let target:Point;
      if(side!==0){
        const azoLocal={x:side*47.5,y:0};
        target={x:boss.center.x+tangent.x*(azoLocal.x+side*PROVISIONAL_GRAPH_READINGS.methylMountOffset),
          y:boss.center.y+tangent.y*(azoLocal.x+side*PROVISIONAL_GRAPH_READINGS.methylMountOffset)};
      }else{
        const orbitIndex=nodeId-definition.bodyNodeCount;
        const angle=(atTime*180+60*orbitIndex)*Math.PI/180;
        target={x:boss.center.x+Math.cos(angle)*500,y:boss.center.y+Math.sin(angle)*500};
      }
      const from=methyl.transitionFrom[enemyId];
      const elapsed=state.tick-methyl.transitionTick;
      if(from&&elapsed>=0&&elapsed<60){
        const t=elapsed/60;
        return {x:from.x+(target.x-from.x)*t,y:from.y+(target.y-from.y)*t};
      }
      return target;
    }
    if(isChainKind(boss.kind)){
      // Chain (U15): tangent scroll offset plus radial wave bobbing
      // cos(t*2pi/15)*15. Display position moves; logical node ID, HP and
      // damage state stay on the same enemy across the group loop
      // (2026-12-27 owner design). The loop test uses the group scroll
      // tangent coordinate without the helix displacement.
      // Helix bosses (K16) add R*(radial*cos + tangent*sin*0.3) with
      // theta = basedeg + chain offset + 15*unit + 16*t degrees; the
      // penalty charge only adds the radial approach (N22).
      const elapsed=(state.tick-boss.spawnTick)*DT;
      const bobbing=Math.cos(elapsed*2*Math.PI/15)*15;
      let tangentCoord=node.local.x+boss.chainOffset+(boss.groupWrapShifts[node.groupId??0]??0);
      let radialCoord=boss.distance+bobbing+node.local.y;
      if(isHelixKind(boss.kind)){
        const displacement=helixDisplacement(boss.kind as 'dna'|'unknown',node,
          boss.baseDeg??0,elapsed);
        radialCoord+=displacement.radial;
        tangentCoord+=displacement.tangent;
      }
      return {x:radial.x*radialCoord+tangent.x*tangentCoord,
        y:radial.y*radialCoord+tangent.y*tangentCoord};
    }
    if(isFullereneKind(boss.kind)&&node.local3d){
      // Fullerene (U18): Euler(-8t,15t,19t) then project to z=0; the
      // projected x is tangent, y is radial. Rotated z is depthZ.
      const projected=fullereneProject(node.local3d,(state.tick-boss.spawnTick)*DT);
      return {x:boss.center.x+tangent.x*projected.x+radial.x*projected.y,
        y:boss.center.y+tangent.y*projected.x+radial.y*projected.y};
    }
    // Long axis tangent, local +y radially outward.
    return {x:boss.center.x+tangent.x*node.local.x+radial.x*node.local.y,
      y:boss.center.y+tangent.y*node.local.x+radial.y*node.local.y};
  };
  const graphNodeDepth=(boss:GraphBossState,nodeId:number):number|undefined=>{
    const node=graphDefinition(boss.kind,boss.chainLength??undefined).nodes[nodeId]!;
    const elapsed=(state.tick-boss.spawnTick)*DT;
    if(isHelixKind(boss.kind)){
      // N29: depth from the helix phase, draw order only, opacity constant.
      return helixDisplacement(boss.kind as 'dna'|'unknown',node,boss.baseDeg??0,elapsed).depth;
    }
    if(!isFullereneKind(boss.kind)||!node.local3d)return undefined;
    return fullereneProject(node.local3d,elapsed).z;
  };
  const methylElement=(boss:GraphBossState):Element=>{
    const methyl=boss.methyl!;
    return methyl.state==='basic'?methyl.basic:methyl.state==='changed'?methyl.changed:methyl.third;
  };
  const applyMethylState=(boss:MutableBoss,next:MethylState,
    attachedSulfonic:number|null,attachedDimethyl:number|null):void=>{
    const methyl=boss.methyl!;
    const transitionFrom:Record<number,Point>={};
    for(const enemy of state.enemies){
      if(enemy.graphId===boss.id&&enemy.independentNode)transitionFrom[enemy.id]={...enemy.position};
    }
    boss.methyl={...methyl,state:next,attachedSulfonic,attachedDimethyl,
      transitionTick:state.tick,transitionFrom};
    const element=methylElement(boss);
    for(const enemy of state.enemies){
      if(enemy.graphId===boss.id)enemy.vulnerableTo=PROVISIONAL_GRAPH_READINGS.methylStateVulnerability?element:undefined;
    }
    events.push({type:'methyl-transition',graphId:boss.id,state:next,element,position:{...boss.center}});
  };
  const spawnGraph=(kind:GraphKind,angle:number,spawnDistance:number,spawnWave=state.wave):MutableBoss=>{
    // Chain length is fixed at spawn from the visible screen size,
    // tangent angle and current range (2026-12-27 owner design).
    const layout=isChainKind(kind)?chainLayout(shotRange,state.viewAspect,angle):null;
    const chainLength=layout?.chainLength??null;
    const definition=graphDefinition(kind,chainLength??undefined);
    const values=categoryValues(cfg.tier,state.wave,'core');
    // Boss part HP (2026-12-27 owner design, replacing the allocation
    // total HP / body nodes with shared pool = total / 3): each part
    // holds a multiple of the reference HP R = enemy base HP at the
    // spawn-time wave (no category multiplier), fixed at spawn like
    // other enemy HP and scaled by HP interference. Core x20 (a shared
    // core group's pool maximum is R x20 for the whole group),
    // canister x1.5, actuator x15, turret x1. A shared actuator wall
    // pool likewise holds R x15 for the whole group. Independent nodes
    // (methyl orbiting H, role actuator) follow the same role value
    // as a reading. Core damage x4 and the core reward stay on the
    // category row. Au20 is not a graph boss and keeps HP x10.
    const referenceHp=multiply(reactionDamageReference(cfg.tier,state.wave),
      magnitude(hpInterference));
    const partMaxHp=(role:NodeRole):Magnitude=>
      multiply(referenceHp,magnitude(bossPartHpMultipliers[role]));
    // totalHp is now only the sum of part maxima, shared groups once.
    let totalHp=ZERO;
    const countedSharedGroups=new Set<string>();
    for(const node of definition.nodes){
      if(node.sharedGroup){
        if(countedSharedGroups.has(node.sharedGroup))continue;
        countedSharedGroups.add(node.sharedGroup);
      }
      totalHp=add(totalHp,partMaxHp(node.role));
    }
    const graphId=state.nextGraphId++;
    // Draw order: methyl element permutation, then canister elements.
    let methyl:MethylBossState|null=null;
    if(kind==='methyl-orange'){
      const order=[...ELEMENTS];
      for(let i=order.length-1;i>0;i--){const j=Math.floor(draw()*(i+1));[order[i],order[j]]=[order[j]!,order[i]!];}
      methyl={basic:order[0]!,changed:order[1]!,third:order[2]!,state:'basic',
        attachedSulfonic:null,attachedDimethyl:null,transitionTick:state.tick,transitionFrom:{}};
    }
    const canisterGroupElements=new Map<string,Element>();
    if(kind==='heme'){
      const order=[...ELEMENTS];
      for(let i=order.length-1;i>0;i--){const j=Math.floor(draw()*(i+1));[order[i],order[j]]=[order[j]!,order[i]!];}
      // C / CH / CH2 groups get distinct elements (部位別抽選).
      canisterGroupElements.set('C',order[0]!);
      canisterGroupElements.set('CH',order[1]!);
      canisterGroupElements.set('CH2',order[2]!);
    }
    // Nucleic-acid draws: helix basedeg first (uniform [0,360), K16),
    // then base letter per chain-unit (A/U/G/C uniform, N26; DNA/Unknown
    // share the RNA way as a reading, correspondence table is a 残件),
    // then the 9-shape assignment (2 per letter, no duplication, U17).
    let nucleic:NucleicBossState|null=null;
    let baseDeg:number|null=null;
    if(kind==='rna'||isHelixKind(kind)){
      if(isHelixKind(kind))baseDeg=draw()*360;
      const chainUnits=(kind==='rna'?1:kind==='dna'?2:4)*(chainLength??10);
      const letters=['A','U','G','C'];
      const unitBases=Array.from({length:chainUnits},()=>letters[Math.min(3,Math.floor(draw()*4))]!);
      const shapes=[...PROVISIONAL_GRAPH_READINGS.rnaShapeKinds];
      for(let i=shapes.length-1;i>0;i--){const j=Math.floor(draw()*(i+1));[shapes[i],shapes[j]]=[shapes[j]!,shapes[i]!];}
      const glyphKinds:Record<string,string[]>={};
      letters.forEach((letter,index)=>{glyphKinds[letter]=[shapes[index*2]!,shapes[index*2+1]!];});
      nucleic={unitBases,glyphKinds};
    }
    // Group loop (2026-12-27 owner design): groups whose center starts
    // at or below the loop threshold (-diagonal/2) begin already moved
    // one period toward the destination side, so no group loops on the
    // first tick and the visible stretch stays single-density.
    const groupWrapShifts:Record<number,number>={};
    if(layout&&chainLength!==null){
      for(let groupId=0;groupId<chainLength;groupId++){
        if(chainGroupLocalX(groupId,chainLength)<=layout.loopThreshold){
          groupWrapShifts[groupId]=layout.loopPeriod;
        }
      }
    }
    const boss:MutableBoss={id:graphId,kind,name:definition.name,formula:definition.formula,
      spawnWave,phase:spawnDistance<=shotRange*1.2?'stationary':'approach',
      center:{x:Math.cos(angle)*spawnDistance,y:Math.sin(angle)*spawnDistance},
      angle,distance:spawnDistance,totalHp,damage:values.damage,
      nodeEnemyIds:[],edges:definition.edges,turretNextTicks:{},methyl,
      hemeNextTeleportTick:kind==='heme'?state.tick+Math.floor(hemeTeleportIntervalSeconds(state.wave)*60+0.5):null,
      teleports:[],spawnTick:state.tick,chainOffset:0,chainLength,groupWrapShifts,groupWrapCount:0,actuatorNextTicks:{},
      nextSummonTick:kind==='polyethylene'?state.tick+180:null,nucleic,baseDeg};
    const nodeEnemyIds:number[]=[];
    const coreRepresentativeSeen=new Set<string>();
    for(const node of definition.nodes){
      const enemyId=state.nextEnemyId++;
      nodeEnemyIds.push(enemyId);
      const isCore=node.role==='core';
      const maxHp=partMaxHp(node.role);
      let canisterElement:Element|null=null;
      if(node.role==='canister'){
        canisterElement=node.canisterGroup
          ?canisterGroupElements.get(node.canisterGroup)!
          :ELEMENTS[Math.floor(draw()*3)]!;
      }
      // One reward representative per shared core group / dimer monomer:
      // a dimer side pays its own core reward on its own collapse.
      const representativeKey=node.monomer??'single';
      const representative=isCore&&!coreRepresentativeSeen.has(representativeKey);
      if(isCore)coreRepresentativeSeen.add(representativeKey);
      const baseKind=nucleic&&node.role==='actuator'
        ?nucleic.unitBases[(node.chainId??0)*(chainLength??10)+(node.unitId??0)]!:undefined;
      state.enemies.push({id:enemyId,kind:'graph-node',glyph:baseKind??node.symbol,
        position:{x:0,y:0},hp:maxHp,maxHp,damage:values.damage,speed:0,
        baseShotMultiplier:1,spawnClass:3,
        rewardCategory:representative?'core':PROVISIONAL_GRAPH_READINGS.nonCoreReward,
        capacity:zeroCapacity(),
        capacityLimit:multiply(maxHp,magnitude(capacityInterference)),
        graphId,nodeId:node.id,role:node.role,symbol:baseKind??node.symbol,
        ...(node.groupId!==undefined?{groupId:node.groupId}:{}),
        part:baseKind?`塩基${baseKind}`:node.part,
        formula:baseKind??node.formula,
        ...(node.sharedGroup?{sharedGroupId:`${graphId}:${node.sharedGroup}`}:{}),
        ...(node.role==='canister'?{canisterElement}:{}),
        ...(node.independent?{independentNode:true}:{}),
        ...(node.monomer!==undefined?{monomer:node.monomer}:{}),
        ...(node.additionalInfo?{additionalInfo:node.additionalInfo}:{}),
        ...(baseKind?{baseKind}:{}),
        ...(methyl&&PROVISIONAL_GRAPH_READINGS.methylStateVulnerability?{vulnerableTo:methyl.basic}:{}),
      } as MutableEnemy);
      if(node.role==='turret'){
        boss.turretNextTicks[enemyId]=state.tick+Math.floor(PROVISIONAL_GRAPH_READINGS.turretIntervalSeconds*60*(0.5+node.id%7/7)+0.5);
      }
      if(kind==='polyethylene'&&node.role==='actuator'){
        // H fires every 0.8s (U16); phase staggered by node ID (reading).
        boss.actuatorNextTicks[enemyId]=state.tick+Math.floor(48*((node.id%8)+1)/8);
      }
      if(nucleic&&node.role==='actuator'){
        // Each surviving base summons 2 every 2.3s (U17/N24/N27).
        boss.actuatorNextTicks[enemyId]=state.tick+138;
      }
    }
    boss.nodeEnemyIds=nodeEnemyIds;
    bosses.push(boss);
    for(const node of definition.nodes){
      const enemy=state.enemies.find(e=>e.id===nodeEnemyIds[node.id])!;
      enemy.position=graphNodePosition(boss,node.id,time);
      const depth=graphNodeDepth(boss,node.id);
      if(depth!==undefined)enemy.depthZ=depth;
    }
    events.push({type:'boss-spawn',graphId,kind,name:definition.name,position:{...boss.center}});
    events.push({type:'spawn',position:{...boss.center},spawnClass:3});
    return boss;
  };

  // One activation = one link judgment. Linked weapons whose origin slot just
  // fired each roll once; visited slots keep cycles finite (a cycle with no
  // origin never starts, so it never fires - see linkWarnings). Aegis never
  // starts a chain. Duplicator copies the origin weapon's target/coordinate
  // from each of its orbit bits (provisional readings in weapons.ts).
  interface ActivationContext { readonly targetId:number|null; readonly point:Point|null }
  interface ActivateOptions {
    readonly from?:Point; readonly targetId?:number|null; readonly point?:Point|null;
    /** Duplicate execution does not re-trigger weapons linked to the origin. */
    readonly suppressLinked?:boolean;
  }
  const segmentDistance=(point:Point,from:Point,to:Point):number=>{
    const dx=to.x-from.x,dy=to.y-from.y,length2=dx*dx+dy*dy;
    const t=length2===0?0:Math.max(0,Math.min(1,((point.x-from.x)*dx+(point.y-from.y)*dy)/length2));
    return Math.hypot(point.x-(from.x+dx*t),point.y-(from.y+dy*t));
  };
  const vortexAttacks=(vortex:VortexState):Attack[]=>aliveEnemies()
    .filter(e=>enemyInAoe(e,vortex.position,vortex.radius))
    .map((e,i)=>({sourceId:1_000_000_000+vortex.slot*1000,effect:200+i,targetId:e.id,
      element:vortex.element,kind:'aoe' as const,amount:vortex.damage,position:{...vortex.position},weaponSlot:vortex.slot}));
  // Existing vortexes tick before commands; the activation tick itself is
  // handled inside activate (first tick immediate, provisional reading).
  {
    const kept:VortexState[]=[];
    for(const vortex of state.vortexes){
      const remainingTicks=vortex.remainingTicks-1;
      let ticksUntilNext=vortex.ticksUntilNext-1;
      if(ticksUntilNext<=0){weaponAttacks.push(...vortexAttacks(vortex));ticksUntilNext=vortex.intervalTicks;}
      if(remainingTicks>0)kept.push({...vortex,remainingTicks,ticksUntilNext});
    }
    state.vortexes=kept;
  }

  const triggerLinked=(sourceSlot:number,context:ActivationContext,visited:ReadonlySet<number>):void=>{
    state.weaponSlots.forEach((other,otherSlot)=>{
      if(!other.instance||other.instance.linkedSlot!==sourceSlot+1||visited.has(otherSlot))return;
      const otherEntry=weaponEntry(other.instance.entryId);
      if(otherEntry.activation!=='linked')return;
      // Test panel (2026-12-29): link-always forces probability 1 on
      // this single judgment path, which the duplicator copy judgment
      // also uses. The draw is still consumed, keeping the RNG stream
      // aligned with the toggle off.
      const probability=state.testLinkAlways?1:Math.min(PROVISIONAL_WEAPON_READINGS.linkProbabilityCap,
        weaponPerformance(other.instance).linkProbability??0);
      if(draw()>=probability)return;
      if(otherEntry.kind==='duplicator')duplicateActivate(otherSlot,sourceSlot,context,visited);
      else activate(otherSlot,'linked',null,visited,{});
    });
  };

  const duplicateActivate=(dupSlot:number,originSlot:number,context:ActivationContext,visited:ReadonlySet<number>):boolean=>{
    const dupInstance=state.weaponSlots[dupSlot]?.instance;
    const originInstance=state.weaponSlots[originSlot]?.instance;
    if(!dupInstance||!originInstance)return false;
    const originEntry=weaponEntry(originInstance.entryId);
    if(originEntry.kind==='aegis'||originEntry.kind==='duplicator'){
      warn(dupSlot,'cannot-duplicate');return false;
    }
    const bits=orbitBitsAt(state.weaponSlots,shotRange,time).filter(b=>b.slot===dupSlot);
    let fired=false;
    for(const bit of bits){
      fired=activate(originSlot,'duplicate',null,visited,{
        from:bit.position,targetId:context.targetId,point:context.point,
        suppressLinked:true})||fired;
    }
    if(fired){
      const nextVisited=new Set(visited);nextVisited.add(dupSlot);
      triggerLinked(dupSlot,context,nextVisited);
    }
    return fired;
  };

  const activate=(slot:number,origin:'manual'|'linked'|'coordinate'|'duplicate',pointArg:Point|null,
    visited:ReadonlySet<number>,options:ActivateOptions):boolean=>{
    const slotState=state.weaponSlots[slot];
    const instance=slotState?.instance;
    if(!slotState||!instance){warn(slot,'empty-slot');return false;}
    const entry=weaponEntry(instance.entryId);
    if(origin==='manual'&&entry.activation!=='button'){warn(slot,entry.activation==='linked'?'linked-only':entry.activation==='passive'?'passive':'coordinate-aiming');return false;}
    if(origin==='linked'&&entry.activation!=='linked')return false;
    if(origin==='coordinate'&&entry.activation!=='coordinate')return false;
    if((origin==='manual'||origin==='coordinate')&&slotState.cooldownRemaining>0){warn(slot,'cooldown');return false;}
    if(!entry.implemented){warn(slot,'not-implemented');return false;}
    const perf=weaponPerformance(instance);
    const from=options.from??{x:0,y:0};
    // Damage via log10 so huge P cannot overflow float64 before Magnitude.
    const amount=perf.damageLog10===undefined?ZERO
      :multiply(baseDamage(cfg.damageLevel),power10(perf.damageLog10));
    const forcedTarget=options.targetId!==null&&options.targetId!==undefined
      ?aliveEnemies().find(e=>e.id===options.targetId):undefined;
    let fired=false;
    let context:ActivationContext={targetId:null,point:null};
    if(entry.kind==='railgun'){
      const target=forcedTarget??priorityOrNearest();
      if(!target||Math.hypot(target.position.x-from.x,target.position.y-from.y)>PROVISIONAL_WEAPON_READINGS.railgunRange){warn(slot,'no-target');return false;}
      const dist=Math.max(1,Math.hypot(target.position.x-from.x,target.position.y-from.y));
      const dir={x:(target.position.x-from.x)/dist,y:(target.position.y-from.y)/dist};
      const halfWidth=perf.scale!;
      // Tesseract barrier (2026-12-28): from outside, the barrier circle
      // is a hit target that consumes one pierce; the body is not counted
      // again. Sorting by the barrier entry point lets it shield enemies
      // behind it. From inside the circle only the body counts, matching
      // the bullet rule.
      const hits=aliveEnemies().flatMap(e=>{
        const rel={x:e.position.x-from.x,y:e.position.y-from.y};
        const projection=rel.x*dir.x+rel.y*dir.y;
        const cross=rel.x*dir.y-rel.y*dir.x;
        const perpendicular=cross<0?-cross:cross;
        const barrier=e.barrierRadius!==undefined&&e.barrierRadius>ENEMY_RADIUS
          ?e.barrierRadius:null;
        if(barrier!==null&&Math.hypot(rel.x,rel.y)>barrier){
          const reach=halfWidth+barrier;
          if(perpendicular>reach)return [];
          const halfChord=Math.sqrt(reach*reach-perpendicular*perpendicular);
          const entry=projection-halfChord;
          if(entry>PROVISIONAL_WEAPON_READINGS.railgunRange||projection+halfChord<0)return [];
          const at=Math.max(0,entry);
          return [{enemy:e,sortKey:entry,
            position:{x:from.x+dir.x*at,y:from.y+dir.y*at}}];
        }
        if(projection<0||projection>PROVISIONAL_WEAPON_READINGS.railgunRange
          ||perpendicular>halfWidth+ENEMY_RADIUS)return [];
        return [{enemy:e,sortKey:projection,position:{...e.position}}];
      }).sort((a,b)=>a.sortKey-b.sortKey||a.enemy.id-b.enemy.id)
        .slice(0,1+perf.pierce!);
      hits.forEach((hit,i)=>weaponAttacks.push({sourceId:1_000_000_000+slot*1000,effect:i,targetId:hit.enemy.id,
        element:instance.element,kind:'single',amount,position:{...hit.position},weaponSlot:slot}));
      events.push({type:'weapon-fire',slot,entryId:entry.id,element:instance.element,from:{...from},
        to:{x:from.x+dir.x*PROVISIONAL_WEAPON_READINGS.railgunRange,y:from.y+dir.y*PROVISIONAL_WEAPON_READINGS.railgunRange}});
      context={targetId:target.id,point:null};
      fired=hits.length>0;
    }else if(entry.kind==='missile'||entry.kind==='missile-linked'){
      const alive=aliveEnemies();
      if(alive.length===0){warn(slot,'no-target');return false;}
      const ordered=[...alive].sort((a,b)=>{
        if(forcedTarget&&a.id===forcedTarget.id)return -1;
        if(forcedTarget&&b.id===forcedTarget.id)return 1;
        if(a.id===state.priority)return -1;
        if(b.id===state.priority)return 1;
        return distance(a.position)-distance(b.position)||a.id-b.id;
      });
      const count=perf.count!;
      for(let i=0;i<count;i++){
        const target=ordered[i%ordered.length]!;
        const dist=Math.max(1,Math.hypot(target.position.x-from.x,target.position.y-from.y));
        const dir={x:(target.position.x-from.x)/dist,y:(target.position.y-from.y)/dist};
        // Fixed decoration: the bezier offset has no fluctuation (N13).
        const offset=dist*PROVISIONAL_WEAPON_READINGS.missileBezierOffsetRatio;
        const perp={x:-dir.y*offset,y:dir.x*offset};
        state.missiles.push({id:nextMissileId++,slot,element:instance.element,targetId:target.id,
          position:{...from},start:{...from},
          control1:{x:from.x+dir.x*dist/3+perp.x,y:from.y+dir.y*dist/3+perp.y},
          control2:{x:target.position.x-dir.x*dist/3+perp.x,y:target.position.y-dir.y*dist/3+perp.y},
          lastKnown:{...target.position},elapsedTicks:0,damage:amount,blastRadius:perf.blastRadius!});
      }
      events.push({type:'weapon-fire',slot,entryId:entry.id,element:instance.element,from:{...from},to:{...ordered[0]!.position}});
      context={targetId:ordered[0]!.id,point:null};
      fired=true;
    }else if(entry.kind==='zanpa'){
      // Zanpa arcs (2026-12-29 owner revision): count copies of the
      // full -45..+45 degree (90 degree) arc around the target
      // direction at radius = slashLength, all spawning overlapped at
      // the same place and separating by velocity. Each arc draws
      // radial speed 100..500 U/s
      // then tangential ratio -1..1 (draw order reading) from the sim
      // RNG, so replays reproduce it; velocity is radial x speed +
      // tangent x (speed x ratio), never normalized. Hit判定, movement
      // and knockback teleport run in the zanpa arc step below, after
      // enemy movement; the spawn tick already hits.
      const target=forcedTarget??priorityOrNearest();
      if(!target){warn(slot,'no-target');return false;}
      const baseAngle=Math.atan2(target.position.y-from.y,target.position.x-from.x);
      const count=perf.count!;
      const span=Math.PI/2;
      const radial={x:Math.cos(baseAngle),y:Math.sin(baseAngle)};
      const tangent={x:-radial.y,y:radial.x};
      const thickness=PROVISIONAL_WEAPON_READINGS.zanpaThicknessRangeRatio*shotRange;
      const remainingTicks=Math.max(1,Math.floor(perf.duration!*60+0.5));
      for(let i=0;i<count;i++){
        const radialSpeed=100+400*draw();
        const tangentialRatio=-1+2*draw();
        const startAngle=baseAngle-span/2;
        state.zanpaArcs.push({id:nextZanpaArcId++,slot,element:instance.element,
          center:{...from},radius:perf.slashLength!,
          startAngle,endAngle:startAngle+span,
          velocity:{x:radial.x*radialSpeed+tangent.x*radialSpeed*tangentialRatio,
            y:radial.y*radialSpeed+tangent.y*radialSpeed*tangentialRatio},
          thickness,damage:amount,remainingTicks,ageTicks:0});
      }
      events.push({type:'weapon-fire',slot,entryId:entry.id,element:instance.element,from:{...from},
        to:{x:from.x+radial.x*perf.slashLength!,y:from.y+radial.y*perf.slashLength!}});
      context={targetId:target.id,point:null};
      fired=true;
    }else if(entry.kind==='branch'){
      const target=forcedTarget??priorityOrNearest();
      if(!target){warn(slot,'no-target');return false;}
      const generations=perf.generations!,branches=perf.branches!;
      // Branch (2026-12-29 owner revision): segment length fixed at
      // 100U (reach = generations x 100U); child opening angle =
      // ceil(id/2) x splitAngle / branches x 2, odd IDs positive, even
      // IDs negative, so the widest opening equals the split angle.
      // Damage is multiplied by the generation number itself (not
      // cumulative) and each generation hits separately; within one
      // generation an enemy is hit at most once (reading).
      const segmentLength=PROVISIONAL_WEAPON_READINGS.branchSegmentLength;
      const split=perf.splitAngleDegrees!*Math.PI/180;
      const segments:{from:Point;to:Point}[]=[];
      const activationSerial=nextWeaponActivationSerial++;
      let effectCounter=0;
      let frontier=[{start:{...from},angle:Math.atan2(target.position.y-from.y,target.position.x-from.x)}];
      for(let generation=1;generation<=generations&&segments.length<PROVISIONAL_WEAPON_READINGS.branchSegmentCap;generation++){
        const next:typeof frontier=[];
        const hitIds=new Set<number>();
        const generationAmount=multiply(amount,magnitude(generation));
        for(const node of frontier){
          if(segments.length>=PROVISIONAL_WEAPON_READINGS.branchSegmentCap)break;
          const end={x:node.start.x+Math.cos(node.angle)*segmentLength,
            y:node.start.y+Math.sin(node.angle)*segmentLength};
          segments.push({from:{...node.start},to:end});
          for(const enemy of aliveEnemies()){
            if(hitIds.has(enemy.id))continue;
            if(segmentDistance(enemy.position,node.start,end)<=PROVISIONAL_WEAPON_READINGS.branchHalfWidth+ENEMY_RADIUS){
              hitIds.add(enemy.id);
              weaponAttacks.push({sourceId:1_000_000_000+slot*1000,effect:effectCounter++,targetId:enemy.id,
                element:instance.element,kind:'aoe',amount:generationAmount,position:{...enemy.position},weaponSlot:slot,
                groupHitKey:`branch:${activationSerial}:${generation}`});
            }
          }
          if(generation<generations){
            for(let id=1;id<=branches;id++){
              const opening=Math.floor((id+1)/2)*split/branches*2; // ceil(id/2)
              next.push({start:end,angle:node.angle+(id%2===1?opening:-opening)});
            }
          }
        }
        frontier=next;
      }
      events.push({type:'branch',segments,element:instance.element});
      context={targetId:target.id,point:null};
      fired=true;
    }else if(entry.kind==='vortex'){
      const point=options.point??pointArg;
      if(!point){warn(slot,'no-coordinate');return false;}
      const intervalTicks=Math.max(1,Math.floor(60/Math.max(0.01,perf.ticksPerSecond!)+0.5));
      const vortex:VortexState={id:nextVortexId++,slot,element:instance.element,
        position:{...point},radius:perf.radius!,damage:amount,
        remainingTicks:Math.max(1,Math.floor(perf.duration!*60+0.5)),
        intervalTicks,ticksUntilNext:intervalTicks};
      state.vortexes.push(vortex);
      weaponAttacks.push(...vortexAttacks(vortex));
      events.push({type:'vortex',position:{...point},radius:perf.radius!,element:instance.element});
      context={targetId:null,point:{...point}};
      fired=true;
    }
    if(!fired)return false;
    if((origin==='manual'||origin==='coordinate')&&perf.cooldown!==undefined)slotState.cooldownRemaining=perf.cooldown;
    if(!options.suppressLinked){
      const nextVisited=new Set(visited);nextVisited.add(slot);
      triggerLinked(slot,context,nextVisited);
    }
    return true;
  };

  for(const cmd of commands){
    if(cmd.type==='withdraw')pendingEnd='withdrawn';
    if(cmd.type==='debug-wave-skip'&&cfg.mode==='normal')debugWaveSkips++;
    if(cmd.type==='view-aspect'){
      if(!Number.isFinite(cmd.aspect)||cmd.aspect<=0||cmd.aspect>10)throw new Error('Invalid view aspect');
      state.viewAspect=cmd.aspect;
    }
    if(cmd.type==='element'){
      if(!ELEMENTS.includes(cmd.element))throw new Error('Invalid element');
      if(state.element!==cmd.element)events.push({type:'element-change',element:cmd.element});
      state.element=cmd.element;
    }
    if(cmd.type==='select'){
      if(!point(cmd.point))throw new Error('Invalid selection');
      if(state.aimingSlot!==null){
        const slot=state.aimingSlot;state.aimingSlot=null;
        activate(slot,'coordinate',cmd.point,new Set(),{});
      }else{
        const clickDistance=(e:Enemy)=>enemyDistance(e,cmd.point,time);
        state.priority=[...state.enemies].filter(e=>clickDistance(e)<=ENEMY_RADIUS)
          .sort((a,b)=>clickDistance(a)-clickDistance(b)||(b.depthZ??0)-(a.depthZ??0)||a.id-b.id)[0]?.id??null;
      }
    }
    if(cmd.type==='weapon'){
      if(!Number.isInteger(cmd.slot)||cmd.slot<0||cmd.slot>=SLOT_COUNT)throw new Error('Invalid weapon slot');
      const instance=state.weaponSlots[cmd.slot]!.instance;
      if(state.aimingSlot===cmd.slot)state.aimingSlot=null;
      else if(instance&&weaponEntry(instance.entryId).activation==='coordinate'){
        if(state.weaponSlots[cmd.slot]!.cooldownRemaining>0)warn(cmd.slot,'cooldown');
        else state.aimingSlot=cmd.slot;
      }else activate(cmd.slot,'manual',null,new Set(),{});
    }
    if(cmd.type==='equip'){
      if(!Number.isInteger(cmd.slot)||cmd.slot<0||cmd.slot>=SLOT_COUNT)throw new Error('Invalid weapon slot');
      const next=state.weaponSlots.map((w,i)=>i===cmd.slot?cmd.instance:w.instance);
      const errors=validateEquipment(next);
      if(errors.length)warn(cmd.slot,`equip-rejected: ${errors.join('; ')}`);
      else{
        state.weaponSlots[cmd.slot]={instance:cmd.instance,cooldownRemaining:0,aegisNextShot:time+COMBAT_RULES.initialShotDelay};
        if(state.aimingSlot===cmd.slot)state.aimingSlot=null;
      }
    }
    // Superweapon test panel commands (2026-12-29): test mode only.
    // In normal mode they are ignored entirely, before any validation,
    // so normal-mode behavior cannot change through them.
    if(cmd.type==='test-equip-weapon'&&cfg.mode==='test'){
      if(!Number.isInteger(cmd.slot)||cmd.slot<0||cmd.slot>=SLOT_COUNT)throw new Error('Invalid weapon slot');
      const instance=createTestWeaponInstance({id:state.nextTestWeaponId,entryId:cmd.entryId,
        element:cmd.element,tier:cmd.tier,wave:cmd.wave,preset:cmd.preset,linkedSlot:cmd.linkedSlot},draw);
      const next=state.weaponSlots.map((w,i)=>i===cmd.slot?instance:w.instance);
      const errors=validateEquipment(next);
      if(errors.length)warn(cmd.slot,`equip-rejected: ${errors.join('; ')}`);
      else{
        state.nextTestWeaponId--;
        state.weaponSlots[cmd.slot]={instance,cooldownRemaining:0,aegisNextShot:time+COMBAT_RULES.initialShotDelay};
        if(state.aimingSlot===cmd.slot)state.aimingSlot=null;
      }
    }
    if(cmd.type==='test-reset-cooldowns'&&cfg.mode==='test'){
      for(const slotState of state.weaponSlots)slotState.cooldownRemaining=0;
    }
    if(cmd.type==='test-link-always'&&cfg.mode==='test'){
      if(typeof cmd.enabled!=='boolean')throw new Error('Invalid test toggle');
      state.testLinkAlways=cmd.enabled;
    }
    if(cmd.type==='test-base-shot-off'&&cfg.mode==='test'){
      if(typeof cmd.enabled!=='boolean')throw new Error('Invalid test toggle');
      state.testBaseShotOff=cmd.enabled;
    }
    if(cmd.type==='spawn-graph'){
      const angle=cmd.angle??draw()*Math.PI*2;
      const spawnDistance=cmd.distance??shotRange*2.8;
      if(!Number.isFinite(angle)||!Number.isFinite(spawnDistance)||spawnDistance<0)throw new Error('Invalid graph spawn');
      spawnGraph(cmd.kind,angle,spawnDistance,cmd.spawnWave??state.wave);
    }
    if(cmd.type==='spawn-test'){
      const e=cmd.enemy;
      if(!Number.isSafeInteger(e.id)||e.id<0||state.enemies.some(x=>x.id===e.id)||!point(e.position)||!Number.isFinite(e.speed)||(e.speed<0&&e.kind!=='gold')||!Number.isFinite(e.baseShotMultiplier)||e.baseShotMultiplier<=0||e.hp.m<=0)throw new Error('Invalid test enemy');
      state.enemies.push({...e,position:{...e.position},capacity:e.capacity?{...e.capacity}:zeroCapacity(),maxHp:e.maxHp??e.hp} as MutableEnemy);
      state.nextEnemyId=Math.max(state.nextEnemyId,e.id+1);
      events.push({type:'spawn',position:{...e.position},spawnClass:e.spawnClass??1});
    }
  }
  const target=selectTarget(state.enemies,state.priority,shotRange,time);
  // Test panel base-shot OFF (2026-12-29): hold nextShot at the current
  // time while off, so re-enabling does not burst catch-up shots. The
  // aegis loop below is a superweapon and is not stopped.
  if(!target||state.testBaseShotOff)state.nextShot=Math.max(state.nextShot,time);
  while(target&&!state.testBaseShotOff&&time>=state.nextShot){
    const direction=Math.atan2(target.position.y,target.position.x);
    const emit=(branchId:number,angle:number)=>{
      const critical=draw()<criticalChance(cfg.criticalLevel);
      const damage=multiply(baseDamage(cfg.damageLevel),magnitude(critical?criticalMultiplier(cfg.criticalPowerLevel):1));
      const element=state.element;
      state.bullets.push({id:state.projectiles++,shotId:state.shots,branchId,critical,position:{x:0,y:0},
        velocity:{x:Math.cos(angle)*speed,y:Math.sin(angle)*speed},remaining:shotRange,damage,element});
    };
    emit(0,direction);
    const count=additionalBurst(additionalCount(cfg.countA,cfg.countB),additionalChance(cfg.chanceA,cfg.chanceB),draw);
    const angle=spreadDegrees(cfg.spreadA,cfg.spreadB)*Math.PI/180;
    for(let id=1;id<=count;id++)emit(id,direction+(id%2===1?angle:-angle));
    state.additionalShots+=count;state.shots++;state.nextShot+=1/shotsPerSecond(cfg.shotA,cfg.shotB);
  }
  // Aegis bits: base-shot platforms on an orbit. Element follows the base
  // shot, priority target first, ad-shot and critical apply (U07). Aegis
  // never starts a link chain.
  state.weaponSlots.forEach((slotState,slot)=>{
    const instance=slotState.instance;
    if(!instance||instance.entryId!=='aegis')return;
    const perf=weaponPerformance(instance);
    const aegisRange=shotRange*perf.rangeRatio!;
    const bits=orbitBitsAt(state.weaponSlots,shotRange,time).filter(b=>b.slot===slot);
    const bitTarget=(bit:OrbitBit):MutableEnemy|undefined=>{
      const alive=aliveEnemies().filter(e=>enemyDistance(e,bit.position,time)<=aegisRange);
      return alive.find(e=>e.id===state.priority)
        ??[...alive].sort((a,b)=>enemyDistance(a,bit.position,time)-enemyDistance(b,bit.position,time)||a.id-b.id)[0];
    };
    if(!bits.some(bit=>bitTarget(bit)))slotState.aegisNextShot=Math.max(slotState.aegisNextShot,time);
    while(time>=slotState.aegisNextShot&&bits.some(bit=>bitTarget(bit))){
      for(const bit of bits){
        const bitEnemy=bitTarget(bit);
        if(!bitEnemy)continue;
        const direction=Math.atan2(bitEnemy.position.y-bit.position.y,bitEnemy.position.x-bit.position.x);
        const emitAegis=(branchId:number,angle:number)=>{
          const critical=draw()<criticalChance(cfg.criticalLevel);
          const damage=multiply(baseDamage(cfg.damageLevel),
            magnitude(critical?criticalMultiplier(cfg.criticalPowerLevel):1));
          const element=state.element;
          state.bullets.push({id:state.projectiles++,shotId:state.shots,branchId,critical,
            position:{...bit.position},
            velocity:{x:Math.cos(angle)*speed,y:Math.sin(angle)*speed},
            remaining:aegisRange,damage,element});
        };
        emitAegis(0,direction);
        const count=additionalBurst(additionalCount(cfg.countA,cfg.countB),additionalChance(cfg.chanceA,cfg.chanceB),draw);
        const angle=spreadDegrees(cfg.spreadA,cfg.spreadB)*Math.PI/180;
        for(let id=1;id<=count;id++)emitAegis(id,direction+(id%2===1?angle:-angle));
        state.additionalShots+=count;state.shots++;
      }
      slotState.aegisNextShot+=1/shotsPerSecond(cfg.shotA,cfg.shotB);
    }
  });
  // Graph boss movement and actuator/turret processing. Approach from
  // range x2.8 at 100 U/s (speed correction applies), stationary at
  // range x1.2 with the long axis tangent, penalty charge from spawn+10.
  {
    const bossSpeed=100*speedMultiplier(cfg.tier,state.wave);
    for(const boss of bosses){
      if(boss.phase==='approach'){
        boss.distance=Math.max(shotRange*1.2,boss.distance-bossSpeed*DT);
        if(boss.distance<=shotRange*1.2)boss.phase='stationary';
      }else if(boss.phase==='stationary'){
        boss.distance=shotRange*1.2;
      }else{
        boss.distance=Math.max(0,boss.distance-bossSpeed*DT);
        // Core-only recovery while charging (formula held by Q11; reading
        // in PROVISIONAL_GRAPH_READINGS).
        const coreNodes=state.enemies.filter(e=>e.graphId===boss.id&&e.role==='core'&&e.hp.m>0);
        if(coreNodes.length>0){
          const pool=coreNodes[0]!;
          const recovered=minimum(pool.maxHp,add(pool.hp,
            multiply(pool.maxHp,magnitude(PROVISIONAL_GRAPH_READINGS.chargeRecoveryPercentPerSecond/100*DT))));
          for(const node of coreNodes)node.hp=recovered;
        }
      }
      boss.center={x:Math.cos(boss.angle)*boss.distance,y:Math.sin(boss.angle)*boss.distance};
      const definition=graphDefinition(boss.kind,boss.chainLength??undefined);
      if(isChainKind(boss.kind)&&boss.chainLength!==null){
        // Tangent scroll continues in every phase, including penalty
        // charge (N22: only the radial component is added). Group loop
        // (2026-12-27 owner design): the scroll runs toward -tangent;
        // a group whose local X (group center, helix displacement
        // excluded) reaches the loop threshold -diagonal/2 moves as a
        // whole by one period to +crossingLength/2. Threshold and
        // period follow the current view aspect/range, so a resize
        // updates them without regenerating nodes. Dead nodes keep
        // their group shift and never revive; HP, capacity and summon
        // timers are untouched, so nothing duplicates.
        boss.chainOffset-=PROVISIONAL_GRAPH_READINGS.chainScrollSpeed*DT;
        const layout=chainLayout(shotRange,state.viewAspect,boss.angle);
        for(let groupId=0;groupId<boss.chainLength;groupId++){
          let shift=boss.groupWrapShifts[groupId]??0;
          let moved=false;
          while(chainGroupLocalX(groupId,boss.chainLength)+boss.chainOffset+shift
              <=layout.loopThreshold){
            shift+=layout.loopPeriod;moved=true;
          }
          if(moved){
            boss.groupWrapShifts[groupId]=shift;
            boss.groupWrapCount++;
            events.push({type:'boss-group-wrap',graphId:boss.id,kind:boss.kind,groupId});
          }
        }
      }
      for(const node of definition.nodes){
        const enemy=state.enemies.find(e=>e.id===boss.nodeEnemyIds[node.id]);
        if(enemy&&enemy.hp.m>0){
          enemy.position=graphNodePosition(boss,node.id,time);
          const depth=graphNodeDepth(boss,node.id);
          if(depth!==undefined)enemy.depthZ=depth;
        }
      }
      // Turrets fire enemy projectiles in every phase (common preset, N19).
      for(const node of definition.nodes){
        if(node.role!=='turret')continue;
        const enemyId=boss.nodeEnemyIds[node.id]!;
        const turret=state.enemies.find(e=>e.id===enemyId&&e.hp.m>0);
        if(!turret||state.tick<(boss.turretNextTicks[enemyId]??Infinity))continue;
        boss.turretNextTicks[enemyId]=state.tick+Math.floor(PROVISIONAL_GRAPH_READINGS.turretIntervalSeconds*60+0.5);
        const values=categoryValues(cfg.tier,state.wave,'projectile');
        state.enemies.push({id:state.nextEnemyId++,kind:'enemy-projectile',glyph:'●',
          position:{...turret.position},
          hp:multiply(values.hp,magnitude(hpInterference)),
          maxHp:multiply(values.hp,magnitude(hpInterference)),damage:values.damage,
          speed:PROVISIONAL_GRAPH_READINGS.turretProjectileSpeed*speedMultiplier(cfg.tier,state.wave),
          baseShotMultiplier:1,spawnClass:4,rewardCategory:'projectile',
          capacity:zeroCapacity(),noCapacity:true} as MutableEnemy);
        events.push({type:'turret-fire',from:{...turret.position}});
        events.push({type:'spawn',position:{...turret.position},spawnClass:4});
      }
      // Polyethylene H actuators: projectile every 0.8s (U16), separate
      // from the shared 3s normal-enemy summon (N23).
      if(boss.kind==='polyethylene'){
        for(const node of definition.nodes){
          if(node.role!=='actuator')continue;
          const enemyId=boss.nodeEnemyIds[node.id]!;
          const actuator=state.enemies.find(e=>e.id===enemyId&&e.hp.m>0);
          if(!actuator||state.tick<(boss.actuatorNextTicks[enemyId]??Infinity))continue;
          boss.actuatorNextTicks[enemyId]=state.tick+48;
          const values=categoryValues(cfg.tier,state.wave,'projectile');
          state.enemies.push({id:state.nextEnemyId++,kind:'enemy-projectile',glyph:'◆',
            position:{...actuator.position},
            hp:multiply(values.hp,magnitude(PROVISIONAL_GRAPH_READINGS.polyethyleneProjectileHpRatio*hpInterference)),
            maxHp:multiply(values.hp,magnitude(PROVISIONAL_GRAPH_READINGS.polyethyleneProjectileHpRatio*hpInterference)),
            damage:multiply(values.damage,magnitude(PROVISIONAL_GRAPH_READINGS.polyethyleneProjectileDamageRatio)),
            speed:PROVISIONAL_GRAPH_READINGS.polyethyleneProjectileSpeed*speedMultiplier(cfg.tier,state.wave),
            baseShotMultiplier:1,spawnClass:4,rewardCategory:'projectile',
            capacity:zeroCapacity(),noCapacity:true} as MutableEnemy);
          events.push({type:'turret-fire',from:{...actuator.position}});
          events.push({type:'spawn',position:{...actuator.position},spawnClass:4});
        }
        if(boss.nextSummonTick!==null&&state.tick>=boss.nextSummonTick){
          boss.nextSummonTick=state.tick+180;
          // Class 2: discarded when the 150 limit leaves no slot (N23).
          if(canSpawn(2,countedActive())){
            const origin=state.enemies.find(e=>e.graphId===boss.id&&e.role==='actuator'&&e.hp.m>0)
              ??state.enemies.find(e=>e.graphId===boss.id&&e.hp.m>0);
            if(origin){
              // Existing normal draw: current preset weights (reading).
              const preset=SPAWN_PRESETS.find(pr=>pr.id===state.presetId);
              const weights=preset?.weights??{};
              const kinds=Object.keys(weights) as NormalEnemyKind[];
              let kind:NormalEnemyKind;
              if(kinds.length>0){
                const total=kinds.reduce((sum,k)=>sum+(weights[k]??0),0);
                let roll=draw()*total;kind=kinds[kinds.length-1]!;
                for(const k of kinds){roll-=weights[k]??0;if(roll<0){kind=k;break;}}
              }else{
                const all=PROVISIONAL_GRAPH_READINGS.rnaShapeKinds;
                kind=all[Math.min(all.length-1,Math.floor(draw()*all.length))]!;
              }
              const side=draw()<0.5?1:-1;
              const tangent={x:-Math.sin(boss.angle),y:Math.cos(boss.angle)};
              const position={x:origin.position.x+tangent.x*PROVISIONAL_GRAPH_READINGS.polyethyleneSummonOffset*side,
                y:origin.position.y+tangent.y*PROVISIONAL_GRAPH_READINGS.polyethyleneSummonOffset*side};
              const summoned=normalEnemy(state.nextEnemyId++,kind,cfg.tier,state.wave,position);
              state.enemies.push({...withInterference(summoned),spawnClass:2,capacity:zeroCapacity()} as MutableEnemy);
              events.push({type:'summon',graphId:boss.id,position:{...position},enemyKind:kind});
              events.push({type:'spawn',position:{...position},spawnClass:2});
            }
          }
        }
      }
      // Nucleic bases (RNA/DNA/Unknown): each surviving base summons its
      // 2 assigned shapes every 2.3s at tangent +/-40U (U17/N24/N27).
      // Class 2, discarded at the limit.
      if(boss.nucleic){
        const tangent={x:-Math.sin(boss.angle),y:Math.cos(boss.angle)};
        for(const node of definition.nodes){
          if(node.role!=='actuator')continue;
          const enemyId=boss.nodeEnemyIds[node.id]!;
          const base=state.enemies.find(e=>e.id===enemyId&&e.hp.m>0);
          if(!base||state.tick<(boss.actuatorNextTicks[enemyId]??Infinity))continue;
          boss.actuatorNextTicks[enemyId]=state.tick+138;
          const kinds=boss.nucleic.glyphKinds[base.baseKind??'A']??[];
          kinds.forEach((kind,index)=>{
            if(!canSpawn(2,countedActive()))return;
            const side=index===0?1:-1;
            const position={x:base.position.x+tangent.x*40*side,
              y:base.position.y+tangent.y*40*side};
            const summoned=normalEnemy(state.nextEnemyId++,kind as NormalEnemyKind,cfg.tier,state.wave,position);
            state.enemies.push({...withInterference(summoned),spawnClass:2,capacity:zeroCapacity()} as MutableEnemy);
            events.push({type:'summon',graphId:boss.id,position:{...position},enemyKind:kind});
            events.push({type:'spawn',position:{...position},spawnClass:2});
          });
        }
      }
      // Heme teleport: interval max(6,10-wave/500)s, count = alive
      // actuators, targets farther than 150 move 150 inward, shrink/grow
      // 0.3s each with the collider disabled. Distance is fixed at start.
      if(boss.kind==='heme'){
        boss.teleports=boss.teleports.filter(pending=>{
          const target=state.enemies.find(e=>e.id===pending.enemyId&&e.hp.m>0);
          if(!target)return false;
          if(state.tick===pending.startTick+18)target.position={...pending.to};
          if(state.tick>=pending.startTick+36){target.colliderDisabled=false;return false;}
          return true;
        });
        if(boss.hemeNextTeleportTick!==null&&state.tick>=boss.hemeNextTeleportTick){
          boss.hemeNextTeleportTick=state.tick+Math.floor(hemeTeleportIntervalSeconds(state.wave)*60+0.5);
          const actuators=state.enemies.filter(e=>e.graphId===boss.id&&e.role==='actuator'&&e.hp.m>0);
          const candidates=state.enemies.filter(e=>e.hp.m>0&&e.graphId===undefined&&!e.au20Nodes
            &&e.kind!=='enemy-projectile'&&!e.colliderDisabled&&distance(e.position)>150);
          for(let i=0;i<actuators.length&&candidates.length>0;i++){
            const target=candidates[Math.floor(draw()*candidates.length)]!;
            if(boss.teleports.some(pending=>pending.enemyId===target.id))continue;
            const n=distance(target.position);
            const to={x:target.position.x*(n-150)/n,y:target.position.y*(n-150)/n};
            target.colliderDisabled=true;
            boss.teleports.push({enemyId:target.id,startTick:state.tick,from:{...target.position},to});
            events.push({type:'teleport',from:{...target.position},to:{...to},
              actuators:actuators.map(a=>({...a.position}))});
          }
        }
      }
    }
  }
  const oldPositions=new Map(state.enemies.map(e=>[e.id,e.position]));
  state.enemies=state.enemies.map(e=>{
    const n=distance(e.position);
    // Negative speed (Au20) flees outward; others approach and stop at center.
    const travel=e.speed<0?e.speed*DT:Math.min(n,e.speed*DT);
    return {...e,position:n===0?e.position:{x:e.position.x*(1-travel/n),y:e.position.y*(1-travel/n)}};
  });
  // Au20 escape completes only when every node's hit circle is outside the
  // display area (N16). The display radius is shotRange * 3 since the
  // square-root display (2026-12-28), so Au20 no longer vanishes inside
  // the visible 3R circle. This is not shared with the chain wrap
  // boundary (2026-12-27), which still follows the canvas aspect.
  {
    const viewRadius=shotRange*3;
    const escaped=state.enemies.filter(e=>e.au20Nodes
      &&au20NodePositions(e.position,time).every(node=>Math.hypot(node.x,node.y)-ENEMY_RADIUS>viewRadius));
    for(const e of escaped)events.push({type:'enemy-escape',position:{...e.position}});
    if(escaped.length>0){
      const escapedIds=new Set(escaped.map(e=>e.id));
      state.enemies=state.enemies.filter(e=>!escapedIds.has(e.id));
    }
  }
  // Bullet hits become the first determined attacks of this tick (class 4: never counted).
  let attacks:Attack[]=[...state.pendingAttacks,...weaponAttacks];state.pendingAttacks=[];
  // Missiles: cubic Bezier, fixed 0.8s flight, end point tracks the target
  // (guaranteed hit). A target lost in flight leaves the last known position.
  {
    const remainingMissiles:MissileState[]=[];
    for(const missile of state.missiles){
      const target=state.enemies.find(e=>e.id===missile.targetId&&e.hp.m>0);
      const end=target?{...target.position}:missile.lastKnown;
      const elapsed=missile.elapsedTicks+1;
      const t=Math.min(1,elapsed/MISSILE_FLIGHT_TICKS);
      const u=1-t;
      const position={
        x:u*u*u*missile.start.x+3*u*u*t*missile.control1.x+3*u*t*t*missile.control2.x+t*t*t*end.x,
        y:u*u*u*missile.start.y+3*u*u*t*missile.control1.y+3*u*t*t*missile.control2.y+t*t*t*end.y,
      };
      if(elapsed>=MISSILE_FLIGHT_TICKS){
        events.push({type:'explosion',position:{...end},element:missile.element,radius:missile.blastRadius});
        state.enemies.filter(e=>e.hp.m>0&&enemyInAoe(e,end,missile.blastRadius))
          .forEach((e,i)=>attacks.push({sourceId:1_000_000_000+missile.slot*1000,effect:100+i,targetId:e.id,
            element:missile.element,kind:'aoe',amount:missile.damage,position:{...end},weaponSlot:missile.slot}));
      }else{
        remainingMissiles.push({...missile,position,lastKnown:end,elapsedTicks:elapsed});
      }
    }
    state.missiles=remainingMissiles;
  }
  for(const effect of state.pendingEffects.filter(e=>e.tick<=state.tick))attacks.push(...effect.attacks);
  state.pendingEffects=state.pendingEffects.filter(e=>e.tick>state.tick);
  const survivors:typeof state.bullets=[];
  for(const bullet of state.bullets){
    const bulletSpeedValue=Math.hypot(bullet.velocity.x,bullet.velocity.y);
    const travel=Math.min(bullet.remaining,bulletSpeedValue*DT),fraction=bulletSpeedValue===0?0:travel/(bulletSpeedValue*DT);
    const end={x:bullet.position.x+bullet.velocity.x*DT*fraction,y:bullet.position.y+bullet.velocity.y*DT*fraction};
    const collisions=state.enemies.filter(e=>e.hp.m>0&&!e.colliderDisabled).flatMap(e=>{
      const old=oldPositions.get(e.id)!;
      const enemyEnd={x:old.x+(e.position.x-old.x)*fraction,y:old.y+(e.position.y-old.y)*fraction};
      // Au20: each projected node is a radius-20 hit circle (shared HP).
      const circles=e.au20Nodes?au20NodePositions(e.position,time):[e.position];
      const bodyCircles=circles.map(circle=>{
        const offset={x:circle.x-e.position.x,y:circle.y-e.position.y};
        return {enemy:e,t:intersect(
          {x:bullet.position.x-(old.x+offset.x),y:bullet.position.y-(old.y+offset.y)},
          {x:end.x-(enemyEnd.x+offset.x),y:end.y-(enemyEnd.y+offset.y)},{x:0,y:0},ENEMY_RADIUS)};
      });
      // Tesseract barrier (2026-12-28): the barrier circle blocks player
      // bullets entering from outside, shielding enemies behind it. A
      // bullet that starts the tick inside the circle (fired from inside,
      // e.g. the tower is enveloped) is not stopped at the edge; the
      // body circle and passage out of the circle stay normal.
      if(e.barrierRadius!==undefined&&e.barrierRadius>ENEMY_RADIUS){
        const startRel={x:bullet.position.x-old.x,y:bullet.position.y-old.y};
        if(Math.hypot(startRel.x,startRel.y)>e.barrierRadius){
          bodyCircles.push({enemy:e,t:intersect(startRel,
            {x:end.x-enemyEnd.x,y:end.y-enemyEnd.y},{x:0,y:0},e.barrierRadius)});
        }
      }
      return bodyCircles;
    }).filter((x):x is {enemy:typeof state.enemies[number];t:number}=>x.t!==null).sort((a,b)=>a.t-b.t||a.enemy.id-b.enemy.id);
    const hit=collisions[0];
    if(hit){
      state.hits++;
      const at={x:bullet.position.x+(end.x-bullet.position.x)*hit.t,y:bullet.position.y+(end.y-bullet.position.y)*hit.t};
      attacks.push({sourceId:bullet.shotId,effect:bullet.branchId,targetId:hit.enemy.id,element:bullet.element,kind:'base',amount:bullet.damage,position:at,critical:bullet.critical});
    }else if(bullet.remaining>travel)survivors.push({...bullet,position:end,remaining:bullet.remaining-travel});
  }
  state.bullets=survivors;

  // Zanpa arcs (2026-12-29 owner revision): translate with the fixed
  // velocity (the spawn tick hits in place), then hit every enemy whose
  // body touches the arc band (center-line distance <= thickness/2 +
  // enemy radius, reading). A hit teleports the enemy just beyond the
  //判定 edge along the velocity direction. A per-enemy re-hit interval
  // of 0.5s (30 ticks, 2026-12-29 owner decision) applies across arcs
  // and activations: during the interval the enemy takes neither
  // damage nor teleport from zanpa; once it passes, a still-touching
  // or re-contacting arc hits and pushes again. The interval unit is
  // the shared-core group when present, else the individual enemy
  // (reading, matching the shared-core AoE dedup unit). Graph boss
  // nodes take
  // damage only (owner-approved); Au20 and enemy projectiles teleport
  // as whole enemies (reading). Attacks go through the common weapon
  // path, so element/capacity and the tesseract barrier mitigation +
  // per-hit shrink apply per hit.
  {
    const arcDistance=(arc:ZanpaArcState,ends:readonly [Point,Point],point:Point):number=>{
      const rel={x:point.x-arc.center.x,y:point.y-arc.center.y};
      const span=arc.endAngle-arc.startAngle;
      let diff=(Math.atan2(rel.y,rel.x)-arc.startAngle)%(Math.PI*2);
      if(diff<0)diff+=Math.PI*2;
      if(diff<=span){const radialGap=Math.hypot(rel.x,rel.y)-arc.radius;
        return radialGap<0?-radialGap:radialGap;}
      return Math.min(Math.hypot(point.x-ends[0].x,point.y-ends[0].y),
        Math.hypot(point.x-ends[1].x,point.y-ends[1].y));
    };
    const keptArcs:ZanpaArcState[]=[];
    for(const spawned of state.zanpaArcs){
      const arc=spawned.ageTicks===0?spawned:{...spawned,
        center:{x:spawned.center.x+spawned.velocity.x*DT,
          y:spawned.center.y+spawned.velocity.y*DT}};
      const ends:[Point,Point]=[arc.startAngle,arc.endAngle].map(angle=>({
        x:arc.center.x+Math.cos(angle)*arc.radius,
        y:arc.center.y+Math.sin(angle)*arc.radius})) as [Point,Point];
      const limit=arc.thickness/2+ENEMY_RADIUS;
      const speed=Math.hypot(arc.velocity.x,arc.velocity.y);
      const direction={x:arc.velocity.x/speed,y:arc.velocity.y/speed};
      for(const enemy of state.enemies){
        if(enemy.hp.m<=0||enemy.colliderDisabled)continue;
        const rehitKey=enemy.sharedGroupId??`enemy:${enemy.id}`;
        if((state.zanpaRehitReadyTicks[rehitKey]??-Infinity)>state.tick)continue;
        if(arcDistance(arc,ends,enemy.position)>limit)continue;
        state.zanpaRehitReadyTicks[rehitKey]=state.tick+ZANPA_REHIT_INTERVAL_TICKS;
        attacks.push({sourceId:1_000_000_000+arc.slot*1000,effect:arc.id,targetId:enemy.id,
          element:arc.element,kind:'aoe',amount:arc.damage,position:{...enemy.position},
          weaponSlot:arc.slot,groupHitKey:`zanpa:${arc.id}`});
        if(enemy.graphId!==undefined)continue;
        // First exit from the band along the velocity direction: scan
        // outward, then bisect the last inside/outside pair. The
        // destination sits zanpaKnockbackMargin beyond the判定 edge.
        const target=limit+PROVISIONAL_WEAPON_READINGS.zanpaKnockbackMargin;
        const at=(t:number):Point=>({x:enemy.position.x+direction.x*t,
          y:enemy.position.y+direction.y*t});
        let inside=0,outside=-1;
        for(let t=8;t<=8192;t+=8){
          if(arcDistance(arc,ends,at(t))>target){outside=t;break;}
          inside=t;
        }
        if(outside<0)outside=8192;
        for(let i=0;i<24;i++){
          const mid=(inside+outside)/2;
          if(arcDistance(arc,ends,at(mid))>target)outside=mid;else inside=mid;
        }
        enemy.position=at(outside);
      }
      if(arc.remainingTicks>1){
        keptArcs.push({...arc,remainingTicks:arc.remainingTicks-1,ageTicks:arc.ageTicks+1});
      }
    }
    state.zanpaArcs=keptArcs;
  }

  const multiplierFor=(kind:ReactionKind):number=>{
    const pair=cfg.reactionLevels?.[kind]??[0,0];return reactionMultiplier(pair[0],pair[1]);
  };
  const aoe=(source:Enemy,effect:number,origin:Point,radius:number,element:Element,amount:Magnitude):Attack[]=>
    state.enemies.filter(e=>enemyInAoe(e,origin,radius))
      .map(e=>({sourceId:source.id,effect,targetId:e.id,element,kind:'aoe' as const,amount,position:{...origin}}));
  // Conduction frames: a shared core group is one candidate (N03); the
  // landing node is the surviving core nearest the previous origin.
  const chainFrames=(source:Enemy,origin:Point):{id:number;position:Point}[]=>{
    const frames:{id:number;position:Point}[]=[];
    let previousKey:string|null=null;
    let previousPosition=origin;
    const keyOf=(e:Enemy)=>e.sharedGroupId??`enemy:${e.id}`;
    for(let frame=0;frame<5;frame++){
      const byKey=new Map<string,Enemy[]>();
      for(const e of state.enemies){
        if(e.hp.m===0||e.colliderDisabled)continue;
        const key=keyOf(e);
        if(key===previousKey||(frame===0&&key===keyOf(source)))continue;
        byKey.set(key,[...(byKey.get(key)??[]),e]);
      }
      const groups=[...byKey.values()];
      if(groups.length===0)break;
      const group=groups[Math.floor(draw()*groups.length)]!;
      const picked=[...group].sort((a,b)=>
        Math.hypot(a.position.x-previousPosition.x,a.position.y-previousPosition.y)
        -Math.hypot(b.position.x-previousPosition.x,b.position.y-previousPosition.y)||a.id-b.id)[0]!;
      frames.push({id:picked.id,position:{...picked.position}});
      previousKey=keyOf(picked);previousPosition=picked.position;
    }
    return frames;
  };

  // Reaction generations. Each generation: all attacks are determined first, then HP is
  // reduced in sourceId -> effect -> targetId order, accumulating only actual HP loss.
  // The first attack that fills a capacity fixes that reaction's origin. New fills and
  // death effects form the next generation.
  for(let generation=0;attacks.length>0;generation++){
    if(generation>=100){state.pendingAttacks=attacks;break;}
    const ordered=[...attacks].sort((a,b)=>a.sourceId-b.sourceId||a.effect-b.effect||a.targetId-b.targetId);
    attacks=[];
    interface Trigger{enemy:Enemy;capacity:Capacity;origin:Point;limit:Magnitude}
    const triggers=new Map<string,Trigger>();
    const coefficient=reactionCoefficient(cfg.reactionCoefficientLevel??0);
    const syncSharedGroup=(enemy:MutableEnemy):void=>{
      if(!enemy.sharedGroupId)return;
      for(const other of state.enemies){
        if(other.sharedGroupId===enemy.sharedGroupId&&other.id!==enemy.id){
          other.hp=enemy.hp;other.capacity={...enemy.capacity};
        }
      }
    };
    // One AoE application per shared core group (U02); weapon AoE likewise.
    const aoeApplied=new Set<string>();
    for(const attack of ordered){
      let enemy=state.enemies.find(e=>e.id===attack.targetId);
      if(!enemy||enemy.hp.m===0||enemy.colliderDisabled)continue;
      // Fullerene wall (防壁, reading in PROVISIONAL_GRAPH_READINGS): a
      // direct attack aimed at a back node (z<0) is taken by the nearest
      // surviving front node of the same graph. Area effects from
      // reactions/explosions (kind aoe without a weapon slot) still apply
      // to back nodes inside their radius.
      if(PROVISIONAL_GRAPH_READINGS.fullereneWallRedirectsDirectHits
        &&enemy.graphId!==undefined&&enemy.depthZ!==undefined&&enemy.depthZ<0
        &&(attack.kind==='base'||attack.kind==='single'||attack.weaponSlot!==undefined)){
        const front=state.enemies.filter(e=>e.graphId===enemy!.graphId&&e.hp.m>0
          &&!e.colliderDisabled&&(e.depthZ??0)>=0
          &&(e.monomer??null)===(enemy!.monomer??null)
          &&e.sharedGroupId!==enemy!.sharedGroupId)
          .sort((a,b)=>Math.hypot(a.position.x-enemy!.position.x,a.position.y-enemy!.position.y)
            -Math.hypot(b.position.x-enemy!.position.x,b.position.y-enemy!.position.y)||a.id-b.id)[0];
        if(front)enemy=front;
      }
      if(enemy.sharedGroupId&&(attack.kind==='aoe'||attack.weaponSlot!==undefined)){
        const key=`${attack.groupHitKey??attack.sourceId}:${attack.element??'none'}:${enemy.sharedGroupId}`;
        if(aoeApplied.has(key))continue;
        aoeApplied.add(key);
      }
      // Tesseract barrier (2026-12-28, replacing full absorption): while
      // the barrier radius exceeds the body radius, damage to the
      // tesseract is mitigated to x0.1 and the barrier shrinks per hit
      // at the existing rate. The hit that shrinks it to <=20U is still
      // mitigated; the next hit is full damage. Actual HP loss feeds
      // capacity accumulation and the direct-hit popup as usual.
      // Non-projectile attacks (missile / zanpa / branch / vortex /
      // reactions / chain / AoE / quench) are not blocked by the circle;
      // only this mitigation and shrink apply (reading, to confirm).
      const barrierActive=enemy.barrierRadius!==undefined
        &&enemy.barrierRadius>ENEMY_RADIUS;
      if(barrierActive){
        enemy.barrierRadius=enemy.barrierRadius!
          *(1-barrierResistancePercent(cfg.tier)/100);
      }
      let factor=barrierActive?0.1:1;
      if(attack.kind==='base')factor*=enemy.baseShotMultiplier;
      if(attack.kind==='aoe'&&enemy.kind==='square')factor*=0.5;
      if(attack.kind==='aoe'&&enemy.kind==='triangle')factor*=3;
      if(attack.element&&enemy.vulnerableTo===attack.element)factor*=3;
      if(attack.element&&enemy.kind==='adapter'&&enemy.adaptedTo===attack.element)factor*=0.2;
      const raw=attack.currentHpFraction!==undefined
        ? multiply(enemy.hp,magnitude(
            attack.currentHpFraction*(barrierActive?0.1:1)))
        : multiply(attack.amount,magnitude(factor));
      const before=enemy.hp;
      enemy.hp=subtract(enemy.hp,raw);
      const lost=subtract(before,enemy.hp);
      if(lost.m>0){
        events.push({type:'enemy-hit',enemyId:enemy.id,position:{...enemy.position}});
        if(attack.element&&(attack.kind==='base'||attack.weaponSlot!==undefined))events.push({type:'direct-hit',position:{...attack.position},amount:raw,critical:attack.critical??false,element:attack.element});
      }
      if(attack.element&&enemy.kind==='adapter')enemy.adaptedTo=attack.element;
      syncSharedGroup(enemy);
      const triggerKey=enemy.sharedGroupId??`enemy:${enemy.id}`;
      if(!attack.element||lost.m===0||enemy.noCapacity||triggers.has(triggerKey))continue;
      const capacity=enemy.capacity??zeroCapacity();
      const limit=enemy.capacityLimit??enemy.maxHp??before;
      const room=subtract(limit,capacityTotal(capacity));
      if(room.m===0)continue;
      const gain=minimum(room,multiply(lost,magnitude(coefficient)));
      const next:Capacity={...capacity,[attack.element]:add(capacity[attack.element],gain)};
      enemy.capacity=next;
      syncSharedGroup(enemy);
      if(compare(capacityTotal(next),limit)>=0){
        triggers.set(triggerKey,{enemy,capacity:next,origin:{...attack.position},limit});
      }
    }
    // Deaths: kill once, queue death effects for the next generation.
    const dead=state.enemies.filter(e=>e.hp.m===0);
    if(dead.length>0){
      const deadIds=new Set(dead.map(e=>e.id));
      const aliveAfter=state.enemies.filter(e=>!deadIds.has(e.id));
      // Shared core group: death notification and reward once (representative
      // carries the core category; other core nodes die silently).
      const countedDead=dead.filter(e=>!(e.sharedGroupId&&e.rewardCategory==='none'));
      state.kills+=countedDead.length;
      const canisterExplosion=(enemy:MutableEnemy):void=>{
        if(!enemy.canisterElement)return;
        events.push({type:'explosion',position:{...enemy.position},element:enemy.canisterElement,radius:100});
        // Canister chain reaction (2026-12-27 owner design): power is
        // the reference HP R x1 at the current wave (fixed element,
        // radius 100, multiplier 1, no m), replacing own max HP x1.
        // Reading (awaiting confirmation): the explosion counts as a
        // damage source only toward canister and turret parts, so
        // cores, actuators and non-graph enemies take no damage from
        // it; canister induction still chains through generations.
        const amount=reactionDamageReference(cfg.tier,state.wave);
        attacks.push(...state.enemies
          .filter(e=>e.hp.m>0&&!deadIds.has(e.id)
            &&(e.role==='canister'||e.role==='turret')
            &&enemyInAoe(e,enemy.position,100))
          .map(e=>({sourceId:enemy.id,effect:0,targetId:e.id,element:enemy.canisterElement!,
            kind:'aoe' as const,amount,position:{...enemy.position}})));
      };
      for(const enemy of dead){
        if(!(enemy.sharedGroupId&&enemy.rewardCategory==='none')){
          events.push({type:'enemy-death',position:{...enemy.position},glyph:enemy.glyph});
        }
        // Canister death explosion: reference HP R x1, radius 100, fixed
        // element, multiplier 1 (no m), canister/turret parts only
        // (2026-12-27). Coexists with the capacity reaction; canister
        // induction chains through the generation loop.
        if(enemy.role==='canister')canisterExplosion(enemy);
        // Category reward: multiplier grows by base increment x 10^tier, then
        // this kill pays reward base x the post-increment multiplier (U09).
        const category=enemy.rewardCategory??'shape';
        if(category!=='none'){
          const [, , baseIncrement, rewardBase]=categories[category];
          state.rewardMultiplier=add(state.rewardMultiplier,multiply(magnitude(baseIncrement),power10(cfg.tier)));
          state.currency=add(state.currency,multiply(magnitude(rewardBase),state.rewardMultiplier));
        }
        if(enemy.kind==='caloric'||enemy.kind==='water'){
          events.push({type:'explosion',position:{...enemy.position},element:enemy.kind==='caloric'?'fire':'water',radius:120});
          const element:Element=enemy.kind==='caloric'?'fire':'water';
          // Death reactions aligned to the reference HP basis
          // (2026-12-27): R/5 x single-element multiplier, like the
          // single-element capacity reaction, replacing base damage.
          const amount=multiply(reactionDamageReference(cfg.tier,state.wave),
            magnitude(multiplierFor(element)/5));
          attacks.push(...aliveAfter
            .filter(e=>enemyInAoe(e,enemy.position,120))
            .map(e=>({sourceId:enemy.id,effect:0,targetId:e.id,element,kind:'aoe' as const,amount,position:{...enemy.position}})));
        }else if(enemy.kind==='lightning'){
          const amount=multiply(reactionDamageReference(cfg.tier,state.wave),
            magnitude(multiplierFor('lightning')/5));
          const frames=chainFrames(enemy,enemy.position).filter(e=>!deadIds.has(e.id));
          const chainAttacks=frames.map((e,i)=>({sourceId:enemy.id,effect:i,targetId:e.id,element:'lightning' as Element,kind:'single' as const,amount,position:{...e.position}}));
          if(frames.length>0)events.push({type:'conduction',from:{...enemy.position},targets:frames.map(e=>({...e.position}))});
          // A chain triggered by another lightning death is delayed 0.2s (12 ticks).
          if(generation>0)state.pendingEffects.push({tick:state.tick+12,attacks:chainAttacks});
          else attacks.push(...chainAttacks);
        }else if(enemy.kind==='fire'&&(enemy.generation??1)<2){
          const parentMax=enemy.maxHp??enemy.hp;
          const n=distance(enemy.position);
          const tangent=n===0?{x:1,y:0}:{x:-enemy.position.y/n,y:enemy.position.x/n};
          for(const side of [1,-1]){
            if(!canSpawn(2,countedActive()))break;
            const childMax=multiply(parentMax,magnitude(0.4));
            const childCapacityLimit=multiply(childMax,magnitude(capacityInterference));
            const initial=multiply(childCapacityLimit,magnitude(0.25+0.5*draw()));
            state.enemies.push({id:state.nextEnemyId++,kind:'fire',generation:2,glyph:enemy.glyph,
              position:{x:enemy.position.x+tangent.x*40*side,y:enemy.position.y+tangent.y*40*side},
              hp:childMax,maxHp:childMax,damage:enemy.damage,speed:300,baseShotMultiplier:1,
              spawnClass:2,vulnerableTo:'fire',rewardCategory:'elemental',
              capacity:{water:ZERO,fire:initial,lightning:ZERO},capacityLimit:childCapacityLimit});
            events.push({type:'spawn',position:{x:enemy.position.x+tangent.x*40*side,y:enemy.position.y+tangent.y*40*side},spawnClass:2});
          }
        }
      }
      state.enemies=state.enemies.filter(e=>e.hp.m>0);
      // Core death collapses the graph (one dimer monomer at a time;
      // the other side keeps fighting, U18). Remaining nodes of the
      // collapsed part are removed without individual rewards; remaining
      // canisters explode once.
      const collapsedParts=bosses.flatMap(boss=>{
        const monomers=new Set(dead.filter(e=>e.graphId===boss.id&&e.role==='core')
          .map(e=>e.monomer??null));
        return [...monomers].map(monomer=>({boss,monomer}));
      });
      for(const {boss,monomer} of collapsedParts){
        const inPart=(e:Enemy)=>e.graphId===boss.id&&(monomer===null||e.monomer===monomer);
        if(PROVISIONAL_GRAPH_READINGS.collapseCanistersExplode){
          for(const enemy of state.enemies.filter(e=>inPart(e)&&e.role==='canister')){
            canisterExplosion(enemy);
          }
        }
        state.enemies=state.enemies.filter(e=>!inPart(e));
        events.push({type:'boss-collapse',graphId:boss.id,kind:boss.kind,position:{...boss.center}});
      }
      if(collapsedParts.length>0){
        for(let i=bosses.length-1;i>=0;i--){
          if(!state.enemies.some(e=>e.graphId===bosses[i]!.id))bosses.splice(i,1);
        }
      }
      // Methyl immediate transition on azo / attached-H death (N32: both
      // sides at once resolves to basic).
      for(const boss of bosses){
        if(boss.kind!=='methyl-orange'||!boss.methyl)continue;
        const definition=graphDefinition(boss.kind);
        const aliveNode=(nodeId:number)=>state.enemies.some(
          e=>e.id===boss.nodeEnemyIds[nodeId]&&e.hp.m>0);
        const azoSulfonicAlive=aliveNode(0),azoDimethylAlive=aliveNode(1);
        const attachedAlive=(id:number|null)=>id!==null&&state.enemies.some(e=>e.id===id&&e.hp.m>0);
        const sulfonicLost=!azoSulfonicAlive||(boss.methyl.attachedSulfonic!==null&&!attachedAlive(boss.methyl.attachedSulfonic));
        const dimethylLost=!azoDimethylAlive||(boss.methyl.attachedDimethyl!==null&&!attachedAlive(boss.methyl.attachedDimethyl));
        if(boss.methyl.state!=='basic'&&sulfonicLost){
          applyMethylState(boss,'basic',null,null);
        }else if(boss.methyl.state==='third'&&dimethylLost){
          applyMethylState(boss,'changed',boss.methyl.attachedSulfonic,null);
        }
        void definition;
      }
    }
    // Capacity reactions fire as the next generation; capacity is fully consumed.
    for(const trigger of triggers.values()){
      const {enemy,capacity:x,origin}=trigger;
      const ranked=[...ELEMENTS].sort((a,b)=>{
        const byValue=compare(x[b],x[a]);if(byValue!==0)return byValue;
        return draw()<0.5?-1:1; // tied ranks are random
      });
      const primary=ranked[0]!,secondary=ranked[1]!;
      const kind:ReactionKind=x[secondary].m===0?primary:`${primary}>${secondary}` as ReactionKind;
      const m=multiplierFor(kind);
      // Reaction damage reference (2026-12-26 owner decision): R is the
      // current wave's enemy base HP (no category multiplier), so a boss
      // source and a normal-enemy source hit equally hard. Each x in the
      // power formulas converts by accumulation ratio, R*(x/H), with H
      // the source capacity limit (own HP basis, unchanged). Quench
      // (current HP 80%) stayed outside; canister explosion (R x1) and
      // death reactions (R/5 x m) were aligned to R on 2026-12-27.
      const H=trigger.limit;
      const reference=reactionDamageReference(cfg.tier,state.wave);
      const scaled=(value:Magnitude):Magnitude=>value.m===0||H.m===0?ZERO
        :multiply(reference,magnitude((value.m/H.m)*10**(value.e-H.e)));
      const live=state.enemies.find(e=>e.id===enemy.id);
      if(live){live.capacity=zeroCapacity();
        if(live.sharedGroupId)for(const other of state.enemies){
          if(other.sharedGroupId===live.sharedGroupId)other.capacity=zeroCapacity();
        }}
      state.reactions++;
      events.push({type:'reaction',kind,origin:{...origin},
        targets:kind==='fire>water'||kind==='lightning>water'?[{...enemy.position}]
          :state.enemies.filter(e=>enemyDistance(e,origin,time)<=100).map(e=>({...e.position}))});
      const fifth=(value:Magnitude,divisor:number)=>multiply(value,magnitude(m/divisor));
      if(kind==='water'||kind==='fire'||kind==='lightning'){
        attacks.push(...aoe(enemy,0,origin,100,kind,fifth(reference,5)));
      }else if(kind==='water>fire'){
        attacks.push(...aoe(enemy,0,origin,100,'water',fifth(scaled(x.water),10)));
      }else if(kind==='fire>water'){
        if(live)attacks.push({sourceId:enemy.id,effect:0,targetId:enemy.id,element:null,kind:'single',amount:ZERO,currentHpFraction:0.8,position:{...origin}});
      }else if(kind==='fire>lightning'){
        attacks.push(...aoe(enemy,0,origin,100,'fire',fifth(scaled(x.fire),10)));
        attacks.push(...aoe(enemy,1,origin,100,'lightning',fifth(scaled(x.fire),10)));
      }else if(kind==='lightning>fire'){
        attacks.push(...aoe(enemy,0,origin,100,'fire',fifth(scaled(x.lightning),10)));
        attacks.push(...aoe(enemy,1,origin,100,'lightning',fifth(scaled(x.lightning),10)));
      }else if(kind==='lightning>water'){
        const frames=chainFrames(enemy,origin);
        if(frames.length>0)events.push({type:'conduction',from:{...origin},targets:frames.map(e=>({...e.position}))});
        frames.forEach((e,i)=>attacks.push({sourceId:enemy.id,effect:i,targetId:e.id,element:'lightning',kind:'single',amount:fifth(scaled(x.lightning),5),position:{...e.position}}));
      }else if(kind==='water>lightning'){
        ELEMENTS.forEach((element,i)=>attacks.push(...aoe(enemy,i,origin,100,element,fifth(scaled(x.water),15))));
      }
    }
  }

  // Wave spawns (class 1) run after actuator spawns (class 2): simultaneous
  // requests resolve larger class first, so splits already took their slots.
  if(cfg.mode==='normal'){
    // Wave-start processing shared by the natural 18s transition and the
    // debug W+10 skip (2026-12-28): spawn plan for the landing wave,
    // one methyl transition judgment, penalty charge at spawn wave +10,
    // elite every 5 waves, big boss every 50.
    const startWave=(newWave:number):void=>{
        state.wave=newWave;state.waveTick=0;
      const plan=planWave(cfg.tier,state.wave,countedActive(),draw);
      state.presetId=plan.presetId;state.pendingSpawns=[...plan.spawns];state.waveSpawnCount=plan.spawns.length;
      // Wave-start boss processing: methyl transition judgment (one per
      // wave, no chaining), penalty charge at spawn wave +10, elite every
      // 5 waves, big boss every 50 (simultaneous elite at multiples of 50;
      // below T7 DNA/Unknown alternate, K16).
      for(const boss of bosses){
        if(boss.kind==='methyl-orange'&&boss.methyl){
          const methyl=boss.methyl;
          const aliveH=state.enemies.filter(e=>e.graphId===boss.id&&e.independentNode&&e.hp.m>0)
            .sort((a,b)=>(a.nodeId??0)-(b.nodeId??0));
          const azoAlive=(nodeId:number)=>state.enemies.some(
            e=>e.id===boss.nodeEnemyIds[nodeId]&&e.hp.m>0);
          if(methyl.state==='basic'){
            if(draw()<0.5&&azoAlive(0)&&aliveH.length>=1){
              applyMethylState(boss,'changed',aliveH[0]!.id,null);
            }
          }else if(methyl.state==='changed'){
            if(draw()<0.5){
              const thirdWeight=cfg.tier>=7?Math.min(60,state.wave/50*3):0;
              const toThird=thirdWeight>0&&draw()*100<thirdWeight;
              if(toThird&&azoAlive(1)&&aliveH.length>=2){
                const free=aliveH.find(e=>e.id!==methyl.attachedSulfonic);
                if(free)applyMethylState(boss,'third',methyl.attachedSulfonic,free.id);
              }else{
                applyMethylState(boss,'basic',null,null);
              }
            }
          }else if(draw()<0.5){
            applyMethylState(boss,'changed',methyl.attachedSulfonic,null);
          }
        }
        if(boss.phase!=='charge'&&state.wave>=boss.spawnWave+10){
          boss.phase='charge';
          events.push({type:'boss-charge',graphId:boss.id,kind:boss.kind,position:{...boss.center}});
        }
      }
      if(state.wave%5===0){
        const elite=drawElite(cfg.tier,draw);
        if(elite.implemented){
          spawnGraph(elite.kind as GraphKind,draw()*Math.PI*2,shotRange*2.8);
          state.bossSchedule=[...state.bossSchedule,
            {wave:state.wave,kind:'elite',name:elite.kind,implemented:true,spawned:true}];
        }else{
          // Drawn honestly; only platinum (T7, phase12) does not spawn.
          events.push({type:'elite-unimplemented',wave:state.wave,kind:elite.kind});
          state.bossSchedule=[...state.bossSchedule,
            {wave:state.wave,kind:'elite',name:elite.kind,implemented:false,spawned:false}];
        }
      }
      if(state.wave%50===0){
        // Protected spawn (class 3): spawns even beyond the 150 limit,
        // counted as one shared-core group.
        const kind=bigBossKind(state.wave);
        const boss=spawnGraph(kind,draw()*Math.PI*2,shotRange*2.8);
        state.bossSchedule=[...state.bossSchedule,
          {wave:state.wave,kind:'bigboss',name:boss.name,implemented:true,spawned:true}];
      }
    };
    if(debugWaveSkips>0){
      // Debug W+10: the current wave plan is discarded and no rewards,
      // kills or boss spawns occur for the skipped waves; existing
      // enemies and bosses stay. Each press lands 10 waves later and
      // runs the wave-start processing once for that landing wave.
      for(let skip=0;skip<debugWaveSkips;skip++)startWave(state.wave+10);
    }else{
      const due=state.pendingSpawns.filter(s=>s.tickOffset===state.waveTick);
      state.pendingSpawns=state.pendingSpawns.filter(s=>s.tickOffset!==state.waveTick);
      for(const spawn of due){
        if(!canSpawn(1,countedActive()))continue;
        // U10: after the spawn is determined, roll Au20 replacement at the S01
        // integrated rate. Provisional reading: replacement is rolled first and
        // a replaced spawn gets no attribute-enchant roll.
        if(draw()<enchantChance(cfg.enchantA??0,cfg.enchantB??0)){
          const inner=shotRange*0.9;
          const gold=goldEnemy(state.nextEnemyId++,cfg.tier,state.wave,
            {x:Math.cos(spawn.angle)*inner,y:Math.sin(spawn.angle)*inner});
          state.enemies.push({...withInterference(gold),capacity:zeroCapacity()} as MutableEnemy);
          events.push({type:'spawn',position:{...gold.position},spawnClass:1});
          continue;
        }
        const radius=shotRange*1.8;
        const enemy={...withInterference(normalEnemy(state.nextEnemyId++,spawn.kind,cfg.tier,state.wave,
          {x:Math.cos(spawn.angle)*radius,y:Math.sin(spawn.angle)*radius}))};
        if(draw()<enchantChance(cfg.enchantA??0,cfg.enchantB??0)){
          const element=ELEMENTS[Math.floor(draw()*3)]!;
          // Initial accumulation is 25-75% of the capacity limit H (S01).
          const initial=multiply(enemy.capacityLimit!,magnitude(0.25+0.5*draw()));
          enemy.capacity={...zeroCapacity(),[element]:initial};
        }
        state.enemies.push(enemy as MutableEnemy);
        events.push({type:'spawn',position:{...enemy.position},spawnClass:1});
      }
      state.waveTick++;
        if(state.waveTick>=WAVE_TICKS)startWave(state.wave+1);
    }
  }

  // Adopted order: hit/death -> contact -> recovery. Dead enemies cannot contact.
  const contacting=state.enemies.filter(e=>!e.au20Nodes&&e.graphId===undefined&&!e.colliderDisabled&&distance(e.position)<=COMBAT_RULES.towerRadius+ENEMY_RADIUS).sort((a,b)=>a.id-b.id);
  for(const e of contacting){state.hp=subtract(state.hp,e.damage);state.contacts++;events.push({type:'tower-hit',amount:e.damage});state.enemies=state.enemies.filter(x=>x.id!==e.id);}
  // Penalty charge self-destruct: contact damage once per graph, no AoE.
  for(const boss of [...bosses]){
    if(boss.phase!=='charge')continue;
    const touching=state.enemies.some(e=>e.graphId===boss.id&&e.hp.m>0
      &&distance(e.position)<=COMBAT_RULES.towerRadius+ENEMY_RADIUS);
    if(!touching)continue;
    state.hp=subtract(state.hp,boss.damage);state.contacts++;
    events.push({type:'tower-hit',amount:boss.damage});
    events.push({type:'boss-self-destruct',graphId:boss.id,kind:boss.kind,position:{...boss.center}});
    state.enemies=state.enemies.filter(e=>e.graphId!==boss.id);
    bosses.splice(bosses.indexOf(boss),1);
  }
  if(state.priority!==null&&!state.enemies.some(e=>e.id===state.priority))state.priority=null;
  // Run end: failure and withdrawal share one settlement path, executed once.
  // Kills determined in this tick (same reaction generation) are counted;
  // next-generation reservations are discarded. Boss kills never end the run.
  // Superweapon drop conditions (2026-12-27 owner decision): draw only when
  // the reached wave (state.wave at settlement) is >= 10 and the reward
  // multiplier at settlement is >= 1. When unmet, skip the draw entirely
  // (no random consumption) and settle the currency as usual.
  const settle=(reason:'failed'|'withdrawn'):BattleState=>{
    if(!state.settlement){
      const weapon=weaponDropEligible(state.wave,state.rewardMultiplier)
        ?drawWeaponInstance(cfg.tier,state.wave,draw,state.tick):null;
      state.settlement={transactionId:`run-${cfg.seed}-${cfg.tier}-${state.tick}`,reason,
        reachedWave:state.wave,rewardMultiplier:state.rewardMultiplier,currency:state.currency,weapon};
      events.push({type:'settlement',reason});
    }
    return freeze({...state,events,tick:state.tick+1,status:reason,pendingAttacks:[],pendingEffects:[],aimingSlot:null,orbitBits:orbitBitsAt(state.weaponSlots,shotRange,time+DT)});
  };
  if(compare(state.hp,magnitude(0))<=0)return settle('failed');
  state.hp=minimum(health(cfg.healthLevel),add(state.hp,multiply(recovery(cfg.recoveryLevel),magnitude(DT/COMBAT_RULES.recoveryPeriodSeconds))));
  if(pendingEnd)return settle(pendingEnd);
  return freeze({...state,events,tick:state.tick+1,orbitBits:orbitBitsAt(state.weaponSlots,shotRange,time+DT)});
}
