import { expect, it } from 'vitest';
import { TOOLS } from '../tools';
import { workflow } from './workflow';

it('makes parts and every workstation tool reachable from the workflow', () => {
  expect(new Set(workflow.flatMap(step => step.pages))).toEqual(new Set(['parts', ...TOOLS.map(tool => tool.id)]));
});
