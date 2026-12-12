# Follow an edit from intent to disk

Use this when a new interaction changes a document. Take a clip covering frames 10 through 29. A trim that keeps frame 24 as the last visible frame needs an exclusive end of 25.

1. [Timeline geometry](../../../apps/desktop/src/ui/panels/timeline/model/edits.ts) turns the gesture into a request. Check the edge and the frame before blaming the renderer.
2. [Timeline commands](../../../apps/desktop/src/ui/panels/timeline/commands.ts) send calls through [history](../../../apps/desktop/src/ui/history.ts). Compose existing calls when one gesture needs several changes. The user should be able to undo the gesture in one step.
3. [The operation registry](../../../packages/project/src/operations/registry.ts) leads to [trimClip](../../../packages/project/src/operations/trim-clip.ts). This is where a trim gets its meaning, including how much source content has already played. Another client can use the same [operation contract](../../generated/operations.md).
4. [The project writer](../../../apps/desktop/src/main/project-write.ts) applies the batch to the project text. A panel that writes JSON itself would have to reproduce validation, history and write protection.

## Try to break it

Trim the start later instead. Compare a frame that survives the trim before and after. If the animation restarts, check the content offset. If the result differs between keyboard and pointer, compare the calls they produced. If the saved project differs after reopening, inspect persistence. Compare the [operation tests](../../../packages/project/test/clip-operations.test.ts) with the [Timeline tests](../../../apps/desktop/test/unit/timeline-edits.test.ts).

```sh
node_modules/.bin/vitest run --project unit clip-operations.test.ts timeline-edits.test.ts
```

For a new operation, follow the [existing extension rules](../../../CLAUDE.md) and [agent guidance](../../guide/ax.md). Exercise its inverse and a refused change. Add the interaction test where the user starts the edit.
