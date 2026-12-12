/**
 * Product landing page (/). Dependency-free vanilla TypeScript kept well under
 * the 10 kB JS budget so visitors load a fast page without React or Three.js.
 */
import '@fontsource/space-grotesk/400.css';
import '@fontsource/space-grotesk/500.css';
import '@fontsource/space-grotesk/600.css';
import '@fontsource/space-grotesk/700.css';
import '@fontsource/jetbrains-mono/400.css';
import './landing.css';

type Os = 'windows' | 'mac' | 'linux';
type GeomKey = 'bt8' | 'rma57i09' | 'cone';
type NoseKey = 'vonkarman' | 'lvhaack' | 'secant' | 'power';
type DragPt = readonly [number, number, number, number];

const OS_NAMES: Record<Os, string> = { windows: 'Windows', mac: 'macOS', linux: 'Linux' };

/** Verified Matrix A curves: [Mach, SU2 8.5.0, Astraea 0.15 RANS, Classic v0.14]. */
export const DRAG_DATASETS: Record<GeomKey, ReadonlyArray<DragPt>> = {
  bt8: [
    [0.8, 0.129, 0.1111, 0.1111],
    [0.9, 0.1454, 0.119, 0.1111],
    [0.95, 0.1865, 0.1688, 0.1213],
    [0.975, 0.2193, 0.2051, 0.1374],
    [1, 0.2455, 0.2284, 0.1534],
    [1.025, 0.2483, 0.2417, 0.1704],
    [1.05, 0.2439, 0.2475, 0.1923],
    [1.2, 0.2198, 0.2232, 0.183],
    [1.4, 0.1983, 0.2004, 0.1695],
    [2, 0.1594, 0.157, 0.137],
  ],
  rma57i09: [
    [0.8, 0.1087, 0.1073, 0.1073],
    [0.9, 0.1101, 0.1136, 0.1073],
    [0.95, 0.1203, 0.1538, 0.1188],
    [0.975, 0.153, 0.1835, 0.1335],
    [1, 0.2081, 0.2034, 0.1481],
    [1.025, 0.2135, 0.216, 0.1633],
    [1.05, 0.2119, 0.2217, 0.1841],
    [1.2, 0.1987, 0.2072, 0.1761],
    [1.4, 0.1855, 0.1908, 0.1632],
    [2, 0.1567, 0.1537, 0.1317],
  ],
  cone: [
    [0.8, 0.1055, 0.1151, 0.1151],
    [0.95, 0.1705, 0.1623, 0.126],
    [0.975, 0.193, 0.1897, 0.1522],
    [1, 0.224, 0.215, 0.1783],
    [1.025, 0.2486, 0.2318, 0.207],
    [1.05, 0.2558, 0.2375, 0.2375],
    [1.2, 0.2286, 0.2222, 0.2222],
    [1.4, 0.208, 0.2061, 0.2061],
  ],
};

const NOSE_FN: Record<NoseKey, (x: number) => number> = {
  vonkarman: (x) => {
    const t = Math.acos(1 - 2 * x);
    return Math.sqrt(Math.max(0, (t - 0.5 * Math.sin(2 * t)) / Math.PI));
  },
  lvhaack: (x) => {
    const t = Math.acos(1 - 2 * x);
    const s = Math.sin(t);
    return Math.sqrt(Math.max(0, (t - 0.5 * Math.sin(2 * t) + (s * s * s) / 3) / Math.PI));
  },
  secant: (x) => {
    const rho = 40.4;
    const a = Math.atan(0.1) - Math.acos(Math.hypot(5, 0.5) / (2 * rho));
    const y = Math.sqrt(Math.max(0, rho * rho - (rho * Math.cos(a) - 5 * x) ** 2)) + rho * Math.sin(a);
    return Math.max(0, y * 2);
  },
  power: (x) => Math.pow(x, 0.55),
};

/** Best-effort desktop OS of the visitor; null on phones, tablets and unknowns. */
export function detectOs(ua: string, platform: string): Os | null {
  const s = `${platform} ${ua}`.toLowerCase();
  if (/android|iphone|ipad|ipod/.test(s)) return null;
  if (s.includes('win')) return 'windows';
  if (s.includes('mac')) return 'mac';
  if (s.includes('linux') || s.includes('x11')) return 'linux';
  return null;
}

/** Piecewise-linear interpolation on a verified Matrix A drag table. */
export function interpolateDrag(pts: ReadonlyArray<DragPt>, mach: number) {
  const last = pts[pts.length - 1];
  if (mach <= pts[0][0]) return { mach: pts[0][0], su2: pts[0][1], rans: pts[0][2], classic: pts[0][3] };
  if (mach >= last[0]) return { mach: last[0], su2: last[1], rans: last[2], classic: last[3] };
  for (let i = 0; i < pts.length - 1; i++) {
    const [m0, s0, r0, c0] = pts[i];
    const [m1, s1, r1, c1] = pts[i + 1];
    if (mach <= m1) {
      const t = (mach - m0) / (m1 - m0);
      return { mach, su2: s0 + (s1 - s0) * t, rans: r0 + (r1 - r0) * t, classic: c0 + (c1 - c0) * t };
    }
  }
  return { mach: last[0], su2: last[1], rans: last[2], classic: last[3] };
}

const $ = <T extends Element>(s: string, r: ParentNode = document) => r.querySelector<T>(s);
const $$ = <T extends Element>(s: string, r: ParentNode = document) => [...r.querySelectorAll<T>(s)];

function nosePath(fn: (x: number) => number): string {
  const top: string[] = [];
  const bot: string[] = [];
  for (let i = 0; i <= 32; i++) {
    const u = i / 32;
    const x = (26 + u * 224).toFixed(1);
    const dy = fn(u) * 32;
    top.push(`${i ? 'L' : 'M'}${x} ${(45 - dy).toFixed(1)}`);
    bot.unshift(`L${x} ${(45 + dy).toFixed(1)}`);
  }
  return `${top.join(' ')} ${bot.join(' ')} Z`;
}

function init(): void {
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const os = detectOs(navigator.userAgent, nav.userAgentData?.platform ?? navigator.platform ?? '');
  if (os) {
    $$<HTMLElement>('[data-download-label]').forEach((el) => (el.textContent = `Download for ${OS_NAMES[os]}`));
    const card = $<HTMLElement>(`.dl[data-os="${os}"]`);
    if (card) {
      card.classList.add('dl-yours');
      const pill = $<HTMLElement>('[data-os-pill]', card);
      if (pill) pill.textContent = 'Your OS';
    }
  }

  const bar = $<HTMLElement>('[data-scroll-bar]');
  const navLinks = $$<HTMLAnchorElement>('[data-nav]');
  let raf = 0;
  const onScroll = () => {
    if (raf || !bar) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      const max = Math.max(1, document.documentElement.scrollHeight - innerHeight);
      bar.style.transform = `scaleX(${Math.min(1, Math.max(0, scrollY / max))})`;
    });
  };
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  const reveals = $$<HTMLElement>('.reveal');
  if ('IntersectionObserver' in window) {
    const spy = new IntersectionObserver(
      (es) => es.forEach((e) => e.isIntersecting && navLinks.forEach((a) => a.classList.toggle('is-current', a.dataset.nav === e.target.id))),
      { rootMargin: '-32% 0px -55% 0px' },
    );
    navLinks.forEach((a) => {
      const t = document.getElementById(a.dataset.nav ?? '');
      if (t) spy.observe(t);
    });
    if (reduced) reveals.forEach((el) => el.classList.add('is-visible'));
    else {
      const rev = new IntersectionObserver(
        (es) =>
          es.forEach((e) => {
            if (e.isIntersecting) {
              e.target.classList.add('is-visible');
              rev.unobserve(e.target);
            }
          }),
        { threshold: 0.08, rootMargin: '0px 0px -40px 0px' },
      );
      reveals.forEach((el) => rev.observe(el));
      document.documentElement.classList.add('reveal-ready');
    }
  } else reveals.forEach((el) => el.classList.add('is-visible'));

  const glow = $<HTMLElement>('[data-glow-card]');
  if (glow && !reduced) {
    glow.addEventListener('pointermove', (ev) => {
      const r = glow.getBoundingClientRect();
      glow.style.setProperty('--mx', `${(((ev.clientX - r.left) / r.width) * 100).toFixed(1)}%`);
      glow.style.setProperty('--my', `${(((ev.clientY - r.top) / r.height) * 100).toFixed(1)}%`);
    });
  }

  const heroImg = $<HTMLImageElement>('[data-hero-img]');
  const themeBtns = $$<HTMLButtonElement>('[data-hero-theme]');
  themeBtns.forEach((btn) =>
    btn.addEventListener('click', () => {
      themeBtns.forEach((b) => {
        b.classList.toggle('is-active', b === btn);
        b.setAttribute('aria-pressed', String(b === btn));
      });
      if (heroImg) heroImg.src = (btn.dataset.heroTheme === 'light' ? heroImg.dataset.srcLight : heroImg.dataset.srcDark) ?? heroImg.src;
    }),
  );

  const stageTabs = $$<HTMLButtonElement>('[data-stage-tab]');
  const stagePanels = $$<HTMLElement>('[data-stage-panel]');
  const pickStage = (k: string) => {
    stageTabs.forEach((t) => {
      t.tabIndex = t.dataset.stageTab === k ? 0 : -1;
      t.classList.toggle('is-active', t.dataset.stageTab === k);
      t.setAttribute('aria-selected', String(t.dataset.stageTab === k));
    });
    stagePanels.forEach((p) => (p.hidden = p.dataset.stagePanel !== k));
  };
  pickStage(stageTabs.find(t => t.getAttribute('aria-selected') === 'true')?.dataset.stageTab ?? 'airframe');
  stageTabs.forEach((tab, i) => {
    tab.addEventListener('click', () => pickStage(tab.dataset.stageTab ?? 'airframe'));
    tab.addEventListener('keydown', (e) => {
      if (!/^(Arrow(Up|Down|Left|Right)|Home|End)$/.test(e.key)) return;
      e.preventDefault();
      const next = e.key === 'Home' ? stageTabs[0] : e.key === 'End' ? stageTabs[stageTabs.length - 1] : stageTabs[(i + (/Down|Right/.test(e.key) ? 1 : -1) + stageTabs.length) % stageTabs.length];
      next.focus();
      pickStage(next.dataset.stageTab ?? 'airframe');
    });
  });

  const lab = $<HTMLElement>('[data-drag-lab]');
  if (lab) {
    let geom: GeomKey = 'bt8';
    let mach = 1;
    const svg = $<SVGSVGElement>('[data-lab-svg]', lab);
    const slider = $<HTMLInputElement>('[data-lab-slider]', lab);
    const presets = $$<HTMLButtonElement>('[data-mach-preset]', lab);
    const gTabs = $$<HTMLButtonElement>('[data-lab-geom]', lab);
    const xOf = (m: number) => 54 + ((m - 0.8) / 1.2) * 566;
    const yOf = (cd: number) => 266 - ((cd - 0.05) / 0.25) * 248;
    const set = (sel: string, txt: string) => {
      const el = $<HTMLElement>(sel, lab);
      if (el) el.textContent = txt;
    };
    const signed = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(4)}`;

    const drawCursor = () => {
      const pts = DRAG_DATASETS[geom];
      const m = Math.min(pts[pts.length - 1][0], Math.max(0.8, mach));
      const v = interpolateDrag(pts, m);
      slider?.setAttribute('aria-valuetext', `Mach ${m.toFixed(2)}`);
      const cx = xOf(m).toFixed(1);
      $<SVGLineElement>('[data-lab-cursor]', lab)?.setAttribute('x1', cx);
      $<SVGLineElement>('[data-lab-cursor]', lab)?.setAttribute('x2', cx);
      const move = (s: string, y: number) => {
        const c = $<SVGCircleElement>(s, lab);
        c?.setAttribute('cx', cx);
        c?.setAttribute('cy', yOf(y).toFixed(1));
      };
      move('[data-lab-dot-new]', v.rans);
      move('[data-lab-dot-old]', v.classic);
      move('[data-lab-dot-su2]', v.su2);
      set('[data-hud-mach]', `M ${m.toFixed(2)}`);
      set('[data-hud-regime]', m <= 0.805 ? 'Subsonic · exact parity' : m < 1.05 ? 'Transonic C¹ S-Curve' : 'Supersonic Ackeret');
      set('[data-hud-su2]', v.su2.toFixed(4));
      set('[data-hud-new]', v.rans.toFixed(4));
      set('[data-hud-old]', v.classic.toFixed(4));
      set('[data-hud-err-new]', signed(v.rans - v.su2));
      set('[data-hud-err-old]', signed(v.classic - v.su2));

      const cone = $<SVGPathElement>('[data-hud-cone]', lab);
      if (m <= 1.005) {
        cone?.setAttribute('d', m < 0.96 ? '' : 'M22 10Q15 42 22 74');
        set('[data-hud-cone-lbl]', m < 0.96 ? 'Subsonic attached flow (M < 0.96)' : 'Normal sonic shock formation (M ≈ 1.0)');
      } else {
        const mu = Math.asin(1 / m);
        const dy = Math.min(38, Math.tan(mu) * 180);
        const ex = (22 + dy / Math.tan(mu)).toFixed(1);
        cone?.setAttribute('d', `M22 42L${ex} ${(42 - dy).toFixed(1)}M22 42L${ex} ${(42 + dy).toFixed(1)}`);
        set('[data-hud-cone-lbl]', `Mach cone half-angle μ = ${((mu * 180) / Math.PI).toFixed(1)}°`);
      }
      presets.forEach((p) => p.classList.toggle('is-active', Math.abs(Number(p.dataset.machPreset) - m) < 0.015));
    };

    const drawSeries = (tab?: HTMLButtonElement) => {
      const pts = DRAG_DATASETS[geom];
      const maxM = pts[pts.length - 1][0];
      if (slider) {
        slider.max = String(maxM);
        mach = Math.min(maxM, mach);
        slider.value = mach.toFixed(2);
      }
      const mk = (idx: 2 | 3) => pts.map((p, i) => `${i ? 'L' : 'M'}${xOf(p[0]).toFixed(1)} ${yOf(p[idx]).toFixed(1)}`).join(' ');
      $<SVGPathElement>('[data-lab-path-new]', lab)?.setAttribute('d', mk(2));
      $<SVGPathElement>('[data-lab-path-old]', lab)?.setAttribute('d', mk(3));
      $<SVGGElement>('[data-lab-su2-pts]', lab)?.replaceChildren(
        ...pts.map((p) => {
          const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
          c.setAttribute('cx', xOf(p[0]).toFixed(1));
          c.setAttribute('cy', yOf(p[1]).toFixed(1));
          c.setAttribute('r', '3.5');
          c.setAttribute('class', 'lab-su2-pt');
          return c;
        }),
      );
      const src = tab ?? gTabs[0];
      if (src) {
        set('[data-hud-rmse]', src.dataset.rmse ?? '');
        set('[data-hud-note]', src.dataset.note ?? '');
        $<SVGPathElement>('[data-hud-body]', lab)?.setAttribute('d', src.dataset.body ?? '');
      }
      drawCursor();
    };

    gTabs.forEach((tab) =>
      tab.addEventListener('click', () => {
        geom = (tab.dataset.labGeom as GeomKey) ?? 'bt8';
        gTabs.forEach((t) => {
          t.classList.toggle('is-active', t === tab);
          t.setAttribute('aria-pressed', String(t === tab));
        });
        drawSeries(tab);
      }),
    );
    slider?.addEventListener('input', () => {
      mach = Number(slider.value);
      drawCursor();
    });
    presets.forEach((p) =>
      p.addEventListener('click', () => {
        const pts = DRAG_DATASETS[geom];
        mach = Math.min(pts[pts.length - 1][0], Number(p.dataset.machPreset));
        if (slider) slider.value = mach.toFixed(2);
        drawCursor();
      }),
    );
    const scrub = (ev: PointerEvent) => {
      if (!svg) return;
      const r = svg.getBoundingClientRect();
      const maxM = DRAG_DATASETS[geom][DRAG_DATASETS[geom].length - 1][0];
      mach = Math.round(Math.min(maxM, Math.max(0.8, 0.8 + ((((ev.clientX - r.left) / r.width) * 640 - 54) / 566) * 1.2)) * 100) / 100;
      if (slider) slider.value = mach.toFixed(2);
      drawCursor();
    };
    svg?.addEventListener('pointerdown', scrub);
    svg?.addEventListener('pointermove', (ev) => (ev.buttons === 1 || ev.pointerType === 'mouse') && scrub(ev));
    drawSeries();
  }

  const nLab = $<HTMLElement>('[data-nose-lab]');
  if (nLab) {
    const nTabs = $$<HTMLButtonElement>('[data-nose-type]', nLab);
    const nPath = $<SVGPathElement>('[data-nose-path]', nLab);
    const nEq = $<HTMLElement>('[data-nose-eq]', nLab);
    const nNote = $<HTMLElement>('[data-nose-note]', nLab);
    $<SVGPathElement>('[data-nose-ghost]', nLab)?.setAttribute('d', nosePath((x) => x));
    const drawNose = (tab: HTMLButtonElement) => {
      const fn = NOSE_FN[(tab.dataset.noseType as NoseKey) ?? 'vonkarman'];
      if (fn) nPath?.setAttribute('d', nosePath(fn));
      if (nEq) nEq.textContent = tab.dataset.eq ?? '';
      if (nNote) nNote.textContent = tab.dataset.note ?? '';
    };
    nTabs.forEach((tab) =>
      tab.addEventListener('click', () => {
        nTabs.forEach((t) => {
          t.classList.toggle('is-active', t === tab);
          t.setAttribute('aria-pressed', String(t === tab));
        });
        drawNose(tab);
      }),
    );
    if (nTabs[0]) drawNose(nTabs[0]);
  }

  const dialog = $<HTMLDialogElement>('[data-lightbox]');
  const lbImg = dialog ? $<HTMLImageElement>('[data-lightbox-img]', dialog) : null;
  const lbCap = dialog ? $<HTMLElement>('[data-lightbox-caption]', dialog) : null;
  const openLb = (src: string, cap: string) => {
    if (!dialog || !lbImg) return;
    lbImg.src = src;
    lbImg.alt = cap;
    if (lbCap) lbCap.textContent = cap;
    dialog.showModal();
  };
  dialog?.querySelector('[data-lightbox-close]')?.addEventListener('click', () => dialog.close());
  dialog?.addEventListener('click', (e) => e.target === dialog && dialog.close());
  $$<HTMLElement>('[data-lightbox-img]').forEach((el) => {
    if (el.tagName === 'IMG') return;
    if (el.tagName !== 'BUTTON') {
      el.tabIndex = 0;
      el.setAttribute('role', 'button');
    }
    const open = () => openLb(el.dataset.lightboxImg ?? '', el.dataset.lightboxCaption ?? 'Astraea Workstation');
    el.addEventListener('click', open);
    el.addEventListener('keydown', (e) => {
      if (el.tagName !== 'BUTTON' && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        open();
      }
    });
  });
  $<HTMLButtonElement>('[data-lightbox-trigger="hero"]')?.addEventListener('click', () => {
    if (heroImg) openLb(heroImg.src, `Astraea Workstation · Design · ${heroImg.src.includes('hero-light') ? 'Light' : 'Dark'}`);
  });
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
}
