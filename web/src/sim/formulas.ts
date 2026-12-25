import { add, magnitude, multiply, power10, type Magnitude } from './numeric';
export function level(n: number): number { if (!Number.isSafeInteger(n) || n < 0) throw new RangeError('Level must be a nonnegative safe integer'); return n; }
export function tier(n: number): number { if (!Number.isInteger(n) || n < 1 || n > 6) throw new RangeError('MVP tier is 1..6'); return n; }
export function health(l: number): Magnitude { level(l); return add(magnitude(1+l), l === 0 ? magnitude(0) : power10(1.3*Math.log10(l/10)+l/100)); }
export const baseDamage = health;
export const recovery = health;
export function range(l: number): number { return Math.min(2000,500*(1+level(l)*.01)); }
export function bulletSpeed(l: number): number { return Math.min(1e8,120+10**(1+level(l)*.01)); }
export function criticalChance(l: number): number { return Math.min(1,level(l)*.0002); }
export function criticalMultiplier(l: number): number { return Math.min(1000,1.2+.02*level(l)**2); }
export function shotsPerSecond(a: number,b: number): number { level(a);level(b);if(a>400||b>500)throw new RangeError('Shot level cap');return 3+(a/20)**(1+b*.001); }
export function additionalCount(a: number,b: number): number { level(a);level(b);if(a>400||b>500)throw new RangeError('Add count level cap');return Math.min(8,(a/100)**(1+b*.004)); }
/** A01 count rounding only. Probability formula integration deliberately absent. */
export function roundAdditionalCount(value: number, draw: number): number {
  if (!Number.isFinite(value)||value<0||value>8||draw<0||draw>=1||!Number.isFinite(draw)) throw new RangeError('Invalid count/draw');
  const integer=Math.floor(value); return integer+(draw<value-integer?1:0);
}
export function enemyBase(t: number,w: number): Magnitude { tier(t);level(w);return multiply(magnitude(1+t**2.3*100**(t-1)),power10(w/50)); }
export function upgradeCost(l: number): Magnitude { return power10(2+level(l)/100); }
export const categories = {
  shape: [1,1,.01,1], special:[2,2,.015,1], elemental:[4,1,.02,1], core:[20,4,.5,150], projectile:[1,2,.001,0], gold:[10,0,0,200],
} as const;
export function categoryValues(t: number,w: number,id: keyof typeof categories) {
  const [hp,damage,increment,reward]=categories[id]; const base=enemyBase(t,w);
  return {hp:multiply(base,magnitude(hp)),damage:multiply(base,magnitude(damage)),increment:magnitude(increment*10**t),reward:magnitude(reward)};
}
export function points(t:number,w:number):number {tier(t);level(w);return 10+10*(t+(w/50)**(2/3));}
export function distribute(draws: readonly number[]):readonly number[] {
  if(draws.length!==4||draws.some(x=>!Number.isFinite(x)||x<0||x>=1))throw new RangeError('Four uniform draws required');
  const total=draws.reduce((a,b)=>a+b,0);if(total===0)throw new Error('All-zero draws must be redrawn');
  const shares=draws.map(x=>x/total);const low=Math.min(...shares);
  return shares.map(s=>low<.05?1+.95*(s-1)/(1-low):s);
}
export function performanceValue(p:number,s:number) { if(!Number.isFinite(p)||p<0||!Number.isFinite(s)||s<0)throw new RangeError('Invalid allocation');const x=Math.max(1,p*s);const d=x**(2/3);return {x,d,r:d*d/10}; }
