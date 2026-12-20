# Why can agent-made work look generic, and what could help?

Research record, 2026-12-20. It collects published research, what earlier Kinetic experiments showed, open hypotheses and ideas for later experiments. It approves nothing and changes no scope, milestone or order. The [roadmap](../../ROADMAP.md) decides those.

**Nobody has to read all of this.** It isn't part of what agents load, and shouldn't become so.

| Read this part | When you work on |
|---|---|
| [Motion verification](#motion-verification-motiongraphicsbench-and-mover) | [#498](https://github.com/cascadingdynamo/kinetic/issues/498), [#508](https://github.com/cascadingdynamo/kinetic/issues/508), [#416](https://github.com/cascadingdynamo/kinetic/issues/416), [#560](https://github.com/cascadingdynamo/kinetic/issues/560): measuring or inspecting motion |
| [Convergence and references](#convergence-and-references) | [#518](https://github.com/cascadingdynamo/kinetic/issues/518), [#519](https://github.com/cascadingdynamo/kinetic/issues/519), [#4](https://github.com/cascadingdynamo/kinetic/issues/4), [#95](https://github.com/cascadingdynamo/kinetic/issues/95): references, variations, series identity |
| [Artwork written as code](#artwork-written-as-code) | Asset import, [#2](https://github.com/cascadingdynamo/kinetic/issues/2), [#352](https://github.com/cascadingdynamo/kinetic/issues/352), [#444](https://github.com/cascadingdynamo/kinetic/issues/444): where artwork comes from |
| [Possible experiments](#possible-experiments) | Planning a creative trial |
| [Constraints](#constraints) | Any proposal that cites this record |
| [Issue map](#issue-map) | Finding where a question belongs |
| [Sources](#sources) | Citing one of the papers |

## The question

A recurring observation is that artwork and animation made by agents in Kinetic have a recognizable AI look. That may be several problems at once. The aim isn't to forbid a look with rules. It is to learn whether Kinetic can make a distinctive direction easier to establish, carry out, inspect, revise and reuse.

Four kinds of statement are kept apart below:

| Label | Meaning |
|---|---|
| **Published** | A source says it. None of them studied Kinetic |
| **Seen in Kinetic** | An earlier trial or report here, with its own limits |
| **Hypothesis** | Nobody has tested it here |
| **Possible experiment** | Not approved, not scheduled |

A model opened the sources and drafted this text. Long pages came partly as original text and partly as an automatic summary. **†** marks what was seen only in such a summary: check it in the paper before relying on it.

## Published research

### Motion verification: MotionGraphicsBench and MoVer

These two are the closest to Kinetic. Both check whether a *described* motion happened. Neither measures artistic quality.

| | MotionGraphicsBench (2026, preprint) | MoVer (SIGGRAPH 2025) |
|---|---|---|
| Task | Animate a supplied static SVG from a detailed written request (194 words on average) | Make an SVG animation of simple shapes from a written request |
| Output | A GSAP (JavaScript) program | The same |
| Data | 100 tasks from professional Lottie animations | 5,600 prompts, built from templates and a language model |
| The check | A Python program for each task | A program in a small logic language: object, kind of motion, direction, size, duration, order in time, relative position |
| Who writes it | Two LLM agents: one writes, one makes test cases. People don't edit the programs | An LLM, from the same request. It matched the reference program for 95.1% of prompts |
| What it was built on | 1,585 generated animations that people had approved or rejected | Documentation of the language in the prompt |
| What it reads | The SVG elements of every frame: geometry, appearance, motion. Transforms, boxes, contours and computed styles† | Each object's transform on every frame |

**MotionGraphicsBench found** (arXiv v3):
- **Agreement with people.** On 180 held-out animations, half approved and half rejected, the programs agreed with people on 93.3%. Four visual-model judges reached 80.6% to 88.9%. So the lead over the best judge is 4.4 points. Two people checking the same animation agreed on 88.88% at first.
- **Human examples matter.** Without the human-labelled examples agreement fell to 82.4%, and without synthesized tests as well to 78.2%. The programs then rejected too much: they accepted 73.3% and 63.7% of what people had approved.
- **Models still fail often.** The best configuration met every requirement in 68% of single attempts. The mean over 47 configurations was 30.2%. The commonest failures were a wrong pose (41.5% failure rate), a wrong path (38.8%) and events out of step (32.4%). These overlap.
- **Attempts vary a lot.** In the 15 configurations tried 32 times, the mean share of tasks solved rose from 36.7% on one attempt to 73.7% with any of 32.
- **Repair by the animating model wasn't tested.**

**MoVer found:** GPT-4o passed on 58.8% of prompts at the first try and on 93.6% with up to 50 rounds of correction. Prompts repaired this way needed 5.8 rounds on average. With less detailed feedback, fewer were repaired. When the LLM wrote a wrong check, 75% of those prompts were reported as correct anyway. The correction loop can satisfy a wrong check.

**Limits:**
- MotionGraphicsBench leaves out complex deformation, large scenes, short requests refined over several turns, and everything but GSAP. Its raters judged whether the request was met, not taste†. It is a preprint, and its project page quotes other figures (54 configurations, up to 78%) than arXiv v3. The cost of making a check wasn't found.
- MoVer can't express easing, changes of appearance, deformation or the shape of a path, as the later paper says. Its scenes are synthetic. No study of agreement with people was found in it.

**Licences:** MotionGraphicsBench's data is CC BY-NC-SA 4.0 (non-commercial) and its code MIT. Most input pictures aren't included: they must be extracted from their source site, with an account there. MoVer's repository is Apache-2.0, and no separate licence for its dataset was found.

#### What such checks need, and what Kinetic has

Both systems read a tree of SVG elements on every frame. A Kinetic component draws on a canvas, so there is no such tree inside a clip. Kinetic knows clips, their evaluated values and what components choose to report. **Their programs can't be used here as they are. The idea of a small check for one stated relation can.**

| A check needs | Kinetic today | Missing |
|---|---|---|
| Values per frame | `find` with `values_at_frames` (at most 100 frames), `kinetic inspect --clip` (at most 10,000, as JSON). Both use the code that draws ([#499](https://github.com/cascadingdynamo/kinetic/issues/499), built) | Motion written in component code ([#416](https://github.com/cascadingdynamo/kinetic/issues/416)) |
| Parts inside a drawing | Nothing general. A clip's box is what its component declares | Named points ([#508](https://github.com/cascadingdynamo/kinetic/issues/508)) |
| Events | Clip edges and keys | Moments a component reports ([#508](https://github.com/cascadingdynamo/kinetic/issues/508)), markers ([#473](https://github.com/cascadingdynamo/kinetic/issues/473)) |
| What is really visible | `look`, with crops and `follow_clip` | Measured pixels ([#520](https://github.com/cascadingdynamo/kinetic/issues/520)) |
| A change to one thing only | Edit operations, `look` with `before`, Undo | A check for a relation that was meant ([#560](https://github.com/cascadingdynamo/kinetic/issues/560)) |
| Someone to say what was meant | The request | Confirmed examples ([#560](https://github.com/cascadingdynamo/kinetic/issues/560)) |

| Possible measurement | With today's tools | Otherwise needs |
|---|---|---|
| A foot stays planted during contact | If foot and ground are clips or follow from their values | A named point for each, in one space |
| An attached object follows its point | The same | A named point ([#508](https://github.com/cascadingdynamo/kinetic/issues/508)), or following ([#477](https://github.com/cascadingdynamo/kinetic/issues/477)) |
| An impact and its effect coincide | If both are keys or clip starts | Moments or markers |
| An object is supported until its release | If both bodies are clips. The relation holds only for a range of frames | Points and moments |
| A motion reaches its place at a given moment | Yes, for values of a clip | Points, inside a drawing |
| A relation survives a retiming | By running the same small script again | Knowing which relation was meant ([#560](https://github.com/cascadingdynamo/kinetic/issues/560)) |

A passing check shows that the stated behavior occurs. It doesn't show that the motion is convincing, or that the request named the right thing.

### Convergence and references

- **Better alone, more alike together.** In a study of 293 writers and 600 raters, people who could use GPT-4's ideas wrote short stories rated as more creative. Those stories were also more similar to each other. Novelty rose 8.1% with five ideas and 5.4% with one. The stories had eight sentences; writers couldn't talk to the model (Doshi and Hauser, 2024).
- **Loops without a person drift to the same pictures.** An image model and a captioning model passed their output back and forth for 100 rounds, 700 times. All runs ended in about 12 groups of familiar motifs, such as lighthouses in storms and palatial rooms. Raising the randomness didn't prevent it (Hintze and others, Patterns). Nobody steered these loops and they had no goal, unlike an agent with a brief.
- **Named tendencies, not measured ones.** "AI and Aesthetic Bias" describes a pull towards beauty, spectacle, saturation, symmetry and kitsch in image models. It is a philosophical essay. Its author says no empirical studies of such biases were known to them, and that the examples come from at most two trials each (Declos, 2026).
- **Examples pull in both directions.** The 2015 meta-analysis couldn't be opened. Search extracts of *later works that cite it* say that it covers 43 studies and that examples led to fewer categories of ideas, but more novel ones. Not verified.
- **Pictures from a web search fixated people too.** 60 people sketched a chatbot avatar after seeing one example: without help, with Google Images, or with an image generator. Compared with no help, both kinds of picture raised copying of the example, the generator slightly more. Neither improved number, variety or originality. Number and variety fell more clearly with *image search*. The authors call the effects on originality negligible (Wadinambiarachchi and others, 2024).

So this research doesn't show that real-world references beat generated ones. That stays a hypothesis.

### Artwork written as code

- **Low-level drawing code is harder.** Language models answered questions about SVG less well than about TikZ and Graphviz, which describe things at a higher level (VGBench). Canvas2D code is low-level too, but wasn't tested.
- **Special models for SVG exist.** StarVector and OmniSVG are models built to turn text or pictures into SVG. Reported limits: very long output for complex drawings and, for OmniSVG, natural images†.
- **Copying a design into code loses parts of it.** On 80 harder web pages, strong models left out 30 to 40% of the visible blocks. On 484 ordinary pages GPT-4o reproduced 93% of them. Letting a model revise its own page helped some models a little and others not at all (Design2Code). These are static web pages.

None of the four covers animation.

### Production practice and evaluation

- **Studios separate the steps.** Walt Disney Animation Studios lists visual development, modeling, rigging and animation as steps of their own, in three groups: development, asset creation, shot production. That is one studio's way of making 3D films. It isn't evidence that an agent works better that way.
- **Reusable motion exists as a control.** Adobe Character Animator has a Walk behavior with styles and settings such as stride length. Adobe's page refused automated reading, so this rests on search extracts.
- **Procedural art isn't generic by nature.** A display at the V&A shows over 50 works by Vera Molnar and artists of today, including plotter drawings from 1969 on.
- **Knowing the author changes the verdict.** The same 30 AI pictures were rated higher when labelled as made by a person. The effect was small for liking (d = 0.17) and larger for worth (d = 0.61) (Bellaiche and others, 2023). This supports hiding authorship from raters.

## Seen in Kinetic

| What was seen | Where | Can't show |
|---|---|---|
| Agents told to keep a contact did so within 0.3 px, without extra help | [Technique guidance](2026-12-17-technique-guidance.md), experiment 1 | Whether they notice a bad contact nobody named |
| On one film nobody fully corrected any of four real movement faults. For two of them agents mostly had pictures that showed the fault | [Technique guidance](2026-12-17-technique-guidance.md), experiment 2 | Why. Two runs per condition |
| Written guidance changed how agents worked, without a clear gain in faults corrected | The same | That guidance never helps |
| A strip of frame changes helped in a calm stretch, and was noise when much moved | [#498](https://github.com/cascadingdynamo/kinetic/issues/498) | Other measurements or scenes |
| Comparing nearby frames found fast changes, with many extra hints | [Fast flicker](2026-12-18-flicker.md), [#491](https://github.com/cascadingdynamo/kinetic/issues/491) | Whether it finds real drawing errors |
| Agents wrote their own scripts to measure a foot against the ground, or a hinge on the screen | [#508](https://github.com/cascadingdynamo/kinetic/issues/508) | How often this is needed |
| Two versions with identical frames responded differently to one changed timing | [#560](https://github.com/cascadingdynamo/kinetic/issues/560) | How common this is |
| Finished artwork was built before shots and timing were tried, at high cost | [#566](https://github.com/cascadingdynamo/kinetic/issues/566) | That a rough cut would have saved it |

No Kinetic experiment has yet compared artistic directions, tested supplied artwork against artwork written as code, or asked viewers whether work looks generic.

## Hypotheses

1. **Convergence.** Without a distinct direction, agents choose familiar compositions, palettes and effects.
2. **Representation.** Agents prefer what is cheap to write as code: geometric figures, repeated buildings, gradients, particles. This could explain rich lighting beside simple characters. Two ways out, not exclusive: use artwork made independently, or choose a style that suits procedural drawing.
3. **Motion judgment.** Agents miss unnatural movement, also when their pictures show it.
4. **Workflow.** When one uninterrupted task covers direction, artwork, animation and review, direction becomes expensive to change.
5. **References and constraints.** Distinctive references, an explicitly limited visual language, alternatives compared early, approved style frames or a reused identity make results less alike. References may also narrow them.
6. **Reuse.** Rigs, performances, environments and identities made by different authors reduce what each agent must reinvent. A large set of generic built-in templates could do the opposite and make everything look alike.

Four questions need separate answers. One says nothing about the others:
- Can the agent create distinctive artwork?
- Can it animate existing artwork convincingly?
- Can it see weaknesses in its animation?
- Can it correct them without damaging the rest?

Better motion inspection is not a solution to taste.

## Possible experiments

**Not approved, not scheduled, and not exit criteria of any milestone.** The timing says when an experiment would make sense, not that it will happen.

### A. Artistic direction and representation

**When:** after M4 is complete, before or early in Agents, round 2, when convenient. Before that, limits of asset import would distort the comparison.

One short brief, for example a stylized chase over rooftops at night with a figure in silhouette, an office building, a helicopter's searchlight and a skyline. The subject doesn't matter.

| Condition | The agent gets |
|---|---|
| A | The brief and the ordinary workflow |
| B | The same brief with a distinctive written direction |
| C | The direction of B with chosen visual references |
| D | A representative style frame, approved before animation begins |
| E | Character and environment artwork made by others, to animate and composite |
| F | A direction designed for procedural graphics |

- Same model, effort and budget where practical. Fresh agents. Keep prompts, references, versions, outputs and costs. Count the cost of supplied artwork separately.
- Start small. One production per condition supports no strong conclusion: in MotionGraphicsBench single attempts varied widely.
- Judge stills and animation separately. Show outputs without authorship and in random order, to people who don't know them where possible.
- Ask separately about distinctive identity, generic look, art direction, convincing motion, preference and perceived AI authorship. These aren't interchangeable.
- Also look at how alike the outputs of one condition are. The research above finds gains in quality and losses in variety together.

**It should show** whether direction, representation or workflow makes a material difference.

### B. Motion with supplied artwork

**When:** during the existing investigation in [#498](https://github.com/cascadingdynamo/kinetic/issues/498), before choosing an inspection method. It stays inside that issue unless a distinct need appears.

- Use supplied artwork or a simple existing rig, so that drawing skill isn't what varies.
- Compare today's inspection with small alternatives where justified: consecutive frames, evaluated values, named points, distances and paths, velocity and acceleration, checks of a relation, and pictures combined with numbers.
- Use realistic motion problems, not only planted jumps.
- Can the agent name what is wrong, explain the movement, correct it, leave the rest alone, and recognize when it is right?
- Measure the effort of writing and inspecting as well as success. Check some of the checks: a wrong one can pass a wrong animation.
- Existing tools, a script or better guidance may prove enough.

### C. Identity across a recurring series

**When:** after the M5 extensions and reusable assets it needs exist.

Fresh agents make later episodes from the accumulated artwork, rigs, motion, references and relations. Others get only the original written direction. Look at:
- consistency without too much repetition, and variation within the identity
- whether characters and environments stay distinctive
- effort for later episodes, and how easily shared assets are revised
- whether earlier episodes stay as they were
- whether agents find and reuse the work without a large history in their context

It informs [#4](https://github.com/cascadingdynamo/kinetic/issues/4), [#444](https://github.com/cascadingdynamo/kinetic/issues/444), [#2](https://github.com/cascadingdynamo/kinetic/issues/2) and [#352](https://github.com/cascadingdynamo/kinetic/issues/352). A complete series system isn't a prerequisite.

### D. A person directing the work

**When:** at M7 planning, and only if A shows a real benefit from visual direction or approved style frames.

- Can a person without technical knowledge direct the result, and compare alternatives without knowing how they are made?
- Can they approve a direction before the expensive work?
- Can a later agent recover those decisions without a large context?
- Can the person revise or drop them easily?

Observe where people and agents really struggle before building any interface for it. The workflow itself (alternatives, a few stills, feedback, assets, then animation) can be tried with today's tools. It stays optional: one prompt for a whole production must keep working.

## Constraints

Work that refers to this record does **not**:
- change the rendering architecture because of a suspected aesthetic limit
- make an AI service or image generation a requirement
- score aesthetics or motion quality, or judge whether work looks human enough
- turn artistic feedback into permanent rules automatically
- make every agent load a growing library of research or techniques
- build a general framework for motion verification before a need is shown
- add mandatory production stages, inspection sequences or approvals
- widen a milestone because a direction looks promising

Prefer what exists, small experiments, reusable mechanisms, discovery on demand, deterministic measurements and explicit creative relations.

## Issue map

Nothing here changes an issue's status, order or scope.

| Question | Home | Place in the roadmap |
|---|---|---|
| Direction: kept references, variations | [#518](https://github.com/cascadingdynamo/kinetic/issues/518), [#519](https://github.com/cascadingdynamo/kinetic/issues/519) | Exploratory candidates, unscheduled |
| Series identity | [#4](https://github.com/cascadingdynamo/kinetic/issues/4) | Ideas inbox |
| Supplied artwork, asset import | [#436](https://github.com/cascadingdynamo/kinetic/issues/436), [#437](https://github.com/cascadingdynamo/kinetic/issues/437), [#444](https://github.com/cascadingdynamo/kinetic/issues/444) | M4 |
| Rigs, reusable motion | [#2](https://github.com/cascadingdynamo/kinetic/issues/2), [#352](https://github.com/cascadingdynamo/kinetic/issues/352) | M5, unscheduled |
| Extensions that carry creative tools | [#18](https://github.com/cascadingdynamo/kinetic/issues/18) | M5 |
| Seeing motion; experiment B | [#498](https://github.com/cascadingdynamo/kinetic/issues/498) | Agents, round 2 (investigation) |
| Values at frames | [#499](https://github.com/cascadingdynamo/kinetic/issues/499) | Built |
| Named points and moments | [#508](https://github.com/cascadingdynamo/kinetic/issues/508) | Exploratory candidate, unscheduled |
| Motion inside component code, flicker | [#416](https://github.com/cascadingdynamo/kinetic/issues/416), [#491](https://github.com/cascadingdynamo/kinetic/issues/491) | Pre-M4 |
| Intended response to later edits | [#560](https://github.com/cascadingdynamo/kinetic/issues/560) | Exploration, unscheduled |
| Rough cuts before finished artwork | [#566](https://github.com/cascadingdynamo/kinetic/issues/566) | Exploration, unscheduled |
| Preparing work for review | [#401](https://github.com/cascadingdynamo/kinetic/issues/401) | Pre-M4 |
| A person revising agent work | [#351](https://github.com/cascadingdynamo/kinetic/issues/351) | No milestone |
| Choices inside the app; experiment D | [#23](https://github.com/cascadingdynamo/kinetic/issues/23) | M7 |
| Consistent generated images | [#95](https://github.com/cascadingdynamo/kinetic/issues/95) | M7 candidate |
| Written technique guidance | [#415](https://github.com/cascadingdynamo/kinetic/issues/415) | Trial complete |

Experiment A crosses several of these. It has no issue of its own: this record keeps it until M4 is complete.

An open point for E and B: Kinetic reads image assets as bitmaps, and the [M4 scope](../superpowers/specs/2026-12-16-m4-scope.md) doesn't mention SVG. Supplied artwork would need separate pictures per part, or drawing code. SVG files weren't tried.

## Sources

Opened on 2026-12-20. "Part" means that some sections were seen only as a summary or not at all. The last column compares the source with the brief for this record.

| Source | Read | The brief's description |
|---|---|---|
| Ma, Jindal, Wang, Bhakthavatsalam: [MotionGraphicsBench: Evaluating Motion Graphics Generation with Programmatic Verification](https://arxiv.org/abs/2611.10592). arXiv 2611.10592v3, 2026. [Project](https://motion-graphics-bench.github.io/) | Main text; appendices in part | Right. Add: a preprint, 4.4 points over the best judge, and checks built on human-labelled examples |
| Ma, Agrawala: [MoVer: Motion Verification for Motion Graphics Animations](https://arxiv.org/abs/2502.13372). ACM Transactions on Graphics 44(4), SIGGRAPH 2025. [Project](https://mover-dsl.github.io/) | Main text; appendices in part | Right. Simple synthetic scenes |
| Zou, Cai, Zhang, Lee: [VGBench: Evaluating Large Language Models on Vector Graphics Understanding and Generation](https://arxiv.org/abs/2407.10972). arXiv, 2024 | Part | Right. No animation |
| Rodriguez and others: [StarVector: Generating Scalable Vector Graphics Code from Images and Text](https://arxiv.org/abs/2312.11556). arXiv, 2023, revised 2025 | Part | Right |
| Yang and others: [OmniSVG: A Unified Scalable Vector Graphics Generation Model](https://arxiv.org/abs/2504.06263). arXiv, 2025 | Part | Slightly off: it presents a model, not a study of the challenges |
| Si and others: [Design2Code: Benchmarking Multimodal Code Generation for Automated Front-End Engineering](https://aclanthology.org/2025.naacl-long.199/). NAACL 2025 | Full, in the arXiv version | Right |
| Doshi, Hauser: [Generative AI enhances individual creativity but reduces the collective diversity of novel content](https://pubmed.ncbi.nlm.nih.gov/38996021/). Science Advances 10(28), 2024 | Part, through Europe PMC | Right |
| Hintze, Proschinger Åström, Schossau: [Autonomous language-image generation loops converge to generic visual motifs](https://doi.org/10.1016/j.patter.2025.101451). Patterns 7(1), January 2026, online December 2025 | Part, through Europe PMC | Right, for loops without a person or goal |
| Declos: [AI and Aesthetic Bias](https://doi.org/10.1093/jaac/kpag027). The Journal of Aesthetics and Art Criticism 84(2), 2026 | Part | Overstated if read as evidence: an essay, not a study |
| Sio, Kotovsky, Cagan: [Fixation or inspiration? A meta-analytic review of the role of examples on design processes](https://doi.org/10.1016/j.destud.2015.04.004). Design Studies, 2015 | **Not reached.** Title, authors and year from an index; journal from a search extract | Not verified. The title says "on", not "in" |
| Wadinambiarachchi, Kelly, Pareek, Zhou, Velloso: [The Effects of Generative AI on Design Fixation and Divergent Thinking](https://arxiv.org/abs/2403.11164). CHI 2024 | Results in full; discussion in part | Partly overstated: ordinary image search raised fixation too |
| Bellaiche and others: [Humans versus AI: whether and why we prefer human-created compared to AI-created artwork](https://doi.org/10.1186/s41235-023-00499-6). Cognitive Research: Principles and Implications 8:42, 2023 | Part, through PubMed Central | Right. Paintings only |
| Walt Disney Animation Studios: [Filmmaking Process](https://disneyanimation.com/process/) | Full page | Right |
| Adobe: [Walk behavior](https://helpx.adobe.com/adobe-character-animator/using/walk.html) | **Not reached** (the site refused). Search extracts only | Plausible, not verified |
| V&A: [Degrees of Disruption: Vera Molnar and Generative Art](https://www.vam.ac.uk/exhibitions/degrees-of-disruption-vera-molnar-and-generative-art). Display, closes 30 May 2027 | Full page | Right, as an example. It doesn't discuss generic looks |
