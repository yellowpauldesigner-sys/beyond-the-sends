import { useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { KemetScene, pickQuality } from './scene';
import { HOLD, P_END } from './camera';

gsap.registerPlugin(ScrollTrigger);
try { history.scrollRestoration = 'manual'; } catch { /* not available */ }
window.scrollTo(0, 0);

const maxScroll = () => document.documentElement.scrollHeight - window.innerHeight;
/** Scroll to a point of the story given in timeline units (0 … P_END). */
const scrollToP = (p: number, smooth = true) => window.scrollTo({ top: Math.max(2, (p / P_END) * maxScroll()), behavior: smooth ? 'smooth' : 'auto' });

const PROMISES = ['Private experience', 'Expert-led discovery', 'Curated itinerary'];
const P_RETURN = 1.27 + HOLD;

/**
 * One master timeline in story units (0 → P_END) drives both the 3D scene and the HTML layer.
 * Its last frame is identical to its first, so the page loops.
 */
function buildTimeline(root: HTMLElement, scene: KemetScene, reduced: boolean) {
  const $ = (s: string) => root.querySelectorAll(s);
  const H = HOLD;
  const state = { p: 0 };
  const tl = gsap.timeline({ paused: true, defaults: { ease: 'none' }, onUpdate: () => scene.setProgress(state.p) });
  const show = (sel: string, at: number, dur: number, stag: number) =>
    tl.fromTo($(sel), { autoAlpha: 0, y: 34 }, { autoAlpha: 1, y: 0, duration: dur, stagger: stag, ease: 'power2.out', immediateRender: false }, at);
  const hide = (sel: string, at: number, dur: number, stag = 0) =>
    tl.to($(sel), { autoAlpha: 0, y: -22, duration: dur, stagger: stag, ease: 'power1.in', immediateRender: false }, at);
  const fade = (sel: string, to: number, at: number, dur = 0.035) => tl.to($(sel), { opacity: to, duration: dur, ease: 'sine.inOut' }, at);
  gsap.set($('.legacy .sf, .final .sf, .return .sf'), { autoAlpha: 0, y: 34 });
  gsap.set($('.stone .w'), { autoAlpha: 0 });

  // the triangle of chapter 03
  const tri = $('.tri'), shape = $('.tri-shape'), labels = Array.from($('.tri-label'));
  gsap.set(tri, { xPercent: -50, yPercent: -50, autoAlpha: 0, scale: 0.84, y: 26 });
  gsap.set(shape, { rotation: 0, transformOrigin: '50% 66.667%' });   // spins in the plane, about its centroid
  const uline = (sel: string, on: number, off: number) => {
    tl.fromTo($(sel), { scaleX: 0, transformOrigin: '0% 50%' }, { scaleX: 1, duration: 0.03, ease: 'power3.out', immediateRender: false }, on);
    tl.to($(sel), { scaleX: 0, transformOrigin: '100% 50%', duration: 0.025, ease: 'power2.in', immediateRender: false }, off);
  };
  gsap.set($('.ul'), { scaleX: 0 });
  gsap.set(labels, { xPercent: -50, autoAlpha: 0, y: 16 });
  const labelIn = (i: number, at: number, dur: number) =>
    tl.fromTo(labels[i], { autoAlpha: 0, y: 16, filter: 'blur(6px)' }, { autoAlpha: 1, y: 0, filter: 'blur(0px)', duration: dur, ease: 'power3.out', immediateRender: false }, at);
  const labelOut = (i: number, at: number, dur: number) =>
    tl.to(labels[i], { autoAlpha: 0, y: -12, filter: 'blur(6px)', duration: dur, ease: 'power2.in', immediateRender: false }, at);

  if (!reduced) {
    tl.to(state, { p: P_END, duration: P_END }, 0);

    // shading follows the chapters, so the copy always sits on a readable ground
    gsap.set($('.shade-sky'), { opacity: 1 }); gsap.set($('.shade-dark, .shade-deep'), { opacity: 0 }); gsap.set($('.shade-foot'), { opacity: 0.5 });
    fade('.shade-sky', 0, 0.28); fade('.shade-dark', 1, 0.28); fade('.shade-foot', 0, 0.1, 0.06);
    fade('.shade-deep', 1, 0.355); fade('.shade-deep', 0, 0.455);
    fade('.shade-sky', 1, 0.72); fade('.shade-dark', 0, 0.72); fade('.shade-foot', 1, 0.735);
    fade('.shade-sky', 0, 0.9); fade('.shade-dark', 1, 0.9);
    fade('.shade-dark', 0, 1.345 + H); fade('.shade-sky', 1, 1.345 + H); fade('.shade-foot', 0.5, 1.345 + H);

    hide('.hero .sf', 0.012, 0.055, 0.005);
    tl.fromTo($('.stone .w'), { autoAlpha: 0, yPercent: 45, filter: 'blur(10px)' }, { autoAlpha: 1, yPercent: 0, filter: 'blur(0px)', duration: 0.034, stagger: 0.007, ease: 'power2.out', immediateRender: false }, 0.372);
    tl.to($('.stone .w'), { autoAlpha: 0, yPercent: -30, filter: 'blur(8px)', duration: 0.028, stagger: 0.004, ease: 'power1.in', immediateRender: false }, 0.452);
    uline('.ul-story', 0.735, 0.885);
    uline('.ul-journey', 0.905, 1.03 + H);
    show('.legacy .sf', 0.752, 0.04, 0.008);
    hide('.legacy .sf', 0.868, 0.03, 0.004);
    show('.final .sf', 0.94, 0.04, 0.007);

    // 03 — the triangle rises, then turns once for every promise
    tl.to(tri, { autoAlpha: 1, scale: 1, y: 0, duration: 0.034, ease: 'power3.out' }, 0.968);
    labelIn(0, 0.992, 0.024);
    labelOut(0, 1.04, 0.016);
    tl.to(shape, { rotation: 360, duration: 0.05, ease: 'power3.inOut' }, 1.034);
    labelIn(1, 1.062, 0.022);
    labelOut(1, 1.102, 0.016);
    tl.to(shape, { rotation: 720, duration: 0.05, ease: 'power3.inOut' }, 1.096);
    labelIn(2, 1.124, 0.022);
    labelOut(2, 1.166, 0.016);
    tl.to(tri, { autoAlpha: 0, scale: 1.08, y: -18, duration: 0.024, ease: 'power2.in' }, 1.168);
    hide('.final .sf', 1.03 + H, 0.03, 0.004);

    // the cut back to the pyramid happens behind a wall of sand
    tl.fromTo($('.sandveil'), { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.035, immediateRender: false }, 1.1 + H);
    tl.to($('.sandveil'), { autoAlpha: 0, duration: 0.05, immediateRender: false }, 1.18 + H);
    show('.return .sf', 1.215 + H, 0.04, 0.008);
    hide('.return .sf', 1.325 + H, 0.03, 0.004);
    show('.hero .sf', 1.345 + H, 0.035, 0.004);
  } else {
    // Static architectural states, cross-faded through a soft veil — no fly-throughs, no turning.
    const veil = $('.veil');
    const cut = (at: number, to: number) => {
      tl.to(veil, { autoAlpha: 1, duration: 0.03 }, at - 0.03).set(state, { p: to }, at).to(veil, { autoAlpha: 0, duration: 0.03 }, at);
    };
    tl.set(state, { p: 0 }, 0);
    hide('.hero .sf', 0.2, 0.04);
    cut(0.28, 0.42);
    tl.fromTo($('.stone .w'), { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.04, immediateRender: false }, 0.31);
    tl.to($('.stone .w'), { autoAlpha: 0, duration: 0.03, immediateRender: false }, 0.5);
    cut(0.57, 0.8);
    uline('.ul-story', 0.585, 0.8);
    uline('.ul-journey', 0.87, 1.25);
    show('.legacy .sf', 0.6, 0.04, 0);
    hide('.legacy .sf', 0.78, 0.03);
    cut(0.85, 1);
    show('.final .sf', 0.88, 0.04, 0);
    tl.to(tri, { autoAlpha: 1, scale: 1, y: 0, duration: 0.03 }, 0.9);
    [0, 1, 2].forEach((i) => {
      tl.fromTo(labels[i], { autoAlpha: 0, y: 0 }, { autoAlpha: 1, y: 0, duration: 0.02, immediateRender: false }, 0.93 + i * 0.09);
      tl.to(labels[i], { autoAlpha: 0, duration: 0.02, immediateRender: false }, 0.93 + i * 0.09 + 0.065);
    });
    tl.to(tri, { autoAlpha: 0, duration: 0.03 }, 1.2);
    hide('.final .sf', 1.24, 0.03);
    cut(1.31, P_RETURN);
    show('.return .sf', 1.34, 0.04, 0);
    hide('.return .sf', 1.47, 0.03);
    cut(1.52, P_END);
    show('.hero .sf', 1.53, 0.035, 0);
    tl.to({}, { duration: 0.001 }, P_END - 0.001);
  }
  return tl;
}

function App() {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const root = rootRef.current!, canvas = canvasRef.current!;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    root.classList.toggle('reduced', reduced);
    root.querySelectorAll<HTMLElement>('.in').forEach((el, i) => el.style.setProperty('--i', String(i)));
    const num = root.querySelector<HTMLElement>('.pre-num')!;
    const scene = new KemetScene(canvas, pickQuality());
    let dead = false;
    let tl: gsap.core.Timeline | null = null;
    let st: ScrollTrigger | null = null;
    let snap = false;
    const holo = { t: 0 };
    let target = 0, cur = 0;        // scroll progress 0 … 1, and its smoothed follower
    const onMove = (e: PointerEvent) => scene.setPointer((e.clientX / innerWidth) * 2 - 1, (e.clientY / innerHeight) * 2 - 1);
    const onLeave = () => scene.releasePointer();
    const STOPS = [0, 0.07, 0.2, 0.3, 0.42, 1.085, 0.74, 0.8, 1.0, P_RETURN];
    const onKey = (e: KeyboardEvent) => { if (/^[0-9]$/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
      // jumping by keyboard also skips the intro
      const pre = root.querySelector('.pre');
      gsap.killTweensOf([pre, holo]);
      gsap.set(pre, { autoAlpha: 0 }); scene.setHolo(1);
      document.documentElement.classList.add('skip-intro');
      snap = true; scrollToP(STOPS[+e.key], false);
    } };
    // At the very top there is nothing left to scroll, so an upward wheel wraps to the end of the loop.
    const onWheel = (e: WheelEvent) => { if (e.deltaY < 0 && window.scrollY <= 0) window.scrollTo(0, maxScroll() * 0.999); };
    const tick = (_t: number, dtMs: number) => {
      if (!tl) return;
      let d = target - cur;
      d -= Math.round(d);             // shortest way round the loop, so the seam is crossed without rewinding
      if (Math.abs(d) < 1e-6) return;
      cur += snap ? d : d * (1 - Math.exp(-(Math.min(dtMs, 100) / 1000) * (reduced ? 9 : 4.2)));
      snap = false;
      cur -= Math.floor(cur);
      tl.progress(cur);
    };

    (async () => {
      try {
        if (document.fonts && document.fonts.ready) await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 2500))]);
        await scene.init((f) => {
          num.textContent = Math.round(f * 100) + '%';
        }, reduced);
      } catch (err: any) {
        root.querySelector('.pre-err')!.textContent = 'This experience needs WebGL 2. ' + (err && err.message ? err.message : '');
        return;
      }
      if (dead) return;
      if ((globalThis as any).__KEMET_CAPTURE__) {
        root.classList.add('capture');
        document.body.style.cssText = 'background:#ff00ff;overflow:hidden';
        scene.capture = { p: 0, tile: 0 };
        scene.setHolo(1);
        scene.resize();
        scene.start();
        window.addEventListener('keydown', (e) => {
          const c = scene.capture!;
          if (e.key === '1') c.p = 0; if (e.key === '2') c.p = 0.82; if (e.key === '3') c.p = 1;
          if (/^[4-9]$/.test(e.key)) c.tile = +e.key - 4;
        });
        return;
      }
      scene.start();
      document.documentElement.classList.add('ready');
      window.scrollTo(0, 0);
      tl = buildTimeline(root, scene, reduced);
      st = ScrollTrigger.create({
        trigger: root.querySelector('.scroll-track'), start: 'top top', end: 'bottom bottom',
        onUpdate: (self) => {
          target = self.progress;
          // infinite scroll: the last frame equals the first, so jump across the seam
          if (self.progress >= 0.9996 && self.direction > 0) { window.scrollTo(0, 2); target = 0; }
          else if (self.progress <= 0 && self.direction < 0) { window.scrollTo(0, maxScroll() * 0.999); target = 0.999; }
        },
      });
      gsap.ticker.add(tick);
      window.addEventListener('pointermove', onMove, { passive: true });
      document.documentElement.addEventListener('pointerleave', onLeave);
      window.addEventListener('keydown', onKey);
      window.addEventListener('wheel', onWheel, { passive: true });
      // Reveal: the preloader's blue thins out into a hologram of the scene — a gridded projection that sweeps
      // outward from the pyramid — and a second front turns the projection into stone, sand and sky.
      if (reduced) {
        scene.setHolo(1);
        gsap.to(root.querySelector('.pre'), { autoAlpha: 0, duration: 1.2, ease: 'power2.inOut' });
        document.documentElement.classList.add('skip-intro');
      } else if ((globalThis as any).__KEMET_HOLO_TEST__) {
        gsap.set(root.querySelector('.pre'), { autoAlpha: 0 });
        window.addEventListener('keydown', (e) => { if (/^[0-9]$/.test(e.key)) { e.stopImmediatePropagation(); scene.setHolo(+e.key / 10); } }, true);
      } else {
        gsap.to(root.querySelector('.pre-in'), { autoAlpha: 0, y: -14, duration: 0.6, ease: 'power2.in' });
        gsap.to(root.querySelector('.pre'), { autoAlpha: 0, duration: 1.0, delay: 0.35, ease: 'sine.inOut' });
        gsap.to(holo, { t: 1, duration: 4.4, delay: 0.5, ease: 'none', onUpdate: () => scene.setHolo(holo.t), onComplete: () => scene.setHolo(1) });
      }
      document.documentElement.classList.add('revealed');   // header + hero copy rise in (CSS)
      ScrollTrigger.refresh();
    })();

    return () => {
      dead = true;
      gsap.ticker.remove(tick);
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('wheel', onWheel);
      if (st) st.kill();
      if (tl) tl.kill();
      scene.dispose();
    };
  }, []);

  const go = (p: number) => (e: React.MouseEvent) => { e.preventDefault(); scrollToP(p); };
  const words = (t: string) => t.split(' ').map((w, i, a) => <span className="w" key={i}>{w}{i < a.length - 1 ? ' ' : ''}</span>);
  const Label = ({ n, name }: { n: string; name: string }) => <p className="label tl sf"><span className="in">{n} — <i>{name}</i></span></p>;

  return (
    <div ref={rootRef} className="kemet">
      <canvas ref={canvasRef} className="gl" aria-hidden="true" />
      <div className="sandveil" aria-hidden="true" />
      <div className="shade shade-sky" aria-hidden="true" />
      <div className="shade shade-dark" aria-hidden="true" />
      <div className="shade shade-foot" aria-hidden="true" />
      <div className="shade shade-deep" aria-hidden="true" />
      <div className="veil" aria-hidden="true" />

      <div className="ui">
        <header className="bar">
          <a className="logo in" href="#top" onClick={go(0)} aria-label="KEMET — back to the beginning">
            <img src="assets/kemet-logo.svg" width="72" height="28" alt="KEMET" />
          </a>
          <div className="bar-r">
            <nav className="nav in" aria-label="Primary">
              <a href="#journey" onClick={go(1)}>The Journey<i className="ul ul-journey" /></a>
              <a href="#story" onClick={go(0.8)}>Our Story<i className="ul ul-story" /></a>
            </nav>
            <div className="btns in">
              <a className="btn btn-w" href="#return" onClick={go(P_RETURN)}>Explore Egypt</a>
              <button className="btn btn-g" type="button">Menu</button>
            </div>
          </div>
        </header>

        <section className="chapter hero" aria-label="The Beginning">
          <Label n="01" name="The Beginning" />
          <p className="label tr sf"><span className="in">Giza Plateau / Egypt</span></p>
          <div className="foot">
            <h1 className="headline">
              <span className="l1 sf"><span className="in">Beyond</span></span>
              <span className="l2 sf"><span className="in">the sands of time</span></span>
            </h1>
            <div className="aside">
              <p className="lede sf"><span className="in">An intimate journey through the monuments, mysteries and enduring legacy of ancient Egypt.</span></p>
              <div className="sf"><span className="in"><a className="btn btn-w btn-lg" href="#story" onClick={go(0.42)}>Discover the journey</a></span></div>
            </div>
          </div>
        </section>

        <section className="chapter stone" aria-label="Every stone holds a story">
          <h2 className="headline center">
            <span className="l1">{words('Every stone')}</span>
            <span className="l2">{words('holds a story.')}</span>
          </h2>
        </section>

        <section className="chapter legacy" aria-label="The Legacy" id="story">
          <p className="label tl sf">02 — <i>The Legacy</i></p>
          <div className="foot">
            <h2 className="headline">
              <span className="l1 sf">Walk through</span>
              <span className="l2 sf">centuries.</span>
            </h2>
            <div className="aside">
              <p className="label sf">— The Art of Eternity</p>
              <p className="lede sf">Discover the stories behind Egypt’s most extraordinary monuments, from the pyramids of Giza to the sacred temples of the Nile.</p>
            </div>
          </div>
        </section>

        <section className="chapter final" aria-label="The Journey" id="journey">
          <p className="label tl sf">03 — <i>The Journey</i></p>
          <div className="tri" aria-live="polite">
            <div className="tri-shape">
              <svg viewBox="0 0 346 269" fill="none" aria-hidden="true"><path d="M0.9 268.5L173 0.9L345.1 268.5H0.9Z" stroke="#fff" strokeWidth="1" vectorEffect="non-scaling-stroke" strokeLinejoin="miter" /></svg>
            </div>
            {PROMISES.map((t) => <p className="tri-label" key={t}>{t}</p>)}
          </div>
          <div className="foot">
            <h2 className="headline">
              <span className="l1 sf">History is closer</span>
              <span className="l2 sf">than you think.</span>
            </h2>
            <div className="aside">
              <p className="lede sf">Experience ancient Egypt through a carefully curated private journey, guided by those who know its stories best.</p>
              <div className="sf"><a className="btn btn-w" href="#return" onClick={go(P_RETURN)}>Explore the journey</a></div>
            </div>
          </div>
        </section>

        <section className="chapter return" aria-label="The Return" id="return">
          <p className="label tl sf">04 — <i>The Return</i></p>
          <p className="label tr sf">Keep scrolling — the sands begin again ↓</p>
          <div className="foot">
            <h2 className="headline">
              <span className="l1 sf">Where the story ends,</span>
              <span className="l2 sf">yours begins.</span>
            </h2>
            <div className="aside">
              <p className="label sf">— Cairo · Luxor · Aswan</p>
              <p className="lede sf">Nine days along the Nile with a private Egyptologist — from the plateau of Giza to the temples of Luxor and Aswan, at the pace of the river.</p>
              <div className="sf"><a className="btn btn-w" href="#return" onClick={(e) => e.preventDefault()}>Begin your journey</a></div>
            </div>
          </div>
        </section>
      </div>

      <div className="pre" role="status" aria-live="polite">
        <div className="pre-in">
          <span className="pre-num">0%</span>
          <span className="pre-text">Loading</span>
          <span className="pre-err" />
        </div>
      </div>

      <div className="scroll-track" id="top" />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
