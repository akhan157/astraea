// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useProjectStore } from '../../state/project';
import { useSessionStore } from '../../state/session';
import { HelpCenter, closeHelpCenter, openHelpCenter } from './HelpCenter';
import { useOnboardingStore } from './onboardingState';

afterEach(() => {
  cleanup();
  closeHelpCenter();
  vi.restoreAllMocks();
  localStorage.clear();
});

function openLessons() {
  openHelpCenter();
  const view = render(<HelpCenter onOpenShortcuts={() => undefined} />);
  fireEvent.click(screen.getByRole('tab', { name: /Lessons/ }));
  return view;
}

function choose(name: string) {
  fireEvent.click(screen.getByRole('button', { name }));
}

it('coaches retries, resumes after remount and lets learners repeat one lesson independently', () => {
  const view = openLessons();
  expect(screen.getAllByRole('option')).toHaveLength(3);
  choose('Overwrite Atlas · Original');
  expect(screen.getByText(/Try again.*replaces/)).toBeTruthy();
  expect(screen.getByText('Task 1 of 2')).toBeTruthy();
  choose('Save to library as Atlas · Trial');
  view.unmount();
  openLessons();
  expect(screen.getByText('Task 2 of 2')).toBeTruthy();
  choose('Search for Trial');
  expect(screen.getByText('Lesson complete')).toBeTruthy();
  fireEvent.click(screen.getByRole('option', { name: /Compare revisions/ }));
  choose('Prior edit checkpoint');
  expect(screen.getByText(/Try again.*previous edit/)).toBeTruthy();
  choose('Saved revision · Review A');
  choose('1 new item');
  expect(screen.getByRole('tab', { name: /Lessons · 2\/3/ })).toBeTruthy();
  choose('Practice again');
  expect(screen.getByRole('option', { name: /Organize saved projects/ }).textContent).toContain('Completed');
  expect(screen.getByText('Task 1 of 2')).toBeTruthy();
});

it('finds lessons by search and keeps practice isolated from project, session and onboarding', () => {
  const project = useProjectStore.getState();
  const session = useSessionStore.getState();
  const onboarding = useOnboardingStore.getState();
  openHelpCenter();
  render(<HelpCenter onOpenShortcuts={() => undefined} />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'stale lesson' } });
  expect(screen.getByRole('option', { name: /Recognize stale results/ })).toBeTruthy();
  choose('The inputs before the edit');
  choose('Save to library');
  expect(screen.getByText(/does not recalculate/)).toBeTruthy();
  choose('Run simulation');
  expect(screen.getByText(/remain stale while it runs/)).toBeTruthy();
  choose('Run 5 · current');
  expect(screen.getByText('Lesson complete')).toBeTruthy();
  expect(useProjectStore.getState()).toBe(project);
  expect(useSessionStore.getState()).toBe(session);
  expect(useOnboardingStore.getState()).toBe(onboarding);
});

it('keeps progress in memory when storage is blocked', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
  openLessons();
  choose('Save to library as Atlas · Trial');
  expect(screen.getByText(/Lesson progress is temporary/)).toBeTruthy();
  fireEvent.click(screen.getByRole('option', { name: /Compare revisions/ }));
  fireEvent.click(screen.getByRole('option', { name: /Organize saved projects/ }));
  expect(screen.getByText('Task 2 of 2')).toBeTruthy();
});

it('moves one tab stop per group and supports keyboard search, wrapping and empty results', () => {
  openHelpCenter();
  render(<HelpCenter onOpenShortcuts={() => undefined} />);
  const search = screen.getByRole('searchbox');
  expect(document.activeElement).toBe(search);
  const tabs = screen.getAllByRole('tab');
  expect(tabs.filter(el => el.tabIndex === 0)).toEqual([tabs[0]]);
  fireEvent.keyDown(tabs[0], { key: 'ArrowLeft' });
  expect(document.activeElement).toBe(tabs.at(-1));
  fireEvent.keyDown(tabs.at(-1)!, { key: 'Home' });
  expect(document.activeElement).toBe(tabs[0]);
  const topics = screen.getAllByRole('option');
  fireEvent.keyDown(search, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(topics[0]);
  fireEvent.keyDown(topics[0], { key: 'ArrowUp' });
  expect(document.activeElement).toBe(topics.at(-1));
  expect(topics.filter(el => el.tabIndex === 0)).toEqual([topics.at(-1)]);
  fireEvent.change(search, { target: { value: 'nothingshouldmatch' } });
  expect(screen.getByRole('status').textContent).toContain('0 topics');
  fireEvent.change(search, { target: { value: 'lost work' } });
  expect(screen.getByRole('heading', { name: 'Recover missing work' })).toBeTruthy();
});
