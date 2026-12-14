---
name: create-ovice-plugin
description: Scaffold a new ovice Custom Plugin (the web page ovice embeds in an iframe on a custom object) from a working template — plain HTML/CSS/JavaScript with no libraries (no network, works under a strict CSP), a no-build HTML + React/Babel plugin like the official examples, or a Vite + React + TypeScript app with a typed postMessage client. Use when the user wants to create, start, scaffold or bootstrap an ovice custom plugin / custom object app, e.g. "oviceのカスタムプラグインを作りたい", "新しいカスタムオブジェクトを作って", "make an ovice plugin that …".
---

# Create an ovice Custom Plugin

Load the `ovice-plugin-api` skill first if it is not already in context — every design
decision below depends on its event model and gotchas.

## 1. Clarify (only what you can't infer)

Ask briefly, or pick sensible defaults and say so:

- **What it does** and **who may act** (everyone / only the linked users / only the
  dynamic-object owner / only one leader).
- **State model** — pick from the table in `ovice-plugin-api/references/patterns.md`:
  participants-only, broadcast events or leader-owned shared cache. The object data store
  is ignored by production ovice, so never choose it as the sync mechanism.
- **Stack** — pick one of the three templates:

  | Template | What it is | Choose it when |
  | --- | --- | --- |
  | **Vanilla** (`templates/vanilla/`) | Plain HTML + CSS + JavaScript ES modules, no libraries, no build. Everything is a local file. | The plugin must not use the network at runtime or must run under a strict Content Security Policy (`script-src 'self'`, `connect-src 'none'`: no CDN, no inline `<script>`, no `eval`/in-browser Babel) — e.g. AI-built plugins and the AI PASS preview. Also the simplest choice for small plugins. |
  | **No-build React** (`templates/no-build/`) | Static HTML + React 17 UMD + Babel standalone + Tailwind, all from CDNs; JSX is compiled in the browser. | Small plugins inside the `oviceinc/custom-plugins` repo under `examples/`, matching the existing examples, where CDNs and `eval` are allowed. |
  | **TypeScript** (`templates/typescript/`) | Vite + React + TS with the typed `OviceClient`. | Larger plugins or teams that want types and a build step. The build output (`dist/`) is local files, so it also fits a strict CSP. |

  If there is any network or CSP restriction, or you can't tell, use **Vanilla**: the
  no-build React template breaks under `script-src 'self'` (CDN scripts, `text/babel`
  needs `eval`) and without network access.
- **Plugin id** (kebab-case, used as folder name and event-name prefix) and **title**.

## 2. Scaffold

Templates live in `templates/` under this skill's base directory (shown when the skill loads; written `<this-skill-dir>` below). Replace `__PLUGIN_ID__` and
`__PLUGIN_TITLE__` in every copied file.

### Vanilla (plain HTML, CSS and JavaScript)

```bash
DEST=<target-dir>/<plugin-id>
mkdir -p "$DEST" && cp -R <this-skill-dir>/templates/vanilla/. "$DEST/"
grep -rl '__PLUGIN_' "$DEST" | xargs sed -i.bak -e 's/__PLUGIN_ID__/<plugin-id>/g' -e 's/__PLUGIN_TITLE__/<Title>/g' && find "$DEST" -name '*.bak' -delete
```

The folder is the deliverable: `index.html` at its top, every URL relative, nothing loaded
from the network. Files:
- `index.html` — markup, `css/style.css` and one `<script type="module" src="./js/app.js">`.
  No inline `<script>` (inline `style` attributes are fine).
- `css/style.css` — system fonts, layout that works from 320 px wide, 44 px touch targets.
- `js/ovice-client.js` — `OviceClient`, a dependency-free port of the TypeScript client:
  `start()`, `snapshot` (`self`, `participants`, `data`, `isStaticObject`, `isJoined`,
  `isLeader`), `subscribe(listener)`, `on(type, handler)`, `onMessage(event, handler)`,
  `broadcast`, `emit`, `saveData`, `requestData`, `requestParticipants`. Every `on*` /
  `subscribe` returns an unsubscribe function. Refreshes participants 1 s after
  participant events and every 5 s, ignores JSON-RPC duplicates, logs `ovice_errors`.
- `js/shared-state.js` — `SharedState`: a value kept in sync for everyone on the object
  (owner = first participant applies changes and broadcasts the full value with a
  revision; others send changes to it; everyone keeps a copy so the next user takes over
  when the owner leaves; newcomers ask and retry until answered). `backup: true` adds
  backup/restore through the object data store (dev builds of ovice only).
- `js/app.js` — starter UI: shared counter (`SharedState`), broadcast "wave",
  participant list. Builds the DOM with `textContent`, never `innerHTML` with user data.

Keep to these rules when you extend it:
- Add code as more ES modules under `js/` and `import` them with relative paths
  (`./foo.js`); attach event handlers with `addEventListener`, not `onclick="…"`
  attributes (those are inline scripts).
- If you really need a library, copy its ES-module or UMD file into the folder (e.g.
  `js/vendor/`) and load it by relative URL; never from a CDN. Prefer none.
- No `fetch`, `WebSocket`, `EventSource`, external images or web fonts. Use emoji, inline
  SVG or files inside the folder for images.
- Bump `?v=` in `index.html` on deploy to bust caches inside ovice.
- ES modules don't run from `file://`: serve the folder over HTTP to test it.

### No-build React

```bash
DEST=<target-dir>/<plugin-id>            # e.g. examples/<plugin-id>/public inside the repo
mkdir -p "$DEST" && cp -R <this-skill-dir>/templates/no-build/. "$DEST/"
grep -rl '__PLUGIN_' "$DEST" | xargs sed -i.bak -e 's/__PLUGIN_ID__/<plugin-id>/g' -e 's/__PLUGIN_TITLE__/<Title>/g' && find "$DEST" -name '*.bak' -delete
```

Files:
- `index.html` — loads CDN React/Babel/Tailwind, then the hooks, then `app.js` (order matters).
- `js/hooks/useCustomObjectClient.js` — protocol client: `user`, `users`, `isHost`,
  `isStaticObject`, `isMaster`, `isJoined`, `store`, `broadcast`, `emitTo`, `saveStore`,
  `onEvent` / `onUserEvent` / `onMessageEvent` / `onStoreEvent`.
  **This copy is multi-subscriber**: each `onXxx(handler)` returns an unsubscribe function,
  so always write `useEffect(() => onMessageEvent(handler), [deps])`. (The copies in
  `examples/` keep only the last handler, which silently breaks `useCacheStore` if the app
  registers its own handler on the same channel.)
- `js/hooks/useCacheStore.js` — leader-owned shared object (`cache`, `updateCache`), with
  hand-off when the leader leaves, late-joiner catch-up, and optional backup to the object
  data store (dev builds of ovice only).
- `js/app.js` — starter UI: shared counter (cache), broadcast "wave", participant list.

When adding a plugin to the `oviceinc/custom-plugins` repo, follow the existing layout
(`examples/<id>/public/...`, `examples/<id>/README.md`, `.gitignore`), add a row to the
table in the root `README.md`, and add it to `testUrls` in `tools/test/js/settings.js`.

### TypeScript (Vite)

```bash
npm create vite@latest <plugin-id> -- --template react-ts
cp -R <this-skill-dir>/templates/typescript/src/. <plugin-id>/src/
```

Then in `<plugin-id>/vite.config.ts` set `base: './'` (so the build works from any sub-path)
and replace the placeholders. Files:
- `src/ovice/types.ts` — typed incoming/outgoing events, `normalizeParticipant` (ids → strings).
- `src/ovice/client.ts` — `OviceClient`: `start()`, `subscribe/getSnapshot` (self,
  participants, data, `isStaticObject`, `isJoined`, `isLeader`), `on(type)`,
  `onMessage(event)`, `broadcast`, `emit`, `saveData`; refreshes participants after
  events and every 5 s, and logs `ovice_errors`.
- `src/ovice/useOvice.ts` — `useOvice()` and `useOviceMessage(client, event, handler)`.
- `src/App.tsx` — starter UI.

## 3. Implement the feature

- Send only through the template's `broadcast` / `emit(To)`. Never add keys next to
  `event` / `message` (`source`, `objectId`, …): ovice drops the whole request.
- Prefix every custom event name with `<plugin-id>:` (3–256 chars).
- Put all data a receiver needs inside `message`, **including the sender id**
  (`from: self.id`): delivered messages carry no `source`.
- Update local state optimistically before `broadcast` (you never get your own copy).
- Stay well under 100 broadcast/emit/save per minute: no sending per keystroke, mouse move
  or timer tick; send full state so a dropped message heals itself.
- Gate controls with the chosen role (`isHost`, `isMaster`/`isLeader`, `isJoined`,
  `!isVisitor`).
- Late joiners: ovice sends no event when someone comes into range, so the newcomer must
  ask (broadcast `request-state` with `from`, retry until answered) and the leader emits the
  state to `message.from`. `useCacheStore` already does this.
- Don't wait for `ovice_confirmation` or for a participant event before starting.
- **Fit the default window.** The plugin opens in a ~300×350 px window. Its main view (what
  users watch and the controls they use most) must fit in 300×350 with no page scroll. A
  plugin that is a long page of stacked sections is hard to use there, even if it works.
  - One screen, not a long form: put settings, help and history behind a tab, a toggle or
    `<details>`, and show them only when asked for.
  - Full-height layout (`html, body { height: 100% }`, a flex column) where only a list
    area scrolls inside (`flex: 1; min-height: 0; overflow: auto`), never the whole page.
  - Prefer a row of small controls to stacked full-width blocks; keep titles, margins and
    gaps small; no large hero headings or illustrations.
  - A list (votes, queue, participants, history) shows at least 3–4 rows at 300×350. If
    headers and controls leave room for only one or two rows, make them smaller or move
    them behind a toggle.
- It must still work from 320 px wide and by touch (ovice also runs on phones): no
  hover-only controls, tap targets around 44 px.
- **No cookies, and browser storage only for one user's own preferences.** Several plugins
  of an organization can be served from the same origin, so they share cookies and
  storage.
  - Never read or write `document.cookie`.
  - Keep shared state in the plugin's sync mechanism (broadcast / emit / leader cache),
    never in `localStorage` or `sessionStorage`.
  - `localStorage` is fine for a user's own settings (a theme, a collapsed panel). Prefix
    every key with `<plugin-id>:`, never store secrets or other users' data, and wrap every
    access in `try`/`catch`: storage throws in sandboxed previews (opaque origin), and the
    plugin must still work without it.

## 4. Describe the plugin (`ovice-plugin.json`)

Write `ovice-plugin.json` at the top of the plugin folder, next to `index.html` (not
`plugin.json`, a name other tools use for their own manifests). The plugin never loads it.
It holds what an admin enters when registering the plugin in ovice: AI PASS fills its
install dialog from it, and when the folder is hosted by hand it is what to type into the
custom plugin form in the admin settings.

```json
{
  "name": "Team Poll",
  "type": "static",
  "description": "Ask a question and see everyone's votes live. The person who asked can close the poll.",
  "options": {
    "allow_permission": false,
    "hide_content": false,
    "set_visibility": false
  }
}
```

- `name` (required, at most 255 characters): the title users see in ovice, in the user's
  language.
- `type` (required): `"static"`, `"dynamic"` or `"hybrid"`.
  - `static`: an admin places it in the space, where it stays. Nobody is the host; use it
    when the object belongs to the place (a shared board, a counter at a desk).
  - `dynamic`: a user opens it when needed and becomes its host (`isHost: true`); use it
    when one person runs the session (a quiz they lead, a timer they start).
  - `hybrid`: both. The plugin must then handle the static and the dynamic case (see
    `ovice-plugin-api`, "Static vs dynamic objects").
- `description` (at most 1000 characters): one or two sentences on what it does and who
  can do what, in the user's language.
- `options`, each `true` or `false`; leave all `false` unless the plugin needs it:
  - `allow_permission`: participants' payloads include their own `email`. Only when the
    plugin really needs the address.
  - `hide_content`: the iframe stays hidden until the user connects to the object.
  - `set_visibility`: a static object is hidden in the space and keeps working in the
    background. Only for plugins without a UI.

Keep it valid JSON with exactly these keys, and update it when the plugin's behavior
changes (for example a new role that makes it `dynamic`).

## 5. Verify before handing back

Run the `test-ovice-plugin` skill: open the plugin in the mock ovice host with several
simulated users, and check with at least two users that:

- [ ] at the mock host's default 300×350 size, the main view and its controls show without
      scrolling the page (only a list area may scroll inside);
- [ ] each iframe shows the right self user and participant list;
- [ ] actions by one user appear for the others (broadcast/emit), with no `ovice_errors`
      (red ERROR lines) in the mock host log;
- [ ] a late joiner gets the current state;
- [ ] role gating works for static **and** dynamic object types;
- [ ] everything works with *production* (data store off) ticked;
- [ ] the per-user send counter stays well under 100 per minute;
- [ ] no console errors, and no `document.cookie` anywhere in the code;
- [ ] `ovice-plugin.json` is valid JSON and its `type` matches how the plugin behaves.

For the vanilla template (or whenever the plugin must run under a strict CSP), also serve
it with the header
`Content-Security-Policy: default-src 'self'; script-src 'self'; connect-src 'none'; style-src 'self' 'unsafe-inline'`
and check that the console shows no CSP violations and the browser's network log shows no
request outside the plugin's own folder.

Finally tell the user how to deploy: host the folder (vanilla, no-build) or `dist/` (Vite)
on any HTTPS static host, then register that URL as a custom plugin in ovice's admin
settings, with the name, type, description and options from `ovice-plugin.json`.
