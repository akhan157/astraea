import { encode, type WorkingData } from './workingSessionCodec';

self.onmessage = ({ data }: MessageEvent<{ snapshot: WorkingData; revision: number }>) => {
  try {
    self.postMessage(encode(data.snapshot, data.revision));
  } catch {
    // Report validation failure without exposing project contents.
    self.postMessage(null);
  }
};
