import { assetUses, textsIn } from "../asset-uses.js";
import { isObj, type Place, tracksOf } from "./clips.js";
import type { OperationContext } from "./context.js";
import type { ProjectDoc } from "./types.js";
import { defAtPlace } from "./values.js";

/**
 * The ids of the clips that use each asset, by the asset's id: an audio clip's sound, or a prop (or
 * modifier prop) that holds it where its definition has an asset (the value itself, a key, a list
 * item or an object member, as validation finds them: `assetUses`). A prop whose definition Kinetic
 * can't see (a project component without a table) counts for every text inside it: any may be an
 * asset. So the map can also hold texts that are no asset's id. `removeAsset` refuses by it and the
 * agents' `find` shows it, so what one calls unused the other removes.
 */
export function clipsByAsset(doc: ProjectDoc, ctx: OperationContext): Map<string, string[]> {
  const users = new Map<string, Set<string>>();
  for (const t of tracksOf(doc))
    for (const c of t.clips) {
      if (!isObj(c)) continue;
      const use = (asset: string) => {
        const clips = users.get(asset);
        if (clips) clips.add(String(c.id));
        else users.set(asset, new Set([String(c.id)]));
      };
      if (t.kind === "audio") {
        if (typeof c.asset === "string") use(c.asset);
        continue;
      }
      const look = (props: unknown, place: (name: string) => Place) => {
        if (!isObj(props)) return;
        for (const [name, v] of Object.entries(props)) {
          const def = defAtPlace(c, place(name), ctx);
          if (def === undefined) textsIn(v).forEach(use);
          else for (const { id } of assetUses(def, v, [])) use(id);
        }
      };
      look(c.props, (name) => ({ in: "props", name }));
      const mods = Array.isArray(c.modifiers) ? c.modifiers : [];
      mods.forEach((m, index) => {
        if (isObj(m)) look(m.props, (name) => ({ in: "modifier", index, name }));
      });
    }
  return new Map([...users].map(([asset, clips]) => [asset, [...clips]]));
}
