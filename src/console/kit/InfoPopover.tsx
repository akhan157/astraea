/**
 * `?` popover: moves multi-sentence methodology and scope notes out of the
 * visual foreground without removing them. The trigger is a quiet 16 px glyph
 * that sits beside the thing it qualifies; the full text is one click (or
 * Enter) away and is read by assistive tech through the trigger's label.
 *
 * Use it for "how this is computed" prose. Never use it to hide a real safety
 * warning: a failing or cautionary result stays in the reading path.
 */
import { useState, type ReactNode } from 'react';
import { Popover } from 'radix-ui';
import { C } from './theme';
import { cn } from './units';

export function InfoPopover({ title, children, label, side = 'bottom', align = 'start', className, width = 340, tone = 'neutral' }: {
  /** Bold first line of the popover. */
  title?: ReactNode;
  children: ReactNode;
  /** Accessible name of the trigger; defaults to "About <title>". */
  label?: string;
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'start' | 'center' | 'end';
  className?: string;
  width?: number;
  /** `warn` tints the glyph for scope notes that matter (still not a gate). */
  tone?: 'neutral' | 'warn';
}) {
  const [open, setOpen] = useState(false);
  const aria = label ?? (typeof title === 'string'
    ? (/^about\b/i.test(title.trim()) ? title.trim() : `About ${title.toLowerCase()}`)
    : 'More information');
  const glyph = tone === 'warn' ? C.warn : C.dim;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          data-info-popover=""
          aria-label={aria}
          onClick={(event) => event.stopPropagation()}
          className={cn('ws-info-trigger inline-grid h-4 w-4 shrink-0 place-items-center rounded-full align-middle text-[10px] leading-none font-semibold transition-colors', className)}
          style={{ color: open ? C.fg : glyph, border: `1px solid ${open ? C.lineStrong : `color-mix(in srgb, ${glyph} 45%, transparent)`}`, background: open ? C.hover : 'transparent' }}
        >
          ?
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side={side}
          align={align}
          sideOffset={6}
          collisionPadding={10}
          data-info-popover-content=""
          className="ws-pop z-50 rounded-lg px-3.5 py-3 text-[12px] leading-relaxed"
          style={{ width, maxWidth: 'calc(100vw - 20px)', background: C.raised, border: `1px solid ${C.lineStrong}`, color: C.muted }}
        >
          {title && <div className="mb-1 text-[12px] font-medium" style={{ color: C.fg }}>{title}</div>}
          <div className="space-y-1.5 [&_p]:m-0">{children}</div>
          <Popover.Arrow width={10} height={5} style={{ fill: C.raised }} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** A label with its `?` popover, the common pairing in cards and table heads. */
export function LabelWithInfo({ label, info, title, className }: { label: ReactNode; info: ReactNode; title?: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5', className)}>
      {label}
      <InfoPopover title={title ?? (typeof label === 'string' ? label : undefined)}>{info}</InfoPopover>
    </span>
  );
}
