import { useEffect, useRef, useState } from "react";
import { CLK_DIMENSIONS, CLK_FRONT, CLK_GREENHOUSE, CLK_PAINTS, CLK_WHEELS, DEFAULT_PAINT, silhouettePolygon, type PaintId, type Point2 } from "./clk-spec";
import type { CarSceneController } from "./car-scene";
import { createRevPlayer } from "./v8-sound";
import styles from "./dad.module.css";

type StageState = "loading" | "ready" | "fallback";

function webglContext() {
  const canvas = document.createElement("canvas");
  try {
    const context = canvas.getContext("webgl2", { antialias: true, alpha: true, powerPreference: "default" });
    return context ? { canvas, context } : null;
  } catch {
    return null;
  }
}

export function CarStage() {
  const hostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<CarSceneController | null>(null);
  const soundRef = useRef<ReturnType<typeof createRevPlayer> | null>(null);
  const [state, setState] = useState<StageState>("loading");
  const [paint, setPaint] = useState<PaintId>(DEFAULT_PAINT);
  const [headlights, setHeadlights] = useState(false);
  const [revCount, setRevCount] = useState(0);
  const initial = useRef({ paint, headlights });
  initial.current = { paint, headlights };

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const gl = webglContext();
    if (!gl) {
      setState("fallback");
      return;
    }
    let disposed = false;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    import("./car-scene")
      .then(({ startCarScene }) => {
        if (disposed) return;
        sceneRef.current = startCarScene({
          host,
          ...gl,
          reduced,
          paint: initial.current.paint,
          headlights: initial.current.headlights,
          onContextLost: () => {
            sceneRef.current?.dispose();
            sceneRef.current = null;
            setState("fallback");
          },
        });
        setState("ready");
      })
      .catch((error: unknown) => {
        console.error("3D car failed to start", error);
        if (!disposed) setState("fallback");
      });
    return () => {
      disposed = true;
      sceneRef.current?.dispose();
      sceneRef.current = null;
    };
  }, []);

  useEffect(() => { sceneRef.current?.setPaint(paint); }, [paint]);
  useEffect(() => { sceneRef.current?.setHeadlights(headlights); }, [headlights]);
  useEffect(() => () => soundRef.current?.close(), []);

  function rev() {
    // Audio must be created and resumed inside the tap itself for iOS Safari.
    soundRef.current ??= createRevPlayer();
    soundRef.current.play();
    sceneRef.current?.rev();
    setRevCount((count) => count + 1);
  }

  return (
    <div
      className={styles.stage}
      data-car-state={state}
      data-paint={paint}
      data-headlights={headlights ? "on" : "off"}
      data-rev-count={revCount}
    >
      <div
        ref={hostRef}
        className={styles.viewer}
        tabIndex={state === "ready" ? 0 : undefined}
        role="img"
        aria-label="Mercedes-Benz CLK 55 AMG coupé. Drag sideways or use the arrow keys to turn it."
      >
        {state === "fallback" && (
          <FallbackCar key={revCount} paint={paint} headlights={headlights} revving={revCount > 0} />
        )}
        {state === "loading" && <p className={styles.viewerNote}>Warming up…</p>}
      </div>
      {state === "fallback" && (
        <p className={styles.viewerNote}>Your browser can't show the 3D model, so here's the side view.</p>
      )}

      <div className={styles.controls}>
        <button
          type="button"
          className={styles.control}
          aria-pressed={headlights}
          onClick={() => setHeadlights((on) => !on)}
        >
          <span className={styles.controlIcon} aria-hidden="true">{headlights ? "◉" : "○"}</span>
          Headlights {headlights ? "on" : "off"}
        </button>
        <button type="button" className={`${styles.control} ${styles.revButton}`} onClick={rev}>
          <span className={styles.controlIcon} aria-hidden="true">▲</span>
          Rev it
        </button>
        <fieldset className={styles.paints}>
          <legend>Paint</legend>
          {CLK_PAINTS.map((option) => (
            <button
              key={option.id}
              type="button"
              className={styles.swatch}
              aria-pressed={paint === option.id}
              onClick={() => setPaint(option.id)}
            >
              <span className={styles.swatchChip} style={{ background: option.color }} aria-hidden="true" />
              {option.label}
            </button>
          ))}
        </fieldset>
      </div>
    </div>
  );
}

// Remounted (via key) on every rev so the CSS shake restarts. Side view drawn from the same spec as the 3D model.
function FallbackCar({ paint, headlights, revving }: { paint: PaintId; headlights: boolean; revving: boolean }) {
  const { length, height } = CLK_DIMENSIONS;
  const scale = 100; // centimetres per SVG unit; nose on the right
  const px = (x: number) => ((length - x) * scale).toFixed(1);
  const py = (y: number) => ((height - y) * scale).toFixed(1);
  const toPoints = (points: readonly Point2[]) => points.map(([x, y]) => `${px(x)},${py(y)}`).join(" ");
  const colour = CLK_PAINTS.find((option) => option.id === paint)?.color ?? "#111";
  const ground = height * scale;
  const lamp = CLK_FRONT.headlampOuterLobe;

  return (
    <svg
      className={`${styles.fallbackCar} ${revving ? styles.shaking : ""}`}
      viewBox={`-20 -10 ${length * scale + 40} ${ground + 20}`}
      aria-hidden="true"
    >
      <ellipse cx={length * scale / 2} cy={ground} rx={length * scale * 0.52} ry="6" fill="#000" opacity=".55" />
      <polygon points={toPoints(silhouettePolygon(4))} fill={colour} stroke="#000" strokeWidth="1" />
      <polygon points={toPoints(CLK_GREENHOUSE.sideGlass)} fill="#15181d" />
      {CLK_WHEELS.axles.map((axle) => {
        const cx = px(axle.x);
        const cy = py(CLK_WHEELS.hubY);
        const r = (axle.outerDiameter / 2) * scale;
        return (
          <g key={axle.axle}>
            <ellipse cx={cx} cy={cy} rx={axle.arch.rx * scale} ry={axle.arch.ry * scale} fill="#050505" />
            <circle cx={cx} cy={cy} r={r} fill="#1b1b1d" />
            <circle cx={cx} cy={cy} r={(CLK_WHEELS.beadSeatDiameter / 2) * scale} fill="#c3c7cc" />
            <circle cx={cx} cy={cy} r={r * 0.2} fill="#555" />
          </g>
        );
      })}
      <ellipse cx={px(0.2)} cy={py(lamp.y)} rx="12" ry={lamp.ry * scale * 0.8} fill={headlights ? "#fff6d8" : "#9aa0a6"} />
    </svg>
  );
}
