# Let an AI app work in your project

Kinetic has a built-in server that lets an AI app, such as Claude Code, read, change and check your project. The app talks to it over MCP (Model Context Protocol), a standard that many AI apps know. The server runs on your computer only and opens no window. It works with Kinetic open or closed.

**Keep the project open in Kinetic while an agent works.** You see each change as it lands, and you can undo it. History starts empty each time you open a project, so a change made while it was closed can't be undone there.

## Before you start
1. [Install Kinetic](packaging.md) and save a project. On a Mac, move Kinetic to the Applications folder first. It makes no setup while it runs from the disk image or a temporary place.
2. Read [what Kinetic doesn't control](#what-kinetic-doesnt-control). It is short.

## Connect Claude Code
You make a small setup file in your project's folder. Claude Code reads it when you start it there.

1. Open the project in Kinetic, then choose **Settings > Agents > Copy AI App Setup**.
2. In the project's folder, the one that holds project.json, make a text file named exactly **.mcp.json** and paste. If the file is already there, [add Kinetic to it](#add-kinetic-to-a-file-you-already-have) instead.
3. Open a terminal in that folder and start Claude Code with `claude`. It asks whether to use the new server: say yes.
4. Type **/mcp**. Kinetic is in the list as connected. Now ask for something, such as "Use Kinetic to make the title bigger."

The file holds paths of this computer, so don't share it with the project. Make it again when you move the project or Kinetic, and on Linux also [after some logins](#linux-it-worked-before-the-last-login).

### With a command instead
A command gives the same setup, and can make the file for you.

1. Open a terminal in the project's folder:

   ```sh
   cd "/path/to/my project"
   ```

   On Windows use PowerShell, with your own path: `cd "C:\path\to\my project"`.
2. If the folder already has a file named **.mcp.json**, stop here: step 3 would replace it. [Add Kinetic to a file you already have](#add-kinetic-to-a-file-you-already-have) instead.
3. Run the line for your computer:

   | Your computer | Command |
   |---|---|
   | Windows (PowerShell) | `& "$env:LOCALAPPDATA\Programs\Kinetic\Kinetic.exe" mcp . --config \| Set-Content .mcp.json` |
   | Mac | `/Applications/Kinetic.app/Contents/MacOS/Kinetic mcp . --config > .mcp.json` |
   | Linux, the `.deb` | `kinetic mcp . --config > .mcp.json` |
   | Linux, the AppImage | `~/Applications/Kinetic.AppImage mcp . --config > .mcp.json` (with your own path to the file) |

   On Windows keep the `| Set-Content`: with `>` or `$x =` PowerShell gives you an empty file. If you chose another folder in the installer, use that path.
4. Start Claude Code, as from step 3 of [Connect Claude Code](#connect-claude-code).

**More than one project:** name each folder, with spaces between: `kinetic mcp "/videos/intro" "/videos/outro" --config`.

## Connect ChatGPT's desktop app or Codex
ChatGPT's desktop app, the Codex command line and the Codex extension for code editors share one setup, so you do this once. Their commands and settings here are those of Codex 0.178.0, read in its [documentation](https://learn.chatgpt.com/docs/extend/mcp) and source in December 2026. A later version can differ. ChatGPT in the browser doesn't read this setup.

**On a Mac, with the Codex command line:** run this with your own path, in full:

```sh
codex mcp add kinetic -- /Applications/Kinetic.app/Contents/MacOS/Kinetic mcp "/path/to/my project"
```

For more than one project, name each folder at the end. Running the line again replaces Kinetic's whole entry, also [what you allowed there](#allow-kinetics-edits-there).

**On Windows and Linux, or without the command line:** Kinetic needs a few more values there, so take them from its own setup.

1. Open the project in Kinetic and choose **Settings > Agents > Copy AI App Setup**. Or print the setup with the [command for your computer](#with-a-command-instead), without its last part (`> .mcp.json` or `| Set-Content .mcp.json`).
2. Paste it into an empty text file to read it. Then open Codex's settings file, **config.toml**, in the folder `.codex` in your home folder. Make it if it isn't there.
3. Add this at the end. From the setup, copy what stands after `"command":` and `"args":` as it is, without a comma at its end. Do the same with each line of `"env"`, with `=` in place of the `:` after the name. Leave the `env` part out if your setup has none.

   ```toml
   [mcp_servers.kinetic]
   command = "/opt/Kinetic/kinetic"
   args = ["mcp", "/path/to/my project"]

   [mcp_servers.kinetic.env]
   DISPLAY = ":0"
   ```

In ChatGPT's desktop app you can also use **Settings > MCP servers > Add server**, with **STDIO** and the same values.

Then start the app again. In the Codex command line **/mcp** lists Kinetic.

### Work in the project's folder
Let the chat work in your Kinetic project's folder, the one that holds project.json. In ChatGPT's desktop app, choose **Edit project** in the menu of the ChatGPT project, then **Add folder** and **Make primary**; new chats start there. With the Codex command line, start `codex` in that folder.

It matters because an agent writes a component's code with the app's own file editing, not with a Kinetic tool. For a file outside the folder the chat works in, the app asks each time.

### Who asks what
Three questions can come up. Only the last one is Kinetic's.

| The question | Who asks | When |
|---|---|---|
| May it edit this file? | ChatGPT or Codex | The agent edits a file itself, such as a component, outside the chat's folder |
| May Kinetic run the tool `edit`, `import` or `export`? | ChatGPT or Codex | Each change to the project, each file brought in and each video made through Kinetic, as `edit` can delete and `export` can replace a video it made. Reading, checking and looking don't ask |
| "… wants to change 1 clip (…) in …", to copy files in, or to make a video | Kinetic | Only when that row is on [Ask First](#choose-what-agents-may-do). For a video or a file to bring in outside the project's folder it is, until you change it. Also before an agent changes one of Kinetic's settings that asks first |

That is how it is with the app's usual settings. With **Approve for me**, another AI answers the app's own questions for you.

### Allow Kinetic's edits there
If the second question comes too often, you can allow that one tool. Choose **Always allow** when Codex asks (in ChatGPT's desktop app the words can differ), or add this to config.toml and start the app again:

```toml
[mcp_servers.kinetic.tools.edit]
approval_mode = "approve"
```

**What you give up:** the app no longer stops before a change through Kinetic, in any chat that uses this setup. While **Agent Edits** is Allowed, nobody asks you then: an agent can change or delete clips in every project folder you named, and you see it only afterwards.

**What stays:**
- **Settings > Agents** in Kinetic still counts. Blocked refuses every change to a project through Kinetic, and Ask First still asks.
- [Undo Agent Change](#undo-what-an-agent-did) and History work as before, for a project that is open in Kinetic.
- The app still asks before it edits files outside the chat's folder itself.

To take it back, remove those two lines. Don't turn off the app's questions as a whole for this: they also cover commands and files that have nothing to do with Kinetic, and Kinetic can undo none of that.

### Ask First in these apps
Nobody has tried this yet. Going by its source, Codex 0.178.0 can show Kinetic's question with both choices, also once you allowed `edit`. If you didn't, two questions can come for one change: first Codex's, then Kinetic's. With Codex's questions turned off as a whole, the Codex command line answers Kinetic's question with no, and Kinetic refuses the change. What ChatGPT's desktop app shows can't be read in that source.

## Connect another app
Most apps that use MCP take the same setup. In Claude Desktop, going by [its instructions](https://modelcontextprotocol.io/docs/develop/connect-local-servers):

1. Open the project in Kinetic and choose **Settings > Agents > Copy AI App Setup**. Or print the setup with the [command for your computer](#with-a-command-instead), without its last part (`> .mcp.json` or `| Set-Content .mcp.json`).
2. In Claude Desktop open **Settings**, then **Developer**, and click **Edit Config**.
3. If the file is empty, paste the setup. If not, [add Kinetic to what is there](#add-kinetic-to-a-file-you-already-have).
4. Quit Claude Desktop completely and start it again.

Nobody has tried Kinetic with Claude Desktop yet. See [what was tried](#what-was-tried).

### Add Kinetic to a file you already have
The setup looks like this. Your own paths are in it:

```json
{
  "mcpServers": {
    "kinetic": {
      "command": "/Applications/Kinetic.app/Contents/MacOS/Kinetic",
      "args": ["mcp", "/path/to/my project"]
    }
  }
}
```

Copy everything from `"kinetic"` to its closing brace into the `mcpServers` part of your file, with a comma between it and the entry before. Copy an `env` part too if there is one: Kinetic needs it.

## Choose what agents may do
In Kinetic open **Settings > Agents**. Each row has three choices, and a new choice counts from the agent's next step.

| Choice | What happens |
|---|---|
| **Allowed** | Kinetic does it without asking you |
| **Ask First** | Your AI app shows Kinetic's question. If it can't show one, Kinetic refuses |
| **Blocked** | Kinetic refuses, and tells the agent not to work around it |

**Agent Edits** is about changes to a project, **Agent Exports** about making a video file. Bringing in a picture, a sound or a font is a change to the project. **Files Outside the Project** counts as well when such a video is to lie outside the project's folder, or such a file comes from there. The first two start as Allowed, this one as Ask First. It covers reading files there as well as saving; an Allowed from when it covered only saving was set back to Ask First once. An agent can't change these rows through Kinetic.

Kinetic's other settings have a level of their own, which you can't change: an agent may change some, must ask for others, and can't change the rest. The [list of settings](../generated/settings.md) shows which. A setting kept in the project needs Agent Edits as well.

There is no row for reading: an agent can read everything in the folders you named.

### Drafts instead of direct edits
**Agent Work** says how an agent's request runs. With **Edit Directly**, where a new installation starts, an agent's changes go into the project as it makes them. With **Prepare Draft** they wait in a draft and the project stays as it is. An agent can choose a draft by itself when review would help, such as for a recut that changes many connected timings. While you chose Prepare Draft, an agent can't start a new request that edits directly. A request keeps the way it started: one that already edited directly can go on doing so after you switch to Prepare Draft. To stop that too, set Agent Edits to Blocked. A setting kept in project.json never joins a draft. An agent that works in a draft reads its draft: `find`, `look` and `check` with the edit's `request_id` show the draft, and `kinetic inspect --request` too; `kinetic apply --draft` stages a batch the same way. The rows above count in both ways alike: Blocked stops a draft too, and Ask First asks before a draft takes a change.

**A draft doesn't hold component code.** Agents write a project's component files themselves, not through Kinetic, so such a change is in the live project at once, on every clip that uses the component. Neither **Discard** nor **Undo Agent Change** takes it back.

While drafts wait, the status bar shows their number beside the agent's star, also for one Kinetic can't read. It changes as drafts come and go, and nothing opens by itself. To see what agents prepared, click it or choose **Edit > Review Agent Drafts…** (or the button in Settings > Agents). Each change of a draft is listed and starts on. Turn off any you don't want. Where you changed the same value since, the change offers **Current** and **Proposed** and starts with Current. A change that no longer fits the project, or that needs another you left out, can't be taken; its tooltip says why. That includes a change to a clip you trimmed or split since, a place or size in pixels after you changed the project's size, a clip or volume on a track you hid or muted, a muted check after almost any other edit, and a project length after you moved or added a clip. In a very long draft it may not name the change it needs. **Accept** writes the changes left on as one step in History, which **Edit > Undo Agent Change** takes back; if some are off, Kinetic asks first, as the rest are dropped. **Discard** throws the draft away and leaves the project as it is. Either way the agent's request ends: its next call with that `request_id` is told the draft was accepted or discarded. If the project changes while you look, the review follows. A draft the agent changed shows its new version with your next action, such as a choice or Accept, or when the project changes. When the review then shows something else than you last saw, **Accept** stays off until you choose **Mark as Reviewed**. Your choices stay while the review is open, also when you look at another draft; closing it drops them. If the agent replaced a change, your choice for it is gone and the new one starts on, and Proposed goes back to Current when the current value is another one. When the draft on screen is gone, also after you accepted or discarded it, choose the next one yourself.

Beside the changes is a picture. **Draft** draws the project with the changes that are on, as **Accept** would write it; **Current** draws it as it is now. Both use the component files as they are now, so a change to component code shows in both. The picture starts at the frame and zoom of the Preview, and Play and the ruler move only this picture. Turning a change on or off draws it again, and so does a changed image, font or component file. When a draft can't be drawn, the picture stays on Current and says why. A clip that fails to draw is a plain box, and a line over the picture names it with the reason. If Kinetic's window crashes while a draft is being drawn, that draft isn't drawn again until you change it or the project, or restart Kinetic; the Preview goes on as before. A crash just before or after the drawing turns neither off. If Kinetic can tell that only a clip in the Preview was being drawn, that clip is turned off there, as after any crash, and the draft can still be drawn. A version that ends before the frame says so. Soloed tracks don't count here, as they don't in an export.

While the review is open, only shortcuts that play, move the playhead or change the view work. All others are off in every window: the picture has to stay what **Accept** would write, and a dialog in the review's place would drop your choices.

- **In the review**, on its picture and never on the Preview: Play/Pause, Stop, Play Forward, Play Reverse, Stop and Return, one frame or one second back or forward, Go to Start and End, zoom and pan. Full Screen works too.
- **In Kinetic's other windows:** the same shortcuts, on the Preview. Also Loop Playback, the previous and next edit point and keyframe, the Timeline's zoom and pan, and Go to File in the code editor. In the review these are off: its picture has no loop, and the draft may have other clips and keyframes than the Timeline.
- **Off everywhere:** every edit, Undo and Redo, saving and snapshots, opening, making or closing a project, the Command Palette, Settings, Go to Frame, the play range, the Preview's own full screen and the layout. An extension's shortcuts are off as well, because nothing tells Kinetic what they change.

Escape closes the review, and leaves full screen in another window. The review opens with the focus on the list of changes: Space plays, and Tab goes to the first change. A list too long to fit scrolls with Up, Down, Home and End while it has the focus. Go to End goes to the last frame of the version shown. Text fields and the code editor keep their own keys, and so does the ruler. A button, a checkbox, a choice such as **Current** or **Proposed** and the list of drafts keep theirs only when you reached them with the keyboard: after a mouse click the same keys play and step the picture. Buttons and menus in the other windows still work, and the review follows what you change there. On a Mac, Cmd+W and Cmd+Q are the menu bar's and still close the window or Kinetic, and your choices in the review go with it. All shortcuts work again once the review closes.

A project keeps up to 8 drafts. If more files were put in its drafts folder by hand, the review lists the first 8, and the next ones as you accept or discard those. Drafts don't work while project.json has a second name on disk (a hard link, which some backup tools make). Kinetic says so; any change you make to the project in Kinetic separates the two, and the other name keeps the old version.

### What Ask First shows
The question says who wants to do what, in Kinetic's words. In Claude Code it looks like this:

```text
MCP server "kinetic" requests your input
"claude-code" wants to change 1 clip ("Badge") in "Moon Mail".
```

It calls clips what the Timeline called them before the change (a new one: what it will be called), with up to three names for each thing done to them, and counts the rest. `2 × "Badge"` means two clips with that same name.

- **Allow Once** lets that one action through, once. In Claude Code press the right arrow key to see the two choices, pick one, then choose **Accept**.
- **Don't Allow** changes nothing. Closing the question does the same.

An answer counts for 10 minutes. If the project changed while the question was open, Kinetic asks again.

This question is Kinetic's. Your AI app can have questions of its own before it uses a tool, and answering those doesn't answer Kinetic's. A "yes" typed in the chat doesn't either.

## Undo what an agent did
With the project open in Kinetic, choose **Edit > Undo Agent Change**. Everything the agent did for one request goes back in one step, if the agent marked it as one request. Your own Undo leaves agents' changes alone.

**Window > History** lists every change with its name and who made it. The agent's name there is the one its app gives itself.

An agent can't undo through Kinetic. It can only make another change. If it tries to replace something you changed since it last looked, Kinetic refuses and has it look again.

## What Kinetic doesn't control
- **The agent's own access to your files.** An agent that can edit files or run commands can change your project, and everything else it can reach, without Kinetic. Blocked stops Kinetic's tools, not the agent. Its own permissions are set in your AI app.
- **Who answered.** Allow Once tells Kinetic only that the AI app sent Allow Once. An app can be set to answer by itself, and Kinetic can't tell.
- **Where your project's contents go.** Your AI app sends what it reads to its AI provider.

These settings guide agents. They don't lock them out. Keep a copy of work you can't lose.

## Give agents your own how-to notes
Agents can use `learn` to find and read notes in your project's `techniques` folder. Give each note its own folder with a file named SKILL.md. Start the file with a line of three dashes (`---`), put `name:` and `description:` on separate lines with their values, then add another `---` line and write your note below it.

The [trial](../research/2026-12-17-technique-guidance.md) is complete. The listing in `learn` stays as it is. The folder format is provisional and may change or go away.

## If it doesn't work
In Claude Code, **/mcp** shows whether Kinetic is connected.

### It doesn't connect
- **Open the setup file.** If it is empty, make it again. With the command on Windows, use the line with `| Set-Content`.
- **Check the paths in it.** If you moved or renamed Kinetic or the project, make the file again. An AppImage whose file name holds the version needs this after each update.
- **Start your AI app again.** Most read the setup only when they start.
- **See what Kinetic says.** Run the [command for your computer](#with-a-command-instead) without its last part. If something is wrong with the folder, the message says so.

### Linux: it worked before the last login
The setup says which screen Kinetic uses to draw frames, and on some systems that changes with each login. If it stopped connecting after a login, make the setup file again and restart your AI app.

### The agent says it was refused
If the refusal names a row in **Settings > Agents**, change it there if you want to let the agent go on. If Kinetic can't tell what you chose, choose again in every row that shows no choice.

If a video name is taken, Kinetic checks a few numbered alternatives and suggests one if it can confirm the name is free. If Kinetic can't check the requested file or folder, make sure it can read the project folder and write to the output folder, then try the same name again.

### Windows: a command ends without a word
Kinetic's commands can end without any message on Windows when a value has a colon in it, such as `--as my:agent` ([#460](https://github.com/cascadingdynamo/kinetic/issues/460)). Use a value without a colon. Paths such as `C:\videos` are fine, and the server for AI apps isn't affected.

### Something else
Kinetic keeps its own logs and crash reports: [diagnostics](diagnostics.md). Report a problem on the [Issues page](https://github.com/cascadingdynamo/kinetic/issues).

## What was tried
State of 16 December 2026. Tell us when you try something that is missing here.

| | Mac | Windows | Linux |
|---|---|---|---|
| The server starts from the setup and answers | Yes | Yes, on Windows Server 2025 | Yes, `.deb` and AppImage on Ubuntu 22.04 and 24.04 |
| A change to a project through it | Yes | Yes, on Windows Server 2025 | Yes, `.deb` and AppImage on Ubuntu 22.04 and 24.04 |
| Claude Code connects to it | Yes | No | No |
| Kinetic's question (Ask First) | Yes, in Claude Code 2.1.349 | No | No |
| ChatGPT's desktop app reads, looks, checks and edits | Yes, with Kinetic 0.37.0 and 0.38.0. It asked for each component file it edited outside the chat's folder | No | No |
| Kinetic's question (Ask First) in ChatGPT's desktop app or Codex | No | No | No |
| The Codex command line, or its extension for code editors | No | No | No |
| Any other AI app | No | No | No |

For the exact options see the [CLI reference](../generated/cli.md#mcp). How the server and its tools are built: [ax.md](ax.md#agent-tools).
