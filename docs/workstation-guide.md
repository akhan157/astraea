# Astraea workstation guide

For a quick visual walkthrough with captioned videos (Current and Flightline layouts), open **Help → How to use Astraea** in the app or visit the [How-to guide](https://astraea-5e2.pages.dev/guide/).

## Your first five minutes

1. Choose **Try a guided example**. New users start in **Essentials**. If you already have unsaved changes, keep the current project and save a copy before starting. You can also import an OpenRocket (`.ork`) or RockSim (`.rkt`) file, or build from the **Commercial parts library** in **Design**.
2. In **Design**, select a part, edit one field and press Enter. Choose **Undo**. If an edit is staged, apply or discard it before saving a checkpoint.
3. Open **Flight**, optionally type a nearby town name to set the launch site coordinates, elevation, map, and weather together, and choose **Run simulation**. Wait for **Current**. Essentials opens **Results** with the previous run alongside the latest one when available. Choose **Explain** for a value’s basis or **Timeline** for charts. An older result can remain on screen while the next run finishes. Current describes which inputs produced the result.
4. In **Verify**, read one check and the reason for its status. An unknown result needs more information. Even a passing check cannot authorize a flight.
5. Give your practice copy a name in the **Project** menu and choose **Save to library**. Reopen it from **Project dashboard**. For a portable backup, choose **Download complete archive**.

Drag a slider or scrub a unit label to preview a size. The drawing follows your edit while the tables refresh less often. Release to apply the size in one undo step and update the flight preview. The yellow outline shows the previous size from the last run, even when it sits inside the new shape. Choose **Hide outline** for an unobstructed view and **Show last run** to bring it back.

## Layouts, studies, and provenance

- **Current and Flightline layouts:** Astraea offers two layouts over the exact same project format and Rust/WASM engine. Switch from the Current layout using **Try Flightline** in the bottom status bar (or `/app/?ui=flightline`), and switch back from **Display** at the top of Flightline without losing unsaved work or run history.
- **Aero, Thermal, and Max-Q structures:** In **Aero**, read speed in Mach from left to right. The title names the vertical quantity. The normal-force slope chart fits its simulated samples and dashed reference by default. Choose **Full range** to compare its horizontal scale with the other charts, then **Fit data** to zoom back. Empty stretches indicate missing samples. Engineering and Research views also expose **Thermal** (`M 0–6` steady-state heating screening) and **Max-Q structures** (bending and NASA SP-8007 buckling screening).
- **Monte Carlo and 3D Terrain Recovery Map:** In **Flight → Show studies → Monte Carlo** (or **Landing → Monte Carlo** in Flightline), run perturbed 6-DOF ensembles with optional layered upper-air winds, inspect Silverman 2D KDE landing contours (`50/85/90/99%`), overlay waiver/keep-out polygons on the **3D Terrain Recovery Map**, and export **GPX/KML** walk-out tracks.
- **Provenance badges:** Every analytical panel shows one of three tiers — **Benchmarked** (compared against flight or wind-tunnel data within stated scope), **Engineering model** (textbook/analytical model with regime warnings), or **Labs** (exploratory tools such as 3D/mixed grain ballistics, OpenMotor `.ric` import, NASA CEA equilibrium chemistry, and the SRAD 6-DOF bridge).

The start screen shows up to three recent saves. Open **Project dashboard** to search all saved copies or **Browse examples** to pick a template. In the guide, **Explain terms** opens definitions for the current step.

Return to **Help → Learning center & glossary** for the interactive guide, practice lessons, keyboard shortcuts and definitions, or **Help → How to use Astraea** for the captioned walkthrough videos. Essentials keeps secondary controls under **More tools**. Engineering shows the full workspace. Research adds the run record. Choose the current view in the bottom bar or open **Help** to switch views without changing the project.

## Choose a save format

| Goal | Action | What to remember |
| --- | --- | --- |
| Resume on this device | Save in this browser | Clearing site data can erase this copy. |
| Keep several named copies | Save to library | Use a new name before trying changes. Look for temporary storage warnings. |
| Open the current project elsewhere | Save a copy as a file | The .astraea.json file includes notes and team discussions. Linked checkpoints stay in the original library. |
| Move the project and its checkpoints | Download complete archive | Includes variants, history and linked evidence. The archive is unencrypted and may include GPS data. |
| Share a review for reading | Design → Revisions → Team handoff | Preview names, comments and history before exporting HTML or Markdown. |

A download request alone does not confirm that a file reached disk. Check Downloads. To test a backup without replacing work, use another browser profile and choose **Open project file** or **Import complete archive** as appropriate. Keep the original until the copy reopens correctly.

## Compare changes and review together

Save a checkpoint before making a change. Branch a variant from that checkpoint, save another checkpoint and choose the two snapshots in **Revisions**. Check the timestamps, inputs and warnings before reading result differences. Use the project timeline to trace a decision to its notes and evidence.

Choose **Set up team**, list the owner and contributors, then choose your name and a checkpoint. A new request for changes reopens review. Resolve each request and record a fresh decision. Team approval belongs only to that checkpoint. Names are self-reported. Agree who sends the next archive because separate copies do not synchronize.

## Find your way with the keyboard

- Press Tab or Shift+Tab to move between controls. Use **Skip to workspace** to move past the toolbar.
- Open Help and type a search. Press Down to enter the topics, Up or Down to change topics, and Tab to scroll the article. Left and Right change categories while a category has focus. Home and End move to the first and last item.
- Press Escape to dismiss a dialog. Press **?** outside a text field for the shortcut list. Ctrl+K or Command+K opens the command palette.
- If panels are crowded, collapse a side panel or use a wider window. On a phone the summary opens first. Use a larger display for detailed editing.

## Recover work and report a problem

If a recovery notice appears, download the preserved copy before restoring. Keep any newer edits separately. If a project is missing, check the original site, browser profile, dashboard search and team filters. Avoid clearing browser data during recovery.

If the workstation cannot display a project, choose **Save private project copy** before closing the window. This saves committed edits and can include team and location data. Staged edits, text still being typed and unlinked logs may be absent. **Try again** reopens the interface in the same session. Check your work before saving over an existing copy. A process crash can still lose recent changes.

**Download diagnostics** saves a separate local file with the app version, runtime, feature support, failure category and retry count. Review it before sharing. For general impressions or UX friction, use the **Feedback** button in the top or bottom bar — it opens a pre-filled GitHub feedback form or copies your notes locally without attaching your rocket. To [report a problem](https://github.com/akhan157/astraea/issues/new?template=bug_report.yml) (or use **Report a problem** in the app), describe the steps and expected result using a practice project. Keep private projects, archives and raw logs out of public issues.

## Desktop updates

Save a backup before **Install and restart**. Choose **Later** if work is still open. The app saves a recovery copy after download and again before relaunch. Windows may exit during installation. Stop editing before you install. Recovery does not save your project file. If recovery is paused or a write fails, save your work separately and resolve any recovery warning. **Retry update** repeats the verified download before installation. After installation, **Restart app** retries only the save and restart. If an update fails, keep your backup and check the [official releases](https://github.com/akhan157/astraea/releases). An updater signature verifies the update package. Operating systems may still show publisher warnings. Do not bypass a failed verification.

For evidence limits, read [Accuracy and validation](accuracy.md). For compatibility between versions, see [Project file compatibility](roadmap.md#project-file-compatibility).
