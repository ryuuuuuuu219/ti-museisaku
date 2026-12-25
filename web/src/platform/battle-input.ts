import type { Command, Point } from '../sim/battle';
/** Canvas owns selection; DOM controls never bubble into battle selection. */
export function bindBattleInput(canvas:HTMLCanvasElement,project:(x:number,y:number)=>Point,send:(c:Command)=>void):()=>void {
 const click=(e:MouseEvent)=>{const rect=canvas.getBoundingClientRect();send({type:'select',point:project(e.clientX-rect.left,e.clientY-rect.top)});};
 const key=(e:KeyboardEvent)=>{
  if(e.target instanceof HTMLElement&&e.target.closest('input,select,textarea,button'))return;
  if(e.repeat)return;const element=e.code==='Digit1'?'water':e.code==='Digit2'?'fire':e.code==='Digit3'?'lightning':null;
  if(element){e.preventDefault();send({type:'element',element});}
 };
 canvas.addEventListener('click',click);window.addEventListener('keydown',key);
 return ()=>{canvas.removeEventListener('click',click);window.removeEventListener('keydown',key);};
}
