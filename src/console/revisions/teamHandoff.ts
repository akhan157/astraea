import { hasVerifiedContent, type RevisionSnapshot } from '../../application/revisions';

import { reviewStatus } from './reviewStatus';
import type { ProjectTeam as Team, TeamReview } from '../../formats/projectJson';

export interface TeamReportProps {
  team: Team;
  projectName: string;
  revisions: readonly RevisionSnapshot[];
}

export const scope = 'Approval applies only to the named snapshot and matching content hash for team review. It is never flight approval. Unlinked reviews carry no approval.';

const actions = {
  comment: 'Comment',
  'request-changes': 'Changes requested',
  approve: 'Team approval recorded',
  resolve: 'Resolution',
};

interface Section {
  title: string;
  details: string[];
  entries: { heading: string; text: string }[];
}

function reference(id: string, hash: string) {
  return `Revision ${id} · Content hash ${hash}`;
}

// Only the explicit fields below cross the export boundary.
export function handoffSections({ team, projectName, revisions }: TeamReportProps): Section[] {
  const sections: Section[] = [{
    title: projectName,
    details: [
      `Team · ${team.name}`,
      `Owner · ${team.owner}`,
      `Contributors · ${team.contributors.join(', ') || 'None listed'}`,
      `Saved snapshots · ${revisions.length} · Review entries · ${team.reviews.length}`,
    ],
    entries: [],
  }];
  const snapshots = new Map<string, Map<string, Section>>();
  for (const revision of revisions) {
    const section: Section = {
      title: revision.label,
      details: [`Saved ${revision.createdAt}`, reference(revision.id, revision.contentHash)],
      entries: [],
    };
    sections.push(section);
    const versions = snapshots.get(revision.id) ?? new Map<string, Section>();
    if (hasVerifiedContent(revision)) versions.set(revision.contentHash, section);
    else section.details.push('Checkpoint content could not be verified.');
    snapshots.set(revision.id, versions);
  }
  if (!revisions.length) sections[0].details.push('No saved snapshots.');
  const missing: Section = { title: 'Unlinked reviews', details: [], entries: [] };
  const threads = new Map<Section, TeamReview[]>();
  const byId = new Map(team.reviews.map(review => [review.id, review]));
  for (const review of team.reviews) {
    const versions = snapshots.get(review.revisionId);
    const section = versions?.get(review.contentHash);
    if (section) {
      const thread = threads.get(section) ?? [];
      thread.push(review);
      threads.set(section, thread);
    }
    const heading = [actions[review.kind], review.author, review.at, `Entry ${review.id}`];
    if (!section) {
      heading.unshift(versions ? 'Content hash mismatch' : 'Missing snapshot', reference(review.revisionId, review.contentHash));
    }
    if (review.replyTo) {
      const parent = byId.get(review.replyTo);
      const linked = parent?.revisionId === review.revisionId && parent.contentHash === review.contentHash;
      heading.push(`${linked ? 'Reply to' : 'Missing reply target'} ${review.replyTo}`);
    }
    (section ?? missing).entries.push({ heading: heading.join(' · '), text: review.body });
  }
  for (const section of sections.slice(1)) {
    section.details.push(section.entries.length ? reviewStatus(threads.get(section)!).label : 'No review entries.');
  }
  if (missing.entries.length) sections.push(missing);
  sections.push({
    title: 'Team history',
    details: team.history.length ? [] : ['No history recorded.'],
    entries: team.history.map(event => ({ heading: `${event.author} · ${event.at}`, text: event.action })),
  });
  return sections;
}

function html(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

// Keep user text inside a single Markdown block, including pasted headings and links.
function markdown(value: string) {
  return html(value).replace(/[\\`*_{}[\]()|!~#+$]/g, '\\$&')
    .replaceAll('://', '&#58;//').replaceAll('@', '&#64;').replace(/\r\n?|\n/g, '<br>');
}

export function handoffMarkdown(sections: Section[]) {
  return ['# Astraea · Team handoff', scope, ...sections.flatMap(section => [
    `## ${markdown(section.title)}`,
    section.details.map(line => `- ${markdown(line)}`).join('\n'),
    ...section.entries.map(entry => `**${markdown(entry.heading)}**${entry.text ? `<br>${markdown(entry.text)}` : ''}`),
  ])].filter(Boolean).join('\n\n') + '\n';
}

export function handoffHtml(sections: Section[]) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Team handoff · ${html(sections[0].title)}</title>
<style>
*{box-sizing:border-box}
body{margin:0 auto;padding:4vw;max-width:52rem;color:#172c40;font:16px/1.55 system-ui,sans-serif;overflow-wrap:anywhere}
header{border-top:5px solid #146873;padding-top:1rem}
h1,h2,h3,p{margin:0 0 .5rem;white-space:pre-wrap}
h1{font-size:2rem;letter-spacing:-.04em}
h2{font-size:1.35rem;color:#146873}
h3{font:600 .85rem/1.6 ui-monospace,monospace;color:#40576c}
header p{background:#edf6f6;border-left:3px solid #146873;padding:.8rem 1rem}
section{padding:1.4rem 0;border-bottom:1px solid #b6c7cf}
article{margin-top:1rem;padding-left:1rem;border-left:2px solid #b6c7cf}
@page{margin:18mm}
@media print{body{padding:0;max-width:none;font-size:11pt}h1,h2,h3{break-after:avoid}article,header{break-inside:avoid}p{orphans:3;widows:3}}
</style></head><body>
<header><h1>Astraea · Team handoff</h1><p>${scope}</p></header>
<main>${sections.map(section => `<section><h2>${html(section.title)}</h2>
${section.details.map(line => `<p>${html(line)}</p>`).join('')}
${section.entries.map(entry => `<article><h3>${html(entry.heading)}</h3><p>${html(entry.text)}</p></article>`).join('')}
</section>`).join('\n')}</main></body></html>`;
}
