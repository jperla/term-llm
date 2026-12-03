interface Point {
  x: number;
  y: number;
}

export interface View {
  zoom: number;
  pan: Point;
}

interface PointerGeometry extends Point {
  distance: number;
}

export interface Gesture extends View, PointerGeometry {
  centerX: number;
  centerY: number;
  width: number;
  height: number;
}

export const MAX_ZOOM = 32;
export const INITIAL_VIEW: View = { zoom: 1, pan: { x: 0, y: 0 } };
const MIN_PINCH_SPAN = 16;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function boundedView(zoom: number, pan: Point, width: number, height: number): View {
  const limitX = (width * (zoom - 1)) / 2;
  const limitY = (height * (zoom - 1)) / 2;
  return {
    zoom,
    pan: { x: clamp(pan.x, -limitX, limitX), y: clamp(pan.y, -limitY, limitY) },
  };
}

export function zoomView(
  view: View,
  next: number,
  focalPoint: Point,
  width: number,
  height: number,
): View {
  const zoom = clamp(next, 1, MAX_ZOOM);
  const ratio = zoom / view.zoom;
  return boundedView(
    zoom,
    {
      x: view.pan.x * ratio + focalPoint.x * (1 - ratio),
      y: view.pan.y * ratio + focalPoint.y * (1 - ratio),
    },
    width,
    height,
  );
}

export function pointerGeometry(points: Iterable<Point>): PointerGeometry | null {
  const [first, second = first] = [...points];
  if (!first) return null;
  return {
    x: (first.x + second.x) / 2,
    y: (first.y + second.y) / 2,
    distance: Math.hypot(second.x - first.x, second.y - first.y),
  };
}

export function anchorGesture(
  points: Iterable<Point>,
  rect: DOMRect,
  view: View,
  width: number,
  height: number,
): Gesture | null {
  const origin = pointerGeometry(points);
  // The wrapper isn't transformed, so this origin is stable even before a render.
  return (
    origin && {
      ...origin,
      ...view,
      centerX: rect.left + rect.width / 2,
      centerY: rect.top + rect.height / 2,
      width,
      height,
    }
  );
}

export function dragView(anchor: Gesture, current: PointerGeometry, pinching: boolean): View {
  const zoom = clamp(
    pinching
      ? anchor.zoom *
          (Math.max(MIN_PINCH_SPAN, current.distance) / Math.max(MIN_PINCH_SPAN, anchor.distance))
      : anchor.zoom,
    1,
    MAX_ZOOM,
  );
  const ratio = zoom / anchor.zoom;
  // Keep the image point under the pinch midpoint anchored while scaling.
  return boundedView(
    zoom,
    {
      x: current.x - anchor.centerX - (anchor.x - anchor.centerX - anchor.pan.x) * ratio,
      y: current.y - anchor.centerY - (anchor.y - anchor.centerY - anchor.pan.y) * ratio,
    },
    anchor.width,
    anchor.height,
  );
}
