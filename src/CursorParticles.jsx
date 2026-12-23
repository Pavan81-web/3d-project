import { useEffect, useRef } from "react";

/*
 * Interactive particle background.
 *
 *  - A field of glowing dust (gold / white / blue) twinkles behind the page.
 *    Dust near the cursor is pushed away with a little swirl and springs back.
 *  - Moving the cursor throws off a trail of sparkles that drift and fade.
 *
 * The canvas sits *behind* the 3D canvas, so the rifle always stays clean on
 * top of the effect.
 */

// Taken from the background (bg-ak47.svg) so the effect blends with it:
// warm amber / walnut glow with a touch of gunmetal steel.
const COLORS = [
  "201,135,90", // amber accent        #c9875a
  "224,167,124", // light walnut       #e0a77c
  "243,210,180", // pale warm cream    #f3d2b4
  "184,110,62", // deep copper
  "255,176,120", // ember highlight
  "154,163,173", // gunmetal steel     #9aa3ad
  "199,204,210", // silver
];
const WEIGHTS = [0.24, 0.2, 0.16, 0.12, 0.1, 0.1, 0.08];

function pickColor() {
  let r = Math.random();
  for (let i = 0; i < WEIGHTS.length; i++) {
    r -= WEIGHTS[i];
    if (r <= 0) return i;
  }
  return 0;
}

// Pre-rendered glow sprite per colour: a bright core with a soft halo.
function makeSprite(rgb) {
  const s = 64;
  const c = document.createElement("canvas");
  c.width = c.height = s;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, `rgba(255,240,225,1)`); // warm core, never pure white
  g.addColorStop(0.08, `rgba(${rgb},1)`);
  g.addColorStop(0.22, `rgba(${rgb},0.45)`);
  g.addColorStop(0.5, `rgba(${rgb},0.1)`);
  g.addColorStop(1, `rgba(${rgb},0)`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  return c;
}

export default function CursorParticles() {
  const canvasRef = useRef();

  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    const sprites = COLORS.map(makeSprite);
    const finePointer = matchMedia("(pointer: fine)").matches;

    let w = 0;
    let h = 0;
    const dpr = Math.min(devicePixelRatio || 1, 2);

    /* ---------------- dust field ---------------- */
    let dust = [];
    const buildDust = () => {
      const n = Math.round(Math.min(1100, (w * h) / 1300));
      dust = Array.from({ length: n }, () => {
        const depth = Math.random(); // 0 = far, 1 = near
        return {
          hx: Math.random() * w,
          hy: Math.random() * h,
          dx: 0,
          dy: 0,
          vx: 0,
          vy: 0,
          depth,
          size: 0.5 + depth * 1.3 + (Math.random() < 0.04 ? 1.4 : 0),
          ci: pickColor(),
          tw: Math.random() * Math.PI * 2, // twinkle phase
          ts: 0.6 + Math.random() * 1.8, // twinkle speed
          drift: (Math.random() - 0.5) * 6,
        };
      });
    };

    const resize = () => {
      w = innerWidth;
      h = innerHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      buildDust();
    };
    resize();

    /* ---------------- sparkles ---------------- */
    const sparks = [];
    const MAX_SPARKS = 700;
    const spawnSpark = (x, y, mvx, mvy) => {
      if (sparks.length >= MAX_SPARKS) sparks.shift();
      const a = Math.random() * Math.PI * 2;
      const sp = 30 + Math.random() * 150;
      sparks.push({
        x: x + (Math.random() - 0.5) * 8,
        y: y + (Math.random() - 0.5) * 8,
        vx: Math.cos(a) * sp + mvx * 0.12,
        vy: Math.sin(a) * sp + mvy * 0.12,
        life: 0,
        max: 0.9 + Math.random() * 1.2,
        size: 1.1 + Math.random() * 2.2,
        ci: pickColor(),
        seed: Math.random() * 10,
      });
    };

    /* ---------------- input ---------------- */
    const mouse = { x: -9999, y: -9999, px: 0, py: 0, vx: 0, vy: 0, active: false, last: 0 };

    const onMove = (e) => {
      const now = performance.now();
      const x = e.clientX;
      const y = e.clientY;
      if (!mouse.active) {
        mouse.px = x;
        mouse.py = y;
      }
      const dt = Math.max(1, now - mouse.last) / 1000;
      mouse.vx = (x - mouse.px) / dt;
      mouse.vy = (y - mouse.py) / dt;
      mouse.last = now;

      // Sparkles along the path, more when moving faster.
      const dist = Math.hypot(x - mouse.px, y - mouse.py);
      const n = Math.min(12, 1 + Math.floor(dist / 4));
      for (let i = 1; i <= n; i++) {
        const f = i / n;
        spawnSpark(mouse.px + (x - mouse.px) * f, mouse.py + (y - mouse.py) * f, mouse.vx, mouse.vy);
      }

      mouse.x = mouse.px = x;
      mouse.y = mouse.py = y;
      mouse.active = true;
    };
    const onLeave = () => {
      mouse.active = false;
      mouse.x = mouse.y = -9999;
    };

    /* ---------------- loop ---------------- */
    let raf;
    let last = performance.now();
    const R = 160; // cursor influence radius (px)

    const frame = (now) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      const t = now / 1000;

      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = "lighter";

      // Parallax: nearer dust moves more as you scroll.
      const sy = scrollY;
      const spring = 22;
      const damp = Math.pow(0.004, dt);

      for (const p of dust) {
        // Home position with slow drift and scroll parallax, wrapped on screen.
        let hx = (p.hx + t * p.drift) % w;
        if (hx < 0) hx += w;
        let hy = (p.hy - sy * (0.05 + p.depth * 0.25)) % h;
        if (hy < 0) hy += h;

        let x = hx + p.dx;
        let y = hy + p.dy;

        if (mouse.active) {
          const ox = x - mouse.x;
          const oy = y - mouse.y;
          const d2 = ox * ox + oy * oy;
          if (d2 < R * R) {
            const d = Math.sqrt(d2) + 0.001;
            const f = (1 - d / R) ** 2 * 3600 * dt;
            const nx = ox / d;
            const ny = oy / d;
            // Push outward + swirl around the cursor.
            p.vx += (nx - ny * 0.6) * f;
            p.vy += (ny + nx * 0.6) * f;
          }
        }

        p.vx = (p.vx - p.dx * spring * dt) * damp;
        p.vy = (p.vy - p.dy * spring * dt) * damp;
        p.dx += p.vx * dt;
        p.dy += p.vy * dt;
        x = hx + p.dx;
        y = hy + p.dy;

        // Dust glows brighter while it is being disturbed.
        const excite = Math.min(1, Math.hypot(p.vx, p.vy) / 260);
        const tw = 0.55 + 0.45 * Math.sin(t * p.ts + p.tw);
        ctx.globalAlpha = Math.min(1, (0.25 + p.depth * 0.45) * tw + excite * 0.6);
        const s = p.size * (6 + excite * 4);
        ctx.drawImage(sprites[p.ci], x - s / 2, y - s / 2, s, s);
      }

      for (let i = sparks.length - 1; i >= 0; i--) {
        const p = sparks[i];
        p.life += dt;
        if (p.life >= p.max) {
          sparks.splice(i, 1);
          continue;
        }
        const k = p.life / p.max;
        // Gentle drag + a lazy curl so the trail floats like dust in space.
        const curl = Math.sin(p.seed + p.life * 4) * 30;
        p.vx = (p.vx + curl * dt) * Math.pow(0.15, dt);
        p.vy = (p.vy - 8 * dt) * Math.pow(0.15, dt);
        p.x += p.vx * dt;
        p.y += p.vy * dt;

        const flicker = 0.75 + 0.25 * Math.sin(p.seed * 7 + p.life * 22);
        ctx.globalAlpha = Math.min(1, k * 14) * (1 - k) ** 1.2 * flicker;
        const s = p.size * 12 * (1 - k * 0.35);
        ctx.drawImage(sprites[p.ci], p.x - s / 2, p.y - s / 2, s, s);
      }

      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    addEventListener("resize", resize);
    if (finePointer) {
      addEventListener("pointermove", onMove, { passive: true });
      document.documentElement.addEventListener("mouseleave", onLeave);
    }
    return () => {
      cancelAnimationFrame(raf);
      removeEventListener("resize", resize);
      removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("mouseleave", onLeave);
    };
  }, []);

  return <canvas ref={canvasRef} className="cursor-particles" aria-hidden="true" />;
}
