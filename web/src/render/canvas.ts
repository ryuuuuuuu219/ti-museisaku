import type { SimulationState } from '../sim/step';

/** CSS-pixel presentation only: sizes below are not world units or hit radii. */
export function createCanvasRenderer(canvas: HTMLCanvasElement): (state: SimulationState) => void {
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('Canvas 2D is unavailable');
  return (state) => {
    const rect = canvas.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(rect.width * ratio));
    const height = Math.max(1, Math.round(rect.height * ratio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.fillStyle = '#101a23';
    context.fillRect(0, 0, rect.width, rect.height);
    const x = rect.width / 2;
    const y = rect.height / 2;
    // Only a decorative tower glyph. No range circle, collision, or gameplay scale.
    context.beginPath();
    context.arc(x, y, 17, 0, Math.PI * 2);
    context.fillStyle = '#b5ded8';
    context.fill();
    context.strokeStyle = '#e2f5ef';
    context.lineWidth = 2;
    context.stroke();
    context.fillStyle = '#101a23';
    context.fillRect(x - 4, y - 4, 8, 8);
    canvas.dataset.rendered = 'true';
    canvas.dataset.tick = String(state.clock.tick);
  };
}
