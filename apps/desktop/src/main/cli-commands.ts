/**
 * The CLI's command table: the ONE source for argument parsing, the usage text and the generated
 * reference docs/generated/cli.md (scripts/docs/generate.ts). Pure: no Node, no Electron, so the
 * docs generator and unit tests can import it. Adding a command: add it here, handle it in cli.ts,
 * run `npm run docs:gen`.
 */
import {
  dotted,
  fileNamed,
  joined,
  named,
  oneLine,
  quoted,
  type Sentence,
  say,
} from "@kinetic/engine";
import { MAX_NAMED_PLACES, type Problem } from "@kinetic/project";
import type { AgentAccessCategory } from "../shared/agent-access.js";
import { STARTER_FONTS } from "../shared/starter-fonts.js";

export const EXIT = {
  ok: 0,
  problems: 1,
  usage: 2,
  crash: 70,
  /** Stopped by SIGHUP / SIGINT (Ctrl+C) / SIGTERM: 128 + the signal number, as shells report it. */
  hangup: 129,
  interrupted: 130,
  terminated: 143,
} as const;

export interface CliOption {
  name: string;
  /** Placeholder for the value; absent for a flag. */
  value?: string;
  required?: boolean;
  description: string;
}

export interface CliPositional {
  name: string;
  optional?: boolean;
  /** Allowed values, if fixed. */
  choices?: string[];
  /** Takes every argument that is left, at least one unless `optional`; the last of its command
      (`rest`). */
  repeated?: true;
  description: string;
}

export interface CliCommand {
  name: string;
  usage: string;
  summary: string;
  /** Longer notes for the reference (one paragraph per entry). */
  notes: string[];
  positionals: CliPositional[];
  options: CliOption[];
  /** What the user must let agents do for an agent to run it (Settings > Agents); none for a
      command that only reads. `runCli` enforces it before the command starts: all that apply must
      allow it, as one answer. `onlyWith`: the option that says an agent runs it (without: always
      one). `when`: what else must be so for the category to apply; `outside` tells whether a file
      given to the command lies outside the project folder given. A test holds its notes to name
      the setting and the refusals. */
  access?: {
    category: AgentAccessCategory;
    onlyWith?: "as";
    when?(
      pos: Record<string, string>,
      options: Record<string, string | true>,
      outside: (dir: string, file: string) => Promise<boolean>,
    ): Promise<boolean>;
  }[];
  exitCodes: [number, string][];
}

/** Whatever changes a project is an agent's, also without `--as` (`editorOf` in cli.ts). */
const EDITS: CliCommand["access"] = [{ category: "editing" }];

const JSON_OPTION: CliOption = {
  name: "json",
  description: "Print machine-readable JSON on stdout instead of text.",
};
const DIR: CliPositional = { name: "dir", description: "The project folder (holds project.json)." };
const PROBLEM_EXITS: [number, string][] = [
  [EXIT.ok, "no errors"],
  [EXIT.problems, "the project has errors"],
  [EXIT.usage, "usage error"],
  [EXIT.crash, "unexpected crash (a crash report was written)"],
];

export const CLI_COMMANDS: CliCommand[] = [
  {
    name: "validate",
    usage: "validate <dir> [--json]",
    summary: "Check a project: project.json, component code, props and assets.",
    notes: [
      "Builds the components and validates every clip's props against their schemas, the same way a render does, without drawing a frame. Problems are grouped by file, with `file:line:col` where known and the JSON path of the value otherwise. Warnings and suggestions do not fail the command. A suggestion is one line per file or clip: how many places it is about and the first few. With `--json`, `places` has all of them. `literal-in-draw` is about the fixed colors, drawn texts and numbers in a component's code that each clip could set if they were props; `hidden-cuts` about a long clip with several shots in it.",
      "Tracks with a toggle on are listed after the problems as `note:` lines (a hidden track draws nothing and a muted one sounds nothing, in the Preview and the export; a locked track refuses every change to its clips), never as problems. JSON field: `tracks`, those tracks with `id`, `name`, `kind`, `locked` and `hidden` (visual) or `muted` (audio).",
    ],
    positionals: [DIR],
    options: [JSON_OPTION],
    exitCodes: PROBLEM_EXITS,
  },
  {
    name: "inspect",
    usage:
      "inspect <dir> [--clip <id> [--frames <n,n,...>] [--from <n>] [--to <n>] [--every <n>]] [--request <id> [--as <name>]] [--json]",
    summary: "Summarize a project: settings, tracks, clips and every component's props.",
    notes: [
      "Clips are listed with `from` and `to` in frames (`to` is exclusive) and in seconds. Components include the built-ins and the project's own, each prop with its kind, unit, default, limits, whether it can be keyframed, and its title and description when the component gives them (JSON: `components.<Name>.props.<prop>` has `title`, `description` and `unit`; text mode prints the unit after the kind). This is the summary an AI agent reads before editing a project. Each track shows its toggles: `locked` (its clips refuse every change), and `hidden` on a visual track or `muted` on an audio one (not drawn or heard, in the Preview and the export); setTrackMeta changes them. Solo is the app's view on one computer and never shows here. JSON fields: `settings`, `tracks`, `components`.",
      "The first line, `Revision: <revision>` (JSON: `revision`), names this read of project.json: 16 hex digits of a hash of its bytes, then `-` and 15 hex digits of this read's own, so two reads of the same bytes differ; null when it could not be read. Give it whole as `--base`. Kinetic keeps a copy of the newest 32 revisions in the revisions folder of the project's local .kinetic folder, so a later write can be checked against what you read.",
      "`--clip` gives the values one clip is drawn with instead, frame by frame: every prop and transform value after keyframes and easing, worked out by the code that draws, so a script never needs that maths. Without `--frames` or a range it is every frame the clip is drawn at, at most 10,000 in one run. A frame outside the clip or past the video's end is refused (exit 1). A disabled clip or one on a hidden track has values too, and `not_on_screen` says why it isn't seen. **Motion written inside a component's code isn't in them**: they are what the code is given.",
      "JSON fields with `--clip`: `clip` (as the MCP server's `find` tool lists it: `from_frame`, `to_frame`, `not_on_screen` and more), `frames` (each with `at_frame`, `props`, `transform`, `modifiers`, which leaves out those that are off, and `not_valid`, the values that can't be used, so that the default is drawn) and `note`. There is no `revision`.",
      "`--request <id>` (with `--as` when apply had it): once that request has a draft (`apply --draft`), inspect shows the draft instead of the project, and `revision` is the draft's version: the `--base` of the request's next apply. A `note` then says that component code isn't in the draft, and when the project changed since the draft began. A request without a draft shows the project.",
    ],
    positionals: [DIR],
    options: [
      { name: "clip", value: "id", description: "The values of this clip: its id or exact name." },
      { name: "frames", value: "n,n,...", description: "With --clip: at these frames." },
      { name: "from", value: "n", description: "With --clip: the first frame of a range." },
      { name: "to", value: "n", description: "With --clip: the range's last frame, included." },
      { name: "every", value: "n", description: "With --clip: every n-th frame of the range." },
      {
        name: "request",
        value: "id",
        description: "Show this request's draft, once it has one, instead of the project.",
      },
      {
        name: "as",
        value: "name",
        description: "The agent of that request, as apply had it (default: kinetic apply).",
      },
      JSON_OPTION,
    ],
    exitCodes: [
      [EXIT.ok, "no errors"],
      [EXIT.problems, "the project has errors, or the clip has no such values"],
      [EXIT.usage, "usage error"],
      [EXIT.crash, "unexpected crash (a crash report was written)"],
    ],
  },
  {
    name: "learn",
    usage: "learn [--project <dir>] [--json] [topic]",
    summary: "Explain Kinetic: its operations, components and modifiers, one topic at a time.",
    notes: [
      "Without a topic it lists them all, each with one line about it: `operation:<name>`, `component:<name>`, `modifier:<name>` and a few guides. With one (`kinetic learn operation:moveClip`, or only `moveClip`) it prints that topic: the same text the MCP server's `learn` tool gives an agent and the [operations](operations.md) and [components](components.md) references hold.",
      "Give the topic last: on Windows, Electron takes a name with a colon for a web address and ends without a word when a folder comes after it. `--project` adds the project's technique folders: each folder in its `techniques` folder that has a SKILL.md with a name and a description. `technique:<folder>` prints that file and lists the others, `technique:<folder>/<file>` one of them, as text. They are someone else's words, marked so; links aren't followed and nothing in them is run. The folder format is provisional and may change or go away.",
      "JSON fields: `title`, `source` (`kinetic` or `project`), `note`, and for a topic `summary`, `body` (Markdown), `example`, `files`; for the list `topics` and `skipped` (technique folders that can't be used, with why).",
    ],
    positionals: [
      {
        name: "topic",
        optional: true,
        description: "What to explain, as the list names it. Without it: the list.",
      },
    ],
    options: [
      {
        name: "project",
        value: "dir",
        description: "The project folder whose techniques to include.",
      },
      JSON_OPTION,
    ],
    exitCodes: [
      [EXIT.ok, "printed"],
      [EXIT.problems, "there is no such topic, or its file can't be shown"],
      [EXIT.usage, "usage error, or a project folder that is not there"],
      [EXIT.crash, "unexpected crash (a crash report was written)"],
    ],
  },
  {
    name: "render-frame",
    usage: "render-frame <dir> --frame <n> --out <file.png> [--json]",
    summary: "Render one frame to a PNG file.",
    notes: [
      "The PNG is written even when the project has problems or a clip fails to draw (failed clips are red placeholders); the command then exits 1 and lists them. A frame outside the project is a usage error: `frame must be between 0 and <last frame>`. An `--out` that would replace a file the project is made of (project.json and its backups, an asset, a component, a technique, other code in the project folder), that would take the place of a missing asset or that is in its `.kinetic` folder is refused (exit 1), also through a link, and nothing is written. JSON fields: `frame`, `out`.",
    ],
    positionals: [DIR],
    options: [
      { name: "frame", value: "n", required: true, description: "Frame number, from 0." },
      { name: "out", value: "file.png", required: true, description: "Where to write the PNG." },
      JSON_OPTION,
    ],
    exitCodes: [
      [EXIT.ok, "written, no errors"],
      [
        EXIT.problems,
        "the project has errors or a clip failed (the PNG is still written if possible)",
      ],
      [EXIT.usage, "usage error, including a frame out of range"],
      [EXIT.crash, "unexpected crash (a crash report was written)"],
    ],
  },
  {
    name: "contact-sheet",
    usage:
      "contact-sheet <dir> --out <file.png> [--frames <n,n,...>] [--from <n>] [--to <n>] [--every <n>] [--changes] [--crop <x,y,width,height>] [--safe-zone <app>] [--json]",
    summary: "Put several frames into one PNG, each under its frame number and time.",
    notes: [
      "The same picture as the MCP server's `look` tool gives an agent: at most 16 frames, drawn as render-frame draws them. Without `--frames`, `--every` or `--changes` they are spread evenly over the range, which is the whole video without `--from` and `--to`. `--changes` shows, for each cut and key in the range, the frame before it, its own and the one after. Choose the frames in one way. A range can have more than fit: the output says where to go on.",
      "The PNG is written even when the project has problems or a clip fails to draw (failed clips are red placeholders); the command then exits 1 and lists them. A frame outside the project, a crop outside the frame or a project that can't be drawn is refused (exit 1), and nothing is written. So is an `--out` that render-frame refuses. What `--safe-zone` finds is advice and never changes the exit code.",
      "JSON fields: `out`, `frames` (`at_frame` and `seconds` of each cell, in order), `note`, `next_from_frame`, `not_drawn_frames` (drawing stops after 30 seconds, and the command then exits 1), `frozen_clips` (clips whose drawing never ended in one of those), `component_code` (changes when the components' code does), `clips` (what is on screen, with the box of its content in pixels of the frame), `outside_safe_zone` and `left_out` (how many entries didn't fit the agents' limit). A refusal has the shape of every refused command (see [apply](#apply)).",
    ],
    positionals: [DIR],
    options: [
      { name: "out", value: "file.png", required: true, description: "Where to write the PNG." },
      { name: "frames", value: "n,n,...", description: "These frames, at most 16." },
      { name: "from", value: "n", description: "The range's first frame." },
      { name: "to", value: "n", description: "The range's last frame, included." },
      { name: "every", value: "n", description: "Every n-th frame of the range." },
      { name: "changes", description: "The frames around each cut and key of the range." },
      {
        name: "crop",
        value: "x,y,width,height",
        description: "Show only this part of each frame, in pixels of the frame.",
      },
      {
        name: "safe-zone",
        value: "app",
        description: "Also say which clips this app would cover: tiktok, shorts or reels.",
      },
      JSON_OPTION,
    ],
    exitCodes: [
      [EXIT.ok, "written, no errors"],
      [
        EXIT.problems,
        "the project has errors, a clip failed or frames are missing for lack of time (the PNG is still written), or the frames, crop or safe zone don't fit the project (it isn't)",
      ],
      [EXIT.usage, "usage error"],
      [EXIT.crash, "unexpected crash (a crash report was written)"],
    ],
  },
  {
    name: "measure-sound",
    usage: "measure-sound <dir> [--json]",
    summary: "Measure loudness and true peak, and list the silent and clipped frames.",
    notes: [
      "Measures the mix of the whole saved project before export cuts loud samples to full level. Muted tracks are left out. Solo and the play range have no effect. The command plays nothing and leaves the project unchanged.",
      "With `--json` the reading has `frames`, `fps` and `sound`. When no audio clips contribute, `sound` is null. Otherwise it gives the number of `clips`, `loudness_lufs` in LUFS (null for a mix too short or too quiet to measure) and `true_peak` with its level in `dbtp` (dBTP) and its `frame`. Digital silence has a null peak.",
      "Both `silent` and `clipped` give a `count` of stretches, the total `frames` and all `stretches` in order. Frames start at 0 and include both `from_frame` and `to_frame`. A silent stretch covers whole frames with both channels at or below -60 dBFS for at least half a second. A clipped frame has a sample above full level.",
      "If a clip breaks off, `broken` lists its `clip_id`, `clip_name` and the first frame it falls silent (`from_frame`). If a sound needed for the mix cannot be opened, the command names it and gives no reading.",
    ],
    positionals: [DIR],
    options: [JSON_OPTION],
    exitCodes: [
      [EXIT.ok, "measured, including clipping, silence or no audio clips"],
      [EXIT.problems, "the project or a sound needed for the mix could not be read"],
      [EXIT.usage, "usage error"],
      [EXIT.crash, "unexpected crash (a crash report was written)"],
      [EXIT.interrupted, "stopped by Ctrl+C (SIGINT)"],
      [EXIT.terminated, "stopped by SIGTERM"],
      [EXIT.hangup, "stopped by SIGHUP"],
    ],
  },
  {
    name: "export",
    usage: "export <dir> --out <file.mp4> [--from <n>] [--to <n>] [--as <name>] [--json]",
    summary: "Export the project, or a range of its frames, as an MP4 (H.264).",
    notes: [
      "With `--from` and `--to` the video holds only those frames, both included, each drawn as in an export of the whole project. Drawing starts at `--from`, so two things can differ: a component that keeps something from frame to frame in its own code, and a clip that freezes before `--from`, which an export of the whole project shows as a placeholder from there on. The file starts at its own frame 0, which is the project's frame `--from`; the last line and the JSON fields `fromFrame` and `toFrame` say which frames it holds. Frame numbers in problems and clip errors are the project's. A range outside the project or the wrong way round is refused (exit 1) before anything is rendered, and marks set in the app are never followed.",
      "The video has the project's sound as the Preview plays it (AAC, 48 kHz, stereo), but solo doesn't count: only a track's mute does. Its last line says how many audio clips went into it, or that it has no sound track because nothing is heard in the frames exported. The sound track is as long as the video. Where the mix is too loud it is cut off at full level, and the line says how many samples were. The sound is then read back from the file: the line says so when nothing unlike the mix was found (small faults, and those in quiet or high sounds, can go unnoticed), and a `warning:` line says when the file's sound isn't what was mixed, when nothing can be heard, or when it couldn't be read back. In the JSON that is `sound`: null without a sound track, else `clips`, `cut_samples`, `silent` (nothing in the file can be heard) and `unlike_mix` (the project's frames, `from_frame` to `to_frame`, where the file's sound isn't what was mixed); the last two are null when it wasn't checked. A sound that can't be opened, whose file changes meanwhile or whose drive gives nothing for 30 seconds stops the export; each such sound is named, with what helps. One that breaks partway is silent from there on: the video is made, and a `warning:` line (JSON: `warnings`, a list of texts) names the clip and the frame. A warning alone exits 0, as with validate.",
      'Shows `Rendering <done>/<total>` while it works when stdout is a terminal. With `--json` it prints one JSON object per line: `{"type":"progress","done","total"}` while rendering, then a final `{"type":"done","ok","problems","clipErrors","warnings","sound","out","seconds","renderSeconds"}` (`seconds` is the video\'s length, `renderSeconds` how long the export took), or `{"type":"error",...}` if no file was written.',
      'Kinetic streams the video to `<out>.partial`, checks it, then renames it. An error loading the project, a component or an asset stops the export. A clip that throws or times out during drawing gets a placeholder in the video. Both cases exit 1. A component disabled after a renderer crash blocks export while the project uses it. Change the component code or ask the user to retry in Live Checks. An `--out` that render-frame refuses is refused before anything is rendered. Ctrl+C (SIGINT), SIGTERM or SIGHUP (a closed terminal or, on Windows, a closed console window) stops the export and removes `<out>.partial`. With `--json` the last line is then `{"type":"error",...}`.',
      "Before anything is written, Kinetic checks two things. With under 500 MB free on the drive of `--out` the export is refused (`export.noSpace`); with little more than that it goes on with a `warning:` line, and it stops if the drive gets down to 500 MB while it writes. And it encodes a few test frames at the project's size and rate: if the graphics hardware can't, the export encodes without it, and if that fails too it is refused (`export.noEncoder`). When there is sound, a moment of it is tried too, and refused if no encoder can make it (`export.noSoundEncoder`). A drive that doesn't say how much is free, or an encoder that gives no clear answer, stops nothing. When the video can't be saved later on, `export.cannotWrite` says so where Kinetic can tell why: the folder of `--out` is gone (its drive was pulled out, or it was moved or deleted), or the file that is there couldn't be replaced (it may be open in another program, or locked). With `--json` a refusal is the last line, with its code in `refused`.",
      "An export that was killed outright (SIGKILL, Task Manager) leaves `<out>.partial`; the next export to the same file removes it first. Only a `.partial` that an export marked as its own is removed, once that export's process is gone: if `<out>.partial` is some other file, or another export to the same file is running, the export stops before rendering (exit 1). So does an output name too long to leave room for those names beside it (`<out>.partial` and its moved-aside copy must fit 255 bytes too, so the name may take at most 217 UTF-8 bytes).",
      'An agent gives `--as <name>`, as with apply; a person exporting leaves it out. With it the export follows "Agent Exports" in Settings > Agents, and a file outside the project folder "Files Outside the Project" too (a path that leaves it by `..` or a link is outside): the stricter of the two decides. Ask First refuses it (`agentAccess.ask`: ask the user), Blocked too (`agentAccess.blocked`), and so does a setting that can\'t be read (`agentAccess.unreadable`). Nothing is rendered or written then; with `--json` the one line has the shape of every refused command (see [apply](#apply)).',
    ],
    access: [
      { category: "exporting", onlyWith: "as" },
      {
        category: "outsideFiles",
        onlyWith: "as",
        when: (pos, o, outside) => outside(pos.dir as string, o.out as string),
      },
    ],
    positionals: [DIR],
    options: [
      { name: "out", value: "file.mp4", required: true, description: "Where to write the MP4." },
      {
        name: "from",
        value: "n",
        description: "The first frame to export. Without it: from the start.",
      },
      {
        name: "to",
        value: "n",
        description: "The last frame to export, included. Without it: to the end.",
      },
      {
        name: "as",
        value: "name",
        description: "The agent exporting: an agent always gives it, a person leaves it out.",
      },
      JSON_OPTION,
    ],
    exitCodes: [
      [EXIT.ok, "written, no errors"],
      [
        EXIT.problems,
        "the project has errors, a clip failed, the frames aren't a range of it, the file cannot be written, there is no room or no working encoder, or the user doesn't let agents export",
      ],
      [EXIT.usage, "usage error"],
      [EXIT.crash, "unexpected crash (a crash report was written)"],
      [EXIT.interrupted, "stopped by Ctrl+C (SIGINT); no file was written"],
      [EXIT.terminated, "stopped by SIGTERM; no file was written"],
      [EXIT.hangup, "stopped by SIGHUP (terminal or console window closed); no file was written"],
    ],
  },
  {
    name: "apply",
    usage:
      "apply <dir> <batch.json> [--base <revision>] [--request <id> [--draft]] [--dry-run] [--as <name>] [--json]",
    summary: "Change a project: run a batch of operations on project.json, all or nothing.",
    notes: [
      'The batch file is a JSON list of operation calls, each `{ "type": <operation>, "payload": { ... } }`, run in order, or a labelled batch `{ "label": <text>, "calls": [ ... ] }` (the label names the change in the app\'s History); every operation, its payload and its refusals are in the [operations reference](operations.md). A refused call refuses the whole batch and nothing is written: the message names the call (`Change 2 of 3 (moveClip)`), where in the file (`[1].payload.from`), why, and what would be accepted (an example call, the clips or tracks there are, the nearest free frame). Internal operations (the app\'s own undo steps) are refused.',
      "The write is the one the app makes: project.json is read fresh, only the changed values are rewritten (every other byte stays), a file in an older format is upgraded with a `project.json.backup` first, and a change that would add a validation error is never written (a file that already has errors may be changed, so removing or fixing a broken item works). While another Kinetic writes the project (the app, another `apply`) the write waits up to 10 seconds, then is refused (`another Kinetic (process N) is writing this project`). A project open in the app takes the change as one entry in its history, on the others track, named for the agent (`--as`, default `kinetic apply`), which Undo takes back. Just before every write a snapshot of the project as it was is taken in `<dir>/.kinetic/snapshots/` (none is added when the newest one already holds it), so a change made with the app closed can be taken back too; the output names it. `validate` checks the project but draws nothing: render the frames the change touched (`verify`) to see drawing errors.",
      "`--base <revision>`: the `revision` of your newest read, whole, with its `-` and 15 digits (`kinetic inspect`; only a read gives a base, or an apply's own `revision` when it gives one). The first 16 digits alone are still taken, but can't tell two reads of the same bytes apart (see `--request`). The batch is checked against what changed since, on the bytes the write itself reads under its lock: where it would write a value someone else changed since your read, it is refused `conflict.changedSince` and nothing is written; the refusal's `conflicts` name each value (`clip`, `path`) with what it is `now`, one per line in the text output: read the project again and decide again. No refusal gives a revision: only a read shows you all that changed. A clip moved whole since your read is followed (your keys and frames in it move with it; a warning says so: keep using the frames you read, or read again), but a move in time, trim or split of it is refused. Once the frame rate changed since your read, every edit that carries frames is refused. A revision Kinetic no longer keeps (the newest 32 are kept) is refused `conflict.baseUnknown`, never written unchecked. `--dry-run` checks the same. When the batch passes but others changed something else since your read, the result has no `revision` and a warning names what they changed: read the project again before your next `--base`. Without `--base` (or `--request`) only the time this command runs is checked, from its own first read of the project: a value someone saves meanwhile is never written over (the same refusal), but one changed before the command started is, since nothing says what you had read.",
      "`--request <id>`: the request this write is one step of (an id you choose, the same characters as `--as`; one per request, per agent). The first step gives `--base`, and so does each step after a new read until one has been written; the others leave it out. Steps run one after another, not at once. Kinetic keeps what others changed since the request's read: a step that would write one of those values is refused, also when the user put it back, while values only the request wrote may be changed again. A first step that changes nothing, or is refused, keeps nothing. After a refusal read the project again and give that `--base`: it starts the request over from that read, as any newer `--base` does, also when that step is refused. One from a read you made before the request's last step and never gave it is refused `conflict.baseUnknown`: read again (so is every read once, after the computer's clock was set back). One the request was already given, or gave back as `revision`, is the same read and goes on with it; frames of a clip others moved are then refused, not moved along. With the first 16 digits alone Kinetic has to guess which it is: a read again of a state the request already knew can look like a repeat, and a step may then write over a value the user typed again after that read. A step without one when Kinetic keeps no base for the request (a first step, or a lost ledger) is refused `conflict.baseUnknown`, never written unchecked. A project open in the app is told each step's request with the change.",
      "`--dry-run` works the change out as the write would (the same checks and refusals) and never changes project.json or takes a snapshot. In a request under way, the read you give it and its refusal are kept as a real write's are (in the request's record in `.kinetic`, under the write lock). The ids it reports for new things are made up for the dry run only: the real write makes new ones, so never refer to a dry run's `created` ids.",
      'JSON fields: first `written` (false when the batch changed nothing, and in a dry run), and with `--dry-run` also `dryRun` and `wouldWrite`. Then the change (with `--dry-run`, the one the write would make): `applied` (how many calls), `changed` and `created` (the clips, tracks, assets and modifiers it changed or made, each `{ "id", "name" }`, so a new clip\'s id is there), `verify` (how to check it: `{ "kind": "none" }`, `{ "kind": "frames", "ranges": [{ "from", "to" }, ...] }` with the frames to render, `{ "kind": "project", "why", "ranges" }` when every frame can change (`ranges`, the frames known to, only when there are any) or `{ "kind": "read" }`), `warnings` (validation warnings it added, a move it followed, what others changed); then `label`, `snapshot` (`{ "path": ".kinetic/snapshots/<name>" }`, the project as it was before this write, or `{ "notTaken": <reason> }`; null when nothing was written), `revision` (project.json after the write, or as read when nothing was written, in the form `inspect` gives, when you have seen all of it: the `--base` of a next write, also the text output\'s last line; null when no base was checked or others changed something since your read). A refused command, whatever refuses it, is `type` (`error`), `ok` (false), `error` (the message) and `refused`: `code`, `message`, `field` and `accepted` (what would be accepted) when known, `index` (from 0), `type`, `at`, for a disk error `errno`, and `fix`: what to do, when the file, the disk or another Kinetic is at fault (`index` null) or the undo of a call would be impossible (also the text output\'s line before "Nothing was written.").',
      "Ctrl+C (SIGINT), SIGTERM or SIGHUP never cuts a write: before it starts, and while it waits for another Kinetic's write, nothing is written and apply stops at once; once it has started it ends whole, then apply stops with `apply stopped by <signal>; the batch was written whole` or `…; nothing was written` (with `--json`: `ok` false, `stopped`, `written`, `snapshot`, `error`).",
      "Every apply is an agent's, so it follows \"Agent Edits\" in Settings > Agents, a dry run too: Ask First refuses it (`agentAccess.ask`: ask the user), Blocked too (`agentAccess.blocked`), and so does a setting that can't be read (`agentAccess.unreadable`). The batch is not read then and nothing is written.",
      "`--draft` (with `--request`) puts the batch in the request's draft instead of the project: the user reviews it in Kinetic, and the project stays as it is. So does every apply while the user chose Prepare Draft for Agent Work in Settings > Agents (without `--request` it is refused `workMode.noRequest`), and every later apply of a request that has a draft. Its `--base`, when given, is the draft's version (`inspect --request`, or the last apply's `draft`); another is refused `read.draftChanged`. JSON fields then: `written` (false), `staged` (false when the batch changed nothing, and in a dry run), `applied`, `changed`, `created`, `verify` and `warnings` as for a write, about the draft, `draft` (the draft's version; null after a dry run) and `note`. With `--dry-run` also `dryRun` and `wouldWrite`. A batch is refused as the same write would be. Component code isn't in a draft: a change to a component file is live in the project at once, and Discard doesn't take it back.",
    ],
    access: EDITS,
    positionals: [
      DIR,
      {
        name: "batch",
        description: "The batch file: a JSON list of operation calls.",
      },
    ],
    options: [
      {
        name: "base",
        value: "revision",
        description:
          "The revision of your newest read: refuse the write where a value it writes changed since.",
      },
      {
        name: "request",
        value: "id",
        description:
          "The request this write is one step of: later steps are checked against its base.",
      },
      {
        name: "draft",
        description: "With --request: put the change in the request's draft, not the project.",
      },
      {
        name: "dry-run",
        description: "Work the change out and print its result or refusal; write nothing.",
      },
      {
        name: "as",
        value: "name",
        description:
          "The agent making the change, shown in the app's History (default: kinetic apply).",
      },
      JSON_OPTION,
    ],
    exitCodes: [
      [EXIT.ok, "applied, or nothing to change"],
      [EXIT.problems, "refused: nothing was written"],
      [EXIT.usage, "usage error"],
      [EXIT.crash, "unexpected crash (a crash report was written)"],
      [EXIT.interrupted, "stopped by Ctrl+C (SIGINT); a write already started ends whole"],
      [EXIT.terminated, "stopped by SIGTERM; a write already started ends whole"],
      [
        EXIT.hangup,
        "stopped by SIGHUP (terminal or console window closed); a write already started ends whole",
      ],
    ],
  },
  {
    name: "import",
    usage:
      "import <dir> [<file>...] [--starter-fonts <names>] [--request <id> [--draft]] [--as <name>] [--json]",
    summary: "Bring pictures, sounds and fonts into a project as assets.",
    notes: [
      "Copies each file into the project's `assets` folder, never replacing a file there and never changing the original, and adds all of them to project.json as one change. A file inside the project folder is used where it is. A file the project has already isn't added again: the answer gives the asset it has. An asset shows or plays nothing until a clip uses it: add one with [apply](#apply); `kinetic learn guide:import` shows how.",
      '`--starter-fonts` adds fonts that come with Kinetic, each with its license beside it in the project, in the same change as the files. One needs no file and only "Agent Edits"; `fromFile` is then the font\'s name.',
      "Each file that can't come in is refused with its own reason, and the others still come in: then it exits 1, like a copy that skipped a file. A full disk, a refused change or a stop adds nothing at all, and the copies made are removed. Ctrl+C (SIGINT), SIGTERM or SIGHUP stops it so; a change already being written ends whole.",
      "JSON fields: `ok` (false when any file was refused), `written` (whether project.json changed), `assets` (each `id`, `name`, `path`, `kind`, `fromFile` and `alreadyThere`, with `width`, `height` and `transparency` of a picture or `seconds` of a sound, and `note` when there is something to know about it), `refusedFiles` (each `file`, `code`, `message` and maybe `fix`) and `snapshot` (as with apply). When nothing came in, also `refused` and `error`, as every refused command.",
      "Every import is an agent's, as every apply is, also without `--as` (it is then noted as `kinetic apply`): a command can't tell a person from an agent. It follows \"Agent Edits\" in Settings > Agents, and each file outside the project folder \"Files Outside the Project\" too (a path that leaves it by `..` or a link is outside). Ask First refuses (`agentAccess.ask`: ask the user), Blocked too (`agentAccess.blocked`), and so does a setting that can't be read (`agentAccess.unreadable`): Agent Edits refuses the whole command, Files Outside the Project only the files outside, and Kinetic then doesn't look whether they are there. A path that leads to another place through a link is refused (`import.otherPlace`) with the real one, also when that setting is Allowed.",
      "`--request <id>` names the agent's request, as with apply. `--draft` puts the assets in that request's draft, and so does every import while the user chose Prepare Draft for Agent Work, or of a request that has a draft: the files are copied, the project stays as it is, and the JSON has `draft` (the draft's version) and `note`. After an import read the project again (`kinetic inspect`) before the next `apply --base`.",
    ],
    // a file outside the project needs "outsideFiles" too, but alone: cli-import.ts asks for that
    access: EDITS,
    positionals: [
      DIR,
      { name: "file", optional: true, repeated: true, description: "The files to bring in." },
    ],
    options: [
      {
        name: "starter-fonts",
        value: "names",
        description: `Free fonts that come with Kinetic, by name and with commas between: ${STARTER_FONTS.map((f) => f.name).join(", ")}.`,
      },
      {
        name: "as",
        value: "name",
        description: "The agent importing, shown in the app's History (default: kinetic apply).",
      },
      {
        name: "request",
        value: "id",
        description: "The request this import is one step of.",
      },
      {
        name: "draft",
        description: "With --request: put the assets in the request's draft, not the project.",
      },
      JSON_OPTION,
    ],
    exitCodes: [
      [EXIT.ok, "every file is in the project"],
      [EXIT.problems, "a file, or all of them, didn't come in"],
      [EXIT.usage, "usage error"],
      [EXIT.crash, "unexpected crash (a crash report was written)"],
      [EXIT.interrupted, "stopped by Ctrl+C (SIGINT)"],
      [EXIT.terminated, "stopped by SIGTERM"],
      [EXIT.hangup, "stopped by SIGHUP (terminal or console window closed)"],
    ],
  },
  {
    name: "settings",
    usage:
      "settings list | get <id> | set <id> <value> | reset <id> [--project <dir>] [--as <name>] [--json]",
    summary: "Read and change Kinetic's settings, by the rules for agents.",
    notes: [
      "Every setting, its scope, its values and its agent access are in the [settings reference](settings.md). The command can't tell a person from an agent, so the setting's agent access always decides and no option turns it off: `allowed` is read and written; `ask` is read, and a write is refused (`setting.askFirst`) so that the user is asked, who changes it in Settings; `blocked` is neither read nor written (`setting.blocked`), `list` only names it.",
      "`set` takes text and choices as they are and everything else as JSON (`true`, `1.25`, `null`). `reset` removes the stored value, so the default applies. `--project <dir>` gives the project folder for `project` and `project-local` settings; `list` shows their values only with it. A `project` setting is written as the `setProjectPref` operation, as [apply](#apply) writes: a snapshot first, and one entry in the app's History named for `--as`, which Undo takes back. The other scopes keep no history.",
      'A `project` setting is kept in project.json, so `set` and `reset` of one also follow "Agent Edits" in Settings > Agents, as apply does: both it and the setting must allow the write (`agentAccess.ask`, `agentAccess.blocked`, `agentAccess.unreadable`). Reading, and the other scopes, do not.',
      "It is safe while Kinetic is open: a change to a `user` or `machine` setting shows there at once, and neither ever writes over the other's values. A `project-local` one shows once the project is opened again. A setting that needs a restart says so (`restart`).",
      "JSON fields: `list` gives `settings` and `unreadable` (why a file's values could not be read); `get` gives `setting`; `set` and `reset` give `setting`, `before` (the value in use until then, and whether it was `stored`), `written` (false when nothing had to change), `restart`, `note` (when it shows, if not at once) and, for a `project` setting, `snapshot`. A setting is `id`, `title`, `section`, `scope`, `access`, `description`, `applies`, `accepts` (what a value may be), `default`, `value`, `stored` (false: the default is in use), `bad` (the stored value can't be used), or `noValue` in place of a value: `blocked`, `needsProject` or `unreadable`. A refusal has the shape of [apply](#apply)'s, always with a `fix`: `refused` is `code`, `message`, `fix`, and `field`, `accepted` (near ids, or what a value may be) and `errno` when known. Codes: `setting.unknown`, `setting.badValue`, `setting.askFirst`, `setting.blocked`, `setting.needsProject`, `setting.notAProject`, `setting.fileNotReady` (Kinetic must start once first), `setting.fileUnusable`, `setting.prefsUnusable`, `setting.projectUnusable`, `setting.storedUnusable` (the stored value can't be used: only the user replaces it), `setting.busy`, `setting.writeFailed`, and those of `apply` for a `project` setting.",
    ],
    positionals: [
      { name: "action", choices: ["list", "get", "set", "reset"], description: "What to do." },
      { name: "id", optional: true, description: "The setting's id (for get, set and reset)." },
      { name: "value", optional: true, description: "The new value (for set)." },
    ],
    options: [
      {
        name: "project",
        value: "dir",
        description: "The project folder, for project and project-local settings.",
      },
      {
        name: "as",
        value: "name",
        description:
          "The agent making the change, shown in the app's History for a project setting (default: kinetic apply).",
      },
      JSON_OPTION,
    ],
    exitCodes: [
      [EXIT.ok, "done"],
      [EXIT.problems, "refused: nothing was written"],
      [EXIT.usage, "usage error"],
      [EXIT.crash, "unexpected crash (a crash report was written)"],
    ],
  },
  {
    name: "mcp",
    usage: "mcp <folder>... [--dev] [--config]",
    summary: "Serve projects to an AI app, over MCP on standard input and output.",
    notes: [
      "An AI app (an MCP client) starts this; it opens no window and no network port. The folders given are the only projects its tools reach, after resolving links, and at least one is required. It runs beside the open app and beside other servers, and reads a project from disk for each call. It ends when the client closes its input, or on SIGTERM, SIGINT or SIGHUP: what is running is stopped, an edit that has started writing ends whole, and an export that is stopped leaves no file.",
      "`--config` prints the setup block for those folders and exits: JSON with `mcpServers`, as most clients take it, holding this install's own path, the folders in full and the variables the client has to set. A client passes on few variables by itself, so the block carries `KINETIC_USER_DATA` when it is set and, on Linux, what reaches the screen (`DISPLAY`, `WAYLAND_DISPLAY`, `XAUTHORITY`, `XDG_RUNTIME_DIR`, `XDG_SESSION_TYPE`) and `XDG_CONFIG_HOME`, as they are now: print it again when the server stops starting after a new login (it says on standard error when it can't find the screen named). On Windows it starts a small go-between inside Kinetic (`ELECTRON_RUN_AS_NODE`), because Electron closes its own standard input there.",
      "The tools follow Settings > Agents, read again at each call. The client's name is shown in History as the agent's; it is a label and never a permission.",
      "`--dev` is development mode, for whoever makes the tools: while it runs, the server writes down where agents stumble, and gives them one more tool, `report_friction`, to say so in a note. `kinetic friction` prints the result. A call leaves the tool's name, the refusal's code, the names of the refused arguments, whether it was a retry, how long it took and how many calls the first success took: never a value, a project's text or a path. A note is kept as the agent wrote it, at most 500 characters: the tool asks for no project text, but nothing can enforce that. It all stays in the mcp-friction files of the profile folder, 1 MB at most, where the oldest goes first; delete them to start again. Without `--dev` nothing is recorded. With `--config` the block starts the server in this mode.",
      "Standard output carries only the protocol; messages go to standard error and [diagnostics](../guide/diagnostics.md).",
    ],
    positionals: [
      { name: "folder", repeated: true, description: "The project folders the tools may reach." },
    ],
    options: [
      { name: "dev", description: "Development mode: record where agents stumble, locally." },
      { name: "config", description: "Print the setup block for an MCP client and exit." },
    ],
    exitCodes: [
      [EXIT.ok, "the client closed the input, or the setup block was printed"],
      [EXIT.usage, "usage error, or a folder that is not there"],
      [EXIT.crash, "unexpected crash (a crash report was written)"],
      [EXIT.interrupted, "stopped by Ctrl+C (SIGINT)"],
      [EXIT.terminated, "stopped by SIGTERM"],
      [EXIT.hangup, "stopped by SIGHUP (terminal or console window closed)"],
    ],
  },
  {
    name: "friction",
    usage: "friction [--json]",
    summary: "Show where agents stumbled over the MCP server's tools.",
    notes: [
      "Prints what `kinetic mcp --dev` wrote down in this profile, to copy: for each Kinetic version, the newest first, and each tool how many calls there were, how many were refused and why, the arguments at fault, how many calls came right after a refusal of the same tool, how long a call took (the median) and at which call it first worked in a run of the server (the median). After that come the notes the agents left, in quotes: read them before you share the text, because an agent may have put anything in them. Nothing is sent anywhere.",
      "A refusal that isn't one of Kinetic's own is counted as `other`. JSON field: `versions`, each with `version` and `tools` (`tool`, null for notes about none; `calls`, `refused`, `retries`, `median_ms`, `median_calls_to_success`, `refusals` with `code`, `count` and `fields`, `notes` with `kind` and `note`).",
    ],
    positionals: [],
    options: [JSON_OPTION],
    exitCodes: [
      [EXIT.ok, "printed, also when nothing is recorded"],
      [EXIT.problems, "the log can't be read"],
      [EXIT.usage, "usage error"],
    ],
  },
  {
    name: "diagnostics",
    usage: "diagnostics list | show <id> | path [--json]",
    summary: "Read the local crash reports.",
    notes: [
      "`list` prints the crash reports, newest first (id, time, kind, message). `show <id>` prints one report. `path` prints the diagnostics folder. See [diagnostics](../guide/diagnostics.md).",
    ],
    positionals: [
      {
        name: "action",
        choices: ["list", "show", "path"],
        description: "What to do.",
      },
      { name: "id", optional: true, description: "Report id (for show)." },
    ],
    options: [JSON_OPTION],
    exitCodes: [
      [EXIT.ok, "done"],
      [EXIT.problems, "the report was not found"],
      [EXIT.usage, "usage error"],
    ],
  },
  {
    name: "help",
    usage: "help [<command>]",
    summary: "Print the usage text, or one command's details.",
    notes: [],
    positionals: [{ name: "command", optional: true, description: "A command name." }],
    options: [],
    exitCodes: [
      [EXIT.ok, "done"],
      [EXIT.usage, "unknown command"],
    ],
  },
];

export type ParseResult =
  | {
      ok: true;
      command: string;
      positionals: Record<string, string>;
      options: Record<string, string | true>;
      /** Everything a repeated positional was given. */
      rest?: string[];
    }
  | { ok: false; message: Sentence; command?: string; json: boolean };

export function findCommand(name: string): CliCommand | undefined {
  return CLI_COMMANDS.find((c) => c.name === name);
}

/** Parses `process.argv`-style arguments (after the script) against the command table. */
export function parseArgs(argv: string[]): ParseResult {
  const json = argv.includes("--json");
  const [name, ...rest] = argv;
  if (name === undefined || name.startsWith("-")) {
    return { ok: false, message: say`no command given`, json };
  }
  const cmd = findCommand(name);
  if (!cmd) return { ok: false, message: say`unknown command: ${named(name)}`, json };
  const fail = (message: Sentence): ParseResult => ({
    ok: false,
    message: say`${named(cmd.name)}: ${message}`,
    command: cmd.name,
    json,
  });

  const options: Record<string, string | true> = {};
  const values: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i] as string;
    if (!arg.startsWith("--")) {
      values.push(arg);
      continue;
    }
    const eq = arg.indexOf("=");
    const key = arg.slice(2, eq < 0 ? undefined : eq);
    const opt = cmd.options.find((o) => o.name === key);
    if (!opt) return fail(say`unknown option --${named(key)}`);
    if (opt.value === undefined) {
      if (eq >= 0) return fail(say`--${named(key)} takes no value`);
      options[key] = true;
    } else if (eq >= 0) {
      options[key] = arg.slice(eq + 1);
    } else {
      const next = rest[i + 1];
      if (next === undefined || next.startsWith("--"))
        return fail(say`--${named(key)} needs a value`);
      options[key] = next;
      i++;
    }
  }

  const positionals: Record<string, string> = {};
  for (const [i, pos] of cmd.positionals.entries()) {
    const v = values[i];
    if (v === undefined) {
      if (!pos.optional) return fail(say`missing <${named(pos.name)}>`);
      continue;
    }
    if (pos.choices && !pos.choices.includes(v)) {
      return fail(say`<${named(pos.name)}> must be one of ${joined(pos.choices.map(named), ", ")}`);
    }
    positionals[pos.name] = v;
  }
  const repeated = cmd.positionals.at(-1)?.repeated === true;
  const extra = repeated ? undefined : values[cmd.positionals.length];
  if (extra !== undefined) return fail(say`unexpected argument ${dotted(extra)}`);
  for (const o of cmd.options) {
    if (o.required && options[o.name] === undefined)
      return fail(say`missing --${named(o.name)} <${named(o.value ?? "")}>`);
  }
  if (cmd.name === "diagnostics") {
    if (positionals.action === "show" && positionals.id === undefined) {
      return fail(say`show needs a report <id>`);
    }
    if (positionals.action !== "show" && positionals.id !== undefined) {
      return fail(say`unexpected argument ${dotted(positionals.id)}`);
    }
  }
  if (cmd.name === "settings") {
    const { action, id, value } = positionals;
    if (action !== "list" && id === undefined)
      return fail(say`${named(action ?? "")} needs a setting <id>`);
    if (action === "set" && value === undefined) return fail(say`set needs a <value>`);
    const extra = action === "list" ? id : action === "set" ? undefined : value;
    if (extra !== undefined) return fail(say`unexpected argument ${dotted(extra)}`);
  }
  const left = repeated ? { rest: values.slice(cmd.positionals.length - 1) } : {};
  return { ok: true, command: cmd.name, positionals, options, ...left };
}

export function usageText(): string {
  const width = Math.max(...CLI_COMMANDS.map((c) => c.usage.length));
  return [
    "Usage: kinetic <command> [options]",
    "",
    "Commands:",
    ...CLI_COMMANDS.map((c) => `  ${c.usage.padEnd(width)}  ${c.summary}`),
    "",
    "Exit codes: 0 ok, 1 project or render errors, 2 usage error, 70 unexpected crash.",
    "Run `kinetic help <command>` for details.",
  ].join("\n");
}

export function commandHelp(cmd: CliCommand): string {
  const lines = [`Usage: kinetic ${cmd.usage}`, "", cmd.summary];
  if (cmd.notes.length > 0) lines.push("", ...cmd.notes);
  const args = [
    ...cmd.positionals.map((p) => [`<${p.name}>`, p.description] as const),
    ...cmd.options.map(
      (o) => [`--${o.name}${o.value ? ` <${o.value}>` : ""}`, o.description] as const,
    ),
  ];
  if (args.length > 0) {
    const w = Math.max(...args.map(([a]) => a.length));
    lines.push("", "Arguments:", ...args.map(([a, d]) => `  ${a.padEnd(w)}  ${d}`));
  }
  lines.push("", "Exit codes:", ...cmd.exitCodes.map(([c, m]) => `  ${c}  ${m}`));
  return lines.join("\n");
}

/** The body of docs/generated/cli.md (the generator adds its header). */
export function cliMarkdown(): string {
  const parts = [
    "# CLI reference\n",
    "The command is `kinetic <command> ...`. In a clone of the repository, `npm run cli -- <command> ...` runs the same thing from the repository root (paths are then relative to the folder you ran npm from), and `npm link` installs the `kinetic` command. Either way the desktop app is built first if its sources changed; the build's output goes to stderr.\n",
    'Every command accepts `--json` (except help and mcp): a successful `measure-sound` prints the reading alone, and `export` also prints progress. Other commands print one JSON object on stdout with at least `ok` (no errors), `problems` (project problems, see the [project format](../guide/project-format.md)) and `clipErrors` (clips that failed to draw: `clipId`, `component`, `frame`, `message` and a `kind`: `unknown-component`, `draw-threw`, `missing-asset`, `impure-call` or `timed-out` for a draw() the watchdog stopped or keeps disabled), plus the command\'s own fields. A usage error with `--json` prints `{ "ok": false, "error": ... }`. Through npm, add `--silent` (`npm run --silent cli -- validate <dir> --json`), or npm prints its own banner lines on stdout before the JSON; the `kinetic` command needs nothing extra.\n',
    "Exit codes: `0` ok, `1` project or render errors, `2` usage error, `70` unexpected crash (a crash report is written, see [diagnostics](../guide/diagnostics.md)).\n",
  ];
  for (const c of CLI_COMMANDS) {
    parts.push(`## ${c.name}\n`, "```", `kinetic ${c.usage}`, "```\n", `${c.summary}\n`);
    for (const n of c.notes) parts.push(`${n}\n`);
    const rows = [
      ...c.positionals.map(
        (p) =>
          `| \`<${p.name}>\` | ${p.optional ? "no" : "yes"} | ${p.description}${p.choices ? ` One of: ${p.choices.map((x) => `\`${x}\``).join(", ")}.` : ""} |`,
      ),
      ...c.options.map(
        (o) =>
          `| \`--${o.name}${o.value ? ` <${o.value}>` : ""}\` | ${o.required ? "yes" : "no"} | ${o.description} |`,
      ),
    ];
    if (rows.length > 0) {
      parts.push("| Argument | Required | Meaning |", "|---|---|---|", ...rows, "");
    }
    parts.push("| Exit code | Meaning |", "|---|---|");
    parts.push(...c.exitCodes.map(([code, m]) => `| ${code} | ${m} |`), "");
  }
  return parts.join("\n");
}

function jsonPath(path: (string | number)[]): Sentence {
  const step = (k: string | number, i: number) =>
    typeof k === "number" || named(k) !== k
      ? say`[${named(k)}]`
      : i === 0
        ? say`${named(k)}`
        : say`.${named(k)}`;
  return joined(path.map(step), "");
}

/** Each severity as wide as the widest of a line's first column. */
const SEVERITY = { error: "error  ", warning: "warning", suggestion: "suggestion" } as const;

/** Human-readable problems, grouped by file (project.json when a problem names none). */
export function formatProblems(problems: Problem[]): Sentence {
  const byFile = new Map<string, Problem[]>();
  for (const p of problems) {
    const file = p.file ?? "project.json";
    byFile.set(file, [...(byFile.get(file) ?? []), p]);
  }
  const RANK = { error: 0, warning: 1, suggestion: 2 } as const;
  const rank = (p: Problem) => RANK[p.severity];
  const lines: Sentence[] = [];
  for (const file of [...byFile.keys()].sort()) {
    // a file of the project's is named as it is, or quoted when it isn't a plain path
    const name = fileNamed(file);
    lines.push(say`${name}`);
    for (const p of [...(byFile.get(file) ?? [])].sort((a, b) => rank(a) - rank(b))) {
      const loc = p.line !== undefined ? say`${name}:${p.line}:${p.column ?? 1}` : say`${name}`;
      const where = p.path.length > 0 ? say`  ${jsonPath(p.path)}` : "";
      // a muted one is listed too, marked with its reason (#15): agents see it and respect it
      const target = p.clipId !== undefined ? say`clip ${named(p.clipId)}` : say`file ${name}`;
      const muted = p.muted ? say`, muted for ${target}: ${quoted(p.muted.reason)}` : "";
      const all = (p.places?.length ?? 0) > MAX_NAMED_PLACES ? ". All of them: --json" : "";
      // one line each: a problem's message may hold the project's text
      lines.push(
        oneLine(
          say`  ${SEVERITY[p.severity]}  ${loc}${where}  ${p.message}${all} (${dotted(p.code)}${muted})`,
        ),
      );
    }
  }
  return joined(lines, "\n");
}
