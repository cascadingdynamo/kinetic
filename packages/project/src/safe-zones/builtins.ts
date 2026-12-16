/**
 * Built-in safe-zone sets: the prototype's <safe-data> block (spikes/dock-option-a/index.html:443-625),
 * ported as-is. Only types, `export` and the ids below were added. Plain data; imports only types.
 */
import type { Device, Platform, VideoSize, ZoneSet } from "./schema.js";

/** The prototype's keys for its platforms. */
export type PlatformKey = "tiktok" | "tiktokIos" | "shorts" | "reels" | "reelsMsg";

// Safe-zone reference data. Plain JSON-able values; port this block as-is.
//
// Units: points (iOS) / dp (Android), i.e. layout units of the phone SCREEN, not video pixels.
// src: 'measured' (from a real screenshot), 'published' (platform or vendor guidance, see url)
//      or 'estimate' (reasoned guess; see note).
//
// A region is a rectangle anchored to screen edges. Each axis is either null (spans the whole
// screen on that axis) or { edge, near, far }: the region runs from `near` to `far` points away
// from that edge's SAFE line (screen edge + system inset: status bar on top, home bar at the
// bottom). near = 0 means "reaches the screen edge", so it also covers the system bar there.
//   status bar only:   v: { edge: 'top', near: 0, far: 0 }
//   button column:     h: { edge: 'right', near: 0, far: 53 }, v: { edge: 'bottom', near: 90, far: 473 }
// ghost: which faint UI sketch to draw inside it ('header' | 'buttons' | 'caption' | 'nav' | null).
//
// A platform = a name, how the video is fitted to the screen, which screens it targets, and a list
// of regions. A user-made zone set (e.g. for 16:9 video on a TV) has exactly this shape.
//   fit: 'height'  fill the screen height (taller phones crop the sides, wider screens get side bars)
//        'width'   fill the screen width
//        'cover'   fill the whole screen, crop whatever overflows
//        'contain' show the whole video, bars where it doesn't reach
//   videoArea: the part of the screen the video is fitted into (optional; default the full screen).
//     { top, right, bottom, left }: a number is points from that side's SAFE line (0 = exactly at the
//     status bar / home bar edge); an omitted side means the screen edge itself. Shorts: { bottom: 51 }
//     means the video runs from the top of the screen down to the top of the 51 pt nav bar.
//     Regions entirely outside the video area (like that nav bar) don't cover the video at all.
export const VIDEO: VideoSize = { w: 1080, h: 1920 };

export const DEVICES: readonly Device[] = [
  {
    id: "iphone-se",
    name: "iPhone SE",
    w: 375,
    h: 667,
    insets: { top: 20, right: 0, bottom: 0, left: 0 },
    src: "published",
    note: "16:9 screen, home button, no home bar. Size from Apple HIG layout table; insets are the standard iOS values.",
    url: "https://developer.apple.com/design/human-interface-guidelines/layout",
  },
  {
    id: "iphone-15",
    name: "iPhone 15",
    w: 393,
    h: 852,
    insets: { top: 59, right: 0, bottom: 34, left: 0 },
    src: "published",
    note: "19.5:9. Size from Apple HIG layout table; insets are the standard iOS values.",
    url: "https://developer.apple.com/design/human-interface-guidelines/layout",
  },
  {
    id: "iphone-17",
    name: "iPhone 17",
    w: 402,
    h: 874,
    insets: { top: 62, right: 0, bottom: 34, left: 0 },
    src: "published",
    note: "19.5:9, 1206×2622 px at 3x. Size from Apple’s tech specs; insets are the standard iOS values (62 pt status bar, 34 pt home indicator). Checked against the owner’s three TikTok screenshots (1185×2576 px, 2.947 px/pt): the clock sits centred at 32 pt and the header starts at 72 pt, below the 62 pt status bar; TikTok’s tab labels end 834.7 pt down, above the 840 pt home-indicator line. The indicator itself is black on black and not visible, so it is consistent with the screenshots but not directly measured.",
    url: "https://developer.apple.com/design/human-interface-guidelines/layout",
  },
  {
    id: "iphone-17-pro-max",
    name: "iPhone 17 Pro Max",
    w: 440,
    h: 956,
    insets: { top: 62, right: 0, bottom: 34, left: 0 },
    src: "published",
    note: "19.5:9. 1320×2868 px at 3x (same size as the 16 Pro Max). The owner’s Reels and Shorts screenshots are from this phone.",
    url: "https://developer.apple.com/design/human-interface-guidelines/layout",
  },
  {
    id: "galaxy-s20-ultra",
    name: "Galaxy S20 Ultra",
    w: 412,
    h: 915,
    insets: { top: 28, right: 0, bottom: 57, left: 0 },
    src: "measured",
    note: "20:9, Android with the 3-button navigation bar. From a friend’s six screenshots (1159×2576 px, 2.815 px/dp): status bar opaque down to y 79 px (28 dp). The nav bar’s top edge isn’t visible (same colour as the apps); it is placed at y 2415 px (57 dp tall) from where its buttons are centred (y 2471–2520) and where TikTok’s own bar ends (2398).",
  },
  {
    id: "pixel-8",
    name: "Pixel 8",
    w: 412,
    h: 915,
    insets: { top: 36, right: 0, bottom: 24, left: 0 },
    src: "estimate",
    note: "20:9. 1080×2400 px at 2.625x. Status bar and gesture-bar heights are still estimates.",
  },
  {
    id: "galaxy-a",
    name: "Galaxy A (small)",
    w: 360,
    h: 800,
    insets: { top: 28, right: 0, bottom: 24, left: 0 },
    src: "estimate",
    note: "20:9, the common 360 dp-wide budget Android. Insets are still estimates.",
  },
];

export const ALL_PHONES: readonly string[] = DEVICES.map((d) => d.id);
export const IPHONES: readonly string[] = DEVICES.filter((d) => d.id.startsWith("iphone")).map(
  (d) => d.id,
);
export const ANDROIDS: readonly string[] = DEVICES.filter((d) => !d.id.startsWith("iphone")).map(
  (d) => d.id,
);

export const PLATFORMS: Readonly<Record<PlatformKey, Platform>> = {
  // TikTok lays out differently on iPhone and Android (the iPhone video runs under TikTok's search row and
  // stops at its nav bar; Android stops above the progress bar), so each OS is a viewer of the one TikTok app.
  tiktok: {
    name: "TikTok",
    viewer: "Android",
    app: "tiktok",
    fit: "height",
    screens: [...ANDROIDS],
    basis: "measured",
    videoArea: { top: 21, bottom: 69 }, // measured: the video runs from just under the status band down to above the progress bar and TikTok’s bar
    summary:
      "Measured from three TikTok screenshots on a Galaxy S20 Ultra (Android). The video stops above TikTok’s own bar; hatched areas only show sometimes.",
    sources: [
      {
        src: "measured",
        note: "Friend’s screenshots tiktok1-s20ultra.jpg, tiktok2-s20ultra.jpg, tiktok3-s20ultra.jpg (Galaxy S20 Ultra, 412×915 dp, scaled to 1159×2576 px, 2.815 px/dp), measured from the pixels. Video from y 137 px (5.3%, under a black band below the status bar) to y 2222 (86.3%); header (LIVE, tabs, search, underline) y 135–238 (5.2–9.2%); right column from the avatar top y 1093 (42.4%) through like, comment, save, share (label bottom y 2030, 78.8%) to the music disc bottom y 2224 (86.3%), from x 990 (14.6% wide); username top y 1995–2049 (77.4–79.5%), y 1970 (76.5%) with a sound line; progress bar y 2256–2263 (87.8%); TikTok’s bar below it; text from x 42 (3.6%). Sometimes: the Full screen button on landscape videos (x 387–747, y 1473–1570) and a LIVE bubble (x 730–892, y 2104–2248).",
      },
    ],
    regions: [
      {
        id: "top",
        label: "Top bar",
        ghost: "header",
        h: null,
        v: { edge: "top", near: 0, far: 57 },
        src: "measured",
        note: "LIVE, the For You / Following / Shop tabs and search, down to the tab underline: y 5.2–9.2%.",
      },
      {
        id: "buttons",
        label: "Button column",
        ghost: "buttons",
        h: { edge: "right", near: 0, far: 61 },
        v: { edge: "bottom", near: 67, far: 470 },
        src: "measured",
        note: "Avatar with follow +, like, comment, save, share and the music disc: y 42.4% down to the video bottom, 14.6% wide.",
      },
      {
        id: "caption",
        label: "Caption band",
        ghost: "caption",
        h: null,
        v: { edge: "bottom", near: 54, far: 150 },
        src: "measured",
        note: "Username and caption from 77.4% (the highest of the plain captions) to the video bottom.",
      },
      {
        id: "caption-up",
        label: "Caption band, with sound line",
        ghost: null,
        sometimes: true,
        h: null,
        v: { edge: "bottom", near: 150, far: 159 },
        src: "measured",
        note: "A sound line under the caption moves it up a row: username from 76.5% (tiktok3). This is the extra part above the usual band.",
      },
      {
        id: "live",
        label: "LIVE bubble",
        ghost: null,
        sometimes: true,
        h: { edge: "right", near: 94, far: 153 },
        v: { edge: "bottom", near: 59, far: 111 },
        src: "measured",
        note: "Red LIVE count bubble: x 63.0–77.0%, y 81.7–87.3% (tiktok3).",
      },
      {
        id: "nav",
        label: "Tab bar",
        ghost: "nav",
        h: null,
        v: { edge: "bottom", near: 0, far: 54 },
        src: "measured",
        note: "Progress bar and TikTok’s own bar (Home, Friends, +, Inbox, Profile) from 87.8%; the video stops above them.",
      },
      {
        id: "left",
        label: "Left margin",
        ghost: null,
        h: { edge: "left", near: 0, far: 15 },
        v: null,
        src: "measured",
        note: "Text starts 3.6% from the left.",
      },
    ],
  },
  tiktokIos: {
    name: "TikTok",
    viewer: "iPhone",
    app: "tiktok",
    fit: "height",
    screens: [...IPHONES],
    basis: "measured",
    videoArea: { bottom: 49 }, // inferred: the video runs from the screen top down to the top of TikTok's nav bar (90.5%), under the header and the search row
    summary:
      "Measured from three TikTok screenshots on an iPhone 17. The video runs under the header and the Search row and stops at TikTok’s own bar; hatched areas only show sometimes.",
    sources: [
      {
        src: "measured",
        note: "Owner screenshots tiktok1-iphone17.jpg, tiktok2-iphone17.jpg, tiktok3-iphone17.jpg (iPhone 17, 402×874 pt, scaled to 1185×2576 px, 2.947 px/pt), measured from the pixels. Header (LIVE, tabs, search) from y 212 px (8.2%) to the For You underline bottom y 306 (11.9%); right column from the avatar top y 987 (38.3%; 969, 37.6%, with a story ring in tiktok2; x from 1013, 14.5% wide) through like, comment, save and share (label bottom y 1928, 74.8%); sound disc y 2001–2118 (77.7–82.2%); round AI button y 2178–2282 (84.6–88.6%), x 1047–1149; caption from the disc top y 2001 (77.7%; username and text from y 2012–2020), text from x 37 (3.1%); “Search · …” suggestion row y 2225–2332 (86.4–90.5%); TikTok’s bar (Home, Friends, +, Inbox, Profile) from y 2332 (90.5%); its labels end y 2460 (95.5%); a thin progress line sits on the row’s bottom edge (y ~2326) in tiktok2 and 3. Sometimes: a “Movie · …” series chip above the caption, y 1823–1905 (70.8–74.0%), moves the username up to y 1943 (tiktok2).",
      },
      {
        src: "estimate",
        note: "Video area (inferred): all three are landscape videos with black bars, so the video edges say nothing about a vertical video. What they do show is where TikTok centres a video: the middle of the visible picture is at y 1165, 1165 and 1164 px, which is the middle of the screen top (y 0) and TikTok’s bar top (y 2332). So the video area is the screen above the nav bar, and the header, the Search row and the progress line draw over a vertical video (unlike Android, where the video stops above the progress bar). The Search row is a dark scrim fading out to the right, so it overlays the video rather than shortening it. Treat as an estimate until a vertical video is measured.",
      },
      {
        src: "measured",
        note: "Excluded on purpose: the “Full screen” pill (x 424–762, y 1646–1733) only shows under landscape videos; the owner ruled it out.",
      },
      {
        src: "measured",
        note: "Android vs iPhone: the iPhone top bar is taller (11.9% vs 9.2%, a bigger status bar and a lower header); the column starts higher (37.6–38.3% vs 42.4%) and ends at the share button (74.8%), with a separate round AI button at 84.6–88.6% where Android has the music disc; the caption starts at 77.7% (Android 77.4%); the iPhone adds a Search row (86.4–90.5%) that none of the Android screenshots show; the nav bar starts at 90.5% (Android 87.8% with its progress bar). The video area also differs (above).",
      },
    ],
    regions: [
      {
        id: "top",
        label: "Top bar",
        ghost: "header",
        h: null,
        v: { edge: "top", near: 0, far: 42 },
        src: "measured",
        note: "Status bar, then LIVE, the tabs and search down to the For You underline: y 8.2–11.9% (the header itself starts 72 pt down).",
      },
      {
        id: "buttons",
        label: "Button column",
        ghost: "buttons",
        h: { edge: "right", near: 0, far: 58 },
        v: { edge: "bottom", near: 186, far: 511 },
        src: "measured",
        note: "Avatar with follow +, like, comment, save and share: y 37.6% (avatar with a story ring; 38.3% without) to 74.8%, 14.5% wide.",
      },
      {
        id: "ai",
        label: "AI button",
        ghost: null,
        h: { edge: "right", near: 12, far: 47 },
        v: { edge: "bottom", near: 66, far: 101 },
        src: "measured",
        note: "Round AI button under the sound disc: x 1047–1149 of 1185, y 84.6–88.6%. Same place in all three.",
      },
      {
        id: "caption",
        label: "Caption band",
        ghost: "caption",
        h: null,
        v: { edge: "bottom", near: 85, far: 161 },
        src: "measured",
        note: "Username, caption and the sound disc: from y 77.7% (the disc top) down to the Search row.",
      },
      {
        id: "caption-up",
        label: "Caption band, with series chip",
        ghost: null,
        sometimes: true,
        h: null,
        v: { edge: "bottom", near: 161, far: 221 },
        src: "measured",
        note: "A “Movie · …” or series chip above the caption moves it up a row: chip from 70.8% (tiktok2). This is the extra part above the usual band.",
      },
      {
        id: "search",
        label: "Search row",
        ghost: null,
        h: null,
        v: { edge: "bottom", near: 49, far: 85 },
        src: "measured",
        note: "“Search · …” suggestion on a dark band with a chevron, y 86.4–90.5%. In all three screenshots, so kept as a regular area; the Android screenshots show none, so TikTok may drop it on some videos or versions.",
      },
      {
        id: "nav",
        label: "Tab bar",
        ghost: "nav",
        h: null,
        v: { edge: "bottom", near: 0, far: 49 },
        src: "measured",
        note: "TikTok’s own bar (Home, Friends, +, Inbox, Profile) from y 90.5% down through the home indicator; the video stops above it.",
      },
      {
        id: "left",
        label: "Left margin",
        ghost: null,
        h: { edge: "left", near: 0, far: 13 },
        v: null,
        src: "measured",
        note: "Caption and chip text start 3.1% from the left (x 37 of 1185).",
      },
    ],
  },
  shorts: {
    name: "Shorts",
    fit: "height",
    screens: [...ALL_PHONES],
    basis: "measured",
    videoArea: { bottom: 51 }, // measured: the video stops at the opaque nav bar (91.1% down) in both screenshots
    summary:
      "Measured from two of your Shorts screenshots (iPhone 17 Pro Max). Shorts layouts vary between videos, so each area is the larger of the two; the shop sticker only shows on some videos.",
    sources: [
      {
        src: "measured",
        note: "Owner screenshot shorts-iphone17promax.png: a Featured (promoted) Short. 1186×2576 px = iPhone 17 Pro Max 440×956 pt scaled (2.695 px/pt). Status bar only, no header. Right column from x 1050 px, Like icon top y 1406 to audio square bottom y 2301 (54.6–89.3%); channel row with Subscribe and a “Featured” line from y 2146 (83.3%); nav bar from y 2346 (91.1%), where the video stops (it doesn’t run under the nav); caption text from x 44 (3.7%).",
      },
      {
        src: "measured",
        note: "Owner screenshot shorts2-iphone17promax.png: a regular Short, same phone and scale. Header icons (comments, search, more) at y 205–259 px (8.0–10.1%); Shop product sticker at x 940–1164, y 372–645 px (x 79.3–98.1%, y 14.4–25.0%); channel row from y 2060 (80.0%), then caption, a row of series/related chips, the progress bar and the nav; right column and left margin as in the first screenshot.",
      },
      {
        src: "published",
        url: "https://support.google.com/google-ads/answer/9128498?hl=en",
        note: "Google Ads: safe zone for vertical video ads (incl. Shorts): top 288, bottom 672, left 48, right 192 px on 1080×1920 (ads, larger than organic).",
      },
    ],
    regions: [
      {
        id: "top",
        label: "Top bar",
        ghost: "header",
        h: null,
        v: { edge: "top", near: 0, far: 35 },
        src: "measured",
        note: "Status bar plus the header row (comments, search, more) on regular Shorts: icons end 96 pt down (10.1%), 35 pt below the 62 pt safe inset. Featured Shorts show no header.",
      },
      {
        id: "shop",
        label: "Shop sticker",
        ghost: "shop",
        sometimes: true,
        h: { edge: "right", near: 8, far: 92 },
        v: { edge: "top", near: 76, far: 178 },
        src: "measured",
        note: "Product card with a Shop button, only on some videos: x 79.3–98.1%, y 14.4–25.0% of the screen (138–240 pt down).",
      },
      {
        id: "buttons",
        label: "Button column",
        ghost: "buttons",
        h: { edge: "right", near: 0, far: 51 },
        v: { edge: "bottom", near: 68, far: 400 },
        src: "measured",
        note: "Like, comments, save, share, remix, audio. 51 pt of 440 wide (11.5%); y 54.6–89.3% of 956 pt = 434–102 pt above the screen bottom, minus the 34 pt home bar. Same in both screenshots.",
      },
      {
        id: "caption",
        label: "Caption band",
        ghost: "caption",
        h: null,
        v: { edge: "bottom", near: 51, far: 158 },
        src: "measured",
        note: "Channel and Subscribe, caption, series/related chips and progress bar: y 80.0–91.1% (the regular Short; the Featured one starts lower, at 83.3%).",
      },
      {
        id: "nav",
        label: "Tab bar",
        ghost: "nav",
        h: null,
        v: { edge: "bottom", near: 0, far: 51 },
        src: "measured",
        note: "Opaque YouTube nav bar from y 91.1% (85 pt incl. the 34 pt home bar).",
      },
      {
        id: "left",
        label: "Left margin",
        ghost: null,
        h: { edge: "left", near: 0, far: 16 },
        v: null,
        src: "measured",
        note: "Caption text starts 3.7% from the left (16 pt) in both screenshots.",
      },
    ],
  },
  reels: {
    name: "Reels",
    fit: "height",
    screens: [...ALL_PHONES],
    basis: "measured",
    videoArea: {}, // measured: the whole screen; the video runs under the floating tab bar (reels2)
    summary:
      "Measured from three of your Reels screenshots (iPhone 17 Pro Max). Hatched areas only show sometimes: the header when you scroll back up, and a taller caption and raised button column when a feedback row shows.",
    sources: [
      {
        src: "measured",
        note: "Owner screenshot of an organic Reel, 1320×2868 px = iPhone 17 Pro Max, 440×956 pt @3x. Screen fractions: top 5%, right column 12% wide over y 47–87%, bottom 20%, left 4%.",
      },
      {
        src: "measured",
        note: "Owner screenshot reels2-iphone17promax.png, 1186×2576 px (2.695 px/pt), measured from the pixels: status bar only; Like icon top y 1211 px (47.0%) to menu icon bottom y 2228 (86.5%), column content from x ~1058 (11%); avatar row from y 2085 (80.9%), See more, progress bar at y 2310–2314 (89.7%), floating rounded tab bar at y 2371–2501 (92.0–97.1%) with gaps at its sides (counted as covered: the bar style varies); text from x 44 (3.7%). All inside the first screenshot’s areas.",
      },
      {
        src: "measured",
        note: "Owner screenshot reels3-header-iphone17promax.png, 1186×2576 px (2.695 px/pt), measured from the pixels: the “Reels | Friends” header with a filter icon at y 206–262 px (8.0–10.2%), which only shows after scrolling back up; a “Not interested / Interested” feedback row at y 2176–2260 (84.5–87.7%) that lifts the avatar row to y 1933 (75.0%) and the button column to Like top y 1083 (42.0%) through menu bottom y 2098 (81.4%); progress bar y 2310–2314; floating tab bar y 2359–2513 (91.6–97.6%); text from x 46.",
      },
    ],
    regions: [
      {
        id: "top",
        label: "Top bar",
        ghost: "header",
        h: null,
        v: { edge: "top", near: 0, far: 0 },
        src: "measured",
        note: "Status bar only, no Reels header. Measured ~48 pt (5%); the model uses the 62 pt safe inset, slightly more.",
      },
      {
        id: "header",
        label: "Reels header",
        ghost: "header",
        sometimes: true,
        h: null,
        v: { edge: "top", near: 14, far: 36 },
        src: "measured",
        note: "“Reels | Friends” and the filter icon, y 8.0–10.2% (76–98 pt down). Only after scrolling back up (reels3).",
      },
      {
        id: "buttons",
        label: "Button column",
        ghost: "buttons",
        h: { edge: "right", near: 0, far: 53 },
        v: { edge: "bottom", near: 90, far: 473 },
        src: "measured",
        note: "12% of 440 pt wide; y 47–87% of 956 pt = 124–507 pt above the screen bottom, minus the 34 pt home bar.",
      },
      {
        id: "buttons-up",
        label: "Button column, raised",
        ghost: null,
        sometimes: true,
        h: { edge: "right", near: 0, far: 53 },
        v: { edge: "bottom", near: 473, far: 521 },
        src: "measured",
        note: "When a feedback row shows, the column moves up: Like from 42.0% (reels3) instead of 47%. This is the extra part above the usual column.",
      },
      {
        id: "caption",
        label: "Caption band",
        ghost: "caption",
        h: null,
        v: { edge: "bottom", near: 49, far: 157 },
        src: "measured",
        note: "Avatar, username and Follow, caption or See more, progress bar. Bottom 20% (191 pt) minus home bar (34) minus tab bar; the second screenshot starts lower (80.9%).",
      },
      {
        id: "caption-up",
        label: "Caption band, taller",
        ghost: null,
        sometimes: true,
        h: null,
        v: { edge: "bottom", near: 157, far: 205 },
        src: "measured",
        note: "A “Not interested / Interested” row (84.5–87.7%) pushes the avatar row up to 75.0% (reels3). This is the extra part above the usual band.",
      },
      {
        id: "nav",
        label: "Tab bar",
        ghost: "nav",
        h: null,
        v: { edge: "bottom", near: 0, far: 49 },
        src: "measured",
        note: "The newer floating tab bar measures 92.0–97.1% (top 43 pt above the home-bar line); the band keeps 49 pt, the classic full-width tab bar, which is larger.",
      },
      {
        id: "left",
        label: "Left margin",
        ghost: null,
        h: { edge: "left", near: 0, far: 18 },
        v: null,
        src: "measured",
        note: "4% of 440 pt.",
      },
    ],
  },
  reelsMsg: {
    name: "Reels",
    viewer: "From a message",
    app: "reels",
    fit: "height",
    screens: [...ALL_PHONES],
    basis: "measured",
    videoArea: { top: 0, bottom: 67 }, // measured: from the status bar down to the progress bar, above the reply bar
    summary:
      "Measured from three Reels opened from a direct message on a Galaxy S20 Ultra (Android). The video stops above the reply bar.",
    sources: [
      {
        src: "measured",
        note: "Friend’s screenshots reels-dm1-s20ultra.jpg, reels-dm2-s20ultra.jpg, reels-dm3-s20ultra.jpg (Galaxy S20 Ultra, 412×915 dp, scaled to 1159×2576 px, 2.815 px/dp), measured from the pixels. Video from the status bar edge y 79 px down to its progress bar y 2218–2227 (86.5%); header (back arrow, sender avatar and name, time, +) y 124–245 (4.8–9.5%); right column from the Likes heart y 1009 (39.2%) to the menu icon y 2089 (81.1%), from x ~1005 (13.3% wide); avatar row (story ring) from y 1915 (74.3%) with Follow, then the caption to y 2149; “Reply to …” bar y 2254–2394 (87.5–92.9%); text from x 52 (4.5%).",
      },
      {
        src: "measured",
        note: "Android vs iPhone: this is a different viewer from the main Reels feed (it has a header and a reply bar, and the video stops above the reply bar), so it can’t show whether the feed itself lays out the same on Android. What carries over looks alike: the column is about as wide (13.3% vs 12%) and the left margin about the same (4.5% vs 4%); positions down the screen differ because this viewer’s video is shorter.",
      },
    ],
    regions: [
      {
        id: "top",
        label: "Top bar",
        ghost: "header",
        h: null,
        v: { edge: "top", near: 0, far: 59 },
        src: "measured",
        note: "Back arrow, sender’s avatar, name and time, +: y 4.8–9.5%.",
      },
      {
        id: "buttons",
        label: "Button column",
        ghost: "buttons",
        h: { edge: "right", near: 0, far: 55 },
        v: { edge: "bottom", near: 115, far: 500 },
        src: "measured",
        note: "Likes, comment, remix, share, save, menu: y 39.2–81.1%, 13.3% wide.",
      },
      {
        id: "caption",
        label: "Caption band",
        ghost: "caption",
        h: null,
        v: { edge: "bottom", near: 67, far: 178 },
        src: "measured",
        note: "Avatar row and Follow from 74.3%, caption, progress bar at the video bottom.",
      },
      {
        id: "reply",
        label: "Reply bar",
        ghost: "nav",
        h: null,
        v: { edge: "bottom", near: 0, far: 67 },
        src: "measured",
        note: "“Reply to …” with quick reactions, y 87.5–92.9%, below the video.",
      },
      {
        id: "left",
        label: "Left margin",
        ghost: null,
        h: { edge: "left", near: 0, far: 19 },
        v: null,
        src: "measured",
        note: "Avatar and text start 4.5% from the left.",
      },
    ],
  },
};

/** Each built-in platform's set id (design §8.2: "reels", "tiktok-ios"). */
const IDS: Record<PlatformKey, string> = {
  tiktok: "tiktok",
  tiktokIos: "tiktok-ios",
  shorts: "shorts",
  reels: "reels",
  reelsMsg: "reels-msg",
};

/** The built-in zone sets, in the chooser's order (TikTok, Shorts, Reels; viewers after their app's main feed). */
export const BUILTIN_SETS: readonly ZoneSet[] = (Object.keys(PLATFORMS) as PlatformKey[]).map(
  (k) => ({ id: IDS[k], ...PLATFORMS[k] }),
);

/** Frozen all the way down: the measured numbers can't be changed by a caller by accident. */
function deepFreeze(o: unknown): void {
  if (o === null || typeof o !== "object" || Object.isFrozen(o)) return;
  Object.freeze(o);
  for (const v of Object.values(o)) deepFreeze(v);
}
deepFreeze(VIDEO);
deepFreeze(DEVICES);
deepFreeze(PLATFORMS);
deepFreeze(BUILTIN_SETS);

/**
 * The chooser's built-in apps (owner, 2026-12-02): one entry per app, each drawn as the worst case
 * over every phone of its viewers (`worstOverViewers`). TikTok joins its Android and iPhone
 * viewers. Reels is the main feed only, without the raised button column (`buttons-up`): the
 * "From a message" viewer (`reels-msg`) stays in the data, unused by default. The data above is
 * unchanged; only this choice of viewers and regions is new.
 */
export interface BuiltinApp {
  id: string;
  name: string;
  /** Set ids, in order. */
  viewers: readonly string[];
  /** Region ids left out of the drawing. */
  omit?: readonly string[];
}
export const BUILTIN_APPS: readonly BuiltinApp[] = [
  { id: "tiktok", name: "TikTok", viewers: ["tiktok", "tiktok-ios"] },
  { id: "shorts", name: "Shorts", viewers: ["shorts"] },
  { id: "reels", name: "Reels", viewers: ["reels"], omit: ["buttons-up"] },
];
deepFreeze(BUILTIN_APPS);
