/**
 * Parts tree: the axial assembly, its type-family filter and its structural
 * edits (add / remove / reorder).
 *
 * Rows are `treeitem`s with a roving tabindex (one tabbable row; arrows,
 * Home and End move selection and focus; Enter and Space select). Row action
 * buttons are real buttons revealed on row hover or focus-within, so Tab then
 * Enter/Space works and a key pressed on a button is never hijacked into a
 * row selection.
 *
 * The tree shows nothing the engine does not compute: masses come from the
 * laid-out parts, and a refused edit says why inline (`role="alert"`), never
 * through a dialog.
 */
import { useMemo, useRef, useState } from 'react';
import { ContextMenu, Popover } from 'radix-ui';
import { Plus, Trash2, ChevronUp, ChevronDown, LayoutTemplate, Package, X, AlertTriangle } from 'lucide-react';
import type { RocketComponent } from '../../core/types';
import { searchVendorParts, type VendorPartCategory } from '../../core/vendorParts';
import { useWS, PRESETS } from '../store';
import { useChanges, usePreviewVehicle, useStability } from '../hooks';
import { useLayoutSnapshot } from '../viewport/layout';
import { useSizingPreview } from './sizingGesture';
import { C } from '../kit/theme';
import { show } from '../kit/units';
import { assessMounts } from '../../application/caseResolver';
import { ADDABLE_COMPONENTS, type ComponentOpResult } from '../../state/componentOps';
import {
  FILTER_OPTIONS,
  PICK_STATE_LABEL,
  familyCounts,
  matchesFilter,
  pickStateFor,
  useSelectionFilter,
  type PickState
} from '../../state/selection';
import { PART_ICON } from './partsIcons';
import { replaceDesign } from './StartChooser';

/** Row tint by pick state: action-needed outranks selected. */
const STATE_BG: Record<PickState, string> = {
  selected: `color-mix(in srgb, ${C.accent} 10%, transparent)`,
  'action-needed': `color-mix(in srgb, ${C.changed} 12%, transparent)`,
  candidate: 'transparent'
};

export interface TreeRowMeta {
  depth: 0 | 1;
  parentId: string | null;
  isLastChild: boolean;
  hasChildren: boolean;
}

const HULL_CONTAINERS = new Set<RocketComponent['type']>(['bodytube']);

/**
 * Computes visual parent-child nesting metadata for the flat axial assembly list.
 * Attached parts (fins, parachutes, mass items, internal structure) indent under
 * their enclosing body tube when `enabled` is true (`filter === 'all'` and no
 * active name search), matching `partBounds.ts` (`parentTubeOf`). Transitions
 * and nosecones are top-level hull segments that never host children.
 */
export function computeTreeHierarchy(components: readonly RocketComponent[], enabled: boolean): TreeRowMeta[] {
  if (!enabled) {
    return components.map(() => ({ depth: 0, parentId: null, isLastChild: false, hasChildren: false }));
  }
  const meta: TreeRowMeta[] = [];
  let currentParentId: string | null = null;
  const parentIndex = new Map<string, number>();

  for (let i = 0; i < components.length; i += 1) {
    const c = components[i];
    if (HULL_CONTAINERS.has(c.type)) {
      currentParentId = c.id;
      parentIndex.set(c.id, i);
      meta.push({ depth: 0, parentId: null, isLastChild: false, hasChildren: false });
    } else if (c.type === 'nosecone' || c.type === 'transition') {
      currentParentId = null;
      meta.push({ depth: 0, parentId: null, isLastChild: false, hasChildren: false });
    } else if (currentParentId !== null) {
      meta.push({ depth: 1, parentId: currentParentId, isLastChild: false, hasChildren: false });
      const pIdx = parentIndex.get(currentParentId);
      if (pIdx !== undefined) meta[pIdx].hasChildren = true;
    } else {
      meta.push({ depth: 0, parentId: null, isLastChild: false, hasChildren: false });
    }
  }

  for (let i = 0; i < meta.length; i += 1) {
    if (meta[i].depth !== 1) continue;
    const next = meta[i + 1];
    if (!next || next.depth !== 1 || next.parentId !== meta[i].parentId) {
      meta[i].isLastChild = true;
    }
  }

  return meta;
}

/** Direct user-authored mass on a component, used to avoid lag while the async stability worker catches up. */
function directComponentMass(c: RocketComponent): number | null {
  if (c.massOverride !== undefined && Number.isFinite(c.massOverride)) return c.massOverride;
  if (c.type === 'masscomponent' || c.type === 'parachute') return Number.isFinite(c.mass) ? c.mass : null;
  if (c.type === 'internal' && (c.part === 'shockcord' || c.part === 'streamer') && c.mass !== undefined && Number.isFinite(c.mass)) {
    return c.mass;
  }
  return null;
}

export function PartsTree() {
  const previewVehicle = usePreviewVehicle();
  const sizingVehicle = useSizingPreview((s) => s.edit?.project.vehicle ?? null);
  const vehicle = sizingVehicle ?? previewVehicle;
  const aeroModel = useWS((s) => s.design.aeroModel);
  const selectedId = useWS((s) => s.selectedId);
  const hoverId = useWS((s) => s.hoverId);
  const set = useWS((s) => s.set);
  const stage = useWS((s) => s.stage);
  const addComponent = useWS((s) => s.addComponent);
  const removeComponent = useWS((s) => s.removeComponent);
  const moveComponent = useWS((s) => s.moveComponent);
  const addBoosterStage = useWS((s) => s.addBoosterStage);
  const addCanards = useWS((s) => s.addCanards);
  const staging = vehicle.staging && vehicle.staging.stages.length >= 2 ? vehicle.staging : null;
  const stageBadgeOf = useMemo(() => {
    const map = new Map<string, string>();
    if (!staging) return map;
    const n = staging.stages.length;
    staging.stages.forEach((st, idx) => {
      // Top stage is Sustainer (S2 in 2-stage), bottom is Booster (S1).
      const code = `S${n - idx}`;
      st.componentIds.forEach((id) => map.set(id, code));
    });
    return map;
  }, [staging]);
  const changes = useChanges();
  const stab = useStability();
  const changed = useMemo(() => new Set(changes.map((c) => c.partId)), [changes]);
  const laySnap = useLayoutSnapshot(vehicle, aeroModel);
  const lay = laySnap?.layout ?? null;
  const snapStale = laySnap !== null && laySnap.vehicle !== vehicle;
  const partMassOf = (c: RocketComponent): number => {
    if (snapStale) {
      const direct = directComponentMass(c);
      if (direct !== null) return direct;
    }
    return lay?.parts[c.id]?.mass ?? 0;
  };
  const total = lay ? vehicle.components.reduce((sum, c) => sum + partMassOf(c), 0) : 0;
  const units = useWS((s) => s.units);
  const filter = useSelectionFilter((s) => s.filter);
  const setFilter = useSelectionFilter((s) => s.setFilter);
  const [nameFilter, setNameFilter] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const rowRefs = useRef(new Map<string, HTMLDivElement>());

  const mounts = useMemo(() => assessMounts(vehicle), [vehicle]);
  const counts = useMemo(() => familyCounts(vehicle.components), [vehicle]);

  const stateOf = (c: RocketComponent): PickState => pickStateFor(c, selectedId, mounts);
  const byFamily = vehicle.components.filter((c) => matchesFilter(c, filter));
  const hasNameFilter = nameFilter.trim() !== '';
  const visible = byFamily.filter((c) => c.name.toLowerCase().includes(nameFilter.trim().toLowerCase()));
  const hierarchy = useMemo(() => computeTreeHierarchy(visible, filter === 'all' && !hasNameFilter), [visible, filter, hasNameFilter]);
  const hiddenRepair = filter === 'all' ? [] : vehicle.components.filter((c) => !matchesFilter(c, filter) && stateOf(c) === 'action-needed');
  const actionNeeded = vehicle.components.filter((c) => stateOf(c) === 'action-needed');
  const reorderLocked = filter !== 'all' || hasNameFilter;
  const removeLocked = filter !== 'all';
  const reorderLockReason = hasNameFilter
    ? 'Clear the name filter to reorder parts'
    : 'Switch the filter to All to reorder parts';
  const removeLockReason = 'Switch the filter to All to remove parts';
  const selectedVisible = visible.some((c) => c.id === selectedId);
  const tabbableId = selectedVisible ? selectedId : (visible[0]?.id ?? null);

  // Selecting a part never changes the stage: the part highlights where you
  // are, and stages without a part inspector offer "Edit in Design".
  const select = (id: string) => set({ selectedId: id });
  const partInspectorStage = stage === 'design' || stage === 'aero';
  const editInAirframe = (id: string) => set({ selectedId: id, stage: 'design', rightOpen: true });

  const runOp = (op: ComponentOpResult) => {
    if (!op.ok) setMessage(op.reason);
  };

  const onRowKeyDown = (e: React.KeyboardEvent<HTMLDivElement>, comp: RocketComponent, idx: number) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // Keys pressed on an inner action button activate that button natively.
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      select(comp.id);
      return;
    }
    let target: RocketComponent | undefined;
    if (e.key === 'ArrowDown') target = visible[idx + 1];
    else if (e.key === 'ArrowUp') target = visible[idx - 1];
    else if (e.key === 'Home') target = visible[0];
    else if (e.key === 'End') target = visible[visible.length - 1];
    else return;
    e.preventDefault();
    if (!target) return;
    select(target.id);
    rowRefs.current.get(target.id)?.focus();
  };

  const refDiameter = stab?.refDiameter ?? 0.05;

  return (
    <div className="flex h-full flex-col" style={{ background: C.panel }}>
      <div className="flex items-center px-3 pt-3 pb-2 text-[10.5px] font-medium tracking-[0.12em] uppercase" style={{ color: C.dim }}>
        Parts<span className="ml-auto font-geist-mono tracking-normal normal-case">{lay ? `${show(total, 'mass', units).text} ${show(total, 'mass', units).unit}` : 'Mass unavailable'}</span>
      </div>

      <div className="space-y-1.5 px-2 pb-2">
        <input value={nameFilter} onChange={(e) => setNameFilter(e.target.value)} placeholder="Filter parts by name" aria-label="Filter parts by name" className="w-full rounded px-2 py-1 text-[12px] outline-none focus-visible:ring-2 focus-visible:ring-[rgba(110,231,247,.5)]" style={{ background: C.sunken, border: `1px solid ${C.line}`, color: C.fg }} />
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Filter parts by type">
          {FILTER_OPTIONS.map((opt) => {
            const active = filter === opt.id;
            return (
              <button key={opt.id} type="button" aria-pressed={active} data-filter-type={opt.id} title={`${opt.title} (${counts[opt.id]})`} onClick={() => setFilter(opt.id)}
                className="rounded px-1.5 py-0.5 text-[11px] font-medium" style={{ background: active ? `color-mix(in srgb, ${C.accent} 14%, transparent)` : C.sunken, border: `1px solid ${active ? `color-mix(in srgb, ${C.accent} 45%, transparent)` : C.line}`, color: active ? C.fg : C.muted }}>
                {opt.label}<span aria-hidden="true" className="ml-1 font-geist-mono text-[10px]" style={{ color: C.dim }}>{counts[opt.id]}</span>
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2 text-[10px]" aria-label="Pick state legend" style={{ color: C.dim }}>
          <span aria-hidden="true" style={{ color: C.accent }}>●</span>
          <span>{PICK_STATE_LABEL.selected}</span>
          <span aria-hidden="true" style={{ color: C.changed }}>▲</span>
          <span>{`${PICK_STATE_LABEL['action-needed']}${actionNeeded.length > 0 ? ` · ${actionNeeded.length}` : ''}`}</span>
        </div>
      </div>

      {message !== null && (
        <div role="alert" className="mx-2 mb-2 flex items-start gap-2 rounded px-2 py-1.5 text-[11.5px]" style={{ background: 'rgba(245,180,60,0.10)', border: `1px solid rgba(245,180,60,0.4)`, color: C.fg }}>
          <AlertTriangle size={13} color={C.changed} />
          <span className="flex-1">{message}</span>
          <button onClick={() => setMessage(null)} aria-label="Dismiss message" style={{ color: C.dim }}><X size={12} /></button>
        </div>
      )}

      {hiddenRepair.length > 0 && (
        <div data-filter-hides-repair="true" role="status" className="mx-2 mb-2 rounded px-2 py-1.5 text-[11px]" style={{ background: 'rgba(245,180,60,0.10)', border: `1px solid rgba(245,180,60,0.4)`, color: C.fg }}>
          <p className="font-semibold">{hiddenRepair.length === 1 ? 'Repair target hidden by the current filter' : `${hiddenRepair.length} repair targets hidden by the current filter`}</p>
          <p style={{ color: C.muted }}>{hiddenRepair.map((c) => c.name).join(', ')} — switch the filter to All to act on the mount.</p>
        </div>
      )}

      <div role="tree" aria-label="Assembly parts" className="min-h-0 flex-1 overflow-auto thin-scroll">
        {visible.length === 0 && (
          <p data-tree-filter-empty="true" role="status" className="px-3 py-2 text-[11.5px]" style={{ color: C.muted }}>
            No parts match this filter — switch to All to see the assembly.
          </p>
        )}
        {visible.map((c, idx) => {
          const I = PART_ICON[c.type];
          const m = partMassOf(c);
          const rowMeta = hierarchy[idx];
          const nested = rowMeta.depth === 1;
          const state = stateOf(c);
          const isSelected = c.id === selectedId;
          return (
            <ContextMenu.Root key={c.id}>
            <ContextMenu.Trigger asChild>
            <div role="treeitem" aria-label={c.name} aria-selected={isSelected} aria-level={rowMeta.depth + 1}
              data-component-id={c.id} data-state={state} data-depth={rowMeta.depth} data-parent-id={rowMeta.parentId ?? undefined}
              tabIndex={c.id === tabbableId ? 0 : -1}
              ref={(el) => { if (el) rowRefs.current.set(c.id, el); else rowRefs.current.delete(c.id); }}
              onClick={() => select(c.id)}
              onKeyDown={(e) => onRowKeyDown(e, c, idx)}
              onPointerEnter={() => set({ hoverId: c.id })} onPointerLeave={() => set({ hoverId: null })}
              className="group relative mx-1 flex cursor-pointer items-center gap-1.5 rounded px-1.5 py-[5px] text-[12.5px]"
              style={{ background: state !== 'candidate' ? STATE_BG[state] : hoverId === c.id ? C.hover : undefined, paddingLeft: nested ? 24 : 6 }}>
              {nested && (
                <span aria-hidden="true" data-tree-guide="" className="pointer-events-none absolute inset-y-0 left-0 w-5">
                  <span
                    className="absolute left-[11px] w-px"
                    style={{ top: 0, height: rowMeta.isLastChild ? '50%' : '100%', background: C.lineStrong }}
                  />
                  <span
                    className="absolute top-1/2 left-[11px] h-px w-[9px]"
                    style={{ background: C.lineStrong }}
                  />
                </span>
              )}
              <I size={13} className="shrink-0" color={isSelected ? C.accent : C.dim} strokeWidth={1.6} />
              <span title={c.name} className="min-w-0 flex-1 truncate" style={{ color: C.fg, fontWeight: isSelected ? 500 : undefined }}>{c.name}</span>
              {stageBadgeOf.has(c.id) && (
                <span
                  data-stage-badge={stageBadgeOf.get(c.id)}
                  title={stageBadgeOf.get(c.id) === 'S1' ? 'Booster stage (Stage 1)' : 'Sustainer stage (upper stage)'}
                  className="shrink-0 rounded px-1 font-geist-mono text-[9.5px]"
                  style={{
                    background: stageBadgeOf.get(c.id) === 'S1' ? 'rgba(245,158,11,0.16)' : `color-mix(in srgb, ${C.accent} 14%, transparent)`,
                    color: stageBadgeOf.get(c.id) === 'S1' ? C.changed : C.accent,
                  }}
                >
                  {stageBadgeOf.get(c.id)}
                </span>
              )}
              {state === 'action-needed' && <span title="Needs action — inspect the motor mount" className="shrink-0 rounded px-1 text-[9px]" style={{ background: 'rgba(245,180,60,0.2)', color: C.changed }}>needs action</span>}
              {isSelected && !partInspectorStage && (
                <button type="button" onClick={(e) => { e.stopPropagation(); editInAirframe(c.id); }} className="shrink-0 rounded px-1.5 text-[10.5px] hover:bg-[var(--c-hover)]" style={{ border: `1px solid ${C.line}`, color: C.accent }} title={`Edit ${c.name} in Design`}>Edit in Design</button>
              )}
              {changed.has(c.id) && <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: C.changed }} title="Changed since the committed run" />}
              <span className="w-12 shrink-0 text-right font-geist-mono text-[10.5px]" title={lay ? `${show(m, 'mass', units).text} ${show(m, 'mass', units).unit}` : undefined} style={{ color: C.dim }}>{lay ? show(m, 'mass', units).text : 'N/A'}</span>
              <span className="pointer-events-none absolute inset-y-0 right-0.5 flex items-center gap-0.5 rounded px-1 opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100" style={{ background: C.panel, boxShadow: `-8px 0 10px ${C.panel}` }}>
                <span className="flex flex-col">
                  <button type="button" onClick={(e) => { e.stopPropagation(); runOp(moveComponent(c.id, -1)); }} disabled={reorderLocked || idx === 0} aria-label="Move up" title={reorderLocked ? reorderLockReason : 'Move toward the nose'} className="px-0.5 hover:bg-[var(--c-hover)]" style={{ color: C.muted }}><ChevronUp size={11} /></button>
                  <button type="button" onClick={(e) => { e.stopPropagation(); runOp(moveComponent(c.id, 1)); }} disabled={reorderLocked || idx === visible.length - 1} aria-label="Move down" title={reorderLocked ? reorderLockReason : 'Move toward the tail'} className="px-0.5 hover:bg-[var(--c-hover)]" style={{ color: C.muted }}><ChevronDown size={11} /></button>
                </span>
                <button type="button" onClick={(e) => { e.stopPropagation(); runOp(removeComponent(c.id)); }} disabled={removeLocked || vehicle.components.length <= 1} aria-label="Remove component" title={removeLocked ? removeLockReason : 'Remove this part'} className="px-0.5 hover:bg-[var(--c-hover)]" style={{ color: C.muted }}><Trash2 size={11} /></button>
              </span>
            </div>
            </ContextMenu.Trigger>
            <ContextMenu.Portal>
              <ContextMenu.Content className="z-50 min-w-[180px] rounded-md p-1 text-[12.5px] shadow-2xl" style={{ background: C.panel, border: `1px solid ${C.lineStrong}`, color: C.fg }}>
                <ContextMenu.Label className="px-2 py-1 text-[11px]" style={{ color: C.dim }}>{c.name}</ContextMenu.Label>
                <ContextMenu.Item className={MENU_ITEM} onSelect={() => editInAirframe(c.id)}>Edit in Design</ContextMenu.Item>
                <ContextMenu.Item className={MENU_ITEM} disabled={reorderLocked || idx === 0} onSelect={() => runOp(moveComponent(c.id, -1))}>Move toward the nose</ContextMenu.Item>
                <ContextMenu.Item className={MENU_ITEM} disabled={reorderLocked || idx === visible.length - 1} onSelect={() => runOp(moveComponent(c.id, 1))}>Move toward the tail</ContextMenu.Item>
                <ContextMenu.Separator className="my-1 h-px" style={{ background: C.line }} />
                <ContextMenu.Item className={MENU_ITEM} disabled={removeLocked || vehicle.components.length <= 1} onSelect={() => runOp(removeComponent(c.id))}>Remove</ContextMenu.Item>
              </ContextMenu.Content>
            </ContextMenu.Portal>
            </ContextMenu.Root>
          );
        })}
      </div>

      <div className="flex items-center gap-1.5 p-2" style={{ borderTop: `1px solid ${C.line}` }}>
        <Popover.Root open={addOpen} onOpenChange={setAddOpen}>
          <Popover.Trigger asChild>
            <button className="flex flex-1 items-center justify-center gap-2 rounded px-2 py-1.5 text-[12px]" style={{ border: `1px solid ${C.line}`, color: C.muted }} title="Add a component to the assembly"><Plus size={13} />Add part</button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content side="top" align="start" sideOffset={6} className="z-50 w-[250px] rounded-md p-1 shadow-2xl" style={{ background: C.panel, border: `1px solid ${C.lineStrong}`, color: C.fg }}>
              {ADDABLE_COMPONENTS.map(({ type, label }) => (
                <Popover.Close key={type} asChild>
                  <button onClick={() => runOp(addComponent(type, refDiameter))} className="block w-full rounded px-2.5 py-1.5 text-left text-[12.5px] hover:bg-[var(--c-hover)]">{label}</button>
                </Popover.Close>
              ))}
              <div className="my-1 h-px" style={{ background: C.line }} />
              <Popover.Close asChild>
                <button onClick={() => addCanards()} className="block w-full rounded px-2.5 py-1.5 text-left text-[12.5px] hover:bg-[var(--c-hover)]">Forward canards (fin set)</button>
              </Popover.Close>
              {!staging && (
                <Popover.Close asChild>
                  <button onClick={() => addBoosterStage()} className="block w-full rounded px-2.5 py-1.5 text-left text-[12.5px] hover:bg-[var(--c-hover)]" style={{ color: C.accent }}>Add booster stage (2-stage)</button>
                </Popover.Close>
              )}
              <div className="px-2.5 py-1.5 text-[10.5px]" style={{ color: C.dim }}>Undoable. The new part is selected for editing.</div>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
        <VendorCatalogMenu onAdd={(op) => runOp(op)} />
        <TemplateMenu />
      </div>
    </div>
  );
}

function VendorCatalogMenu({ onAdd }: { onAdd: (op: ComponentOpResult) => void }) {
  const addVendorPart = useWS((s) => s.addVendorPart);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<VendorPartCategory | 'all'>('all');
  const results = useMemo(() => searchVendorParts(query, category), [query, category]);

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className="flex items-center gap-1.5 rounded px-2 py-1.5 text-[12px] hover:bg-[var(--c-hover)]"
          style={{ border: `1px solid ${C.line}`, color: C.muted }}
          title="Commercial parts catalog (Estes, LOC, Blue Tube, Wildman, Madcow, Fruity Chutes, SkyAngle)"
          aria-label="Open parts catalog"
          data-vendor-catalog-trigger="true"
        >
          <Package size={13} />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          aria-label="Commercial parts catalog"
          side="top"
          align="end"
          sideOffset={6}
          className="z-50 w-[300px] rounded-md p-2 shadow-2xl"
          style={{ background: C.panel, border: `1px solid ${C.lineStrong}`, color: C.fg }}
        >
          <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium" style={{ color: C.muted }}>
            <span>Commercial Parts Library</span>
            <span className="font-geist-mono text-[10px]" style={{ color: C.dim }}>{results.length} parts</span>
          </div>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search Estes, LOC, Wildman, Iris…"
            aria-label="Search commercial parts catalog"
            className="mb-1.5 w-full rounded px-2 py-1 text-[11.5px] outline-none focus-visible:ring-2 focus-visible:ring-[rgba(110,231,247,.5)]"
            style={{ background: C.sunken, border: `1px solid ${C.line}`, color: C.fg }}
          />
          <div className="mb-1.5 flex gap-1" role="group" aria-label="Catalog category filter">
            {([
              ['all', 'All'],
              ['bodytube', 'Tubes'],
              ['nosecone', 'Noses'],
              ['parachute', 'Chutes'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={category === id}
                onClick={() => setCategory(id)}
                className="rounded px-1.5 py-0.5 text-[10.5px]"
                style={{
                  background: category === id ? `color-mix(in srgb, ${C.accent} 14%, transparent)` : C.sunken,
                  border: `1px solid ${category === id ? `color-mix(in srgb, ${C.accent} 45%, transparent)` : C.line}`,
                  color: category === id ? C.fg : C.muted,
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="thin-scroll max-h-[240px] space-y-0.5 overflow-y-auto">
            {results.length === 0 ? (
              <p className="px-2 py-3 text-center text-[11px]" style={{ color: C.dim }}>
                No catalog parts match "{query}".
              </p>
            ) : (
              results.map((part) => (
                <button
                  key={part.sku}
                  type="button"
                  onClick={() => {
                    onAdd(addVendorPart(part));
                    setOpen(false);
                  }}
                  className="block w-full rounded px-2 py-1.5 text-left hover:bg-[var(--c-hover)]"
                >
                  <div className="flex items-center justify-between gap-2 text-[12px]">
                    <span className="truncate font-medium" style={{ color: C.fg }}>{part.name}</span>
                    <span className="shrink-0 font-geist-mono text-[9.5px]" style={{ color: C.dim }}>{part.manufacturer}</span>
                  </div>
                  <div className="truncate text-[10.5px]" style={{ color: C.muted }}>{part.summary}</div>
                </button>
              ))
            )}
          </div>
          <div className="mt-1.5 pt-1 text-[10px]" style={{ borderTop: `1px solid ${C.line}`, color: C.dim }}>
            Nominal published catalog dimensions; editable and undoable after insertion.
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

const MENU_ITEM = 'cursor-pointer rounded px-2 py-1.5 outline-none data-[disabled]:cursor-default data-[disabled]:opacity-40 data-[highlighted]:bg-[var(--c-hover)]';

function TemplateMenu() {
  const loadPreset = useWS((s) => s.loadPreset);
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button type="button" aria-label="Start from a template" className="flex items-center gap-2 rounded px-2 py-1.5 text-[12px] hover:bg-[var(--c-hover)]" style={{ border: `1px solid ${C.line}`, color: C.muted }} title="Start from a template"><LayoutTemplate size={13} /></button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content aria-label="Start from a template" side="top" align="end" sideOffset={6} className="z-50 w-[260px] rounded-md p-1 shadow-2xl" style={{ background: C.panel, border: `1px solid ${C.lineStrong}`, color: C.fg }}>
          {PRESETS.map((p) => (
            <Popover.Close key={p.id} asChild>
              <button onClick={() => replaceDesign(`the ${p.label} example`, () => loadPreset(p.id))} className="block w-full rounded px-2.5 py-2 text-left hover:bg-[var(--c-hover)]">
                <div className="text-[12.5px]">{p.label}</div>
              </button>
            </Popover.Close>
          ))}
          <div className="px-2.5 py-1.5 text-[10.5px]" style={{ color: C.dim }}>Replaces your design with an editable copy of the example. It asks first if you have unsaved edits; Undo brings your design back.</div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
