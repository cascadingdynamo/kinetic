# Let an AI app work in your project

Kinetic has a built-in server that lets an AI app, such as Claude Code, read, change and check your project. The app talks to it over MCP (Model Context Protocol), a standard that many AI apps know. The server runs on your computer only and opens no window. It works with Kinetic open or closed.

**Keep the project open in Kinetic while an agent works.** You see each change as it lands, and you can undo it. History starts empty each time you open a project, so a change made while it was closed can't be undone there.

## Before you start
1. [Install Kinetic](packaging.md) and save a project.
2. Read [what Kinetic doesn't control](#what-kinetic-doesnt-control). It is short.

## Connect Claude Code
You make a small setup file in your project's folder. Claude Code reads it when you start it there.

1. Open a terminal in the project's folder, the one that holds project.json:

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
4. Start Claude Code in the same folder with `claude`. It asks whether to use the new server: say yes.
5. Type **/mcp**. Kinetic is in the list as connected. Now ask for something, such as "Use Kinetic to make the title bigger."

The file holds paths of this computer, so don't share it with the project. Make it again when you move the project or Kinetic, and on Linux also [after some logins](#linux-it-worked-before-the-last-login).

**More than one project:** name each folder, with spaces between: `kinetic mcp "/videos/intro" "/videos/outro" --config`.

## Connect another app
Most apps that use MCP take the same setup. In Claude Desktop, going by [its instructions](https://modelcontextprotocol.io/docs/develop/connect-local-servers):

1. Print the setup with the command above, without the last part (`> .mcp.json` or `| Set-Content .mcp.json`). On Windows end it with `| Set-Clipboard`, which copies it.
2. In Claude Desktop open **Settings**, then **Developer**, and click **Edit Config**.
3. If the file is empty, paste the setup. If not, [add Kinetic to what is there](#add-kinetic-to-a-file-you-already-have).
4. Quit Claude Desktop completely and start it again.

Nobody has tried Kinetic with Claude Desktop, or with any app but Claude Code, yet. See [what was tried](#what-was-tried).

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

**Agent Edits** is about changes to a project, **Agent Exports** about making a video file. For now an agent can export only with Kinetic's commands, not through this connection. Both start as Allowed. An agent can't change these rows through Kinetic.

There is no row for reading: an agent can read everything in the folders you named.

### What Ask First shows
The question says who wants to do what, in Kinetic's words. In Claude Code it looks like this:

```text
MCP server "kinetic" requests your input
"claude-code" wants to change 1 clip in "Moon Mail".
```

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
A `techniques` folder in your project can hold notes that agents read before they work: one folder per note, with a file named SKILL.md in it. This is a trial. The format can change, or go away.

## If it doesn't work
In Claude Code, **/mcp** shows whether Kinetic is connected.

### It doesn't connect
- **Open the setup file.** If it is empty, make it again. On Windows use the line with `| Set-Content`.
- **Check the paths in it.** If you moved or renamed Kinetic or the project, make the file again. An AppImage whose file name holds the version needs this after each update.
- **Start your AI app again.** Most read the setup only when they start.
- **See what Kinetic says.** Run the command from step 3 again without its last part. If something is wrong with the folder, the message says so.

### Linux: it worked before the last login
The setup says which screen Kinetic uses to draw frames, and on some systems that changes with each login. If it stopped connecting after a login, make the setup file again and restart your AI app.

### The agent says it was refused
The refusal names the row in **Settings > Agents**. Change it there if you want to let the agent go on. If it says that Kinetic can't tell what you chose, choose again in every row that shows no choice.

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
| Any other AI app | No | No | No |

For the exact options see the [CLI reference](../generated/cli.md#mcp). How the server and its tools are built: [ax.md](ax.md#agent-tools).
