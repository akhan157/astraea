import type { FileStatus } from '../../state/project';

export function fileStateLabel(file: FileStatus): string {
  if (file.kind === 'saved') return `saved (revision ${file.revision})`;
  if (file.kind === 'dirty-unsaved') return 'changes not saved here yet';
  if (file.kind === 'saving') return 'saving…';
  if (file.kind === 'error') return file.message;
  return 'nothing saved here this session';
}
