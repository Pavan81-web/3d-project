import { useEffect, useRef } from "react";

/*
 * Soft, cloudy smoke that trails the mouse cursor.
 * Colours match the site's palette: warm amber, pale walnut and gunmetal.
 *
 * Rendered on a single 2D canvas with pre-baked, pre-tinted puff sprites,
 * so each frame is just a handful of drawImage calls. The loop sleeps when
 * there is nothing left to draw.
 */

const COLORS = [
  [201, 135, 90], // amber (accent)
  [224, 167, 124], // light walnut
  [243, 210, 180], // pale warm highlight
  [154, 163, 173], // gunmetal smoke
];
const SHAPES = 3; // random cloud shapes per colour
const SPRITE = 128; // sprite resolution in px
const MAX_PARTICLES = 420;

// Seeded random so the cloud shapes are stable between reloads.
function rng(seed) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

// Builds one cloudy puff: several overlapping soft blobs in a tight cluster.
function makePuff([r, g, b], seed) {
  const c = document.createElement("canvas");
  c.width = c.height = SPRITE;
  const ctx = c.getContext("2d");
  const rand = rng(seed);
  const half = SPRITE / 2;

  // Many faint blobs with a Gaussian-like falloff -> no visible edges.
  for (let i = 0; i < 14; i++) {
    const a = rand() * Math.PI * 2;
    const d = rand() * half * 0.3;
    const x = half + Math.cos(a) * d;
    const y = half + Math.sin(a) * d;
    const rad = half * (0.4 + rand() * 0.3);
    const grad = ctx.createRadialGradient(x, y, 0, x, y, rad);
    grad.addColorStop(0, `rgba(${r},${g},${b},0.16)`);
    grad.addColorStop(0.2, `rgba(${r},${g},${b},0.14)`);
    grad.addColorStop(0.4, `rgba(${r},${g},${b},0.09)`);
    grad.addColorStop(0.6, `rgba(${r},${g},${b},0.045)`);
    grad.addColorStop(0.8, `rgba(${r},${g},${b},0.012)`);
    grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  }
  return c;
}

// Large faint halo that softly follows the cursor.
function makeGlow() {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const ctx = c.getContext("2d");
  const grad = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  grad.addColorStop(0, "rgba(201,135,90,0.10)");
  grad.addColorStop(0.3, "rgba(201,135,90,0.06)");
  grad.addColorStop(0.6, "rgba(201,135,90,0.02)");
  grad.addColorStop(1, "rgba(201,135,90,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  return c;
}

export default function CursorSmoke() {
  const canvasRef = useRef();

  useEffect(() => {
    // Only for real mouse pointers, and never for reduced-motion users.
    if (
      !matchMedia("(pointer: fine)").matches ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;

    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    const sprites = COLORS.map((col, ci) =>
      Array.from({ length: SHAPES }, (_, si) => makePuff(col, 7 + ci * 31 + si * 97))
    );
    const glow = makeGlow();

    let w = 0;
    let h = 0;
    // Render at half resolution: the browser's upscaling (plus a small CSS
    // blur) makes the smoke naturally soft, and it is cheaper to draw.
    const RES = 0.5;
    const resize = () => {
      w = innerWidth;
      h = innerHeight;
      canvas.width = Math.ceil(w * RES);
      canvas.height = Math.ceil(h * RES);
      ctx.setTransform(RES, 0, 0, RES, 0, 0);
      ctx.imageSmoothingQuality = "high";
    };
    resize();

    const particles = [];
    const mouse = { x: -999, y: -999, px: -999, py: -999, gx: -999, gy: -999, inside: false };
    let glowAlpha = 0;
    let raf = 0;
    let last = performance.now();

    const spawn = (x, y, vx, vy) => {
      if (particles.length >= MAX_PARTICLES) particles.shift();
      // Mostly amber/walnut, with some gunmetal smoke mixed in.
      const roll = Math.random();
      const ci = roll < 0.45 ? 0 : roll < 0.72 ? 1 : roll < 0.78 ? 2 : 3;
      particles.push({
        x: x + (Math.random() - 0.5) * 30,
        y: y + (Math.random() - 0.5) * 30,
        vx: vx * 0.05 + (Math.random() - 0.5) * 14,
        vy: vy * 0.05 + (Math.random() - 0.5) * 14 - 10, // slight rise, like smoke
        size: 60 + Math.random() * 40,
        grow: 170 + Math.random() * 120,
        rot: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * 0.5,
        life: 0,
        maxLife: 2 + Math.random() * 1.6,
        alpha: 0.5 + Math.random() * 0.3,
        img: sprites[ci][(Math.random() * SHAPES) | 0],
        seed: Math.random() * 100,
      });
    };

    const frame = (now) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;

      ctx.clearRect(0, 0, w, h);
      // "screen" brightens gently and never blows out to white like "lighter".
      ctx.globalCompositeOperation = "screen";

      // Soft halo trails the cursor with a little lag.
      glowAlpha += ((mouse.inside ? 1 : 0) - glowAlpha) * Math.min(1, dt * 4);
      mouse.gx += (mouse.x - mouse.gx) * Math.min(1, dt * 6);
      mouse.gy += (mouse.y - mouse.gy) * Math.min(1, dt * 6);
      if (glowAlpha > 0.01) {
        ctx.globalAlpha = glowAlpha;
        ctx.drawImage(glow, mouse.gx - 220, mouse.gy - 220, 440, 440);
      }

      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.life += dt;
        if (p.life >= p.maxLife) {
          particles.splice(i, 1);
          continue;
        }
        const t = p.life / p.maxLife;

        // Gentle swirl so the smoke curls instead of moving in straight lines.
        const curl = Math.sin(p.seed + p.life * 1.6) * 12;
        p.x += (p.vx + curl) * dt;
        p.y += (p.vy - 10) * dt;
        p.vx *= 1 - dt * 1.6;
        p.vy *= 1 - dt * 1.6;
        p.rot += p.spin * dt;

        const size = p.size + p.grow * (1 - Math.pow(1 - t, 2));
        // Fade in quickly, fade out slowly.
        // Ease in and out so puffs appear and dissolve without popping.
        const fadeIn = Math.min(1, t * 4);
        const a = p.alpha * fadeIn * fadeIn * Math.pow(1 - t, 2);

        ctx.globalAlpha = a;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.drawImage(p.img, -size / 2, -size / 2, size, size);
        ctx.restore();
      }
      ctx.globalAlpha = 1;

      // Keep running while something is visible; otherwise sleep.
      if (particles.length || glowAlpha > 0.01 || mouse.inside) {
        raf = requestAnimationFrame(frame);
      } else {
        raf = 0;
        ctx.clearRect(0, 0, w, h);
      }
    };

    const wake = () => {
      if (!raf) {
        last = performance.now();
        raf = requestAnimationFrame(frame);
      }
    };

    const onMove = (e) => {
      const x = e.clientX;
      const y = e.clientY;
      if (!mouse.inside || mouse.px < -900) {
        mouse.px = mouse.gx = x;
        mouse.py = mouse.gy = y;
      }
      mouse.inside = true;
      mouse.x = x;
      mouse.y = y;

      // Emit puffs along the path so fast movements leave a continuous trail.
      const dx = x - mouse.px;
      const dy = y - mouse.py;
      const dist = Math.hypot(dx, dy);
      const steps = Math.min(10, Math.floor(dist / 10));
      const vx = dx * 60;
      const vy = dy * 60;
      for (let i = 1; i <= steps; i++) {
        const f = i / steps;
        spawn(mouse.px + dx * f, mouse.py + dy * f, vx, vy);
      }
      if (steps === 0 && Math.random() < 0.15) spawn(x, y, 0, 0);
      if (steps > 0) {
        mouse.px = x;
        mouse.py = y;
      }
      wake();
    };

    const onLeave = () => {
      mouse.inside = false;
    };

    addEventListener("resize", resize);
    addEventListener("pointermove", onMove, { passive: true });
    document.documentElement.addEventListener("mouseleave", onLeave);

    return () => {
      cancelAnimationFrame(raf);
      removeEventListener("resize", resize);
      removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("mouseleave", onLeave);
    };
  }, []);

  return <canvas ref={canvasRef} className="cursor-smoke" aria-hidden="true" />;
}
