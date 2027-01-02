import type { ToolId } from '../tools';

export type Page = 'parts' | ToolId;
export const workflow: { name: string; pages: Page[] }[] = [
  { name: 'Goal', pages: ['launch'] },
  { name: 'Airframe', pages: ['parts', 'mass'] },
  { name: 'Motor', pages: ['motor'] },
  { name: 'Recovery', pages: ['recovery'] },
  { name: 'Flight', pages: ['results', 'timeline', 'events'] },
  { name: 'Stability', pages: ['aero', 'breakdown', 'inputs'] },
  { name: 'Loads', pages: ['structures', 'flutter', 'thermal'] },
  { name: 'Landing', pages: ['map', 'monte-carlo'] },
  { name: 'Tuning', pages: ['trade', 'airbrakes'] },
  { name: 'Review', pages: ['checks', 'model-history', 'revisions'] },
  { name: 'Build', pages: ['exports', 'mass'] },
  { name: 'Launch day', pages: ['mission', 'card'] },
  { name: 'Flight logs', pages: ['evidence'] },
];
