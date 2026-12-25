/** Shown only while stability is outside its band: why it matters, and the places that change it. */
import { Popover } from 'radix-ui';
import { AlertTriangle } from 'lucide-react';
import { MARGIN_MAX, MARGIN_MIN } from '../../console/data/adapter';
import { stabilityAdvice } from '../../console/data/liftoffStability';
import { useLiftoffStability } from '../../console/hooks';
import { useWS } from '../../console/store';
import { fixTarget } from './layout';
import type { OpenPanel } from './Panels';

export function ReviewStability({ open }: { open: OpenPanel }) {
  const s = useWS();
  const margin = useLiftoffStability()?.margin.value;
  if (margin === undefined || !Number.isFinite(margin) || (margin >= MARGIN_MIN && margin <= MARGIN_MAX)) return null;
  const low = margin < MARGIN_MIN;
  const fins = fixTarget('static_margin', s.design.vehicle.components);
  const go = (panel: Parameters<OpenPanel>[0], partId?: string) => () => { if (partId) s.set({ selectedId: partId }); open(panel); };
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button type="button" className="ws-ghost fe-text-btn nn-review" data-low={low || undefined}><AlertTriangle size={13} aria-hidden="true" />Review stability</button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={6} collisionPadding={10} aria-label="Stability at liftoff" className="ws-pop nn-review-card z-50">
          <h3>{low ? 'Too little stability' : 'More stability than needed'}</h3>
          <p><b>{margin.toFixed(2)} calibers</b> (body diameters) at liftoff. The usual range is {MARGIN_MIN} to {MARGIN_MAX}.</p>
          <p>{low ? 'The rocket may not keep pointing forward.' : 'The rocket may turn into the wind and lose some altitude.'} {stabilityAdvice(margin)}</p>
          <div>
            {fins && <Popover.Close asChild><button type="button" className="ws-ghost fe-text-btn" onClick={go('parts', fins.partId)}>Change the fins</button></Popover.Close>}
            <Popover.Close asChild><button type="button" className="ws-ghost fe-text-btn" onClick={go('mass')}>Move weight</button></Popover.Close>
            <Popover.Close asChild><button type="button" className="ws-ghost fe-text-btn" onClick={go('motor')}>Try another motor</button></Popover.Close>
            <Popover.Close asChild><button type="button" className="ws-ghost fe-text-btn" onClick={go('breakdown')}>See which parts matter</button></Popover.Close>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
