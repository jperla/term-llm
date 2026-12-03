export type Point = { x: number; y: number };
export type Size = { width: number; height: number };
export type TextLane = Point & { width: number; font: number; pad: number; leading: number };
export type TextMark = TextLane & { type: 'text'; color: string; lines: string[] };
type Stroke = { type: 'pen'; color: string; width: number; points: Point[] };
type Mark = Stroke | TextMark;

export const LABEL_BACKGROUND = '#020405d9';

export function frameUnit({ width, height }: Size) {
  return Math.max(0.4, Math.min(width / 960, height / 480));
}

export function clamp(value: number, max: number) {
  return Math.max(0, Math.min(value, max));
}

export function framePoint(
  event: Pick<MouseEvent, 'clientX' | 'clientY'>,
  box: DOMRect,
  size: Size,
) {
  return {
    x: clamp(((event.clientX - box.left) * size.width) / box.width, size.width),
    y: clamp(((event.clientY - box.top) * size.height) / box.height, size.height),
  };
}

function copyBitmap(ctx: CanvasRenderingContext2D, source: HTMLCanvasElement) {
  ctx.save();
  // Replace even transparent pixels (e.g. in an alpha PNG or when cancelling a stroke).
  ctx.globalCompositeOperation = 'copy';
  ctx.drawImage(source, 0, 0);
  ctx.restore();
}

function paintDot(ctx: CanvasRenderingContext2D, mark: Stroke) {
  const { x, y } = mark.points[0];
  ctx.lineCap = 'round';
  ctx.lineWidth = mark.width;
  ctx.strokeStyle = ctx.fillStyle = mark.color;
  ctx.beginPath();
  ctx.arc(x, y, mark.width / 2, 0, 2 * Math.PI);
  ctx.fill();
}

// Live and history replay use the same segments, each ending at the latest sample.
// Limit the incoming tangent so tight turns don't overshoot.
function paintSegment(ctx: CanvasRenderingContext2D, points: Point[], i: number, next: Point) {
  const point = points[i];
  const previous = points[i - 1] ?? point;
  const dx = next.x - point.x;
  const dy = next.y - point.y;
  const vx = point.x - previous.x;
  const vy = point.y - previous.y;
  const distance = Math.hypot(dx, dy);
  const priorDistance = Math.hypot(vx, vy);
  const tangent = priorDistance
    ? (Math.min(distance, priorDistance) *
        Math.max(0, (dx * vx + dy * vy) / (distance * priorDistance))) /
      (3 * priorDistance)
    : 0;
  ctx.beginPath();
  ctx.moveTo(point.x, point.y);
  ctx.bezierCurveTo(
    point.x + vx * tangent,
    point.y + vy * tangent,
    next.x - dx / 3,
    next.y - dy / 3,
    next.x,
    next.y,
  );
  ctx.stroke();
}

function paintText(ctx: CanvasRenderingContext2D, mark: TextMark) {
  const { x, y, font, pad, leading, lines, width, color } = mark;
  const nominalHeight = 2 * pad + leading * lines.length;
  // Don't move the writing lane during input. If wrapped text runs past the
  // edge, move it up only at commit, and only as far as needed. A label taller
  // than the bitmap also needs to shrink to retain every line.
  const fit = Math.min(1, ctx.canvas.height / nominalHeight);
  const h = nominalHeight * fit;
  const top = clamp(y, ctx.canvas.height - h);
  ctx.font = `600 ${font * fit}px system-ui, sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.direction = 'ltr';
  // The textarea and canvas can measure the same glyph slightly differently.
  // Keep the whole line on its contrast backing even for very narrow frames.
  const inset = Math.min(pad * fit, width / 4);
  const inner = Math.min(
    width - 2 * inset,
    Math.max(...lines.map((line) => ctx.measureText(line).width)),
  );
  const w = inner + 2 * inset;
  ctx.fillStyle = LABEL_BACKGROUND;
  ctx.fillRect(x, top, w, h);
  ctx.fillStyle = color;
  lines.forEach((line, i) =>
    ctx.fillText(line, x + inset, top + fit * (pad + leading * (i + 0.5)), inner),
  );
}

/** Local drawing/history state. The source is only ever read. */
export function createFrameInk(frame: HTMLCanvasElement, surface: HTMLCanvasElement) {
  const committed = surface.ownerDocument.createElement('canvas');
  committed.width = frame.width;
  committed.height = frame.height;
  const brush = surface.getContext('2d');
  const cache = committed.getContext('2d');
  if (!brush || !cache) throw new Error('Could not open the drawing surface.');
  const marks: Mark[] = [];
  const undone: Mark[] = [];
  let active: { pointer: number; mark: Stroke } | undefined;

  const release = () => {
    const stroke = active;
    active = undefined;
    if (stroke && surface.hasPointerCapture?.(stroke.pointer)) {
      surface.releasePointerCapture(stroke.pointer);
    }
    return stroke;
  };
  const cancel = () => {
    if (!release()) return false;
    copyBitmap(brush, committed);
    return true;
  };
  const remember = (mark: Mark) => {
    marks.push(mark);
    undone.length = 0;
    copyBitmap(cache, surface);
  };
  const replay = () => {
    release();
    copyBitmap(brush, frame);
    for (const mark of marks) {
      if (mark.type === 'text') {
        paintText(brush, mark);
      } else {
        paintDot(brush, mark);
        for (let i = 1; i < mark.points.length; i++)
          paintSegment(brush, mark.points, i - 1, mark.points[i]);
      }
    }
    copyBitmap(cache, surface);
  };
  const sample = (event: PointerEvent) => {
    if (active?.pointer !== event.pointerId) return;
    const box = surface.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const points = active.mark.points;
    for (const e of [...(event.getCoalescedEvents?.() ?? []), event]) {
      const point = framePoint(e, box, frame);
      const i = points.length - 1;
      if (points[i].x === point.x && points[i].y === point.y) continue;
      paintSegment(brush, points, i, point);
      points.push(point);
    }
  };
  replay();

  return {
    get canUndo() {
      return marks.length > 0;
    },
    get canRedo() {
      return undone.length > 0;
    },
    get drawing() {
      return active !== undefined;
    },
    begin(event: PointerEvent, color: string) {
      if (active || !event.isPrimary || event.button !== 0) return;
      const box = surface.getBoundingClientRect();
      if (!box.width || !box.height) return;
      // Keep a fine CSS-pixel minimum when a frame is displayed below its native size.
      const width = Math.max(
        3 * frameUnit(frame),
        ((event.pointerType === 'touch' ? 1.75 : 1.25) * frame.width) / box.width,
      );
      surface.setPointerCapture?.(event.pointerId);
      active = {
        pointer: event.pointerId,
        mark: { type: 'pen', color, width, points: [framePoint(event, box, frame)] },
      };
      paintDot(brush, active.mark);
    },
    sample,
    finish(event: PointerEvent) {
      if (active?.pointer !== event.pointerId) return false;
      sample(event);
      const mark = active.mark;
      release();
      remember(mark);
      return true;
    },
    cancelPointer(pointer: number) {
      if (active?.pointer === pointer) cancel();
    },
    cancel,
    addText(mark: TextMark) {
      cancel();
      paintText(brush, mark);
      remember(mark);
    },
    step(direction: 'undo' | 'redo') {
      const from = direction === 'undo' ? marks : undone;
      const to = direction === 'undo' ? undone : marks;
      const mark = from.pop();
      if (!mark) {
        cancel();
        return;
      }
      to.push(mark);
      replay();
    },
    snapshot() {
      const result = surface.ownerDocument.createElement('canvas');
      result.width = frame.width;
      result.height = frame.height;
      const target = result.getContext('2d');
      if (!target) throw new Error('Could not flatten this frame.');
      copyBitmap(target, committed);
      return result;
    },
    dispose() {
      release();
      committed.width = committed.height = 1;
    },
  };
}
