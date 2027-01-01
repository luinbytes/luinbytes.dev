import type { Snow } from "@/lib/ridge";

/** What a press can already mean something on: the snow leaves those alone. */
const CONTROLS = "a, button, ul, dialog";
/** Presses on the sun or moon in a row that turn the snow on, or off again. */
const PRESSES = 3;
/** CSS pixels a pointer may wander during one; further is a swipe or a drag. */
const PRESS_SLOP = 10;
const POINTER_EVENTS = ["pointermove", "pointerdown", "pointerup", "pointercancel"] as const;

interface SnowPlayOptions {
  snow: Snow;
  /** The element whose cursor shows a ball can be grabbed. */
  host: HTMLElement;
  /** The viewport in CSS pixels. */
  size: () => { w: number; h: number };
  /** Whether there is snow and it can be played with now. */
  ready: () => boolean;
  /** The host's cursor when no ball is under the pointer. */
  cursor?: () => string;
  /** Asks for a frame. */
  kick: () => void;
  /** Whether the sun or moon shows at a point in CSS pixels. */
  onDisc: (x: number, y: number) => boolean;
  /** Starts the snow, or stops it. */
  toggle: () => void;
}

/** Wires the pointer to the snow. Three presses on the sun or moon turn it on and off. While it is on, passing through rolls it into balls, a press picks a ball up and letting go drops or flings it. */
export function createSnowPlay({ snow, host, size, ready, cursor = () => "", kick, onDisc, toggle }: SnowPlayOptions) {
  let shown = ""; // the cursor the snow put up, if any
  let dropped = false; // the last press ended with a ball let go
  let touching = false;
  let rolling: number | null = null; // the height a finger is rolling snow at
  let presses = 0;
  let pressed: { x: number; y: number } | null = null; // where the press on the sun or moon began

  const point = (next: string) => {
    if (next === shown) return;
    shown = next;
    host.style.cursor = next || cursor();
  };
  const onControl = (target: EventTarget | null) => !!(target as Element | null)?.closest?.(CONTROLS);
  const move = (x: number, y: number, at: number, free: boolean) => {
    const { w, h } = size();
    if (!ready()) return;
    snow.move(x / w, y / h, at, free);
    if (snow.busy()) kick();
  };
  const press = (x: number, y: number, at: number) => {
    const { w, h } = size();
    if (!ready() || !snow.press(x / w, y / h, at)) return false;
    kick();
    return true;
  };
  const drop = (at: number) => {
    if (!snow.holding()) return;
    snow.release(at);
    dropped = true;
    point("");
    kick();
  };

  /** Counts presses on the sun or moon. Anything else pressed in between starts the count again. */
  const countPress = (e: PointerEvent) => {
    if (e.type === "pointerdown") {
      pressed = e.isPrimary && e.button === 0 && !onControl(e.target) && onDisc(e.clientX, e.clientY) ? { x: e.clientX, y: e.clientY } : null;
      if (!pressed) presses = 0;
    } else if (e.type !== "pointermove" && pressed) {
      const held = e.type === "pointerup" && !snow.holding() && Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) <= PRESS_SLOP;
      pressed = null;
      presses = held ? presses + 1 : 0;
      if (presses < PRESSES) return;
      presses = 0;
      toggle();
    }
  };

  const onPointer = (e: PointerEvent) => {
    countPress(e);
    if (e.type === "pointerdown") dropped = false;
    if (e.pointerType === "touch") return; // Touches come through the touch events, which a pan never cancels.
    if (e.type === "pointermove") {
      // Released outside the window: no pointerup came.
      if (snow.holding() && !(e.buttons & 1)) drop(e.timeStamp);
      const free = !onControl(e.target);
      move(e.clientX, e.clientY, e.timeStamp, free);
      const { w, h } = size();
      point(snow.holding() ? "grabbing" : free && ready() && snow.over(e.clientX / w, e.clientY / h) ? "grab" : "");
    } else if (e.type === "pointerdown") {
      if (e.button === 0 && !onControl(e.target) && press(e.clientX, e.clientY, e.timeStamp)) point("grabbing");
    } else drop(e.timeStamp);
  };
  // Dragging a ball must not select the copy it passes, nor must repeated presses on the sun or moon.
  const onMouseDown = (e: MouseEvent) => {
    if (snow.holding() || pressed) e.preventDefault();
  };
  const onTouchStart = (e: TouchEvent) => {
    const { clientX, clientY } = e.touches[0];
    rolling = null;
    touching = false;
    if (e.touches.length > 1 || onControl(e.target)) return;
    touching = press(clientX, clientY, e.timeStamp);
    if (touching || !ready()) return;
    const { w, h } = size();
    rolling = snow.rollLine(clientX / w, clientY / h);
    touching = rolling !== null;
  };
  const onTouchMove = (e: TouchEvent) => {
    if (!touching) return;
    const { clientX, clientY } = e.changedTouches[0];
    move(clientX, rolling === null ? clientY : rolling * size().h, e.timeStamp, true);
  };
  const onTouchEnd = (e: TouchEvent) => drop(e.timeStamp);

  for (const type of POINTER_EVENTS) window.addEventListener(type, onPointer, { passive: true });
  window.addEventListener("mousedown", onMouseDown);
  window.addEventListener("touchstart", onTouchStart, { passive: true });
  window.addEventListener("touchmove", onTouchMove, { passive: true });
  window.addEventListener("touchend", onTouchEnd, { passive: true });
  window.addEventListener("touchcancel", onTouchEnd, { passive: true });

  return {
    drop,
    /** The current touch is playing with the snow, not swiping. */
    touching: () => touching,
    /** The click now arriving ended a carry, so it means nothing else. */
    dropped: () => dropped,
    detach() {
      for (const type of POINTER_EVENTS) window.removeEventListener(type, onPointer);
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("touchcancel", onTouchEnd);
    },
  };
}
