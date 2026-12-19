/** The parts of Chromium's Accessibility.getFullAXTree used by the look guard. */
export interface AXNode {
  nodeId: string;
  parentId?: string;
  ignored?: boolean;
  role?: { value: string };
  name?: { value: string };
  description?: { value: string };
  properties?: { name: string; value: { value?: unknown } }[];
}

const groups = new Set([
  "group",
  "radiogroup",
  "toolbar",
  "tablist",
  "menu",
  "menubar",
  "listbox",
  "tree",
  "grid",
  "dialog",
  "alertdialog",
]);

const words = (s = "") => s.trim().replace(/\s+/g, " ");

/** Read computed names, independent of how the kit made them. The same action can occur in
    several groups, so compare within the nearest semantic group, across layout wrappers. */
export function auditNames(nodes: readonly AXNode[]) {
  const byId = new Map(nodes.map((n) => [n.nodeId, n]));
  const seen = new Map<AXNode, Set<string>>();
  const problems: string[] = [];
  const names: string[] = [];
  for (const n of nodes) {
    const role = n.role?.value;
    if (n.ignored || role === "RootWebArea") continue;
    if (!n.properties?.some((p) => p.name === "focusable" && p.value.value === true)) continue;
    const name = words(n.name?.value);
    const desc = words(n.description?.value);
    names.push(name);
    if (!name) {
      problems.push(`unnamed ${role} (node ${n.nodeId})`);
      continue;
    }
    if (
      desc &&
      (desc === name ||
        desc.startsWith(`${name} `) ||
        desc.startsWith(`${name}:`) ||
        name.startsWith(`${desc}:`))
    )
      problems.push(`${role} “${name}” repeats its name in “${desc}”`);
    for (let id = n.parentId; id; ) {
      const parent = byId.get(id);
      if (!parent) break;
      id = parent.parentId;
      if (parent.ignored || !groups.has(parent.role?.value ?? "")) continue;
      const siblings = seen.get(parent) ?? new Set<string>();
      if (siblings.has(name))
        problems.push(
          `duplicate “${name}” in ${parent.role?.value} “${words(parent.name?.value)}”`,
        );
      siblings.add(name);
      seen.set(parent, siblings);
      break;
    }
  }
  return { names, problems };
}
