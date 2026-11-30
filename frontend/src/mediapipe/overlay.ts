import type { Landmark } from "../types";

const KEY_POINTS = [10, 152, 234, 454, 1, 33, 263, 61, 291];

export function drawFaceOverlay(
  ctx: CanvasRenderingContext2D,
  landmarks: Landmark[],
  connections: { start: number; end: number }[],
): void {
  const width = ctx.canvas.width;
  const height = ctx.canvas.height;
  ctx.clearRect(0, 0, width, height);

  ctx.beginPath();
  ctx.lineWidth = Math.max(1, width / 480);
  ctx.strokeStyle = "rgba(255, 214, 120, 0.38)";
  for (const connection of connections) {
    const start = landmarks[connection.start];
    const end = landmarks[connection.end];
    if (!start || !end) continue;
    ctx.moveTo(start.x * width, start.y * height);
    ctx.lineTo(end.x * width, end.y * height);
  }
  ctx.stroke();

  for (const index of KEY_POINTS) {
    const point = landmarks[index];
    if (!point) continue;
    ctx.beginPath();
    ctx.fillStyle = index === 1 ? "#7dffe1" : "#fff7e8";
    ctx.arc(point.x * width, point.y * height, Math.max(2.5, width / 140), 0, Math.PI * 2);
    ctx.fill();
  }

  const cheekL = landmarks[234];
  const cheekR = landmarks[454];
  const forehead = landmarks[10];
  const chin = landmarks[152];
  if (cheekL && cheekR && forehead && chin) {
    const left = Math.min(cheekL.x, cheekR.x) * width;
    const right = Math.max(cheekL.x, cheekR.x) * width;
    const top = forehead.y * height;
    const bottom = chin.y * height;
    ctx.strokeStyle = "rgba(125, 255, 225, 0.95)";
    ctx.lineWidth = Math.max(2, width / 240);
    ctx.strokeRect(left, top, right - left, bottom - top);
  }
}
