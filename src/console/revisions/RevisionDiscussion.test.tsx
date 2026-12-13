// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createRevisionSnapshot } from '../../application/revisions';
import { exportableProject } from '../../state/project';
import { RevisionDiscussion, type Review } from './RevisionDiscussion';

afterEach(cleanup);

const snapshot = createRevisionSnapshot({ project: exportableProject(), label: 'Test', variantId: 'main', parentId: null });
const revisions = [
  { ...snapshot, id: 'b', label: 'First', createdAt: '2026-01-01T00:00:00.000Z' },
  { ...snapshot, id: 'a', label: 'Second', createdAt: '2026-01-02T00:00:00.000Z' },
];
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const click = (name: string) => fireEvent.click(button(name));
const type = (value: string) => fireEvent.change(screen.getByRole('textbox'), { target: { value } });
const approve = 'Approve for team review';

function setup() {
  const onAdd = vi.fn<(r: Review) => void>();
  const view = (reviews: Review[], author = ' Ada ', snapshots = revisions) =>
    <RevisionDiscussion reviews={reviews} author={author} revisions={snapshots} onAdd={onAdd} />;
  const { rerender } = render(view([]));
  function post(action: string) {
    type('  Message  ');
    const count = onAdd.mock.calls.length;
    click(action);
    expect(onAdd).toHaveBeenCalledTimes(count + 1);
    rerender(view(onAdd.mock.calls.map(([r]) => r)));
    return onAdd.mock.calls[count][0];
  }
  return { post, onAdd, update: (...args: Parameters<typeof view>) => rerender(view(...args)) };
}

it('posts trimmed comments and linked replies with distinct IDs and ISO dates', () => {
  const { post } = setup();
  const first = post('Comment');
  expect(first).toEqual({
    id: expect.any(String), revisionId: 'a', contentHash: snapshot.contentHash, author: 'Ada',
    at: new Date(first.at).toISOString(), kind: 'comment', body: 'Message',
  });
  click('Reply to #1');
  expect(document.activeElement).toBe(screen.getByLabelText('Reply to #1'));
  const reply = post('Post reply');
  expect(reply.id).not.toBe(first.id);
  expect(reply).toMatchObject({ kind: 'comment', replyTo: first.id });
});

it('requires fresh approval after all requests close, even with out-of-order timestamps', () => {
  const { post, update } = setup();
  const approval = post(approve);
  expect(approval).not.toHaveProperty('replyTo');
  expect(screen.getByText('Approved for team review')).toBeTruthy();
  const first = post('Request changes');
  expect(first.kind).toBe('request-changes');
  expect(first).not.toHaveProperty('replyTo');
  const second = post('Request changes');
  click('Resolve request #2');
  const resolution = post('Resolve request');
  expect(resolution).toMatchObject({ kind: 'resolve', replyTo: first.id });
  type('Ready');
  expect(button(approve).disabled).toBe(true);
  click('Resolve request #3');
  const last = post('Resolve request');
  expect(last.replyTo).toBe(second.id);
  update([{ ...approval, at: '2099-01-01T00:00:00.000Z' }, first, second, resolution,
    { ...approval, id: 'premature' }, last]);
  expect(screen.getByText('Team review pending')).toBeTruthy();
  type('Ready');
  expect(button(approve).disabled).toBe(false);
});

it('isolates revision links and keeps missing and mismatched entries readable', () => {
  const { post, update } = setup();
  const request = post('Request changes');
  type('Draft');
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'b' } });
  expect(screen.getByLabelText<HTMLTextAreaElement>('Review message').value).toBe('');
  update([request, { ...request, id: 'old', revisionId: 'b', contentHash: 'other' },
    { ...request, id: 'gone', revisionId: 'deleted' }]);
  fireEvent.click(screen.getByText(/Unlinked reviews/));
  expect(screen.getByText(/Content hash mismatch/)).toBeTruthy();
  expect(screen.getByText(/Missing checkpoint/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Resolve/ })).toBeNull();
  type('Ready');
  expect(button(approve).disabled).toBe(false);
  update([request], 'Ada', []);
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.getByText(/Missing checkpoint/)).toBeTruthy();
});

it('disables empty, oversized, anonymous and stale actions', () => {
  const { post, update } = setup();
  type('  ');
  expect(button('Comment').disabled).toBe(true);
  type('x'.repeat(4001));
  expect(button('Request changes').disabled).toBe(true);
  type('x'.repeat(4000));
  expect(button('Comment').disabled).toBe(false);
  const request = post('Request changes');
  update([request], '  ');
  expect(screen.getAllByRole<HTMLButtonElement>('button').every(b => b.disabled)).toBe(true);
  update([request]);
  click('Resolve request #1');
  type('Done');
  update([]);
  expect(button('Resolve request').disabled).toBe(true);
  click('Cancel');
  expect(button('Comment').disabled).toBe(false);
});

it('keeps prior approval read-only when checkpoint content no longer matches', () => {
  const { post, update } = setup();
  const approval = post(approve);
  const edited = JSON.parse(snapshot.projectJson);
  edited.vehicle.name += ' changed';
  update([approval], 'Ada', [{ ...revisions[1], projectJson: JSON.stringify(edited) }]);
  expect(screen.getByText(/Unlinked reviews/)).toBeTruthy();
  expect(screen.queryByText('Approved for team review')).toBeNull();
  expect(screen.queryByRole('button', { name: approve })).toBeNull();
});
