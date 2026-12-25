import { committedRun, useConsoleJobs } from './store';
import { openProjectFromLibrary, type ProjectStatus } from '../state/projectIo';

/** Open a saved project and fly it once, so its results are there again. Results themselves are not stored in the library. */
export async function openSavedAndFly(entry: Parameters<typeof openProjectFromLibrary>[0]): Promise<ProjectStatus> {
  const status = await openProjectFromLibrary(entry);
  if (status.kind === 'ok' && !committedRun()) void useConsoleJobs.getState().run();
  return status;
}
