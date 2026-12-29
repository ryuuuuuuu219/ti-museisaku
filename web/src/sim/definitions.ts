export type Decision = 'confirmed' | 'foundation' | 'proposal' | 'undecided';
export type DefinitionKind = 'enemy'|'element'|'reaction'|'weapon-type'|'weapon-instance'|'spawn'|'boss-graph'|'upgrade';
export interface Definition<T> { readonly id:string;readonly kind:DefinitionKind;readonly source:string;readonly status:Decision;readonly data:T|null;readonly missing:readonly string[] }
export function validateDefinitions(entries:readonly Definition<unknown>[]):readonly string[] {
 const ids=new Set<string>();const errors:string[]=[];
 for(const item of entries){if(!item.id||ids.has(item.id))errors.push(`duplicate/empty ID: ${item.id}`);ids.add(item.id);
 if(!item.source)errors.push(`${item.id}: missing source`);
 if(item.status==='undecided'||item.status==='proposal'||item.data===null||item.missing.length)errors.push(`${item.id}: unavailable (${item.missing.join(',')})`);}
 return errors;
}
export const ENEMY_RADIUS=20;
export const glyphs=Object.freeze({square:'□',triangle:'▽',cross:'×',tesseract:'⬔',adapter:'◐',caloric:'F',fire:'◎',water:'◆',lightning:'〜',gold:'Au20'});
export const phase01Definitions: readonly Definition<unknown>[] = [
 {id:'enemy.square',kind:'enemy',source:'01_基本構想/03_敵目録.txt',status:'confirmed',data:{glyph:glyphs.square,radius:ENEMY_RADIUS,speed:200,baseShotMultiplier:10},missing:[]},
 {id:'shot.additional-probability',kind:'upgrade',source:'03_強化要素/03_ベースショット.txt A01',status:'confirmed',data:{formula:'min(1,(1+(a/50)^(0.9+b*0.0038))/100)',unit:'probability',cap:1},missing:[]},
 {id:'boss.rna.graph',kind:'boss-graph',source:'02_ボス設計/09_RNA.txt N25/N26',status:'undecided',data:null,missing:['node IDs','coordinates','edges']},
];
/** Templates enforce provenance without fabricating unavailable production data. */
export interface GraphNodeDefinition {readonly id:string;readonly role:string;readonly hpGroup:string|null;readonly origin:'spawn'|'summon'|'clone';readonly tiers:readonly number[];readonly glyph:string;readonly x:number;readonly y:number}

export interface ElementDefinition { readonly symbol:string; readonly color:string|null }
export interface EnemyDefinition { readonly glyph:string; readonly radius:20; readonly category:string; readonly speed:number; readonly hpMultiplier:number; readonly damageMultiplier:number }
export interface ReactionDefinition { readonly primary:string; readonly secondary:string|null; readonly formulaId:string|null }
export interface WeaponTypeDefinition { readonly activation:'button'|'cooldown'|'linked'|'passive'; readonly parameters:Readonly<Record<string,number|null>> }
export interface WeaponInstanceDefinition { readonly typeId:string; readonly elementId:string; readonly stats:Readonly<Record<string,number>>; readonly linkedSlot:number|null }
export interface SpawnDefinition { readonly enemyId:string; readonly tier:number; readonly unlockWave:number|null; readonly origin:'preset'|'summon'|'clone' }
export interface BossGraphDefinition { readonly nodes:readonly GraphNodeDefinition[]; readonly edges:readonly (readonly [string,string])[] }
export interface UpgradeDefinition { readonly formulaId:string; readonly maximumLevel:number|null; readonly valueStatus:Decision }
/** Required fields are schema inputs, so absence is never converted to zero. */
export function validateRequiredFields(data:Readonly<Record<string,unknown>>,required:readonly string[]):readonly string[] {
 return required.filter(key=>data[key]===undefined||data[key]===null||(typeof data[key]==='number'&&!Number.isFinite(data[key]))).map(key=>`missing/invalid: ${key}`);
}
