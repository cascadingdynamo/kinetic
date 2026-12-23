# Product

<!-- impeccable:product-schema 1 -->

What Kinetic is for and what must stay true, for anyone designing or changing it. How it looks, how it words things and what comes next live elsewhere: [the look](docs/guide/look.md), [copy](docs/guide/copy.md), [roadmap](ROADMAP.md).

## Platform

web

Kinetic is a desktop app for macOS (Apple silicon), Windows and Linux, built with Electron, so its interface is web technology in an app window. It is not a website.

## Users

**First: creators who direct AI.** They make short videos, let an AI agent do much of the building, and step in by hand to direct and correct it. When needs conflict, theirs win.

Also served: newcomers without editing experience, experienced editors who expect speed and precision, and developers who write components in code or work from the command line.

AI agents are users too. They bring no knowledge of Kinetic, so Kinetic holds the technical facts and the person gives the creative direction ([agent experience](docs/guide/ax.md)).

## Product Purpose

An open-source, programmable motion graphics editor for people and AI agents. An agent or a person builds a video from components, clips and keyframes; the person can change it by hand in the app. The command line and agents can export the video; export from the app itself is [planned](ROADMAP.md).

It succeeds when a person can finish a production from creation to export, and an agent can create, inspect and revise one without asking the person for facts Kinetic knows.

## Positioning

**People and agents work on one project.** Both change the project through the same operations. While the project is open in the app, History shows who made each change, and the person can undo their own changes and an agent's separately. Agents can't undo. Kinetic's agent tools are built to refuse an edit that would overwrite a change the agent hasn't seen. Component code is outside this: agents write those files themselves.

What supports it:
- What an agent makes stays an editable project, not a finished clip.
- One engine draws the Preview and the export.
- It is free software (GPL) that runs on your own computer, with the project as plain files in a folder.

## Operating Context

- A project is a folder: a project file, components in code, and assets. The app, the command line and outside programs may all change it while it is open.
- Agents connect from an outside AI app over MCP or the command line. The person decides in Settings what agents may do through Kinetic: Allowed, Ask First or Blocked. That doesn't limit an agent's own access to files.
- Most work happens in one window with dockable panels: Timeline, Preview, Inspector, Code, History, Output and Live Checks. The Code panel only shows code; the Code Editor is a window of its own.
- The main output is vertical short video for apps such as TikTok, Shorts and Reels. Other sizes are supported.

## Capabilities and Constraints

- Components hold what things look like, in code. Timing, placement, values and keyframes live in project data, so they stay editable. Movement written inside a component is changed in its code.
- Time is counted in whole frames. A given frame must draw the same every time, so Kinetic refuses random and clock calls while a component draws.
- The rule for project data: every change is an operation that can be undone, and nothing changes silently. History starts empty each time a project is opened.
- A component that fails or hangs while drawing gets a placeholder in the picture and an error in Live Checks. The aim is that it never takes the app down; a crash of the drawing process still can.
- What works today and what is planned: [roadmap](ROADMAP.md). Don't show planned work as finished.
- Terms: project, clip, track, keyframe, component, panel, agent, draft. One word per thing ([copy](docs/guide/copy.md)).

## Brand Commitments

- Name: Kinetic. Logos: [docs/brand](docs/brand/README.md).
- Voice: tight, plain and professional, without warmth added on top and without an AI tone.
- Character of the interface: "tight but approachable".

## Evidence on Hand

- An example project, `examples/hello-short`: a 15-second vertical short.
- Reviews of the app, all done by AI so far: [perspective reviews](docs/development/perspective-reviews.md).
- There are no testimonials, user numbers, press or case studies. Don't invent any.

## Product Principles

Aims to judge a choice by, not claims about today's app.

1. The person directs. Agents never take a creative decision or a permission from them.
2. People and agents get the same abilities through the same operations.
3. If it needs text to explain it, fix the design first.
4. Nothing the person made is ever lost or changed silently.
5. A solid foundation comes before a fast feature.

## Accessibility & Inclusion

The goal for the whole app is WCAG 2.2 AA. It is a goal, not a claim: no screen reader has been tried with the app yet.

Aims, not yet true everywhere: every pointer action has a keyboard way (resizing panels has none), targets are at least 24 px (small icon buttons are 22 px), and state is never shown by color alone.

Already so: the interface's own motion follows the system's reduced motion setting, and the words are written to be translated.
