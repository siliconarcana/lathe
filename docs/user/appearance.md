# Appearance and themes

Customize Lathe's theme, light/dark appearance, math rendering, motion, and custom CSS. Appearance settings are saved per device or browser.

## Switch themes and appearance

The standard Mac and iPhone theme uses warm orange accents with light or dark surfaces. Your existing theme, appearance mode, and edition choices stay in place when you update.

- **Web and desktop**: Open **Settings → Appearance** to choose a theme and light, dark, or system mode. Select the light or dark preview on a theme card to pair different themes with each mode.
  - Open theme picker from anywhere: `Cmd+Option+A` (macOS) or `Ctrl+Alt+A` (Windows/Linux), or **Change theme** in the command palette.
  - Cycle System / Light / Dark: `Cmd+Option+Shift+A` (macOS) or `Ctrl+Alt+Shift+A` (Windows/Linux), or **Change appearance** in the command palette.
- **Mobile**: Open **Settings → Appearance**. Mobile uses its own themes and text/code/terminal preferences and does not follow environment themes.
  - On Android 12+, **Material You** pulls colors from your wallpaper (configurable separately for light and dark), and **Material You Layout** controls Material You shapes and spacing independently of the theme.

To replace the desktop interface with your own build or try live edits, see [Custom frontends on desktop](./custom-frontends.md).

## Syntax highlighting

On web and desktop, choose a **Syntax theme** in **Settings → Appearance** to change the colors
of code in chat, the Files view, diffs, and search results. Pierre is the default; the other themes
are quieter, from grayscale to soft multi-color palettes. Each theme has a light and a dark
version that follows your appearance mode, and the code background still comes from your app
theme. Mobile keeps its own code colors.

To try themes against real code, open a thread and use **Change syntax theme** in the command
palette. Moving through the list previews each theme; press Escape to keep your current one.

## Editions

An edition is the artwork behind the sidebar header and inside the send button. On web and
desktop, pick one in **Settings → Appearance → Edition**, or use **Change edition** in the command
palette. Hovering or moving through editions previews them; your choice is saved on this device.

Artwork only shows while **Environment identification** is set to **Artwork**. Some themes, including
custom ones, hide it. **Use edition accent** tints the open thread and the send button ring with
the edition's color.

On Mac, use **Dock icon** to choose **Dark chuck** or **Transparent chuck** independently of
the edition. **Match edition** follows your artwork selection and uses the dark chuck for the Lathe
edition. **Original** restores the installed
icon. The choice applies while Lathe runs and is remembered on this Mac. Finder and Launchpad
keep the installed icon.

On Windows and Linux, **Match app icon** shows the edition's icon in the taskbar while Lathe runs.
Linux launchers keep the installed icon.

## Math in chat

On web and desktop, chat messages typeset TeX math written as `$…$`, `$$…$$`, `\(…\)`, `\[…\]`, or
a `math` code block. A single `$` only starts math when the formula follows it without a space and
the closing `$` is not followed by a digit, so `$5 and $10` stays text. Code is never typeset. To
see TeX as written, turn off **Render math** in **Settings → Appearance**.

## Composer context

Git-backed projects show branch and worktree controls below the composer before the first message. Turn on **Settings → Appearance → Composer context** (web and desktop) to keep those controls visible after the thread starts.

## Math

Turn on **Settings → Appearance → Render math** (per device) to render LaTeX in agent replies and Markdown previews on web, desktop, and mobile.

- Supports `$…$`, `$$…$$`, `\(…\)`, `\[…\]`, and fenced `math` blocks outside of code.
- Currency like `$5 and $10` stays plain text; use `\$` to escape other literal dollar signs.
- Copying a formula or exporting a table preserves the raw TeX. The composer and sent prompts do not typeset math.

## Motion

Sidebars, the right panel, and the terminal drawer open immediately by default. Adjust **Settings → Appearance → Panel animations** (0–400 ms) to enable transitions, unless OS reduced motion is enabled.

## Custom themes

On web and desktop, choose **Create theme** in **Settings → Appearance** to edit a palette, import a Lathe or VS Code theme, or export your theme as JSON. An imported VS Code theme also colors code with its syntax colors.

On mobile, choose **Add theme** in **Settings → Appearance** to create a theme, or to add a Lathe or VS Code theme from a file or copied JSON. It stays on that device. Custom CSS and syntax colors do not apply on mobile.

On iPhone, tap **New theme** in **Settings → Appearance**. Set the canvas, accent, and message colors for light and dark mode. Tap the pencil on a custom theme to edit or delete it.

### Sync custom themes

In **Settings → Appearance → Sync custom themes**, choose the same environment on both devices. Use an environment you trust. Anyone who can read its settings can see the shared names and colors, and anyone who can change its settings can edit or delete shared themes.

Lathe combines the custom themes already on each device with the selected library. The active theme and light and dark selections stay independent. Your Mac keeps advanced colors, syntax styles, CSS, and installed collections locally. The shared library holds up to 128 themes.

You can keep using and editing themes offline. Changes sync when the environment reconnects. If two devices change the same color before reconnecting, the first change saved to the environment wins. Deleting a shared theme removes it from connected libraries.

Choose **This device only** to stop syncing and keep your local copies. Choosing another environment shares all your current custom theme names and colors with that environment.

### Custom CSS

Open **Custom CSS** in the theme editor for styling beyond palette colors. Custom CSS is saved with the theme and included in exports.

- Use `.dark` or `:root:not(.dark)` to target one appearance.
- Target `data-slot` and other `data-` attributes (such as `[data-chat-header]` or `[data-slot="button"]`) rather than class names, which change between releases.
- External resource loading (`@import`, `image-set()`, and non-`data:`/`#id` `url()`) is blocked for security. Use a [background image](#background-image) for full-size images.
- **Recovery**: If custom CSS hides something you need, run `lathe theme set t3-chat` on the server or press `Cmd+Option+A` / `Ctrl+Alt+A` to switch themes.

### Ask an agent

An agent running on the same machine as the server in **Full access** mode can restyle Lathe for you (for example, "give Lathe a solarized theme"). It publishes an [environment theme](#environment-themes) and switches connected web and desktop clients to it. Ask the agent to switch back to a built-in theme to undo. It can also arrange thread rows in the sidebar and the mobile thread list (for example, "put the branch on the top line and hide the project name"). Each device applies the layout once; your own later edits in **Settings → Appearance** (mobile: **Settings → Thread rows**) win.

## Environment themes

Environment themes come from the server serving your web app or the desktop app's local environment (or local [background service](./background-service.md) when the built-in local environment is off). Hosted `app.lathe.codes` and remote connections do not apply them.

Select a published theme in **Settings → Appearance** to track server updates, or **Duplicate** it for an independent editable copy.

Manage the server default from the CLI:

```bash
lathe theme set nightfall   # Set default and switch connected/reconnecting clients once
lathe theme clear           # Remove the default without changing current client themes
lathe theme show            # List the default and all published themes
```

### Publish a theme

Save an exported theme JSON into `~/.lathe/userdata/themes/` on the server (or `themes/` under your custom state directory). The filename sets the theme ID (e.g. `nightfall.json` → `lathe theme set nightfall`). Avoid reserved IDs (`system`, `light`, `dark`, or built-in theme IDs).

You can also use a minimal palette format—Lathe generates the remaining tokens:

```json
{
  "name": "Nightfall",
  "appearance": "dark",
  "canvas": "#1a1b26",
  "accent": "#7aa2f7",
  "colors": {
    "terminalSelection": "#292e42",
    "error": "#f7768e"
  }
}
```

Include an optional `css` string for [custom CSS](#custom-css). Write updates atomically (temp file + rename) so clients never read a partial file.

### Background image

Place a JPEG, PNG, or WebP file (up to 16 MB) next to a published theme file with the same base name (e.g. `nightfall.jpg` beside `nightfall.json`), or ask an agent to set one. Reference it in the theme's CSS:

```css
[data-workspace-area="conversation"] {
  background: var(--theme-background-image) center / cover no-repeat;
}
```

Delete the image file to remove it.
