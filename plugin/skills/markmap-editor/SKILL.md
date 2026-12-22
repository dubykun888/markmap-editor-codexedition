---
name: markmap-editor
description: Open or create editable Markdown mind maps with Markmap in Codex, switch between the map, Markdown preview and plain text, or explore a local outline beside the conversation. Use for Markmap or interactive mind map requests, including 脑图、思维导图 and 节点编辑.
license: LicenseRef-MITNC-1.0
---

# Markmap Editor

Use the user's current project as the workspace. A path mentioned in the request takes priority over recent files. To turn supplied material into a new map, use one Markdown H1, ATX subheadings and nested lists. Preserve source documents. Write a new UTF-8 Markdown file in the requested location when creation is requested, avoiding overwriting unrelated work. Otherwise, open an existing file or the studio.

## Desktop

Use the plugin's `open_markmap` tool when the host renders MCP Apps. Supply the absolute project directory as `workspace`, an optional existing `file` within it and, if requested, `mode` (`mindmap`, `markdown`, `text`) or `lang` (`zh`, `en`). For a demo use `sample` (`welcome`, `image-atlas`, `launch-map`) instead of `file`. Use `documents: true` only if asked to browse Documents. The panel handles editing and saving. Never send a node quotation as a chat message on the user's behalf.

## Browser fallback

If the host cannot render the panel, the user explicitly asks for the browser, or the MCP tool is missing, run the packaged Node.js 22.13+ launcher. Resolve the script relative to **this skill directory** and pass absolute paths as individual arguments. The working directory may differ from the installed plugin directory.

```text
node "<skill-directory>/../../scripts/markmap.mjs" --root "<absolute-project-directory>" --file "<file>" --mode mindmap
```

Omit `--file` to open the studio. For examples use `--sample image-atlas` instead. Additional requested directories use repeated `--root` arguments. Keep the process running during editing. Use the exact loopback URL printed on stdout in a visible in-app browser tab when available. Otherwise give the user a clickable local link. This URL grants local file access, so keep it private. Do not publish or tunnel it.

In a browser the quote button copies a branch for pasting. The editor has no autosave. If Codex edits the same file on disk, let the editor detect the change and preserve any unsaved draft. Never resolve conflicts by forcing a save without the user's decision.
