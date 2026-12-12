# Astraea 1.2 project history review

The integration combines experiment notes (#67), printable comparisons (#68), the searchable timeline (#69) and portable archives (#70). It changes project management and reporting. It adds no flight validation results.

## Follow a decision

1. Save a baseline in Design → Revisions. Branch from it and save a second checkpoint. Branching preserves the working design. Restore a checkpoint to bring its inputs into the editor.
2. Add an experiment note and link it to the checkpoint. Save the project. Notes stay with the project when a checkpoint is restored. Checkpoint descriptions remain part of history.
3. Open Project menu → Project dashboard → Project timeline. Search for a phrase from the note, filter by variant and follow the checkpoint link. Inspecting the record leaves the editor unchanged.
4. Compare checkpoints and choose HTML for printing or Markdown for a review. The report includes labels, recognized scalar inputs, checks and recorded metrics. Check these for private details before sharing.
5. To move the project and history together, download a complete archive. On the receiving device, import it, check the counts and save under a new library name. Reopen that library entry to verify the linked checkpoint.

## Findings and fixes

- The independent Opus 5.5 review found that the first library save could disconnect imported history. A new library entry now claims the unused import ID in the same write that checks for conflicts. A second named copy gets a separate ID. Use a complete archive to transfer a full history to another copy.
- Earlier clients could discard notes. Only project files with notes use schema 1.14.0. Files without notes continue to use 1.13.0. Two byte comparison tests caught an initial change to the default format.
- New checkpoints omit project notes so deleting a note does not leave a hidden copy in each checkpoint. Past exports may still contain it. Deleting a checkpoint or variant requires confirmation.
- The timeline now counts a ledger entry and its matching evidence reference once. References without a ledger entry remain visible. Cases without an input match can appear under Unassigned.
- The archive confirmation starts on Keep my project. If history exceeds the browser storage quota, import stops before replacing the working project.

## Limits

Archives are unencrypted and may include raw logs, location data and past revisions. Checksums catch accidental damage. They cannot prove who created the archive. Browser storage can fill before the 64 MiB file limit. Keep the original archive.

The automated browser workflow checks keyboard navigation, reload, report downloads, print media layout, cancellation, damaged archives and saving and reopening an imported copy. It does not establish novice usability, screen reader behavior, physical print quality or native desktop support. Those require separate acceptance testing.
