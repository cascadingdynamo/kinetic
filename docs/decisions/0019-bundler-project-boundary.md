# 0019: The component bundler reaches the disk only through the project boundary

Status: accepted (2026-12-20). Issue #514.

## Context
Kinetic bundles a project's own component code with esbuild. esbuild looks for settings and packages in every folder above the one it builds (`package.json`, `tsconfig.json`, `jsconfig.json`, Yarn Plug'n'Play files, `node_modules`), follows links, and no option turns that off. Opening a project from someone else should look at nothing outside its folder: on Windows a look at a network path alone can send the user's login to that computer. Kinetic's plugin checked every import before esbuild looked (#505, #660), but that copied part of esbuild's resolution, could only refuse after esbuild's own look at settings, and cost a resolve round trip per import, which also threw away what packages say about their side effects.

We compared: taking over package resolution in Kinetic; a patched native esbuild with the rule in its file system layer; confining the native binary with each OS's sandbox; and esbuild-wasm, whose Go runtime does all file access through one JavaScript object.

## Decision
- esbuild keeps its own resolution. The project folder is enforced as a file system boundary underneath it: esbuild-wasm runs with `globalThis.fs` set to `projectFs` (`apps/desktop/src/main/project-boundary.ts`), the one place the rule lives. esbuild may open, list or stat nothing outside the project; a link inside is followed only when its target, read from the link itself, is inside too; it changes nothing. Folders above the project read as empty, outside paths as missing, and Windows spellings that could mean something else (network, device and drive-relative paths, stream names, trailing dots) count as outside. esbuild-wasm's probe for Windows is answered without a disk call.
- One seam, `apps/desktop/src/main/bundler/`: `Bundler.build(request)` returns the code and esbuild's messages; Kinetic's plugin (`components-plugin.ts`) is plain esbuild plugin code. The only implementation, `esbuild-wasm-guarded.ts`, runs esbuild-wasm's browser build in a worker thread per project folder, kept between builds and ended when idle. (esbuild-wasm's Node API starts `node` from PATH, which a packaged app lacks.) Main reads the worker's code and `esbuild.wasm` itself, so nothing is unpacked from the app's archive.
- The plugin no longer resolves imports itself or checks them first; it provides the `kinetic` module, blocks Node built-ins, and reads the project's own code (to leave out source map comments, and for the opening snapshot).

## Consequences
- One code path on every OS, no native helper, fork or privilege; the packaged app carries esbuild.wasm instead of a native esbuild binary.
- Settings and packages only in folders above the project stop working (a monorepo member using the root's `node_modules` or `tsconfig.json`): esbuild says "Could not resolve", and Kinetic adds that the package must be installed in the project's `node_modules`. Packages' `sideEffects` counts again, so bundles get smaller.
- esbuild-wasm is slower than the native binary on large dependency sets (about a second per build where native takes tens of milliseconds); ordinary projects stay well under 100 ms per build, and both are faster than the per-import checks were.
- Residual: a link swapped between the check and the open needs live write access to the project folder.
- Possible M6 performance investigation: a patched native esbuild with the same rule in its file system layer, driven by the same tests, as a second `Bundler` behind the seam. Worth it only if large dependency sets become common and a build over a second becomes a complaint; it would need per-platform binaries, signing and a rebase at each esbuild upgrade.
