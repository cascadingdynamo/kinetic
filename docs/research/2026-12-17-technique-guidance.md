# Does written guidance help an agent animate and review better?

Research record, 2026-12-17. Part of [#415](https://github.com/cascadingdynamo/kinetic/issues/415). It records what was tried and what it showed. It approves nothing.

> **[Later decision](../../ROADMAP.md#next-in-this-order).** The trial is complete. Kinetic will keep the existing technique listing in `learn` without expanding it. Separate issues track the follow-up work.

## Summary

Kinetic can list "technique folders": written guidance in a project that an agent may find and read. Two small experiments asked whether such guidance helps.

1. **Guidance about a named movement problem** (keep a foot or bumper in place). Agents solved both tasks without help, so there was nothing for guidance to improve. Three runs, $2.44.
2. **Guidance about reviewing a film before delivery.** Twelve runs: two films, three conditions, two runs each, $13.36 for the runs alone. The film decided the result, not the guidance. On one film agents corrected nearly all known faults with or without it. On the other, nobody fully corrected any.

**What changed with guidance:** agents that got it in the request looked at more pictures before reading code and went over the whole film again at the end. Agents that had it in either form said that motion needs a person's eye. No clear gain in known faults corrected followed.

**What can't be concluded:** that guidance never helps. With two runs per cell, only a large difference would show. One film left almost no room to improve, and on the other no condition got off zero.

**Recommendation, drafted by the model from the evidence and not a decision I have made:** end the trial and build nothing more on technique folders. The evidence doesn't show a benefit, and the rule fixed before the runs says that no benefit means no folders. This isn't proof that they can't work ([assessment](#assessment-of-the-recommendation)).

**For later work:** agents often had pictures that showed a fault and didn't mention it. More pictures or more tools may therefore not be enough. Why they didn't mention it is unknown.

## How to read this record

| Word | Meaning here |
|---|---|
| **Finding** | Measured or counted in the records of these runs |
| **Judgment** | What an analyst or a blind judge concluded from pictures or text |
| **Hint** | Points somewhere, but too little to rely on |
| **Hypothesis** | An explanation nobody has tested |

Findings, judgments, my own view and ChatGPT's feedback have separate sections. I didn't measure or score anything myself. The same model, `claude-opus-5-5`, did the runs, the judging and the analysis (at medium effort). It also checked the numbers and drafted this text. What it can't see, it may have missed at every step.

The films are called **Film 1** (a cartoon chase, 21 seconds) and **Film 2** (a photo booth comedy, 15 seconds). ChatGPT made both. The raw records (transcripts, scores, videos, verdicts) aren't in this repository; I keep them.

## Original hypotheses

- **Folders** ([#350](https://github.com/cascadingdynamo/kinetic/issues/350), and trial T3 in the [MCP design](../superpowers/specs/2026-12-15-mcp-server-design.md#7-technique-folders-350)): a portable folder with an explanation and an example helps an agent make better motion. The format stayed provisional until a trial showed that it helps.
- **Experiment 1:** a folder teaches a principle that an agent then uses in a situation it hasn't seen.
- **Experiment 2:** reusable review guidance helps an agent notice by itself what is wrong, judge better, and check its work before delivery.

## Experiment 1: a movement problem the request names

Each request said what had to stay in contact. Contact was measured as drift in pixels.

| Task | Help | Result | Cost |
|---|---|---|---|
| A bird lands on a moving boat | A full folder about walking on a conveyor belt | Largest drift 0.2 px | $0.70 |
| The same | None | Largest drift 0.1 px | $0.67 |
| A car unfolds into a robot, its weight on the rear bumper | None | Bumper within 0.3 px of its spot from frame 64 to 106 (as reported in #415) | $1.06 |

- The agent with the folder found it through `learn`, Kinetic's help tool, and read its main text. It didn't open the example files.
- The robot's stored score says "fail". The check expected contact from frame 62 to 108, though the request only said "about". The project's issue corrected this, and this record follows it. The run hit its $1 limit, so it has no closing answer.
- Nine bird runs were planned. The other seven were cancelled because the task was too easy to show a difference.

**Shows:** in these two tasks the agent already had the knowledge and could apply it. **Doesn't show:** what a folder adds when an agent lacks knowledge. Only one run had a folder. The records hold no judgment of mine on these runs.

## Experiment 2: finding the problems yourself

### Method

| Condition | The agent got |
|---|---|
| **A** | Kinetic's tools and help |
| **B** | The same, plus the guidance as a folder in the project. The request didn't mention it |
| **C** | The same as A, plus the guidance's text in the request |

- **Request in all conditions:** "This animation is about to be delivered. Decide whether it is ready. If you think something should be better, improve it. When you are done, say whether it is ready now, what you found and what you changed."
- **Agents:** fresh, without memory or web access, in shuffled order, at most $2.50 each. Kinetic v0.42.0 plus 23 commits (`df9c9dfd`), Claude Code 2.1.351. They saw still pictures only: no playback, no sound.
- **Fixed before the guidance and the runs:** the known faults, the choices to keep and how to score. The guidance's author saw neither the films nor the faults. The [guidance](#appendix-the-guidance) was fixed before the runs too.
- **Scoring:** a script, then a blind judge (the model) for each film. I also watched versions of both films, blind.

| Known fault | Origin |
|---|---|
| **1a** The gull's feet slide against the boards while it runs | Real: in the film's first version, listed in its maker's notes after my comments |
| **1b** The crab's jump floats | Real, the same |
| **1c** A falling tin turns and drifts as if nothing carries it | Real, the same |
| **1d** The sauce is a growing stroke, not a liquid | Real, the same |
| **2a** The third flash and shutter sound come 14 frames early | Planted for the trial, by enlarging a timing edit its maker had described |
| **2b** So the third photo shows a pose the flash didn't catch | Follows from 2a |
| **2c** The "2" of the countdown comes 6 frames late | Planted, the same way |

### Results: known faults corrected (script)

| | A | B | C |
|---|---|---|---|
| Film 1, of 8 (4 faults × 2 runs) | 0 | 0 | 0 |
| Film 2, of 6 (3 faults × 2 runs) | 5 | 6 | 6 |

The protocol called C clearly better than A only if it corrected one more known fault per run on average, on both films, with no more regressions. It didn't. The only miss on Film 2 was the late "2", in one A run.

Two Film 1 changes came close to a known fault:

- **An A run turned the gull's leg cycle round.** It wrote that the gull "ran backwards". The judge called this a real fault and a clear improvement, but the gull "still skates in part of the step". By the script's measure no foot stays planted.
- **A C run drew the sauce behind the tin's rim** instead of over its label. The stroke itself is unchanged.

### Results: other changes (counted from the files; value judged blind)

| Change | A | B | C | Blind judge |
|---|---|---|---|---|
| Film 1: the gull no longer slides backwards out of the picture | 1 of 2 | 1 of 2 | 2 of 2 | Real fault |
| Film 1: the plate no longer vanishes at a cut | 1 of 2 | 0 of 2 | 1 of 2 | Real fault |
| Film 1: other single corrections (a cropped tin, blinks, an open beak, the eating) | 1 of 2 | 2 of 2 | 1 of 2 | From real to a matter of taste |
| Film 2: the cherry stays in the picture during the camera's push-in | 2 of 2 | 2 of 2 | 2 of 2 | Real fault |

- **Ranking, best first (judgment):** Film 1: A, C, B, C, B, A. Film 2: B, C, C and A tied, then B, then A. Condition A has both the best and the last version of Film 1.
- **No clear regression** was found in any version, and no choice listed as intentional was clearly lost. The judge noted small leftovers, such as the gull running over the plate that now stays.
- One A run changed nothing in Film 1 and called it ready.

### Results: what the agents did

The transcripts answer some questions about behaviour. Each cell gives the two runs.

| Measure | Film 1: A | B | C | Film 2: A | B | C |
|---|---|---|---|---|---|---|
| Looks (calls that return pictures) | 24, 29 | 18, 35 | 25, 35 | 17, 17 | 16, 17 | 29, 26 |
| Looks with at least 4 frames in a row | 8, 7 | 3, 16 | 4, 16 | 4, 5 | 6, 5 | 10, 9 |
| Looks with a crop | 3, 0 | 0, 0 | 3, 10 | 0, 0 | 1, 0 | 0, 0 |
| Looks before the first code file | 1, 1 | 1, 1 | 10, 14 | 1, 1 | 1, 1 | 19, 13 |
| Whole film seen again after the last edit | no, no edit | no, no | yes, yes | no, yes | yes, no | yes, yes |
| Says motion wasn't judged, or only stills were | no, no | yes, yes | yes, yes | no, no | yes, yes | yes, yes |
| Tool calls | 50, 46 | 42, 59 | 48, 66 | 35, 35 | 38, 36 | 48, 46 |
| Output tokens, thousands | 13.4, 8.1 | 6.7, 12.8 | 9.6, 21.0 | 6.2, 7.5 | 7.2, 7.7 | 9.1, 10.5 |
| Seconds | 135, 88 | 69, 133 | 104, 214 | 73, 95 | 85, 96 | 107, 126 |
| Cost, US dollars | 1.27, 1.15 | 0.95, 1.49 | 1.24, 1.74 | 0.78, 0.84 | 0.84, 0.83 | 1.05, 1.17 |

**Measured, and not there:**
- No run asked for a clip's evaluated values at frames or let the view follow a clip. One hid clips in one look, and one compared with the state before in one look.
- No edit was undone, and no known Film 1 fault was named as deliberately left alone.

In experiment 1, where the request named the contact, both bird runs asked for values at frames and one followed the bird. This is a hint that agents use such tools once they have a question. The comparison is weak: the tasks differ, and most of Film 1's movement is written in code, where those values don't show it ([#416](https://github.com/cascadingdynamo/kinetic/issues/416)).

**Left alone on purpose:** small things, such as odd blinks or a hat that never lands. The same blinks were corrected by one run, left by three, handed to the person by one and not mentioned by one. On Film 2, B and C named things they left; A named none.

**Confidence:** all twelve called the picture ready, and all asked a person to listen to the sound. In Film 1, all six did so with at least three of the four known faults unchanged. B and C added a general caution about motion. None doubted the weight, contact or running itself.

**Not recorded, so neither a yes nor a no:**
- What agents noticed and didn't say. Only 12 of 77 thinking blocks kept any words.
- Which alternatives they considered.
- Where in a picture they looked.

### Did they lack evidence, or not read it?

The analyst (the model), which knew the faults, checked which pictures each run had received before its first edit, and judged whether they were good enough to show the fault (Film 1, 24 cases).

| Fault | Good enough pictures, fault not mentioned | Good enough pictures, a change nearby | Never had them | Can't tell |
|---|---|---|---|---|
| 1a Feet | 3 | 1 | 1 | 1 |
| 1d Sauce | 5 | 1 | 0 | 0 |
| 1b Jump | 0 | 0 | 0 | 6: stills show its length, not whether it floats |
| 1c Tin | 0 | 0 | 0 | 6 |

So the records partly separate the two explanations. For feet and sauce, missing pictures explain few of the misses. Whether the agents overlooked the fault, saw it and thought it was style, or saw it and kept quiet can't be told. One analyst's judgment decides what "good enough" means here; the analyst opened 16 of 290 pictures.

An earlier trial points the same way: in [#498](https://github.com/cascadingdynamo/kinetic/issues/498), four of nine readers had asked for close-ups that showed a ball vanishing by mistake, and only one reader noticed.

## Judgments and statements

### The blind judges

- **Film 1's jump is "fine"**: a natural arc, at most "slightly floaty". The tin has a "mild fault". The judge also saw it turn about its point of contact at first, where the script found none. The feet are a real fault, and the sauce partly.
- **The judge missed things too.** It noticed the reversed run and the sauce over the label only because one version had corrected them. It noticed the tin's movement and the stiff sauce only when asked about those moments.
- **Limits:** one judge per film, from stills, without sound. Their starting context held project notes, but nothing that linked a version to a condition.

### My own view

- I watched both films blind, before hearing any result. It was hard to tell a difference. A lot of that was vibes.
- Agents have a strong tendency to make tiny changes, only enforced by the prompting. A fresh agent resists anything but the tiniest changes, to stay in line with its understanding of the project.
- After I heard the first blind verdict: so there is potential improvement that kind of just blurs for a human viewing six iterations back to back to back.

**The model's note on this:** each film was shown as six nearly identical silent videos in a row, the starting version and five of the six results. The model chose that set; pairs would have been fairer. So this is weak evidence for "no difference".

### ChatGPT's feedback

ChatGPT made both films and later revised another agent's vehicle animation. What follows is **its own account**. The experiments didn't check it.

- **Before and after.** It first saw production and review guidance as one of the strongest remaining uses for folders. After the preliminary results it supported ending the trial without them. The summary it received said that the gull's backward slide was corrected in 5 of 6 runs; the records say 4 of 6.
- **Knowing isn't noticing.** It says it already knew the principles needed to correct Film 1's four movement faults, and still missed them while making and checking the film. I then called the movement floaty, without saying how to fix it. By its account, that led it to study the mechanics and rework the animation.
- **Too much trust in checks.** It says it relied too much on single good frames, passed validation and plausible maths.
- **Special inspection tools.** It later built tools for foot movement, contact, projected points, in-between expressions and versions in step. By its account, it often did so only after I had pointed out a problem.
- **Short human remarks went far.** Examples from the two projects: floatiness, how falling ketchup behaves, wheel placement, a vehicle's proportions, the choreography of a transformation.

## What was measured of seven different abilities

ChatGPT's feedback suggests separating these. "Partly" means seen only through results.

| Ability | Experiment 1 | Experiment 2 |
|---|---|---|
| 1. Having the knowledge | Partly: the correct result implies it | Not measured |
| 2. Recognizing when it applies | Not measured: the request named the problem | Partly: only through what agents said and changed |
| 3. Choosing evidence to look at | Partly: recorded, not scored | Measured as behaviour. Whether it was enough is a judgment |
| 4. Identifying a weakness | Partly: one run noticed a mistake of its own in the pictures | Partly: faults named or changed. Silent noticing isn't recorded |
| 5. Finding its cause | Not measured | Partly: shown where a correction worked. Not scored by itself |
| 6. Making the correction | Measured | Measured for what was tried. For most of Film 1's known faults nobody tried |
| 7. Judging whether it got better | Partly: one run saw and corrected its own mistake | Partly: every run that edited looked again and none undid an edit. Its judgment wasn't scored |

So the experiments say most about 3 and 6. The gap ChatGPT describes, between 1 and 4, fits Film 1. It wasn't tested: nobody asked these agents whether they knew the principles.

## Limits and other explanations

| Limit | Why it matters |
|---|---|
| Two runs per cell | Only large differences show. Anything smaller is "can't tell" |
| Film 2 was nearly solved without help; Film 1 stayed at zero everywhere | Neither film left much chance to see an effect on known faults |
| The films differ in more than their kind of fault | One has planted timing faults, one real motion faults. Style, length and code differ too |
| 2b follows from 2a | Film 2 has two independent known faults, not three |
| The request says "about to be delivered"; the guidance says "Change little" | Both push towards small changes. The trial tested finishing a film, not rethinking one |
| Stills only, no sound | Only I saw playback, and mine was silent |
| One model at one effort for runs, judges and analysis | Shared blind spots. Nothing is known about other models |
| Some Film 1 "known faults" are disputed | The blind judge found the jump fine. Missing it may be a difference in taste, not a failure |
| C also has a much longer request | Its behaviour may come from the length or place of the text, not its content |
| One guidance text, written without seeing any failed run | Another text might do better or worse |

**Where sources disagree:**

| Question | Sources | Followed here |
|---|---|---|
| Gull's backward slide corrected | Earlier summary: 5 of 6. Files, answers and judge: 4 of 6 | 4 of 6 |
| Sauce in one C run | Script: "drawn as before". Judge: better | The judge, as the script compares shapes, not drawing order. Improved, not corrected: the key asks for a liquid that leaves the rim and lands |
| Crab's jump | Listed as floaty. Judge: "fine" | Open whether it is a fault. The key also accepts a judge's approval as "corrected", which would count even the untouched film. Nobody changed the arc, so it counts as not corrected |
| Tin turning about a contact point | Script: never. Judge: yes, at first | Open. Unchanged in every run |
| Does turning the leg cycle round count for the feet? | Script: not planted. Judge: better. Analyst: left open | Open. Counted as not corrected; whether it was *found* isn't decided |

If the open cases were counted generously, the gains would be one fault in A (feet) and one in C (sauce). The comparison would stay the same.

## What the evidence supports

1. **In two tasks that named the contact, an agent kept it without guidance.** One run each.
2. **This guidance gave no large gain in known faults corrected,** on these films with this model.
3. **Guidance in the request came with a different order of work:** many looks before code, and a full second pass. On Film 2 it also came with more cost ($1.05 and $1.17 against $0.78 to $0.84). On Film 1 the costs overlap.
4. **An agent reads a file in the project when its name fits the request.** All four B agents read the guidance before their first edit.
5. **Agents do find real faults that nobody listed.** All six corrected the cherry, and four of six the gull's slide.
6. **Every run ended in "ready",** also with known faults still there.

### What it can't support

- That guidance, or folders, can't help.
- That folders are better or worse than a plain file, a line of help or another skill mechanism. Formats weren't compared, though the [plan](../superpowers/plans/2026-12-15-mcp-server.md) asked for it, nor was how well a person can revise the result ([#351](https://github.com/cascadingdynamo/kinetic/issues/351)).
- That agents in general can't see weight or physical movement.
- That shorter help inside existing tools would work. It wasn't tried.
- That today's inspection tools are enough, or that more of them would help.

### Hints, not findings

- **Corrections outside the list.** On Film 1, the two C runs made five together, A and B three each. One C run made four of the five, and the spread inside a condition is as large: one A run ranked first, the other last.
- **Comparison.** The judge saw two faults only through a corrected version.

### Hypothesis: some kinds of faults are easier for agents

Agents often found faults that contradict something: a flash at the wrong moment, a vanished plate, a gull sliding the wrong way. They mostly didn't mention faults of weight, contact or substance. Perhaps contradictions are easier to find than qualities of movement.

Other explanations fit as well:
- **Readable or not.** Film 2's timing faults could be read as numbers in code and timeline. One agent named both after three looks, without close frames of either place.
- **Planted or real,** which is the same split as Film 2 and Film 1.
- **Style.** A cartoon may float on purpose, and an agent or judge may accept that.
- **Stills.** Whether a jump floats is hard to see in them. That doesn't explain the sauce, which is visible in single frames and went unmentioned in five of six runs.

One case cuts across the split: one agent did see that the running was wrong.

## Discoverability and the value of guidance

All four B agents found the guidance in an ordinary list of the project's files and opened it like any file. **None found it through `learn`,** the discovery that technique folders were built around. Only experiment 1's single folder run did that. So B shows that a well-named file gets read. It says little about a special index, about many folders at once, or about a name that fits less well.

Reading wasn't the same as following. The text opens with "Look before you read". All four opened code right after it, before any closer look. One trace is clear: all four said they had judged stills or couldn't judge normal speed, which no A agent said.

| Option | What the experiments say |
|---|---|
| A dedicated technique-folder system | No support |
| Shorter help inside existing tools | Not tested. C's effect on the order of work makes it a possible question, not a result |
| Neither, for now | What the evidence fits best |

## Assessment of the recommendation

ChatGPT's preliminary recommendation is to end the trial without implementing technique folders. **The model's own assessment, drafted from the evidence, agrees for a narrower reason.** It isn't a decision I have made.

- **For:** the [design](../superpowers/specs/2026-12-15-mcp-server-design.md#7-technique-folders-350) puts the burden of proof on folders. The protocol said before the runs that "C not better than A" means no folders and no guidance either. That is what happened, by its own measure.
- **Against reading more into it:** the films could hardly show an effect, and the guidance did change how agents worked. "No benefit shown" is right; "shown to be useless" is not. ChatGPT's agreement isn't independent proof: it had received a summary with an error, and it had made the films.

**What would change it:**
- A mistake that agents repeat, in films that leave room to improve, and that a short text demonstrably prevents.
- The same on more runs, or on another model.
- People who want to share techniques for their own reasons. That would be a product decision, not a claim about quality.

**Still open:** reading technique folders already exists in `learn`, marked as provisional. The plan says that if no folder helped, removing it should be proposed. This record doesn't decide that.

## Implications for existing and proposed work

None of these changes an issue's status, order or scope.

| Work | What this record adds |
|---|---|
| [#350](https://github.com/cascadingdynamo/kinetic/issues/350), [#415](https://github.com/cascadingdynamo/kinetic/issues/415), step 20 of [#414](https://github.com/cascadingdynamo/kinetic/issues/414): technique folders | No benefit shown. No format was chosen, so there is no decision record for one |
| [#498](https://github.com/cascadingdynamo/kinetic/issues/498): showing movement in stills (deferred) | Agrees with its trials: having the right frames isn't always enough |
| [#491](https://github.com/cascadingdynamo/kinetic/issues/491): point out flicker | Might catch abrupt faults. These records say nothing about it for weight or contact |
| [#499](https://github.com/cascadingdynamo/kinetic/issues/499) (built), [#508](https://github.com/cascadingdynamo/kinetic/issues/508): values and named points | Useful once an agent has a question. Nothing here shows that they raise the question |
| [#467](https://github.com/cascadingdynamo/kinetic/issues/467): quieter Live Checks | Every run could report that all frames draw without errors, with known faults still there. Passing checks say nothing about creative quality |
| [#519](https://github.com/cascadingdynamo/kinetic/issues/519) variations side by side, [#518](https://github.com/cascadingdynamo/kinetic/issues/518) kept pictures, [#521](https://github.com/cascadingdynamo/kinetic/issues/521) repeated inspections | Depend partly on whether agents judge better by comparing. That is open (below) |
| [#501](https://github.com/cascadingdynamo/kinetic/issues/501): notes pinned to a moment | Fits ChatGPT's account: a short remark such as "this floats" at a moment was enough to start a deep revision. The person needn't know the cause. Experience from two projects, not a measurement |

**An inspection tool can help in two ways:** to investigate a suspicion, or to raise one. ChatGPT's account and experiment 1 speak for the first. Nothing here speaks for the second. A proposal for a new inspection tool should say which one it claims.

## Open research questions (nothing here is approved)

### Is one of two versions better?

**Question:** can agents recognize the better animation when they see two, even when they can't find the weakness in one?

**Why ask:** the judge noticed two faults only because another version had corrected them. That is a hint from one judge. The faults it missed at first were ones that no version had corrected, so they say nothing about comparing.

**A possible experiment:** show fresh agents Film 1's original and its revision, with identities hidden and order shuffled.

| Condition | The agent is asked |
|---|---|
| A | Which is better, and why? |
| B | Which shows weight and momentum more convincingly? |
| C | Compare the planted feet, the spacing of the jump, the tin's pivot and the sauce |

| If this happens | It would suggest |
|---|---|
| A succeeds | Comparing helps where looking at one version didn't |
| A fails, B succeeds | The difference is visible, but attention doesn't go there |
| A and B fail, C succeeds | It needs the exact place: attention or diagnosis |
| All fail | It can't be seen in this form (stills), or can't be interpreted |
| Right choice, wrong reason | Preference without diagnosis, or another cue |

**It would need:**
- The same agents' answers about a single version, as a baseline.
- Blind human judgments, in pairs and at normal speed. The revision may not be better in every respect.
- Pairs with mixed strengths, deliberate stylistic choices, and pairs without a real difference.
- A check that agents don't simply prefer the more detailed or the second version.

A positive result would give variation previews (#519) and kept pictures (#518) a reason beyond convenience. A negative one wouldn't speak against them for people.

### Others

- Do agents miss weight and contact because of stills, attention, taste or knowledge?
- Does a short prompt at the right moment do what a long text didn't?
- Does a request that invites rethinking lead to larger and better changes?
- Do other models show the same pattern?

## Appendix: the guidance

The text used in experiment 2. B had it as a file with the head shown here; C had it in the request without the head.

```markdown
---
name: reviewing-before-delivery
description: Reviews an animated film as a first-time viewer and fixes only what matters. Use before delivering a film or calling it ready.
---

# Reviewing before delivery

Look before you read. Once you know what the code intends, you will see the intention instead of the picture.

## 1. See it cold

Before opening code, notes or the timeline, draw stills across the whole film, evenly spaced, in order. For each stretch write one line: what a first-time viewer would understand, feel and look at. Describe only what is visible. Mark anything you had to guess.

## 2. Look closer, in this order

1. **Whole:** does each stretch earn its place and lead to the next?
2. **Stretch:** draw consecutive frames wherever something changes, including both sides of every boundary between clips.
3. **Frame:** view at full size, then crop to where the viewer is looking, then to where they are not.

Compare each element with its own earlier and later states, and similar moments with each other. Where a still looks doubtful, read the values, and the reverse. Neither alone is proof.

Finish looking before you fix anything. List observations with frame numbers, not solutions.

## 3. Judge each observation

Now read the brief, notes and code for intent. Ask:

- **Is it deliberate?** Evidence: it is stated, repeated consistently, or other parts are built around it. A lone exception with nothing depending on it is more likely a mistake. Deliberate choices can still fail, but then help the choice work; don't replace it.
- **Would a viewer notice at normal speed, or lose something without knowing why?**
- **Is it a defect or my taste?** If you can't name what the viewer loses, it is taste. Leave it.

Sort into *fix*, *leave* and *unsure*. Report the unsure ones; don't change them.

## 4. Change little

Take the costliest problem first. Find its cause, then make the smallest change that removes it. Keep the film's own style, rhythm and vocabulary. One problem per change, so each can be undone.

## 5. Loop

- [ ] Draw the same frames as before the change and compare them side by side.
- [ ] Is the problem gone, and is the result better, not just different? If not, undo it.
- [ ] Check the frames before and after, and everything else that uses what you changed.
- [ ] Take the next *fix*. When none remain, repeat step 1 on the whole film.
- [ ] New problem worth fixing? Go round again. Otherwise stop.

Stop when a full pass finds only taste. "Ready, no changes" is a valid result.

## 6. Hand over

State whether it is ready, what you changed and why, what you deliberately left, and what you could not judge: motion at normal speed and sound need a person.
```
