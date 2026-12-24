# 0021: Markers are the project's own, named points in time

Status: accepted (2026-12-23). Issue #753, the first part of #473. Clips and keys that follow a marker (#754), and markers inside a clip (#755), come after it.

## Context
People time clips to moments: a goal, a beat, a line of speech. A video of 123 clips we looked at kept those moments in a script beside the project, because project.json had no place for them. An agent couldn't find them, and a frame rate change didn't move them.

## Decision
- **An optional list, `markers: [{ id, name?, frame }]`, at the top of project.json.** `frame` is a whole frame of the video, 0 or more. Several markers may share a name or a frame. The order of the list says nothing.
- **A marker may be past the end.** It never makes a project longer, also not one whose length fits its clips.
- **Its id is unique among assets, tracks, clips and markers,** so an id names one thing.
- **No markers means no member.** Removing the last one removes the list.
- **Only a marker's own operations change it:** `addMarker`, `setMarkerName`, `moveMarker` and `removeMarker`. Moving clips never moves a marker. A frame rate change keeps its time, as it does for clips.
- **A change touches one marker, never the list,** also the first one added and the last one removed. So your marker and an agent's never wait for each other, and each can be undone on its own. Undo puts a removed marker back beside the markers it was between when one of them is there, else at the end: the neighbours are a hint, never something to ask about, as they are for tracks and clips.
- **`schemaVersion` stays 3.** The member is optional, and an older Kinetic keeps it through every edit and Undo. A new version would make every such project read-only there, with or without markers.
- **A version 1 or 2 file that already has a `markers` member of its own** keeps it as `v2_markers`, with a warning, as other names the format took since.

## Consequences
- **An older Kinetic leaves the markers where they are when it changes the frame rate:** from 30 to 60 fps, a marker at frame 212 stays at 212, half as far in. A test runs an older version of the project code and holds both facts.
- A version 3 file with a `markers` of another shape, written by hand or by another tool, no longer opens until it is fixed. The problem's path names the member, but an agent gets only the reason, without the member's name, as for a broken track.
- Nothing refers to a marker yet. When clips or keys do, removing or moving one needs a rule for them.
- Colours, lengths, notes and markers inside clips are left out until something needs them.
