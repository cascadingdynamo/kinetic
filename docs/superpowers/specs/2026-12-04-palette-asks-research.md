# Spotlight (macOS 26 Tahoe, iOS) and Alfred: how they present a palette

Method: web search plus page fetches. Pixel-level layout (column alignment, row styling) is mostly not stated in any text source I could read; those items are marked UNCONFIRMED and need screenshots checked by eye. Apple's own macOS user-guide page that was fetched is the macOS 27 edition, so Tahoe facts below come from reviews.

Sources (S#):
- S1 MacRumors, https://www.macrumors.com/how-to/do-more-with-spotlight-in-macos-tahoe/
- S2 iDownloadBlog, https://www.idownloadblog.com/2025/08/06/how-to-use-new-spotlight-search-mac/
- S3 iTechGuides, https://www.itechguides.com/what-you-can-do-with-spotlight-in-macos-26-tahoe/
- S4 Apple Mac user guide (macOS 27 edition), https://support.apple.com/guide/mac-help/search-with-spotlight-mchlp1008/mac
- S5 Alfred Default Results, https://www.alfredapp.com/help/features/default-results/
- S6 Alfred Universal Actions, https://www.alfredapp.com/help/features/universal-actions/
- S7 Alfred Script Filter JSON, https://www.alfredapp.com/help/workflows/inputs/script-filter/json/
- S8 Alfred Script Filter input, https://www.alfredapp.com/help/workflows/inputs/script-filter/
- S9 Alfred Keyword input, https://www.alfredapp.com/help/workflows/inputs/keyword/
- S10 Alfred Appearance, https://www.alfredapp.com/help/appearance/
- S11 Alfred Features index (shortcut list only), https://www.alfredapp.com/help/features/
- Not read (HTTP 403): AppleInsider Tahoe article. iOS/iPadOS Spotlight: no source fetched; UNCONFIRMED, nothing claimed.

## 1. Result rows
- Alfred (the best documented row model): a row is icon, title, optional subtitle under the title ("Secondary text shown under the title"), and the shortcut number on the right (Cmd+number), which can be shown or hidden (S7, S10). Holding a modifier swaps the subtitle (and icon/action) to describe what that modifier does, so one row carries several actions without extra columns (S7). Rows can supply separate copy text (Cmd+C), large-type text (Cmd+L) and a Quick Look target (S7). Rows without an `arg` cannot be run; `valid:false` rows only autocomplete (S7).
- Alfred theme: font and alignment are theme-controlled; the doc names no column alignment (S10). UNCONFIRMED.
- Spotlight Tahoe: results of different kinds appear in one list, ranked by relevance, not grouped by type (S3). Row internals (icon, name, right-side kind label, shortcut hints) are not described in any text I read: UNCONFIRMED. Tab on a selected result shows Quick Actions for that item (S4), Space previews with Quick Look (S4), holding Command reveals the file location (S4).
- Spotlight right-side column / source label: UNCONFIRMED.

## 2. Categories
- Spotlight Tahoe has four browse modes: Applications (Cmd+1), Files (Cmd+2), Actions (Cmd+3), Clipboard (Cmd+4) (S1, S2, S3). Moving the pointer shows four round mode buttons; hovering the active mode's icon turns it into a back arrow that returns to the main window (S1, S2).
- Under the search field, small filter bubbles (e.g. Screenshots, System Settings, Folders; also by app, file provider, menu items) narrow results with one click, scrollable horizontally (S1, S2, S3, search summary).
- Typed filters: `/PDF`, `kind:images`, `name:`, `tag:`, `author:`, `from:` etc. (S1, S3). Typing an app name then Tab searches inside that app; a location then Tab searches in that location (S1).
- Kind shown as: icon-only mode buttons (modes) and text bubbles (filters). Section headers on the main list: conflicts with S3 ("not grouped"); UNCONFIRMED.
- Alfred: default results are Applications, Contacts, Preferences, plus file search via `open`/`find` keywords; fallback searches (Google, Wikipedia, Amazon) appear only when nothing local matches, or at the end (S5). No category chips; the keyword is the filter.

## 3. Actions that take input
- Spotlight Tahoe Actions (Cmd+3): pick an action, then fill its parameters in sequence. Send Message: type the message, Tab, type the recipient, pick the contact, Return (S1). Random Number takes min and max; Translate Text, Change Case, Send Email, FaceTime are others (S1). The doc says parameters are fields (contact, text, image) to fill, then Return (S3). Whether fields render as chips/tokens in the search field or as a form below: UNCONFIRMED (screenshots needed). A Live Activity status appears in the menu bar after Send Message (S2). Back: hover-arrow described above (S2); Esc behaviour UNCONFIRMED (S2, S3 do not say).
- Alfred Universal Actions: select a result, press the actions key (Right Arrow by default in Alfred) and a panel appears listing only actions that fit the item type; ⌘/ is the global selection hotkey (S6). Navigation/back in the panel: not stated (S6).
- Alfred workflows with arguments: Keyword input has Argument Required (cannot continue without text), Optional, or None (S9). The user types keyword then a space then the argument in the same single field; a Script Filter then returns a live list (S8). Tab puts a row's `autocomplete` text into the field (S7). So Alfred input stays in the one field; there is no form. Esc/back: UNCONFIRMED in docs.

## 4. Quick keys / keywords
- Tahoe quick keys: short strings (letters/digits, 1-9, A-Z) assigned to an action with an "Add quick keys" button next to it in results; Spotlight can suggest one after you run an action; example "ch" for ChatGPT; typing it then prompts for input and runs (S1, S3). Reset in System Settings > Spotlight (S1).
- Alfred keywords: a typed prefix routes to a workflow or narrows search; also, apps match by initials ("gc" = Google Chrome) or word boundaries (S5, S9). Title and subtext of the keyword row are authored (S9).

## 5. Size and position
- Alfred: centred horizontally, top by default; a grid in Appearance lets you move it; screen can be default, mouse or active; "show more or less results" sets list length; non-activating panel by default (S10). Animation, width: not stated (UNCONFIRMED).
- Spotlight: window can be dragged and resized by the user (S3, S4). Default position, growth behaviour and animation: UNCONFIRMED in text sources.

## 6. Keyboard
- Spotlight: Cmd+Space opens; Return opens a result; arrows move; Up Arrow in the field recalls earlier searches; Space previews; Tab shows Quick Actions on a result, or scopes to an app after typing its name; hold Cmd reveals the file; Cmd+1..4 switch modes (S1, S3, S4). Esc, Cmd+Return: UNCONFIRMED.
- Alfred: Cmd+number runs the nth result; arrows; Tab autocompletes; Esc; Cmd+Return; Shift = Quick Look; Cmd+Backspace; Cmd+Up = history (S11 names the keys, behaviour per key not explained there; Shift/Cmd+Up meanings are from the key list and common knowledge, treat as mostly confirmed). Right Arrow opens actions (S6). Cmd+C and Cmd+L act on result text (S7).

## 7. What keeps it calm
- One list ranked by relevance instead of many headed sections (S3); Alfred shows few defaults and only adds web fallbacks when local results are empty (S5).
- Kinds are split into modes and filter bubbles you opt into, not shown all at once (S1, S2).
- Extra actions live behind a key (Tab / Right Arrow) or a modifier that rewrites the subtitle, so rows stay two lines (S4, S6, S7).
- Tahoe lets you reset or exclude noisy sources in System Settings (S1).

## What this suggests for Kinetic's palette
1. Keep a row to icon, title, optional one-line subtitle, and a single right-edge slot for shortcut or number (Alfred S7, S10). Spotlight text sources show nothing richer.
2. Put kinds behind mode keys and filter bubbles rather than section headers: Cmd+1..n for modes, bubbles under the field, and a plain relevance-ranked list (S1, S3). Show the kind with an icon on mode buttons and a short text bubble for filters.
3. Gather command input in sequence, one parameter at a time, Tab to the next, Return to run (S1 Send Message). Show the current parameter's name in the field area so the user always knows what is being asked; verify Apple's exact chip/form look from screenshots before copying.
4. Offer a visible back control for a mode or input step (Tahoe's hover back arrow, S2) and make Esc step back one level, then close; Apple does not document Esc, so this is our decision.
5. Let users assign short quick keys to commands, suggest one after the second use, and have a reset (S1, S3).
6. Use modifier-swapped subtitles for secondary actions instead of extra columns or buttons (S7), and a Tab/Right-Arrow quick-actions list for the selected row (S4, S6).
7. Fixed position at top centre with a user-adjustable position, a set maximum result count, and no layout shift when results arrive (Alfred S10); reserve the list height.
8. Only show fallback or secondary sources when primary results are empty (S5), and let users exclude sources in settings (S1). Do not copy iOS Spotlight; it was not researched.
