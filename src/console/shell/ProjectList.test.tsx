// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectList } from './ProjectList';

afterEach(cleanup);

it('finds saved copies by project or vehicle and only deletes after confirmation', () => {
  const projects = ['Zephyr', 'Alpha'].map((name, i) => ({
    id: String(i), name, vehicleName: i ? 'Falcon' : 'Orion', componentCount: 2,
    updatedAt: '2026-12-01', savedAt: '2026-12-01', sizeBytes: 500,
  }));
  const onDelete = vi.fn();
  const onOpen = vi.fn();
  render(<ProjectList projects={projects} onDelete={onDelete} onOpen={onOpen} />);
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'name' } });
  expect(screen.getAllByRole('button')[0].textContent).toContain('Alpha');
  const search = screen.getByRole('searchbox');
  fireEvent.change(search, { target: { value: 'orION' } });
  expect(screen.queryByText('Alpha')).toBeNull();
  fireEvent.click(screen.getByText('Zephyr'));
  expect(onOpen).toHaveBeenCalledWith(projects[0]);
  fireEvent.click(screen.getByLabelText('Delete Zephyr from browser library'));
  fireEvent.click(screen.getByText('Cancel'));
  expect(onDelete).not.toHaveBeenCalled();
  fireEvent.change(search, { target: { value: 'none' } });
  expect(screen.getByRole('status').textContent).toContain('No matches');
  fireEvent.change(search, { target: { value: 'alpha' } });
  fireEvent.click(screen.getByLabelText('Delete Alpha from browser library'));
  fireEvent.click(screen.getByText('Confirm delete'));
  expect(onDelete).toHaveBeenCalledWith(projects[1]);
});

it('cancels a pending deletion when refreshed content has the same timestamp', () => {
  const entry = { id: '1', name: 'Alpha', vehicleName: 'Example', componentCount: 2,
    updatedAt: '2026-12-01', savedAt: '2026-12-01', sizeBytes: 500 };
  const list = (revision: string) => <ProjectList projects={[{ ...entry, revision }]} onDelete={vi.fn()} onOpen={vi.fn()} />;
  const { rerender } = render(list('first'));
  fireEvent.click(screen.getByLabelText('Delete Alpha from browser library'));
  expect(screen.getByText('Confirm delete')).toBeTruthy();
  rerender(list('second'));
  expect(screen.queryByText('Confirm delete')).toBeNull();
});
