import { Note } from '../evidence/studioKit';

/** Its own file, so screens open at start-up do not load the whole candidate-model panel for one sentence. */
export function CandidateRefusalNotice({ title, message }: { title: string; message: string }) {
  return <Note tone="warn" role="status"><strong>{title}</strong> {message}</Note>;
}
