import { create } from 'zustand';

/** Carries "compare this revision" from the Revisions tool to whichever pane holds the 3D view. */
export const useCompareRequest = create<{ id: string | null }>(() => ({ id: null }));
export const requestCompare = (id: string): void => useCompareRequest.setState({ id });
/** Called by the view that opened the comparison, so a view mounted later does not open it again. */
export const compareHandled = (): void => useCompareRequest.setState({ id: null });
