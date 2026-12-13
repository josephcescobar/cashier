import { useEffect, useRef } from "react";

// The front page's moving figure: a rosette of the kind a banknote's lathe
// work draws, the same line work as the masthead band. Each ring is one
// closed curve whose radius swells and shrinks a whole number of times round
// the circle; the rings drift against one another, so the weave never repeats
// itself exactly. Drawn on a canvas, in the page's own colours.

type Ring = {
  /** How many times the radius swells round the circle. */
  lobes: number;
  /** The ring's mean radius and how far it swells, as shares of the figure's. */
  radius: number;
  swell: number;
  /** Turns a minute, and which way. */
  speed: number;
  colour: string;
  width: number;
};

const CREAM = "241, 238, 226";
const BRASS = "201, 162, 74";
const RINGS: Ring[] = [
  { lobes: 12, radius: 0.8, swell: 0.16, speed: 0.5, colour: `rgba(${CREAM}, 0.55)`, width: 1.1 },
  { lobes: 12, radius: 0.8, swell: 0.16, speed: -0.5, colour: `rgba(${CREAM}, 0.55)`, width: 1.1 },
  { lobes: 18, radius: 0.62, swell: 0.2, speed: 0.8, colour: `rgba(${CREAM}, 0.4)`, width: 1 },
  { lobes: 18, radius: 0.62, swell: 0.2, speed: -0.8, colour: `rgba(${CREAM}, 0.4)`, width: 1 },
  { lobes: 7, radius: 0.42, swell: 0.3, speed: 1.2, colour: `rgba(${BRASS}, 0.8)`, width: 1.3 },
  { lobes: 7, radius: 0.42, swell: 0.3, speed: -1.2, colour: `rgba(${BRASS}, 0.8)`, width: 1.3 },
  { lobes: 24, radius: 0.93, swell: 0.045, speed: 0.3, colour: `rgba(${CREAM}, 0.3)`, width: 1 },
];
const STEPS = 720;

/** Draw the figure as it stands `seconds` in, to fill a square canvas of `size` pixels. */
function draw(ctx: CanvasRenderingContext2D, size: number, seconds: number): void {
  const half = size / 2;
  ctx.clearRect(0, 0, size, size);
  for (const ring of RINGS) {
    const turn = (seconds / 60) * ring.speed * Math.PI * 2;
    ctx.beginPath();
    for (let i = 0; i <= STEPS; i++) {
      const angle = (i / STEPS) * Math.PI * 2;
      const r = half * 0.98 * ring.radius * (1 + ring.swell * Math.cos(ring.lobes * angle + turn * ring.lobes));
      const x = half + r * Math.cos(angle + turn / 4);
      const y = half + r * Math.sin(angle + turn / 4);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = ring.colour;
    ctx.lineWidth = ring.width;
    ctx.stroke();
  }
  // The coin at its centre.
  ctx.beginPath();
  ctx.arc(half, half, half * 0.07, 0, Math.PI * 2);
  ctx.fillStyle = `rgb(${BRASS})`;
  ctx.fill();
}

export function Rosette() {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let size = 0;
    const fit = () => {
      // As sharp as the screen, whatever size the page gives the figure.
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      size = Math.round(el.clientWidth * scale);
      el.width = size;
      el.height = size;
      ctx.lineJoin = "round";
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.scale(1, 1);
    };
    const tick = (ms: number) => {
      draw(ctx, size, ms / 1000);
      // Someone who asked for less motion gets the figure, standing still.
      if (!still.matches) frame = requestAnimationFrame(tick);
    };
    const restart = () => {
      cancelAnimationFrame(frame);
      fit();
      frame = requestAnimationFrame(tick);
    };
    restart();
    window.addEventListener("resize", restart);
    still.addEventListener("change", restart);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", restart);
      still.removeEventListener("change", restart);
    };
  }, []);

  return <canvas ref={canvas} className="rosette" aria-hidden="true" />;
}
