import {
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { ContactShadows, Loader, useFBX, useProgress } from "@react-three/drei";
import Lenis from "lenis";
import * as THREE from "three";
import RingCursor from "./RingCursor.jsx";
import CursorParticles from "./CursorParticles.jsx";
import { scrollState } from "./scrollState.js";

/* ------------------------------------------------------------------ */
/*  Scroll state shared between the DOM and the 3D scene              */
/* ------------------------------------------------------------------ */
let lenis = null; // smooth-scroll instance (null when reduced motion is on)

const prefersReducedMotion = () =>
  typeof matchMedia !== "undefined" &&
  matchMedia("(prefers-reduced-motion: reduce)").matches;

// Smooth "expo out" easing used for anchor navigation.
const easeOutExpo = (t) => (t === 1 ? 1 : 1 - Math.pow(2, -10 * t));

const SECTIONS = [
  { id: "hero", label: "Intro" },
  { id: "origins", label: "Origins" },
  { id: "engineering", label: "Engineering" },
  { id: "specs", label: "Specs" },
  { id: "legacy", label: "Legacy" },
];

/*
 * Scroll choreography.
 * Keyframes sit at every half section: even indices are the "resting" pose
 * while a section is on screen, odd indices are the in-between moves that
 * make the transition feel cinematic (swoops, rolls, spins).
 *   pos:  [x, y, z]   rot: [x, y, z] (radians)   s: scale
 *   my:   y position used on narrow / mobile screens (x is forced to 0 there)
 */
const TAU = Math.PI * 2;
const KEYS = [
  // 0.0  Hero – centred, three-quarter view
  { pos: [0, 0.05, 0], rot: [0.08, -0.35, 0.02], s: 1, my: 0 },
  // 0.5  swoop toward the camera, muzzle turning to the viewer
  { pos: [0.6, 0.15, 1.1], rot: [0.2, -1.25, 0.25], s: 0.95, my: 0.9 },
  // 1.0  Origins – rests on the right
  { pos: [1.35, 0, -0.3], rot: [0.15, -1.05, 0.12], s: 0.85, my: 1.3 },
  // 1.5  dives behind the text and does a barrel roll across the screen
  { pos: [0, -0.15, -1.6], rot: [Math.PI, -0.2, 0], s: 0.8, my: 1.3 },
  // 2.0  Engineering – rests on the left, tilted to show the top
  { pos: [-1.35, 0.05, -0.2], rot: [TAU + 0.55, 0.65, -0.25], s: 0.9, my: 1.3 },
  // 2.5  rises and levels out
  { pos: [-0.5, 0.45, 0.4], rot: [TAU + 0.25, 0.25, 0], s: 1, my: 0.9 },
  // 3.0  Specs – perfect side profile
  { pos: [0, 0.55, 0.2], rot: [TAU, 0, 0], s: 1.05, my: 0.55 },
  // 3.5  lifts and starts to spin
  { pos: [0, 0.2, -0.5], rot: [TAU + 0.15, Math.PI, 0], s: 0.8, my: 0.8 },
  // 4.0  Legacy – completes the turn above the headline
  { pos: [0, 0.95, -0.4], rot: [TAU + 0.1, TAU - 0.35, 0], s: 0.7, my: 0.95 },
];

const smooth = (t) => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;

// Catmull-Rom spline: passes through every keyframe with no sharp corners.
const catmull = (p0, p1, p2, p3, t) => {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
};

// Sample a channel of KEYS at a fractional keyframe index.
const sample = (k, get) => {
  const n = KEYS.length - 1;
  const i = Math.min(Math.floor(k), n - 1);
  const t = k - i;
  const at = (j) => get(KEYS[THREE.MathUtils.clamp(j, 0, n)]);
  return catmull(at(i - 1), at(i), at(i + 1), at(i + 2), t);
};

const v3 = () => [0, 0, 0];
const target = { pos: v3(), rot: v3() };

/* ------------------------------------------------------------------ */
/*  3D                                                                */
/* ------------------------------------------------------------------ */
function Rifle() {
  const fbx = useFBX("/model/ak-47.fbx");
  const group = useRef();
  const { viewport } = useThree();

  // Normalise the model once: centre it and fit its longest side to 3 units.
  const { scale, offset } = useMemo(() => {
    fbx.scale.setScalar(1);
    fbx.position.set(0, 0, 0);
    fbx.rotation.set(0, 0, 0);
    fbx.updateMatrixWorld(true);

    const box = new THREE.Box3().setFromObject(fbx);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());

    fbx.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        mats.forEach((m) => {
          if (m.map) m.map.colorSpace = THREE.SRGBColorSpace;
          if ("shininess" in m) m.shininess = 40;
        });
      }
    });

    return {
      scale: 3 / Math.max(size.x, size.y, size.z),
      offset: center.negate(),
    };
  }, [fbx]);

  const velocity = useRef(0);
  const lastSection = useRef(0);
  const mountedAt = useRef(null);

  // Start below the frame, small and turned away, then glide into place.
  useLayoutEffect(() => {
    const g = group.current;
    g.position.set(0, -2.2, -1);
    g.rotation.set(0.6, -2.6, 0.3);
    g.scale.setScalar(0.25);
  }, []);

  useFrame((state, delta) => {
    if (!group.current) return;
    const g = group.current;
    const narrow = viewport.aspect < 1;
    const dt = Math.min(delta, 0.1);
    const time = state.clock.elapsedTime;
    if (mountedAt.current === null) mountedAt.current = time;
    // Hold the start pose briefly while the loader fades out.
    if (time - mountedAt.current < 0.5) return;
    // Softer damping during the first seconds for a slow, cinematic entrance.
    const intro = THREE.MathUtils.clamp((time - mountedAt.current - 0.5) / 2, 0, 1);

    // Ease inside each section so the rifle settles while you read,
    // but never fully stops while you scroll.
    const f = THREE.MathUtils.clamp(scrollState.section, 0, 4);
    const sec = Math.min(Math.floor(f), 3);
    const u = f - sec;
    const eased = sec + lerp(u, smooth(u), 0.65);
    const k = eased * 2; // fractional keyframe index

    for (let c = 0; c < 3; c++) {
      target.pos[c] = sample(k, (key) => key.pos[c]);
      target.rot[c] = sample(k, (key) => key.rot[c]);
    }
    let s = sample(k, (key) => key.s);

    if (narrow) {
      target.pos[0] = 0;
      target.pos[1] = sample(k, (key) => key.my);
      target.pos[2] = Math.min(target.pos[2], 0.3);
      s *= 0.46;
    }

    // Scroll velocity -> the rifle banks and pitches into the motion.
    const v = (scrollState.section - lastSection.current) / Math.max(dt, 1e-3);
    lastSection.current = scrollState.section;
    velocity.current = lerp(velocity.current, THREE.MathUtils.clamp(v, -3, 3), 1 - Math.pow(0.02, dt));
    const vel = velocity.current;
    scrollState.velocity = vel;

    // Idle float + mouse parallax for a "living" feel.
    const floatY = Math.sin(time * 0.9) * 0.04;
    const rx = target.rot[0] + scrollState.mouseY * 0.12 + vel * 0.06;
    const ry = target.rot[1] + scrollState.mouseX * 0.25;
    const rz = target.rot[2] + Math.sin(time * 0.6) * 0.015 - vel * 0.12;

    // Frame-rate independent smoothing (gentler during the entrance).
    const damp = 1 - Math.pow(lerp(0.12, 0.002, intro), dt);
    g.position.x = lerp(g.position.x, target.pos[0], damp);
    g.position.y = lerp(g.position.y, target.pos[1] + floatY, damp);
    g.position.z = lerp(g.position.z, target.pos[2], damp);
    g.rotation.x = lerp(g.rotation.x, rx, damp);
    g.rotation.y = lerp(g.rotation.y, ry, damp);
    g.rotation.z = lerp(g.rotation.z, rz, damp);
    g.scale.setScalar(lerp(g.scale.x, s * (1 + Math.abs(vel) * 0.02), damp));
  });

  return (
    <group ref={group}>
      <group scale={scale}>
        <primitive object={fbx} position={offset.toArray()} />
      </group>
    </group>
  );
}

function Lights() {
  const rim = useRef();
  useFrame(() => {
    // Warm rim light swings around as the user scrolls.
    if (!rim.current) return;
    const a = scrollState.progress * Math.PI * 2;
    rim.current.position.set(Math.cos(a) * 6, 2, Math.sin(a) * 6 - 2);
  });
  return (
    <>
      <ambientLight intensity={1.1} />
      <hemisphereLight args={["#f3d2b4", "#101215", 1.2]} />
      <directionalLight position={[3, 5, 4]} intensity={2.6} castShadow />
      <directionalLight ref={rim} color="#e0a77c" intensity={3} />
      <pointLight position={[-4, -1, 3]} color="#9aa3ad" intensity={8} />
    </>
  );
}

function Scene() {
  return (
    <Canvas
      className="scene"
      dpr={[1, 1.75]}
      camera={{ position: [0, 0, 5], fov: 40 }}
      gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
    >
      <Lights />
      <Suspense fallback={null}>
        <Rifle />
        <ContactShadows
          position={[0, -1.15, 0]}
          opacity={0.55}
          scale={8}
          blur={2.6}
          far={3}
          color="#000000"
        />
      </Suspense>
    </Canvas>
  );
}

/* ------------------------------------------------------------------ */
/*  DOM helpers                                                        */
/* ------------------------------------------------------------------ */

// Adds the "in" class to any .reveal element once it scrolls into view.
function useReveal(ready) {
  useEffect(() => {
    if (!ready) return;
    const els = document.querySelectorAll(".reveal");
    const io = new IntersectionObserver(
      (entries) =>
        entries.forEach((e) => {
          if (e.isIntersecting) e.target.classList.add("in");
        }),
      { threshold: 0.25 }
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [ready]);
}

// True once every asset (the FBX model) has finished loading.
function useReady() {
  const { active, progress } = useProgress();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!active && progress === 100 && !ready) {
      const t = setTimeout(() => setReady(true), 350);
      return () => clearTimeout(t);
    }
  }, [active, progress, ready]);
  return ready;
}

// Smooth (Lenis) scrolling + scroll progress, active section, nav and
// hero parallax. Everything that changes per-frame writes straight to the
// DOM through refs so React does not re-render while scrolling.
function useScroll() {
  const [active, setActive] = useState(0);
  const bar = useRef();
  const nav = useRef();
  const heroFx = useRef();
  const cue = useRef();

  useEffect(() => {
    let tops = [];
    let max = 1;
    let lastY = 0;
    let activeIdx = -1;

    // Measure section positions only when the layout changes.
    const measure = () => {
      tops = SECTIONS.map((s) => document.getElementById(s.id)?.offsetTop ?? 0);
      max = Math.max(1, document.documentElement.scrollHeight - innerHeight);
    };

    const onScroll = () => {
      const y = lenis ? lenis.scroll : scrollY;
      scrollState.progress = THREE.MathUtils.clamp(y / max, 0, 1);

      // Fractional section index based on the real section offsets.
      let f = SECTIONS.length - 1;
      for (let i = 0; i < tops.length - 1; i++) {
        if (y < tops[i + 1]) {
          f = i + Math.max(0, y - tops[i]) / (tops[i + 1] - tops[i]);
          break;
        }
      }
      scrollState.section = f;

      if (bar.current)
        bar.current.style.transform = `scaleX(${scrollState.progress})`;

      // Hide the nav while scrolling down, bring it back when scrolling up.
      if (nav.current) {
        const down = y > lastY + 2;
        const up = y < lastY - 2;
        if (down && y > 160) nav.current.classList.add("hide");
        else if (up || y < 160) nav.current.classList.remove("hide");
        nav.current.classList.toggle("solid", y > 40);
      }
      lastY = y;

      // Hero parallax: the big title drifts up slower and fades out.
      const h = Math.min(1, y / innerHeight);
      if (heroFx.current) {
        heroFx.current.style.transform = `translate3d(0, ${y * 0.35}px, 0) scale(${1 + h * 0.08})`;
        heroFx.current.style.opacity = String(1 - h * 1.2);
      }
      if (cue.current) cue.current.style.opacity = String(Math.max(0, 1 - y / 200));

      const idx = Math.min(SECTIONS.length - 1, Math.round(f));
      if (idx !== activeIdx) {
        activeIdx = idx;
        setActive(idx);
      }
    };

    const onMouse = (e) => {
      scrollState.mouseX = (e.clientX / innerWidth) * 2 - 1;
      scrollState.mouseY = (e.clientY / innerHeight) * 2 - 1;
      scrollState.mouseActive = true;
    };
    const onLeave = () => {
      scrollState.mouseActive = false;
    };
    document.documentElement.addEventListener("mouseleave", onLeave);

    // Smooth scrolling (skipped for users who prefer reduced motion).
    let raf;
    if (!prefersReducedMotion()) {
      // Speed limit: each wheel tick moves at most MAX_STEP px, and the scroll
      // target can only run MAX_LEAD ahead of what is on screen. A hard flick
      // therefore glides at a steady pace instead of racing past the 3D moves.
      const MAX_STEP = 70;
      const maxLead = () => innerHeight * 0.3;
      lenis = new Lenis({
        lerp: 0.07, // heavier, more cinematic glide
        wheelMultiplier: 0.7,
        smoothWheel: true,
        virtualScroll: (data) => {
          if (!data.event.type.includes("wheel") || !lenis) return true;
          let d = THREE.MathUtils.clamp(data.deltaY, -MAX_STEP, MAX_STEP);
          const lead = lenis.targetScroll - lenis.animatedScroll;
          const room = maxLead() - Math.abs(lead);
          if (Math.sign(d) === Math.sign(lead)) {
            // Same direction as current motion: only allow what fits.
            d = Math.sign(d) * Math.min(Math.abs(d), Math.max(room, 0.01));
          }
          data.deltaY = d;
          return true;
        },
      });
      lenis.on("scroll", onScroll);
      const loop = (t) => {
        lenis.raf(t);
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
    } else {
      addEventListener("scroll", onScroll, { passive: true });
    }

    const ro = new ResizeObserver(() => {
      measure();
      onScroll();
    });
    ro.observe(document.body);
    measure();
    onScroll();
    addEventListener("mousemove", onMouse, { passive: true });

    return () => {
      cancelAnimationFrame(raf);
      lenis?.destroy();
      lenis = null;
      ro.disconnect();
      removeEventListener("scroll", onScroll);
      removeEventListener("mousemove", onMouse);
      document.documentElement.removeEventListener("mouseleave", onLeave);
    };
  }, []);

  return { active, bar, nav, heroFx, cue };
}

// Number that counts up once it becomes visible.
function Counter({ to, suffix = "", decimals = 0, duration = 1800 }) {
  const ref = useRef();
  const [val, setVal] = useState(0);
  useEffect(() => {
    let raf;
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        io.disconnect();
        const start = performance.now();
        const tick = (now) => {
          const p = Math.min(1, (now - start) / duration);
          setVal(to * (1 - Math.pow(1 - p, 3)));
          if (p < 1) raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
      },
      { threshold: 0.5 }
    );
    io.observe(ref.current);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [to, duration]);
  return (
    <span ref={ref}>
      {val.toFixed(decimals)}
      {suffix}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/*  Page                                                               */
/* ------------------------------------------------------------------ */
export default function App() {
  const { active, bar, nav, heroFx, cue } = useScroll();
  const ready = useReady();
  useReveal(ready);

  // Lock scrolling until the model has loaded and the intro has played.
  useEffect(() => {
    document.documentElement.classList.toggle("is-loading", !ready);
    if (ready) lenis?.start();
    else lenis?.stop();
  }, [ready]);

  const go = (id) => (e) => {
    e.preventDefault();
    const el = document.getElementById(id);
    if (!el) return;
    if (lenis) lenis.scrollTo(el, { duration: 1.8, easing: easeOutExpo });
    else el.scrollIntoView({ behavior: "smooth" });
  };

  return (
    <>
      <div className="backdrop" />
      <CursorParticles />
      <Scene />
      <RingCursor />
      <Loader
        containerStyles={{ background: "#0b0c0e" }}
        barStyles={{ background: "#c9875a" }}
        dataStyles={{ fontFamily: "Inter, sans-serif", letterSpacing: "0.2em" }}
        dataInterpolation={(p) => `LOADING ${p.toFixed(0)}%`}
      />

      {/* Top bar */}
      <header className="nav" ref={nav}>
        <a href="#hero" className="logo" onClick={go("hero")}>
          AK<span>—</span>47
        </a>
        <nav>
          {SECTIONS.slice(1).map((s) => (
            <a
              key={s.id}
              href={`#${s.id}`}
              onClick={go(s.id)}
              className={SECTIONS[active].id === s.id ? "current" : ""}
            >
              {s.label}
            </a>
          ))}
        </nav>
        <div className="progress" ref={bar} />
      </header>

      {/* Side dots */}
      <aside className="dots">
        {SECTIONS.map((s, i) => (
          <a
            key={s.id}
            href={`#${s.id}`}
            onClick={go(s.id)}
            className={i === active ? "on" : ""}
            aria-label={s.label}
          >
            <span>{s.label}</span>
          </a>
        ))}
      </aside>

      <main>
        {/* HERO */}
        <section id="hero" className="panel hero">
          <div className="hero-fx" ref={heroFx}>
            <p className="eyebrow reveal">Avtomat Kalashnikova · Model 1947</p>
            <h1 className="reveal d1">
              <span className="outline">AK</span>-47
            </h1>
          </div>
          <div className="hero-bottom" ref={cue}>
            <p className="lead reveal d2">The rifle that defined a century.</p>
            <div className="scroll-cue reveal d3">
              <span>Scroll to explore</span>
              <i />
            </div>
          </div>
        </section>

        {/* ORIGINS */}
        <section id="origins" className="panel left">
          <div className="card">
            <span className="index reveal">01</span>
            <h2 className="reveal d1">Born from<br />the front line</h2>
            <p className="reveal d2">
              In 1941, Soviet tank sergeant <b>Mikhail Kalashnikov</b> was
              wounded in battle. While recovering in hospital, he listened to
              soldiers complain about their weapons — and began sketching a
              better one.
            </p>
            <p className="reveal d3">
              His design was finalised in <b>1947</b> and officially adopted
              by the Soviet Army in <b>1949</b>, giving the rifle its name:
              <em> Avtomat Kalashnikova</em>, model of '47.
            </p>
            <ul className="timeline reveal d4">
              <li><b>1941</b>Design work begins</li>
              <li><b>1947</b>Prototype finalised</li>
              <li><b>1949</b>Enters service</li>
            </ul>
          </div>
        </section>

        {/* ENGINEERING */}
        <section id="engineering" className="panel right">
          <div className="card">
            <span className="index reveal">02</span>
            <h2 className="reveal d1">Simplicity<br />as a weapon</h2>
            <p className="reveal d2">
              The AK-47 was built around one idea: it must work, anywhere.
              Loose tolerances, few moving parts and a robust long-stroke gas
              piston let it keep running through mud, sand and frost.
            </p>
            <div className="features">
              <div className="feature reveal d3">
                <h3>Stamped &amp; milled steel</h3>
                <p>Rugged receiver designed for mass production.</p>
              </div>
              <div className="feature reveal d4">
                <h3>Wooden furniture</h3>
                <p>Classic laminated stock, grip and handguard.</p>
              </div>
              <div className="feature reveal d5">
                <h3>Easy field strip</h3>
                <p>Disassembles by hand, with no special tools.</p>
              </div>
            </div>
          </div>
        </section>

        {/* SPECS */}
        <section id="specs" className="panel specs">
          <div className="specs-head">
            <span className="index reveal">03</span>
            <h2 className="reveal d1">Specifications</h2>
          </div>
          <div className="spec-grid">
            {[
              ["Cartridge", "7.62×39", "mm"],
              ["Weight", "3.47", "kg"],
              ["Length", "880", "mm"],
              ["Barrel", "415", "mm"],
              ["Rate of fire", "600", "rpm"],
              ["Magazine", "30", "rounds"],
            ].map(([k, v, u], i) => (
              <div key={k} className={`spec reveal d${i + 1}`}>
                <span className="k">{k}</span>
                <span className="v">
                  {v}
                  <small>{u}</small>
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* LEGACY */}
        <section id="legacy" className="panel legacy">
          <span className="index reveal">04</span>
          <h2 className="reveal d1">A global legacy</h2>
          <p className="lead reveal d2">
            More than seventy years later, the Kalashnikov remains the most
            widely produced rifle in history.
          </p>
          <div className="stats">
            <div className="stat reveal d3">
              <b><Counter to={100} suffix="M+" /></b>
              <span>Kalashnikov-pattern rifles made</span>
            </div>
            <div className="stat reveal d4">
              <b><Counter to={75} suffix="+" /></b>
              <span>Years in production</span>
            </div>
            <div className="stat reveal d5">
              <b><Counter to={1} /></b>
              <span>National flag it appears on</span>
            </div>
          </div>
        </section>
      </main>

      <footer className="footer">
        <span>AK-47 · An interactive 3D study</span>
        <a href="#hero" className="to-top" onClick={go("hero")}>
          Back to top <i>↑</i>
        </a>
        <span>Built with React Three Fiber</span>
      </footer>
    </>
  );
}
