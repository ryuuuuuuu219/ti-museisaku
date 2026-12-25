import { createCanvasRenderer } from './render/canvas';
import { mountShell } from './ui/overlay';
import { startClock } from './platform/clock';
import { createIdleInputSource } from './platform/input';
import './style.css';

const root = document.querySelector<HTMLElement>('#app');
if (root === null) throw new Error('Missing app root');
const shell = mountShell(root);
const draw = createCanvasRenderer(shell.canvas);
const stop = startClock(createIdleInputSource(), draw);
if (import.meta.hot) import.meta.hot.dispose(() => { stop(); shell.dispose(); });
