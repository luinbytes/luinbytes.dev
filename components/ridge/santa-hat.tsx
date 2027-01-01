/** Pixel rows in the scene's 4px grid: `r` felt, `d` its shaded side, `w` trim and bobble, `s` their shade. */
const HAT = [
  "...........rrr....",
  ".........rrrrrr...",
  ".......rrrrrrddd..",
  ".....rrrrrrrd.dd..",
  "....rrrrrrrdd..ww.",
  "...rrrrrrrrdd.wwww",
  "..rrrrrrrrrdd.wwws",
  ".wwwwwwwwwwwww.ss.",
  "wwwwwwwwwwwwwws...",
  ".sswwwwwwwwsss....",
];
const TONES: Record<string, string> = { r: "#d8434e", d: "#a32c40", w: "#ffffff", s: "#c9bfe0" };

/** The hat on the home heading while it snows in December. */
export function SantaHat({ className }: { className: string }) {
  return (
    <svg className={className} viewBox={`0 0 ${HAT[0].length} ${HAT.length}`} shapeRendering="crispEdges" aria-hidden="true" data-hat="">
      {HAT.flatMap((row, y) => [...row].map((c, x) => c !== "." && <rect key={`${x} ${y}`} x={x} y={y} width="1" height="1" fill={TONES[c]} />))}
    </svg>
  );
}
