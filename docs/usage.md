# Usage Guide

This guide walks through installing the extension, working with `.lark` grammars day to day, formatting files and selections, and using the extension's commands and views.

## Installing the Extension

### Visual Studio Code

1. Open the **Extensions** sidebar (`Ctrl+Shift+X` on Windows/Linux, `Cmd+Shift+X` on macOS).
2. Search for **`dynova.vscode-lark-parser`**.
3. Click **Install**.

Or from the terminal:

```bash
code --install-extension dynova.vscode-lark-parser
```

### VSCodium, Cursor, Windsurf & Open VSX Editors

Search for **`dynova.vscode-lark-parser`** in your editor's Extensions view, or download the `.vsix` package from [Open VSX](https://open-vsx.org/extension/dynova/vscode-lark-parser) or the [GitLab Releases page](https://gitlab.com/softbutterfly/open-source/lark-parser-vscode/-/releases) and install it via:

```bash
codium --install-extension vscode-lark-parser-0.5.0.vsix
```

## Editing & Navigating Grammars

Open any file with the `.lark` extension. The extension activates automatically and starts the Lark Language Server in the background using your Python `3.11+` interpreter and the pre-bundled Lark libraries.

- **Navigate to definitions**: Hold `Ctrl` (`Cmd` on macOS) and click any rule or terminal reference, or press `F12`.
- **Inspect definitions on hover**: Hover your cursor over any symbol to view its formatted rule body and modifiers (`inlined`, `conditionally inlined`, `pinned`, `declared`, or `imported`).
- **Browse Rules & Terminals**: Click the **Lark** icon in the Activity Bar to open the **Rules** and **Terminals** panels. Click any item to jump straight to its identifier.

## Formatting Grammars

### Format Full Document

- Open the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`) and run **`Format Document`**, or press `Shift+Alt+F` (`Shift+Option+F` on macOS).
- To format automatically every time you save a `.lark` file, add the following language-scoped setting to your VS Code `settings.json`:

```json
{
    "[lark]": {
        "editor.defaultFormatter": "dynova.vscode-lark-parser",
        "editor.formatOnSave": true
    }
}
```

### Format Selection (Range Formatting)

1. Select one or more lines covering the rules or directives you want to format.
2. Run **`Format Selection`** (`Ctrl+K Ctrl+F` / `Cmd+K Cmd+F`).
3. Only the top-level grammar items overlapping your selection are reformatted—directives and rules outside your selection remain untouched, while colon alignment still respects the surrounding file.

## Command Palette Actions

Open the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`) and type **`Lark`** to access:

| Command | ID | Description |
| :--- | :--- | :--- |
| **Lark: Show Logs** | `lark-parser.showLogs` | Opens the *Lark Parser Extension* output channel showing Python discovery details, bundled/environment package resolution, and server lifecycle events. |
| **Lark: Restart Language Server** | `lark-parser.restart` | Clears cached Python environment state and cleanly restarts the Lark Language Server process. |

## Virtual & Remote Workspaces

The extension automatically detects virtual workspaces (such as Remote Tunnels, SSH remotes, and browser-backed virtual file systems) and widens its document selector beyond local `file://` and `untitled:` schemes so syntax highlighting and language features remain available.
