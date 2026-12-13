import { reviewStatus } from './reviewStatus';
import { useRef, useState } from 'react';
import { hasVerifiedContent, makeRevisionId, type RevisionSnapshot } from '../../application/revisions';
import { formatLocalTimestamp } from '../../formats/localTime';
import { Button } from '../kit/Fields';
import { C } from '../kit/theme';

import type { TeamReview as Review } from '../../formats/projectJson';
export type { Review };

interface Props {
  reviews: Review[];
  author: string;
  revisions: readonly RevisionSnapshot[];
  onAdd: (review: Review) => void;
}

const field = { background: C.sunken, border: `1px solid ${C.line}`, color: C.fg };
const labels = {
  comment: 'Comment',
  'request-changes': 'Changes requested',
  approve: 'Team review approval',
  resolve: 'Request resolved',
};

function Entry({ review }: { review: Review }) {
  return <>
    <strong>{review.author} · {labels[review.kind]}</strong>
    <time className="block" style={{ color: C.muted }} dateTime={review.at}>{formatLocalTimestamp(review.at)}</time>
    <p className="whitespace-pre-wrap">{review.body}</p>
  </>;
}

export function RevisionDiscussion({ reviews, revisions, author, onAdd }: Props) {
  const [selected, setSelected] = useState('');
  const byId = new Map(revisions.map(r => [r.id, r]));
  const revision = byId.get(selected) ?? revisions.at(-1);
  const verified = new Set(revisions.filter(hasVerifiedContent).map(r => r.id));
  const detached = reviews.filter(r => !verified.has(r.revisionId) || byId.get(r.revisionId)?.contentHash !== r.contentHash);

  return (
    <section aria-label="Checkpoint discussion" className="space-y-2 rounded-md p-2.5 text-[11.5px] [overflow-wrap:anywhere]"
      style={{ background: C.panel, border: `1px solid ${C.line}` }}>
      <strong>Checkpoint discussion</strong>
      {revision ? <>
        <label className="block">Checkpoint
          <select className="block w-full rounded p-1" style={field} value={revision.id}
            onChange={event => setSelected(event.target.value)}>
            {revisions.map(r => <option key={r.id} value={r.id}>{r.label} · {formatLocalTimestamp(r.createdAt)}</option>)}
          </select>
        </label>
        {verified.has(revision.id) ? <Thread key={JSON.stringify([revision.id, revision.contentHash])} revision={revision}
          reviews={reviews.filter(r => r.revisionId === revision.id && r.contentHash === revision.contentHash)}
          author={author.trim()} onAdd={onAdd} /> : <p>Checkpoint content could not be verified.</p>}
      </> : <p>Save a checkpoint to start a discussion.</p>}
      {detached.length > 0 && (
        <details>
          <summary>Unlinked reviews ({detached.length}) · read only</summary>
          {detached.map(r => (
            <article key={r.id} className="mt-2 rounded p-2" style={field}>
              <p style={{ color: C.warn }}>
                {byId.has(r.revisionId) ? 'Content hash mismatch' : 'Missing checkpoint'} · {r.revisionId} · {r.contentHash}
              </p>
              <Entry review={r} />
            </article>
          ))}
        </details>
      )}
    </section>
  );
}

type Target = { kind: 'comment' | 'resolve'; id: string };

function Thread({ revision, reviews, author, onAdd }: Omit<Props, 'revisions'> & { revision: RevisionSnapshot }) {
  const [draft, setDraft] = useState('');
  const [target, setTarget] = useState<Target>();
  const input = useRef<HTMLTextAreaElement>(null);
  const { open, label } = reviewStatus(reviews);
  const numbers = new Map(reviews.map((review, index) => [review.id, index + 1]));
  const body = draft.trim();
  const stale = target && (!numbers.has(target.id) || (target.kind === 'resolve' && !open.has(target.id)));
  const disabled = !author || !body || body.length > 4000 || !!stale;
  function compose(next?: Target) {
    setTarget(next);
    input.current?.focus();
  }
  function post(kind: Review['kind']) {
    if (disabled || (kind === 'approve' && open.size) || (kind === 'resolve' && !target)) return;
    onAdd({
      id: makeRevisionId('review'), revisionId: revision.id, contentHash: revision.contentHash,
      author, at: new Date().toISOString(), kind, body,
      ...(target ? { replyTo: target.id } : {}),
    });
    setDraft('');
    compose();
  }

  return <>
    <p role="status">{label}{open.size > 0 && ' · Resolve all before approving.'}</p>
    <ol aria-label="Review history" className="space-y-1.5">
      {reviews.map((r, index) => (
        <li key={r.id} className="rounded p-2" style={field}>
          <span>#{index + 1} {r.replyTo && `· In reply to #${numbers.get(r.replyTo) ?? '?'} `}</span>
          <Entry review={r} />
          <Button small disabled={!author} onClick={() => compose({ kind: 'comment', id: r.id })}>
            Reply <span className="sr-only">to #{index + 1}</span>
          </Button>
          {r.kind === 'request-changes' && (open.has(r.id)
            ? <Button small disabled={!author} onClick={() => compose({ kind: 'resolve', id: r.id })}>
                Resolve <span className="sr-only">request #{index + 1}</span>
              </Button>
            : <span>Resolved</span>)}
        </li>
      ))}
    </ol>

    {stale && <p role="alert">This entry is no longer available for this action. Cancel to continue.</p>}
    <label className="block">
      {target && !stale ? `${target.kind === 'resolve' ? 'Resolution for' : 'Reply to'} #${numbers.get(target.id)}` : 'Review message'}
      <textarea ref={input} disabled={!author} rows={3} maxLength={4000} value={draft}
        className="block w-full rounded p-1.5" style={field} onChange={event => setDraft(event.target.value)} />
    </label>
    <div className="flex flex-wrap gap-1">
      {target ? <>
        <Button small primary disabled={disabled} onClick={() => post(target.kind)}>
          {target.kind === 'resolve' ? 'Resolve request' : 'Post reply'}
        </Button>
        <Button small onClick={() => compose()}>Cancel</Button>
      </> : <>
        <Button small primary disabled={disabled} onClick={() => post('comment')}>Comment</Button>
        <Button small disabled={disabled} onClick={() => post('request-changes')}>Request changes</Button>
        <Button small disabled={disabled || !!open.size} onClick={() => post('approve')}>Approve for team review</Button>
      </>}
    </div>
  </>;
}
