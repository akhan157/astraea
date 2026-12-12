// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FieldRow, OptionalNumberField, Segmented, TextField } from './Fields';
import { Checkbox, Range, Select } from './Controls';
import { Disclosure } from './Disclosure';

afterEach(cleanup);

function SelectHarness(): React.JSX.Element {
  const [value, setValue] = useState('b');
  return (
    <Select ariaLabel="Test select" value={value} onChange={setValue}>
      <option value="a">A</option>
      <option value="b">B</option>
    </Select>
  );
}

describe('themed controls keep their native roles and names', () => {
  it('Select remains a combobox', () => {
    render(<SelectHarness />);
    const select = screen.getByRole('combobox', { name: 'Test select' }) as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'a' } });
    expect(select.value).toBe('a');
  });

  it('Checkbox remains a checkbox', () => {
    let last = false;
    render(<Checkbox ariaLabel="Test checkbox" checked={false} onChange={(v: boolean) => { last = v; }} />);
    const box = screen.getByRole('checkbox', { name: 'Test checkbox' });
    fireEvent.click(box);
    expect(last).toBe(true);
  });

  it('Range remains a slider and reports the numeric value', () => {
    let last = 0;
    render(<Range ariaLabel="Test range" value={5} min={0} max={10} step={1} onChange={(v: number) => { last = v; }} />);
    const slider = screen.getByRole('slider', { name: 'Test range' });
    fireEvent.change(slider, { target: { value: '7' } });
    expect(last).toBe(7);
  });

  it('Disclosure remains a native details/summary pair', () => {
    const { container } = render(<Disclosure summary="More information"><p>Full text</p></Disclosure>);
    const details = container.querySelector('details[data-kit-disclosure]');
    expect(details).not.toBeNull();
    const summary = details?.querySelector('summary');
    expect(summary?.textContent).toContain('More information');
    expect(summary?.hasAttribute('aria-expanded')).toBe(false);
  });
});

describe('keyboard access and field descriptions', () => {
  it('tabs to one radio, moves selection with focus and wraps at both ends', async () => {
    function Choices() {
      const [value, setValue] = useState('B');
      return <Segmented ariaLabel="View" value={value} onChange={setValue}
        options={['A', 'B', 'C'].map((label) => ({ label, value: label }))} />;
    }
    const user = userEvent.setup();
    render(<><Choices /><button>Next</button></>);
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'B' }));
    for (const [key, name] of [['ArrowRight', 'C'], ['ArrowDown', 'A'], ['ArrowLeft', 'C'], ['ArrowUp', 'B'], ['Home', 'A'], ['End', 'C']]) {
      await user.keyboard(`{${key}}`);
      expect(document.activeElement).toBe(screen.getByRole('radio', { name, checked: true }));
    }
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Next' }));
  });

  it('uses the row name for text inputs and skips disabled custom controls', async () => {
    const user = userEvent.setup();
    render(<>
      <Checkbox checked disabled ariaLabel="Locked" onChange={() => {}} />
      <Range min={0} max={5} value={1} disabled ariaLabel="Scale" onChange={() => {}} />
      <FieldRow label="Caption"><TextField value="" onChange={() => {}} /></FieldRow>
    </>);
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Caption' }));
  });

  it('describes an invalid optional value until editing resumes', () => {
    render(<OptionalNumberField ariaLabel="Count" value={1} min={0} kind="raw" onChange={() => {}} onClear={() => {}} />);
    const input = screen.getByRole('textbox', { name: 'Count' });
    fireEvent.change(input, { target: { value: '-2' } });
    fireEvent.blur(input);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe(screen.getByRole('alert').id);
    fireEvent.change(input, { target: { value: '2' } });
    expect(input.hasAttribute('aria-describedby')).toBe(false);
    expect(input.hasAttribute('aria-invalid')).toBe(false);
  });
});
