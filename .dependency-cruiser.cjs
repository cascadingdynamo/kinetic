/** Architecture rules: desktop -> project -> engine, downward only. See CLAUDE.md. */
module.exports = {
  forbidden: [
    {
      name: "engine-is-pure",
      comment: "engine may import only itself and zod.",
      severity: "error",
      from: { path: "^packages/engine/src" },
      to: { pathNot: ["^packages/engine/src", "node_modules/zod/"] },
    },
    {
      name: "project-depends-only-on-engine",
      comment: "project may import only itself, @kinetic/engine and zod.",
      severity: "error",
      from: { path: "^packages/project/src" },
      to: {
        pathNot: ["^packages/project/src", "^packages/engine/src", "node_modules/zod/"],
      },
    },
    {
      name: "no-upward-deps",
      comment: "packages must never import from apps/.",
      severity: "error",
      from: { path: "^packages/" },
      to: { path: "^apps/" },
    },
    {
      name: "no-node-or-electron-in-pure-packages",
      comment: "engine and project must run anywhere: no Node core modules, no electron.",
      severity: "error",
      from: { path: "^packages/(engine|project)/src" },
      to: { dependencyTypes: ["core"] },
    },
    {
      name: "no-electron-in-pure-packages",
      comment: "engine and project must not import electron.",
      severity: "error",
      from: { path: "^packages/(engine|project)/src" },
      to: { path: "(^|/)node_modules/electron(/|$)" },
    },
    {
      name: "no-deep-imports",
      comment: "Import other packages by name (@kinetic/x), never by relative path into src.",
      severity: "error",
      from: { path: "^(packages|apps)/([^/]+)/" },
      to: {
        path: "^packages/([^/]+)/src/",
        pathNot: "^packages/$2/",
        dependencyTypes: ["local"],
      },
    },
    {
      name: "ui-and-shared-are-sandboxed",
      comment: "src/ui and src/shared run in the sandboxed page: no Node built-ins, no electron.",
      severity: "error",
      from: { path: "^apps/desktop/src/(ui|shared)/" },
      to: { dependencyTypes: ["core"] },
    },
    {
      name: "no-electron-in-ui-and-shared",
      comment: "Only the preload may import electron; the rest of src/ui and src/shared may not.",
      severity: "error",
      from: {
        path: "^apps/desktop/src/(ui|shared)/",
        pathNot: "^apps/desktop/src/ui/preload\\.ts$",
      },
      to: { path: "(^|/)node_modules/electron(/|$)" },
    },
    {
      name: "preload-imports-only-electron-and-shared",
      comment: "The sandboxed preload may import only electron and src/shared.",
      severity: "error",
      from: { path: "^apps/desktop/src/ui/preload\\.ts$" },
      to: { pathNot: ["^apps/desktop/src/shared/", "(^|/)node_modules/electron(/|$)"] },
    },
    {
      name: "dockview-only-in-layout",
      comment:
        "Only src/ui/layout may import dockview-core, so the docking library stays swappable.",
      severity: "error",
      from: { pathNot: "^apps/desktop/src/ui/layout/" },
      to: { path: "(^|/)node_modules/dockview-core(/|$)" },
    },
    {
      name: "codemirror-only-in-the-code-view",
      comment:
        "Only src/ui/code/view/ may import CodeMirror and Lezer: one shared setup for the Code " +
        "viewer and the Code Editor, so the editor library stays in one place.",
      severity: "error",
      from: { path: "^apps/desktop/src/", pathNot: "^apps/desktop/src/ui/code/view/" },
      to: { path: "(^|/)node_modules/(@codemirror|@lezer)/" },
    },
    {
      name: "code-view-is-its-own-bundle",
      comment:
        "src/ui/code/view/ is built as its own module (dist/code-view.js) and loaded on first " +
        "use: it may import only CodeMirror, Lezer, its own folder and the lending mark, never " +
        "the page's state, strings or kit (they would be a second copy).",
      severity: "error",
      from: { path: "^apps/desktop/src/ui/code/view/" },
      to: {
        pathNot: [
          "^apps/desktop/src/ui/code/view/",
          "^apps/desktop/src/ui/commands/lends-shortcuts\\.ts$",
          "(^|/)node_modules/(@codemirror|@lezer|style-mod|w3c-keyname|crelt|@marijn)/",
        ],
      },
    },
    {
      name: "code-view-loads-lazily",
      comment:
        "Nothing outside src/ui/code/view/ imports it (types only): the page loads it through " +
        "ui/code/load.ts, so start-up never pays for CodeMirror.",
      severity: "error",
      from: { path: "^apps/desktop/src/", pathNot: "^apps/desktop/src/ui/code/view/" },
      to: { path: "^apps/desktop/src/ui/code/view/", dependencyTypesNot: ["type-only"] },
    },
    {
      name: "windows-only-through-their-front-door",
      comment:
        "UI code outside src/ui/windows/ imports the window registry only through its front door " +
        "(windows/index.ts), so one place says what the window layer offers (ADR 0016).",
      severity: "error",
      from: { path: "^apps/desktop/src/ui/", pathNot: "^apps/desktop/src/ui/windows/" },
      to: {
        path: "^apps/desktop/src/ui/windows/",
        pathNot: "^apps/desktop/src/ui/windows/index\\.ts$",
      },
    },
    {
      name: "extensions-use-only-the-public-api",
      comment:
        "An extension under src/ui/extensions/<name>/ may import only its own folder (code and " +
        "css), the extension API (extension-api/index.ts), the kit, the icons and React. Never " +
        "the store, layout, registries, bridge or another extension.",
      severity: "error",
      from: { path: "^apps/desktop/src/ui/extensions/([^/]+)/" },
      to: {
        pathNot: [
          "^apps/desktop/src/ui/extensions/$1/",
          "^apps/desktop/src/ui/extension-api/index\\.ts$",
          "^apps/desktop/src/ui/look/kit/",
          "^apps/desktop/src/ui/look/icons\\.tsx$",
          "(^|/)node_modules/react/",
          "(^|/)node_modules/@types/react/",
        ],
      },
    },
    {
      name: "extensions-use-only-the-public-api",
      comment:
        "The installed list (src/ui/extensions/index.ts) may import only the extension folders " +
        "and the extension API.",
      severity: "error",
      from: { path: "^apps/desktop/src/ui/extensions/index\\.ts$" },
      to: {
        pathNot: [
          "^apps/desktop/src/ui/extensions/[^/]+/",
          "^apps/desktop/src/ui/extension-api/index\\.ts$",
        ],
      },
    },
    {
      name: "extension-api-imports-nothing-from-the-app",
      comment:
        "The public API (everything in src/ui/extension-api/ but host.ts) is types and a constant: " +
        "it may import only React's types, so app refactors never reach what extensions see.",
      severity: "error",
      from: {
        path: "^apps/desktop/src/ui/extension-api/",
        pathNot: "^apps/desktop/src/ui/extension-api/host\\.ts$",
      },
      to: { pathNot: ["(^|/)node_modules/react/", "(^|/)node_modules/@types/react/"] },
    },
    {
      name: "agent-tools-change-nothing-themselves",
      comment:
        "An agent tool reaches what writes or exports a project only through `context.can`, which " +
        "the wrapper fills once the user's setting allows it (main/mcp/tool.ts). So the tools and " +
        "the files they share import only what is listed here: add what reads or works something " +
        "out, never a file that also writes. powers.ts holds those functions, export-file.ts " +
        "which file an export may write, projects.ts the paths, seen.ts checks edits by what " +
        "agents were shown, friction.ts writes its own log, server.ts starts it all. Types can do nothing.",
      severity: "error",
      from: {
        path: "^apps/desktop/src/main/mcp/",
        pathNot:
          "^apps/desktop/src/main/mcp/(server|powers|export-file|projects|seen|friction)\\.ts$",
      },
      to: {
        pathNot: [
          "^apps/desktop/src/main/mcp/(?!(server|powers|export-file|projects|seen|friction)\\.ts$)",
          "^apps/desktop/src/main/(frame-strip|project-folder|revision-of|techniques)\\.ts$",
          "^apps/desktop/src/shared/",
          "^packages/(engine|project)/src/index\\.ts$",
          "(^|/)node_modules/zod/",
          // hashes and signs (approval.ts)
          "^(node:)?crypto$",
        ],
        dependencyTypesNot: ["type-only"],
      },
    },
    {
      name: "no-unresolvable",
      comment:
        "Unresolvable imports include deep imports like @kinetic/engine/src/x (blocked by package exports).",
      severity: "error",
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: "no-circular",
      severity: "error",
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    // swc parser is a workaround: dependency-cruiser does not support TS 7.0. Revisit at TS 7.1.
    // tsPreCompilationDeps stays false on purpose: true makes depcruise demand a tsc it cannot use
    // with TS 7.0 (the missing-tsc-transpiler warning). The swc parser already reports type-only
    // imports; scripts/test/arch.test.ts proves it (engine `import type` from apps must fire).
    parser: "swc",
    tsPreCompilationDeps: false,
    tsConfig: { fileName: "tsconfig.base.json" },
    doNotFollow: { path: "node_modules" },
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default"],
      extensions: [".ts", ".tsx", ".js", ".mjs", ".cjs", ".json"],
    },
    // release/: the packaging output (gitignored), whose bundled templates import "kinetic"
    exclude: { path: "(^|/)dist/|^apps/desktop/test/fixtures/|^apps/desktop/release/" },
  },
};
