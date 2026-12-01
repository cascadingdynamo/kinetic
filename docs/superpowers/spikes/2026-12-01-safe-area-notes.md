# Safe-area redesign notes (owner agreed 2026-12-01)

Current SafeArea.tsx uses Meta *ads* guidance for Reels (14/35/6/6) — too conservative and wrong shape.
Owner screenshot (a real organic Reel, not committed: third-party content; local copy ~/Desktop/Claude/screenshots/image0.jpg, tall phone) measured as screen fractions:
- top: status bar only, ~5% (no Reels header)
- right: button column ~12% wide, covering roughly y 47%–87% only (upper right is clear)
- bottom: username/Follow/caption/progress/tab bar, ~20%
- left: tiny margin (~4%)
- tall phones fill-crop 9:16 video: up to ~9% per side trimmed -> mark side "may be cropped"
Plan: draw each platform's covered regions as faint shapes (top strip, right column lower half, bottom band) + crop marks, organic values by default, optional "ads" variant. Ask owner for TikTok + Shorts screenshots. Bundle with the drag-overlay redesign mockups; show the owner before building.

Owner (later): all safe zones should look alike — one visual style for every platform, Instagram must not look like an exception. Only the region numbers differ per platform.
Drag critique (fresh, opus): `2026-12-01-drag-critique/` (README + 23 PNGs). Recommends Option A: targets on the current layout, nothing moves; tab drop = chip in the real tab strip; seams/window edges are row/column targets; slide along a seam to widen span column by column; drop compass/rings/labels; lighter dim; hide toasts during drag. Option B = keep compass, fix layering + tab look.
