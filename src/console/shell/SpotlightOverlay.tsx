/**
 * Interactive spotlight scrim, spring-morphed cutout mask, gliding ghost cursor,
 * and auto-positioned floating coachmark card for Astraea's guided walkthrough
 * and feature explorer.
 *
 * Design principles:
 * - Zero layout shift: rendered via portal over the workstation so the 3D rocket
 *   and charts keep 100% of their viewport height.
 * - Real controls: pointer events pass straight through the cutout onto the
 *   live button, input, or panel underneath.
 * - Cause-and-effect morphing: when `targetSelector` changes from a trigger
 *   (e.g. Run simulation) to a result (e.g. Flight results + 3D playback), the
 *   cutout smoothly interpolates to frame the consequence.
 * - Ghost cursor glides once per target and fades out immediately on real
 *   pointer movement or when `prefers-reduced-motion` is enabled.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { C } from '../kit/theme';

export interface SpotlightRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface SpotlightOverlayProps {
  /** Primary CSS selector to illuminate (e.g. `[data-tour-target="run-sim"]`). */
  targetSelector?: string | null;
  /** Optional second selector whose rect is unioned with the primary target (e.g. trigger -> expanded result). */
  expandSelector?: string | null;
  /** Padding around the cutout in CSS pixels (default 8). */
  padding?: number;
  /** Show the gliding helper cursor pointing at the primary target. */
  showGhostCursor?: boolean;
  /** Stable key that restarts the ghost cursor glide when the step or phase changes. */
  phaseKey: string;
  /** Floating card content (header, body, interactive controls, footer). */
  children: ReactNode;
  /** Accessible dialog label. */
  ariaLabel?: string;
  /** Called on Escape key inside the dialog. */
  onEscape?: () => void;
  /** Optional pulse accent when highlighting a newly updated result region. */
  tone?: 'action' | 'result';
}

const CARD_WIDTH = 344;
const CARD_MAX_HEIGHT = 540;
const EDGE_GAP = 14;

function isUsableRect(r: DOMRect | null | undefined): r is DOMRect {
  return Boolean(r && Number.isFinite(r.width) && Number.isFinite(r.height) && r.width > 1 && r.height > 1);
}

function clampRect(r: SpotlightRect, vw: number, vh: number, pad: number): SpotlightRect {
  const left = Math.max(4, r.left - pad);
  const top = Math.max(4, r.top - pad);
  const right = Math.min(vw - 4, r.left + r.width + pad);
  const bottom = Math.min(vh - 4, r.top + r.height + pad);
  return {
    left,
    top,
    width: Math.max(16, right - left),
    height: Math.max(16, bottom - top),
  };
}

function measureTargets(
  primarySel?: string | null,
  expandSel?: string | null,
  pad = 8,
): { cutout: SpotlightRect | null; primaryCenter: { x: number; y: number } | null } {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { cutout: null, primaryCenter: null };
  }
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (!(vw > 0 && vh > 0)) return { cutout: null, primaryCenter: null };

  const primaryEl = primarySel ? document.querySelector<HTMLElement>(primarySel) : null;
  const expandEl = expandSel ? document.querySelector<HTMLElement>(expandSel) : null;
  const r1 = primaryEl?.getBoundingClientRect();
  const r2 = expandEl?.getBoundingClientRect();
  const has1 = isUsableRect(r1);
  const has2 = isUsableRect(r2);

  if (!has1 && !has2) return { cutout: null, primaryCenter: null };

  let left: number;
  let top: number;
  let right: number;
  let bottom: number;

  if (has1 && has2) {
    left = Math.min(r1.left, r2.left);
    top = Math.min(r1.top, r2.top);
    right = Math.max(r1.right, r2.right);
    bottom = Math.max(r1.bottom, r2.bottom);
  } else {
    const active = (has1 ? r1 : r2)!;
    left = active.left;
    top = active.top;
    right = active.right;
    bottom = active.bottom;
  }

  const cutout = clampRect({ left, top, width: right - left, height: bottom - top }, vw, vh, pad);
  const anchor = has1 ? r1 : r2!;
  const primaryCenter = {
    x: Math.min(vw - 12, Math.max(12, anchor.left + Math.min(anchor.width * 0.5, 110))),
    y: Math.min(vh - 12, Math.max(12, anchor.top + Math.min(anchor.height * 0.5, 48))),
  };
  return { cutout, primaryCenter };
}

function computeCardPosition(
  cutout: SpotlightRect | null,
  vw: number,
  vh: number,
  cardH: number,
): { left: number; top: number; width: number } {
  const width = Math.min(CARD_WIDTH, Math.max(260, vw - EDGE_GAP * 2));
  const estH = Math.min(Math.max(cardH, 210), Math.min(CARD_MAX_HEIGHT, vh - EDGE_GAP * 2));

  if (!cutout) {
    // Graceful non-blocking top-right / centered anchor when no live DOM rect exists (e.g. jsdom).
    return {
      left: Math.max(EDGE_GAP, vw - width - 20),
      top: Math.max(56, Math.min(84, vh - estH - EDGE_GAP)),
      width,
    };
  }

  const spaceRight = vw - (cutout.left + cutout.width) - EDGE_GAP;
  const spaceLeft = cutout.left - EDGE_GAP;
  const spaceBelow = vh - (cutout.top + cutout.height) - EDGE_GAP;
  const spaceAbove = cutout.top - EDGE_GAP;

  let left: number;
  let top: number;

  if (spaceRight >= width + 12) {
    left = cutout.left + cutout.width + 14;
    top = cutout.top;
  } else if (spaceLeft >= width + 12) {
    left = cutout.left - width - 14;
    top = cutout.top;
  } else if (spaceBelow >= estH + 12) {
    left = cutout.left + cutout.width / 2 - width / 2;
    top = cutout.top + cutout.height + 14;
  } else if (spaceAbove >= estH + 12) {
    left = cutout.left + cutout.width / 2 - width / 2;
    top = cutout.top - estH - 14;
  } else {
    // Large viewport spotlight (e.g. whole 3D canvas): dock neatly in bottom-right corner.
    left = vw - width - EDGE_GAP;
    top = vh - estH - 40;
  }

  left = Math.min(Math.max(EDGE_GAP, left), Math.max(EDGE_GAP, vw - width - EDGE_GAP));
  top = Math.min(Math.max(EDGE_GAP, top), Math.max(EDGE_GAP, vh - estH - EDGE_GAP));
  return { left, top, width };
}

export function SpotlightOverlay({
  targetSelector,
  expandSelector,
  padding = 8,
  showGhostCursor = false,
  phaseKey,
  children,
  ariaLabel = 'Guided tour',
  onEscape,
  tone = 'action',
}: SpotlightOverlayProps) {
  const reducedMotion = useReducedMotion();
  const cardRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));
  const [cutout, setCutout] = useState<SpotlightRect | null>(null);
  const [primaryCenter, setPrimaryCenter] = useState<{ x: number; y: number } | null>(null);
  const [cardH, setCardH] = useState(260);
  const [cursorDismissed, setCursorDismissed] = useState(false);

  // Scroll target gently into view once per target change, then re-measure continuously.
  useEffect(() => {
    setCursorDismissed(false);
    if (!targetSelector || typeof document === 'undefined') return;
    const el = document.querySelector<HTMLElement>(targetSelector);
    if (el && typeof el.scrollIntoView === 'function') {
      try {
        el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reducedMotion ? 'auto' : 'smooth' });
      } catch {
        // jsdom / detached node fallback
      }
    }
  }, [targetSelector, expandSelector, phaseKey, reducedMotion]);

  // Fade out ghost cursor on first real mouse movement so it never fights the user.
  useEffect(() => {
    if (!showGhostCursor || reducedMotion || typeof window === 'undefined') return;
    const hide = () => setCursorDismissed(true);
    window.addEventListener('pointermove', hide, { passive: true, once: true });
    window.addEventListener('pointerdown', hide, { passive: true, once: true });
    return () => {
      window.removeEventListener('pointermove', hide);
      window.removeEventListener('pointerdown', hide);
    };
  }, [showGhostCursor, reducedMotion, phaseKey]);

  useLayoutEffect(() => {
    if (typeof window === 'undefined') return;
    let raf = 0;
    const update = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
      const measured = measureTargets(targetSelector, expandSelector, padding);
      setCutout((prev) => {
        const next = measured.cutout;
        if (!prev && !next) return prev;
        if (prev && next && Math.abs(prev.left - next.left) < 0.5 && Math.abs(prev.top - next.top) < 0.5 && Math.abs(prev.width - next.width) < 0.5 && Math.abs(prev.height - next.height) < 0.5) {
          return prev;
        }
        return next;
      });
      setPrimaryCenter(measured.primaryCenter);
      if (cardRef.current) {
        const h = cardRef.current.getBoundingClientRect().height;
        if (h > 0) setCardH(h);
      }
    };
    const schedule = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(update);
    };
    update();
    // Secondary delayed measure catches lazy-loaded panels / dock tab animations.
    const t1 = window.setTimeout(update, 120);
    const t2 = window.setTimeout(update, 360);
    window.addEventListener('resize', schedule, { passive: true });
    window.addEventListener('scroll', schedule, { passive: true, capture: true });

    let mo: MutationObserver | null = null;
    if (typeof MutationObserver !== 'undefined' && document.body) {
      mo = new MutationObserver(schedule);
      mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'data-stage', 'aria-expanded', 'aria-pressed'] });
    }
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
      mo?.disconnect();
    };
  }, [targetSelector, expandSelector, padding, phaseKey]);

  const cardPos = useMemo(
    () => computeCardPosition(cutout, viewport.w, viewport.h, cardH),
    [cutout, viewport.w, viewport.h, cardH],
  );

  const ringColor = tone === 'result' ? C.ok : C.accent;
  const spring = reducedMotion
    ? { duration: 0.01 }
    : { type: 'spring' as const, stiffness: 320, damping: 32, mass: 0.85 };

  const maskId = `astraea-spotlight-mask-${phaseKey.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const cursorVisible = showGhostCursor && !cursorDismissed && !reducedMotion && primaryCenter !== null;
  const cursorStart = {
    x: cardPos.left + cardPos.width * 0.5,
    y: cardPos.top + 48,
  };

  const overlay = (
    <div data-spotlight-root="" className="pointer-events-none fixed inset-0 z-40">
      {/* Semi-transparent scrim with smooth animated SVG cutout punch-through */}
      {cutout && (
        <svg
          data-spotlight-scrim=""
          aria-hidden="true"
          width={viewport.w}
          height={viewport.h}
          className="pointer-events-none fixed inset-0 h-full w-full"
        >
          <defs>
            <mask id={maskId}>
              <rect x={0} y={0} width={viewport.w} height={viewport.h} fill="white" />
              <motion.rect
                initial={false}
                animate={{
                  x: cutout.left,
                  y: cutout.top,
                  width: cutout.width,
                  height: cutout.height,
                }}
                transition={spring}
                rx={10}
                ry={10}
                fill="black"
              />
            </mask>
          </defs>
          <rect
            x={0}
            y={0}
            width={viewport.w}
            height={viewport.h}
            fill="rgba(5, 8, 15, 0.58)"
            mask={`url(#${maskId})`}
          />
        </svg>
      )}

      {/* High-contrast animated focus ring framing the spotlighted element */}
      {cutout && (
        <motion.div
          aria-hidden="true"
          data-spotlight-ring={tone}
          initial={false}
          animate={{
            left: cutout.left,
            top: cutout.top,
            width: cutout.width,
            height: cutout.height,
          }}
          transition={spring}
          className="pointer-events-none fixed rounded-[10px]"
          style={{
            border: `2px solid ${ringColor}`,
            boxShadow: `0 0 0 4px color-mix(in srgb, ${ringColor} 22%, transparent), 0 0 24px color-mix(in srgb, ${ringColor} 28%, transparent)`,
          }}
        />
      )}

      {/* Animated helper ghost cursor gliding once toward the active target */}
      <AnimatePresence>
        {cursorVisible && primaryCenter && (
          <motion.div
            key={`ghost-cursor-${phaseKey}`}
            aria-hidden="true"
            data-spotlight-cursor=""
            initial={{ x: cursorStart.x, y: cursorStart.y, opacity: 0, scale: 1 }}
            animate={{
              x: [cursorStart.x, primaryCenter.x, primaryCenter.x],
              y: [cursorStart.y, primaryCenter.y, primaryCenter.y],
              opacity: [0, 0.95, 0.95, 0],
              scale: [1, 1, 0.86, 1],
            }}
            exit={{ opacity: 0, transition: { duration: 0.18 } }}
            transition={{ duration: 2.1, times: [0, 0.52, 0.72, 1], ease: 'easeInOut' }}
            className="pointer-events-none fixed top-0 left-0 z-50"
          >
            {/* Sonar click ripple */}
            <motion.span
              initial={{ scale: 0.3, opacity: 0 }}
              animate={{ scale: [0.3, 1.9], opacity: [0, 0.75, 0] }}
              transition={{ delay: 1.08, duration: 0.75, ease: 'easeOut' }}
              className="absolute -top-3 -left-3 h-7 w-7 rounded-full"
              style={{ border: `2px solid ${C.accent}` }}
            />
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" className="drop-shadow-[0_2px_6px_rgba(0,0,0,0.65)]">
              <path
                d="M4.5 3.5L11 20.5L13.8 13.8L20.5 11L4.5 3.5Z"
                fill={C.accent}
                stroke="#071018"
                strokeWidth="1.6"
                strokeLinejoin="round"
              />
            </svg>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Compact anchored floating coachmark card */}
      <motion.div
        ref={cardRef}
        role="dialog"
        data-guided-tour=""
        aria-label={ariaLabel}
        initial={reducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.98 }}
        animate={{
          opacity: 1,
          scale: 1,
          left: cardPos.left,
          top: cardPos.top,
          width: cardPos.width,
        }}
        exit={{ opacity: 0, scale: 0.98 }}
        transition={spring}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && onEscape) {
            e.stopPropagation();
            onEscape();
          }
        }}
        className="pointer-events-auto fixed z-50 max-h-[min(540px,calc(100vh-28px))] overflow-y-auto rounded-xl p-3.5 shadow-2xl thin-scroll"
        style={{
          background: C.raised,
          border: `1px solid color-mix(in srgb, ${ringColor} 48%, ${C.lineStrong})`,
          boxShadow: '0 20px 50px rgba(0, 0, 0, 0.55)',
          color: C.fg,
        }}
      >
        {children}
      </motion.div>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(overlay, document.body);
  }
  return overlay;
}
