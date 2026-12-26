import {describe,it,expect} from 'vitest';
import {advanceBattle,createBattle,type BattleConfig,type Enemy} from '../src/sim/battle';
import {COMBAT_RULES,ZERO_LEVELS,basicEnemy,enemyDefinitions,upgradeDefinitions} from '../src/sim/catalog';
import {validateDefinitions} from '../src/sim/definitions';
import {additionalBurst,additionalChance,additionalCount,armyMultiplier,enchantChance,interferenceMultiplier,reactionCoefficient,reactionMultiplier,shotsPerSecond,spawnLimit,speedMultiplier,spreadDegrees,timeMultiplier,upgradeCost} from '../src/sim/formulas';
import {NumericCapacityError,add,compare,decimal,decodeMagnitude,encodeMagnitude,formatMagnitude,magnitude,multiply,purchase,subtract} from '../src/sim/numeric';
import {createFixtures} from '../src/sim/fixtures';
import {replayBattle} from '../src/sim/replay';
const config:BattleConfig={...ZERO_LEVELS,mode:'test',seed:123,tier:1,element:'water'};
const enemy=(id:number,x=400,y=0):Enemy=>({id,position:{x,y},hp:magnitude(1,100),damage:magnitude(2),speed:0,glyph:'□',baseShotMultiplier:10});
const spawn=(e:Enemy)=>({type:'spawn-test' as const,enemy:e});
const stepMany=(state:ReturnType<typeof createBattle>,count:number)=>{for(let i=0;i<count;i++)state=advanceBattle(state,[]);return state;};

describe('adopted A01 shooting',()=>{
 it.each([[0,0,.01],[50,0,.02],[100,0,.02866065983073615],[500,500,1]])('chance levels %i/%i -> %s',(a,b,p)=>expect(additionalChance(a,b)).toBeCloseTo(p,14));
 it('rejects missing/out-of-range levels rather than guessing defaults',()=>{
  expect(()=>createBattle({...config,countA:undefined} as unknown as BattleConfig)).toThrow();
  expect(()=>additionalChance(501,0)).toThrow();expect(()=>additionalCount(401,0)).toThrow();expect(()=>spreadDegrees(0,501)).toThrow();
 });
 it('keeps count probability separate from event probability',()=>{
  let draws=0;expect(additionalBurst(2.4,.2,()=>{draws++;return .3;})).toBe(0);expect(draws).toBe(1);
  const run=(fraction:number)=>{const values=[.1,fraction];return additionalBurst(2.4,.2,()=>values.shift()!);};
  expect(run(.39)).toBe(3);expect(run(.4)).toBe(2);
  expect(additionalBurst(0,1,()=>{throw new Error('No extra randomness needed');})).toBe(0);
 });
 it('uses the adopted spread amendment, degrees, at representative boundaries',()=>{
  expect(spreadDegrees(0,0)).toBe(89);expect(spreadDegrees(500,0)).toBe(79);
  expect(spreadDegrees(500,500)).toBeCloseTo(90-11**1.675,10);
 });
 it('emits 1 base + 8 children once, odd/even directions overlap and all are point shots',()=>{
  const s=advanceBattle(createBattle({...config,countA:400,countB:500,chanceA:500,chanceB:500,criticalLevel:5000}),[spawn(enemy(1))]);
  expect(s.shots).toBe(1);expect(s.additionalShots).toBe(8);expect(s.projectiles).toBe(9);expect(s.bullets).toHaveLength(9);
  const base=s.bullets[0]!,first=s.bullets[1]!,second=s.bullets[2]!;
  expect(base.branchId).toBe(0);expect(first.branchId).toBe(1);expect(second.branchId).toBe(2);
  expect(first.velocity.y).toBeGreaterThan(0);expect(second.velocity.y).toBeLessThan(0);
  expect(first.velocity).toEqual(s.bullets[3]!.velocity);expect(second.velocity).toEqual(s.bullets[4]!.velocity);
  expect(s.bullets.every(b=>b.critical&&b.element==='water'&&b.shotId===0)).toBe(true);
  expect(s.bullets.every(b=>compare(b.damage,magnitude(1.2))===0)).toBe(true);
  const next=stepMany(s,5);expect(next.additionalShots).toBe(8);expect(next.shots).toBe(1);
  expect(COMBAT_RULES.bulletRadius).toBe(0);
 });
 it('applies the next attribute to base and children without resetting cadence',()=>{
  const initial=advanceBattle(createBattle({...config,countA:100,chanceA:500,chanceB:500}),[spawn(enemy(1))]);
  const changed=advanceBattle(initial,[{type:'element',element:'fire'}]);expect(changed.nextShot).toBe(initial.nextShot);
  expect(changed.bullets.every(b=>b.element==='water')).toBe(true);
  const later=stepMany(changed,22);expect(later.bullets.filter(b=>b.shotId===1).every(b=>b.element==='fire')).toBe(true);
 });
 it('records deterministic critical and additional draws in replay v10',()=>{
  const cfg={...config,countA:240,chanceA:100,chanceB:500,criticalLevel:2500};
  const frames=[{tick:0,commands:[spawn(enemy(1))]},{tick:30,commands:[{type:'element' as const,element:'lightning' as const}]}];
  let actual=createBattle(cfg);
  for(let tick=0;tick<240;tick++)actual=advanceBattle(actual,frames.find(f=>f.tick===tick)?.commands??[]);
  const record=JSON.parse(JSON.stringify({version:10,config:cfg,frames,finalTick:240}));
  expect(replayBattle(record)).toEqual(actual);expect(()=>replayBattle({...record,version:1})).toThrow('Unsupported replay');
 });
});

describe('adopted ordering and state boundaries',()=>{
 it('fires its first shot in the acquisition tick, even after targetless time',()=>{
  const idle=stepMany(createBattle(config),120);const ready=advanceBattle(idle,[spawn(enemy(1))]);
  expect(ready.tick).toBe(121);expect(ready.shots).toBe(1);
 });
 it('does not reset a pending interval when switching selected targets',()=>{
  let s=advanceBattle(createBattle(config),[spawn(enemy(1)),spawn(enemy(2,-400))]);const next=s.nextShot;
  s=advanceBattle(s,[{type:'select',point:{x:-400,y:0}}]);expect(s.priority).toBe(2);expect(s.nextShot).toBe(next);expect(s.shots).toBe(1);
 });
 it('kills before contact, so the killed enemy deals no contact damage',()=>{
  const s=advanceBattle(createBattle({...config,speedLevel:1000}),[spawn({...enemy(1,70),hp:magnitude(1)})]);
  expect(s.kills).toBe(1);expect(s.contacts).toBe(0);expect(s.hp).toEqual(magnitude(1));expect(s.status).toBe('battle');
 });
 it('lethal contact cannot be revived by recovery in the same tick',()=>{
  const s=advanceBattle(createBattle(config),[spawn(enemy(1,70))]);expect(s.status).toBe('failed');expect(s.hp.m).toBe(0);
 });
 it('applies nonlethal contact before per-second recovery and consumes contact once',()=>{
  let s=advanceBattle(createBattle(config),[spawn({...enemy(1,70),damage:magnitude(.25)})]);
  expect(compare(s.hp,add(magnitude(.75),magnitude(1/60)))).toBe(0);expect(s.contacts).toBe(1);
  s=stepMany(s,60);expect(s.contacts).toBe(1);expect(s.hp).toEqual(magnitude(1));
 });
 it('resolves overlap by fixed ID and clears the killed priority',()=>{
  let s=advanceBattle(createBattle({...config,speedLevel:1000}),[spawn({...enemy(2,300),hp:magnitude(1)}),spawn({...enemy(1,300),hp:magnitude(1)}),{type:'select',point:{x:300,y:0}}]);
  // Phase02: the killed enemy's capacity fills (H=1) and its single-element
  // reaction AoE also kills the overlapping enemy in the same tick.
  expect(s.priority).toBeNull();expect(s.enemies.map(e=>e.id)).toEqual([]);
  expect(s.kills).toBe(2);expect(s.reactions).toBe(2);
 });
 it('restarting constructs fresh bullets/priority/counters/random state',()=>{
  const used=advanceBattle(createBattle(config),[spawn(enemy(1)),{type:'select',point:{x:400,y:0}}]);
  expect(used.projectiles).toBe(1);const fresh=createBattle(used.config);expect(fresh).toEqual(createBattle(config));expect(fresh.bullets).toHaveLength(0);
 });
});

describe('finite-decimal persistence and economy boundaries',()=>{
 it('preserves a small addend across a 10000-digit gap',()=>{
  const large=magnitude(1,10000),small=decimal('0.000000001');
  const total=add(large,small);expect(compare(total,large)).toBe(1);expect(subtract(total,large)).toEqual(small);
  expect(decodeMagnitude(JSON.parse(JSON.stringify(encodeMagnitude(total))))).toEqual(total);
 });
 it('does not erase a tiny damage increment at ordinary scientific-notation scale',()=>{
  const hp=magnitude(1,100);const damage=decimal('0.1');const reduced=subtract(hp,damage);
  expect(compare(reduced,hp)).toBe(-1);expect(subtract(hp,reduced)).toEqual(damage);
 });
 it('computes decimal addition/multiplication and close comparisons exactly',()=>{
  expect(add(decimal('0.1'),decimal('0.2'))).toEqual(decimal('0.3'));
  expect(multiply(decimal('0.1'),decimal('0.2'))).toEqual(decimal('0.02'));
  expect(compare(decimal('1.00000000000000000000001'),magnitude(1))).toBe(1);
 });
 it('allows exact-price purchase but rejects insufficient funds without epsilon',()=>{
  const price=upgradeCost(100),below=decimal('999.999999999999999999999'),above=decimal('1000.000000000000000000001');
  expect(purchase(below,price)).toEqual({purchased:false,balance:below});
  expect(purchase(price,price)).toEqual({purchased:true,balance:magnitude(0)});
  expect(purchase(above,price)).toEqual({purchased:true,balance:decimal('0.000000000000000000001')});
 });
 it('keeps display and save independent, including exact half-way rounding',()=>{
  const value=decimal('999.9995');const before=encodeMagnitude(value);
  expect(formatMagnitude(value)).toBe('001.000×10^3');expect(encodeMagnitude(value)).toEqual(before);
  expect(formatMagnitude(decimal('999.999499999999999999'))).toBe('999.999×10^0');
 });
 it('reports capacity exhaustion rather than silently discarding low digits',()=>{
  expect(()=>add(magnitude(1,100001),magnitude(1))).toThrow(NumericCapacityError);
  expect(()=>decodeMagnitude({mantissa:'NaN',exponent:0})).toThrow();
  expect(()=>magnitude(1,Number.MAX_SAFE_INTEGER+1)).toThrow(NumericCapacityError);
 });
});

describe('source-backed data and remaining formula coverage',()=>{
 it('registers ten enemy definitions and every combat upgrade with provenance',()=>{
  expect(enemyDefinitions).toHaveLength(10);expect(upgradeDefinitions).toHaveLength(15);
  expect(validateDefinitions([...enemyDefinitions,...upgradeDefinitions])).toEqual([]);
 });
 it.each([1,2,3,4,5,6])('T%i source speed/spawn caps and distinct fixtures',(t)=>{
  expect(speedMultiplier(t,1)).toBeCloseTo(1+t*1.01*.1,12);expect(speedMultiplier(t,100000)).toBe(5);
  expect(armyMultiplier(t,100000)).toBe(3);expect(spawnLimit(t,100000)).toBe(80);
  const e=basicEnemy(1,'square',t,1,{x:900,y:0});expect(e.speed).toBeCloseTo(200*(1+t*1.01*.1));
  const fixtures=createFixtures('targets',createBattle({...config,tier:t}),1);expect(fixtures[0]!.speed).toBe(0);expect(e.speed).toBeGreaterThan(0);
 });
 it('checks reaction/interference/enchant/time formulas without implementing later-phase effects',()=>{
  expect(reactionCoefficient(100)).toBe(2);expect(reactionCoefficient(2140)).toBeLessThan(100);expect(reactionCoefficient(2141)).toBe(100);
  expect(reactionMultiplier(0,0)).toBe(101);expect(reactionMultiplier(100000,100000)).toBe(1e8);
  expect(interferenceMultiplier(100,0)).toBe(.99);expect(interferenceMultiplier(100000,100000)).toBeCloseTo(.001);
  expect(enchantChance(0,0)).toBeCloseTo(.0000101);expect(enchantChance(100000,100000)).toBe(.02);
  expect(timeMultiplier(0,0)).toBe(1);expect(timeMultiplier(1000,1000)).toBe(10);expect(shotsPerSecond(0,0)).toBe(3);
 });
});

it('stops explicitly at the tick representation boundary',()=>{
 expect(()=>advanceBattle({...createBattle(config),tick:Number.MAX_SAFE_INTEGER},[])).toThrow('tick exceeds');
});
