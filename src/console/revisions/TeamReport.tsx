import { useId, useState } from 'react';
import { downloadText } from '../../io/files';
import { Button } from '../kit/Fields';
import { C } from '../kit/theme';
import { handoffHtml, handoffMarkdown, handoffSections, scope, type TeamReportProps } from './teamHandoff';

export function TeamReport(props: TeamReportProps) {
  const privacyId = useId();
  const [status, setStatus] = useState('');
  const sections = handoffSections(props);

  function save(format: 'HTML' | 'Markdown') {
    try {
      if (format === 'HTML') {
        downloadText('team-handoff.html', handoffHtml(sections), 'text/html');
      } else {
        downloadText('team-handoff.md', handoffMarkdown(sections), 'text/markdown');
      }
      setStatus(`${format} download requested.`);
    } catch {
      setStatus(`Could not download ${format}. Check download permissions and try again.`);
    }
  }

  return (
    <fieldset aria-describedby={privacyId} className="min-w-0 space-y-2 text-xs" style={{ color: C.fg }}>
      <legend className="font-semibold">Team handoff</legend>
      <p id={privacyId} style={{ color: C.warn }}>
        Check before sharing. Both files include names, snapshot labels, IDs, hashes, timestamps,
        full discussion and team history. These may contain private information. Raw project data is excluded.
      </p>
      <p style={{ color: C.muted }}>{scope}</p>
      <details>
        <summary className="cursor-pointer">Preview handoff contents</summary>
        <div role="region" aria-label="Handoff contents" tabIndex={0}
          className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded p-2 [overflow-wrap:anywhere]"
          style={{ background: C.sunken }}>
          {sections.map((section, index) => (
            <div key={index} className="mb-3 space-y-1">
              <strong>{section.title}</strong>
              {section.details.map((line, i) => <p key={i}>{line}</p>)}
              {section.entries.map((entry, i) => (
                <div key={i} className="border-l pl-2" style={{ borderColor: C.lineStrong }}>
                  <p style={{ color: C.muted }}>{entry.heading}</p>
                  <p>{entry.text}</p>
                </div>
              ))}
            </div>
          ))}
        </div>
      </details>
      <div className="flex flex-wrap gap-1">
        <Button small primary onClick={() => save('HTML')}>Export printable HTML</Button>
        <Button small onClick={() => save('Markdown')}>Export Markdown</Button>
      </div>
      <p role="status">{status}</p>
    </fieldset>
  );
}
