import { useId } from "react";

// Three-pointed star in a ring, drawn from scratch: each point is two facets so it reads as polished metal.
const TIP = 40;
const WAIST = 7.5;
const point = (radius: number, degrees: number) => {
  const angle = (degrees * Math.PI) / 180;
  return `${(radius * Math.cos(angle)).toFixed(2)},${(radius * Math.sin(angle)).toFixed(2)}`;
};
const FACETS = [-90, 30, 150].flatMap((tip) => [
  { points: `0,0 ${point(TIP, tip)} ${point(WAIST, tip - 60)}`, light: true },
  { points: `0,0 ${point(TIP, tip)} ${point(WAIST, tip + 60)}`, light: false },
]);

export function StarBadge({ size = 48, title, className }: { size?: number; title?: string; className?: string }) {
  const id = useId();
  const metal = `${id}-metal`;
  return (
    <svg
      data-star-badge=""
      className={className}
      width={size}
      height={size}
      viewBox="-50 -50 100 100"
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      <defs>
        <linearGradient id={metal} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f7f8fa" />
          <stop offset=".45" stopColor="#a9aeb6" />
          <stop offset=".55" stopColor="#d9dce1" />
          <stop offset="1" stopColor="#6d727a" />
        </linearGradient>
      </defs>
      <circle r="45" fill="none" stroke={`url(#${metal})`} strokeWidth="6" />
      {FACETS.map((facet) => (
        <polygon key={facet.points} points={facet.points} fill={`url(#${metal})`} opacity={facet.light ? 1 : 0.72} />
      ))}
    </svg>
  );
}
