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
    exclude: { path: "(^|/)dist/|^apps/desktop/test/fixtures/" },
  },
};
