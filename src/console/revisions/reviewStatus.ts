import type { TeamReview } from '../../formats/projectJson';

// Decisions follow recorded order. A resolution never reinstates a prior approval.
export function reviewStatus(reviews: readonly TeamReview[]) {
  const open = new Set<string>();
  let approved = false;
  for (const review of reviews) {
    if (review.kind === 'request-changes') {
      open.add(review.id);
      approved = false;
    } else if (review.kind === 'resolve' && review.replyTo) {
      open.delete(review.replyTo);
    } else if (review.kind === 'approve' && !open.size) {
      approved = true;
    }
  }
  const label = open.size ? `${open.size} open change request${open.size === 1 ? '' : 's'}`
    : approved ? 'Approved for team review' : 'Team review pending';
  return { open, label };
}
