# Usage Guide

This guide walks through installing the extension, navigating and refactoring multi-file `.lark` grammars, formatting files and selections, and using the extension's commands and views.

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
codium --install-extension vscode-lark-parser-0.6.0.vsix
```

## Editing, Navigating & Refactoring Grammars

Open any file with the `.lark` extension (or an extensionless buffer starting with `// -*- mode: lark -*-`). The extension activates automatically and starts the Lark Language Server in the background using your Python `3.11+` interpreter and the pre-bundled Lark libraries.

- **Cross-file Go to Definition (`F12`)**: Hold `Ctrl` (`Cmd` on macOS) and click any rule, terminal, template parameter, or imported symbol (including stdlib imports such as `%import common.WS` or relative imports `%import .base.expr`) to jump directly to its declaration.
- **Find References (`Shift+F12`) & Inline CodeLens**: Click the **`N references`** CodeLens above any rule or terminal to inspect all usages across the workspace in VS Code's *Peek References* widget, or click **`overrides base.expr` / `extends base.expr`** to open the base definition.
- **Safe Multi-File Rename (`F2`)**: Place the cursor on a rule, terminal, template parameter, or tree alias and press `F2` to rename it consistently across all importing `.lark` files in your workspace.
- **Inspect definitions on hover**: Hover over any local or imported symbol to view its formatted rule body, modifiers (`inlined`, `conditionally inlined`, `pinned`, `declared`, or `imported`), and source grammar.
- **Code Folding**: Collapse multiline rules, `%import (...)` blocks, consecutive comment headers, or custom `// #region` ... `// #endregion` sections from the editor gutter.
- **Browse Rules, Terminals & Imports**: Click the **Lark** icon in the Activity Bar to open the **Rules**, **Terminals**, and **Imports** panels:
  - Click any **Rule** or **Terminal** to reveal its definition in the active editor.
  - Expand any module in **Imports** (`common`, `.base`, etc.) and click an imported symbol to jump straight to its definition in the target grammar file.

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

### Format Selection (Range Formatting) & Suppression Comments

1. Select one or more lines covering the rules or directives you want to format.
2. Run **`Format Selection`** (`Ctrl+K Ctrl+F` / `Cmd+K Cmd+F`).
3. Only the top-level grammar items overlapping your selection are reformatted—directives and rules outside your selection (as well as regions wrapped in `// lark-fmt: off` ... `// lark-fmt: on`) remain untouched, while colon alignment still respects the surrounding file.

## Command Palette Actions

Open the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`) and type **`Lark`** to access:

| Command | ID | Description |
| :--- | :--- | :--- |
| **Lark: Show Logs** | `lark-parser.showLogs` | Opens the *Lark Parser Extension* output channel showing Python discovery details, bundled/environment package resolution, and server lifecycle events. |
| **Lark: Restart Language Server** | `lark-parser.restart` | Clears cached Python environment state and cleanly restarts the Lark Language Server process. |

## Virtual & Remote Workspaces

The extension automatically detects virtual workspaces (such as Remote Tunnels, SSH remotes, and browser-backed virtual file systems) and widens its document selector beyond local `file://` and `untitled:` schemes so syntax highlighting and language features remain available.
