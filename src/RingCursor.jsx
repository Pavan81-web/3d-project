import { useEffect, useRef } from "react";

/*
 * Custom cursor: a glowing dot that follows the mouse exactly, and a soft
 * ring that trails behind it. The ring grows over links and squeezes on
 * click. Only enabled for real mouse pointers.
 */
export default function RingCursor() {
  const ring = useRef();
  const dot = useRef();

  useEffect(() => {
    if (!matchMedia("(pointer: fine)").matches) return;
    const root = document.documentElement;
    root.classList.add("has-ring-cursor");

    const m = { x: innerWidth / 2, y: innerHeight / 2 };
    const r = { x: m.x, y: m.y, s: 1 };
    let target = 1;
    let visible = false;
    let raf;

    const onMove = (e) => {
      m.x = e.clientX;
      m.y = e.clientY;
      if (!visible) {
        visible = true;
        r.x = m.x;
        r.y = m.y;
        root.classList.add("cursor-visible");
      }
      const hover = e.target.closest?.("a, button, .feature, .spec, .card");
      target = hover ? (hover.matches("a, button") ? 1.9 : 1.35) : 1;
    };
    const onDown = () => (target *= 0.7);
    const onUp = () => (target /= 0.7);
    const onLeave = () => {
      visible = false;
      root.classList.remove("cursor-visible");
    };

    let last = performance.now();
    const tick = (now) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      const k = 1 - Math.pow(0.0004, dt); // ring follow smoothing
      r.x += (m.x - r.x) * k;
      r.y += (m.y - r.y) * k;
      r.s += (target - r.s) * (1 - Math.pow(0.002, dt));
      if (ring.current)
        ring.current.style.transform = `translate3d(${r.x}px, ${r.y}px, 0) translate(-50%, -50%) scale(${r.s})`;
      if (dot.current)
        dot.current.style.transform = `translate3d(${m.x}px, ${m.y}px, 0) translate(-50%, -50%)`;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    addEventListener("pointermove", onMove, { passive: true });
    addEventListener("pointerdown", onDown);
    addEventListener("pointerup", onUp);
    root.addEventListener("mouseleave", onLeave);
    return () => {
      cancelAnimationFrame(raf);
      root.classList.remove("has-ring-cursor", "cursor-visible");
      removeEventListener("pointermove", onMove);
      removeEventListener("pointerdown", onDown);
      removeEventListener("pointerup", onUp);
      root.removeEventListener("mouseleave", onLeave);
    };
  }, []);

  return (
    <>
      <div className="cursor-ring" ref={ring} aria-hidden="true" />
      <div className="cursor-dot" ref={dot} aria-hidden="true" />
    </>
  );
}
