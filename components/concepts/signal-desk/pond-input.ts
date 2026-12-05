import type { PondPoint } from "./pond-shared-model.ts";

type PondInputOptions = {
  interaction: HTMLElement;
  feedButton?: HTMLButtonElement | null;
  toWorld: (x: number, y: number) => PondPoint;
  isWater: (x: number, y: number) => boolean;
  onPointer: (screen: PondPoint, world: PondPoint, velocity: PondPoint, energy: number) => void;
  onPrimaryImpact: (screen: PondPoint, world: PondPoint) => void;
  onFoodDrop: (screen: PondPoint, world: PondPoint) => void;
  onAffordance: (screen: PondPoint, visible: boolean) => void;
  onGesture?: (gesture: "tap-food") => void;
};

function isCompletedTap(touch: { moved: boolean; started: number }, now: number, overWater: boolean) {
  return !touch.moved && now - touch.started <= 430 && overWater;
}

// A single click or tap on open water splashes and drops food. The browser's
// context menu is never intercepted.

export function installPondInput(options: PondInputOptions) {
  const { interaction, feedButton } = options;
  let previousPointer = { x: 0, y: 0, time: 0 };
  let activeTouch: { id: number; x: number; y: number; started: number; moved: boolean } | null = null;
  let lastFoodInput = Number.NEGATIVE_INFINITY;

  const point = (event: PointerEvent) => ({ x: event.clientX, y: event.clientY });
  const validWater = (screen: PondPoint) => options.isWater(screen.x, screen.y);
  const ownsPoint = (screen: PondPoint) => document.elementFromPoint(screen.x, screen.y) === interaction;

  const splash = (screen: PondPoint) => options.onPrimaryImpact(screen, options.toWorld(screen.x, screen.y));
  const dropFood = (screen: PondPoint) => options.onFoodDrop(screen, options.toWorld(screen.x, screen.y));

  const dropPointerFood = (screen: PondPoint) => {
    if (!validWater(screen)) return false;
    const now = performance.now();
    if (now - lastFoodInput >= 140) {
      dropFood(screen);
      options.onGesture?.("tap-food");
      lastFoodInput = now;
    }
    return true;
  };

  const feed = () => {
    const { innerWidth: width, innerHeight: height } = window;
    const center = { x: width / 2, y: height / 2 };
    let closest: PondPoint | null = null;
    let closestDistance = Infinity;
    // Sample around the viewport centre, where the pond can be covered by page content.
    const spacing = 24;
    for (let y = center.y % spacing; y < height; y += spacing) {
      for (let x = center.x % spacing; x < width; x += spacing) {
        const distance = (x - center.x) ** 2 + (y - center.y) ** 2;
        if (distance >= closestDistance) continue;
        const screen = { x, y };
        if (!validWater(screen) || !ownsPoint(screen)) continue;
        closest = screen;
        closestDistance = distance;
      }
    }
    if (closest) {
      splash(closest);
      dropFood(closest);
    }
  };

  const move = (event: PointerEvent) => {
    const now = performance.now();
    const screen = point(event);
    const elapsed = Math.max(16, now - previousPointer.time);
    let velocity = {
      x: (screen.x - previousPointer.x) / elapsed * 1000,
      y: (screen.y - previousPointer.y) / elapsed * 1000,
    };
    const speed = Math.hypot(velocity.x, velocity.y);
    if (speed > 900) velocity = { x: velocity.x * 900 / speed, y: velocity.y * 900 / speed };
    const distance = Math.hypot(screen.x - previousPointer.x, screen.y - previousPointer.y);
    const overWater = ownsPoint(screen) && validWater(screen);
    const energy = overWater ? (previousPointer.time ? Math.min(1, 0.46 + distance / elapsed * 0.46) : 0.55) : 0;
    options.onPointer(screen, options.toWorld(screen.x, screen.y), overWater ? velocity : { x: 0, y: 0 }, energy);
    options.onAffordance(screen, event.pointerType !== "touch" && overWater);
    previousPointer = { ...screen, time: now };

    if (activeTouch?.id === event.pointerId && Math.hypot(screen.x - activeTouch.x, screen.y - activeTouch.y) > 16) {
      activeTouch.moved = true;
    }
  };

  const press = (event: PointerEvent) => {
    const screen = point(event);
    if (event.pointerType === "touch") {
      if (!event.isPrimary || activeTouch) {
        activeTouch = null;
        return;
      }
      activeTouch = {
        id: event.pointerId,
        x: screen.x,
        y: screen.y,
        started: performance.now(),
        moved: false,
      };
      interaction.setPointerCapture(event.pointerId);
      return;
    }
    if (event.button === 0 && validWater(screen)) {
      splash(screen);
      dropPointerFood(screen);
    }
  };

  const release = (event: PointerEvent) => {
    if (event.pointerType !== "touch" || !activeTouch || activeTouch.id !== event.pointerId) return;
    const touch = activeTouch;
    activeTouch = null;
    if (interaction.hasPointerCapture(event.pointerId)) interaction.releasePointerCapture(event.pointerId);
    const now = performance.now();
    const screen = point(event);
    if (!validWater(touch) || !isCompletedTap(touch, now, validWater(screen))) return;

    splash({ x: touch.x, y: touch.y });
    if (dropPointerFood(screen) && event.cancelable) event.preventDefault();
  };

  const cancel = (event: PointerEvent) => {
    if (activeTouch?.id === event.pointerId) activeTouch = null;
  };

  const resize = () => {
    activeTouch = null;
  };

  window.addEventListener("pointermove", move, { passive: true });
  interaction.addEventListener("pointerdown", press, { passive: true });
  interaction.addEventListener("pointerup", release, { passive: false });
  interaction.addEventListener("pointercancel", cancel, { passive: true });
  feedButton?.addEventListener("click", feed);
  window.addEventListener("resize", resize, { passive: true });

  return () => {
    window.removeEventListener("pointermove", move);
    interaction.removeEventListener("pointerdown", press);
    interaction.removeEventListener("pointerup", release);
    interaction.removeEventListener("pointercancel", cancel);
    feedButton?.removeEventListener("click", feed);
    window.removeEventListener("resize", resize);
  };
}
