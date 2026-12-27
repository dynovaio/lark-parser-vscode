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
codium --install-extension vscode-lark-parser-0.9.0.vsix
```

## Editing, Navigating & Refactoring Grammars

Open any file with the `.lark` extension (or an extensionless buffer starting with `// -*- mode: lark -*-`). The extension activates automatically and starts the Lark Language Server in the background using your Python `3.11+` interpreter and the pre-bundled Lark libraries.

- **Cross-file Go to Definition (`F12`)**: Hold `Ctrl` (`Cmd` on macOS) and click any rule, terminal, template parameter, or imported symbol (including stdlib imports such as `%import common.WS` or relative imports `%import .base.expr`) to jump directly to its declaration.
- **Find References (`Shift+F12`) & Inline CodeLens**: Click the **`N references`** CodeLens above any rule or terminal to inspect all usages across the workspace in VS Code's *Peek References* widget, or click **`overrides base.expr` / `extends base.expr`** to open the base definition.
- **Safe Multi-File Rename (`F2`)**: Place the cursor on a rule, terminal, template parameter, or tree alias and press `F2` to rename it consistently across all importing `.lark` files in your workspace.
- **Inspect definitions on hover**: Hover over any local or imported symbol to view its formatted rule body, modifiers (`inlined`, `conditionally inlined`, `pinned`, `declared`, or `imported`), and source grammar.
- **Code Folding**: Collapse multiline rules, `%import (...)` blocks, consecutive comment headers, or custom `// #region` ... `// #endregion` sections from the editor gutter.
- **Interactive Refactorings & Refactor Preview (`Ctrl+Shift+R`)**: Select any grammar fragment and open the Refactor menu (or right-click context menu) to extract a **Rule**, extract a **Terminal** (with live lexical validation and single vs all-literal replacement), extract rules into a new imported `.lark` file, or convert repeated patterns into parameterized templates. Choose **Preview in Refactor Preview...** to review every edit in VS Code's native diff preview before applying.
- **Browse Rules, Terminals, Imports, Tree Aliases & Nodes & Improvements**: Click the **Lark** icon in the Activity Bar to open the **Rules**, **Terminals**, **Imports**, **Tree Aliases & Nodes**, and **Improvements** panels:
  - Click any **Rule** or **Terminal** to reveal its definition in the active editor.
  - Expand any module in **Imports** (`common`, `.base`, etc.) and click an imported symbol to jump straight to its definition in the target grammar file.
  - Inspect emitted runtime AST nodes (`-> alias`, `rule`, `?rule`) with their arity and signature hints in **Tree Aliases & Nodes**, jump to any local or imported producer branch, or inspect inlined helpers (`_rule`) under the collapsed **Inlined Helpers (not emitted)** group.
  - Review suggestions in **Improvements**, click **Apply** (`$(wand)`) to apply them in one click (or open the name prompt for terminal extraction), click **Dismiss** (`$(close)`) to hide a suggestion for the current grammar, or click **Reset Dismissed Improvements** (`$(refresh)`) in the view title bar to restore hidden suggestions.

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
| **Lark: Extract Selection to Rule...** | `lark-parser.extractRule` | Extracts the active selection into a new lowercase rule definition with live name validation and optional Refactor Preview. |
| **Lark: Extract Selection to Terminal...** | `lark-parser.extractTerminal` | Extracts the active selection into a new uppercase terminal definition (optionally replacing all matching literals). |
| **Lark: Extract Rules to Imported Grammar File...** | `lark-parser.extractToFile` | Moves selected rules or terminals into a new `.lark` file and inserts the corresponding `%import` directive. |
| **Lark: Convert Rule to Parameterized Template...** | `lark-parser.convertToTemplate` | Converts a repeated rule pattern into a reusable parameterized Lark template. |
| **Lark: Reset Dismissed Improvements** | `lark-parser.resetDismissedImprovements` | Restores all dismissed improvement suggestions for the active grammar file. |
| **Lark: Show Railroad Diagram for Rule** | `lark-parser.showRailroadRule` | Opens the Railroad Diagram panel focused on the rule or terminal under the cursor. |
| **Lark: Show Railroad Diagram for All Rules** | `lark-parser.showRailroadAll` | Opens the Railroad Diagram panel showing all rules with live search filtering and export actions. |
| **Lark: Show Rule Dependency Graph** | `lark-parser.showDependencyGraph` | Opens the interactive rule and module dependency graph with recursive cycle and reachability inspection. |
| **Lark: Show LALR(1) State & Conflict Graph** | `lark-parser.showLalrGraph` | Opens the LALR(1) automaton state graph with item sets and shift/reduce or reduce/reduce conflict inspection. |
| **Lark: Open Live Playground** | `lark-parser.openPlayground` | Launches the interactive Live Playground with hybrid inline or linked native editor input, native error diagnostics, `Earley`/`LALR` selector, collapsible `Options ▾` popover, parse tree SVG, token stream, `_ambig` branch switcher, `Export ▾` menu, and **`+ Save as Test Case`** integrated with the native **Testing** explorer (`.vscode/lark-tests/<grammar>.json`). |
| **Lark: Generate Typed Python Transformer / Visitor...** | `lark-parser.generatePythonStubs` | Generates typed Python code (`Transformer`, `@v_args(inline=True)`, or `ast_utils.Ast` + `Visitor`) for the active grammar and opens it in a native Python editor. |
| **Lark: Export Standalone LALR(1) Parser (.py / .json)...** | `lark-parser.generateStandalone` | Exports a zero-dependency standalone Python LALR(1) parser (normal or compressed) or a pure-JSON `lark-lalr-v1` table. |
| **Lark: Generate Sample Sentences** | `lark-parser.generateSentences` | Opens the interactive Sample Sentence Generator with reproducible seeds, one-click Playground/Test Explorer actions, and Pytest/JSON exports. |
| **Lark: Debug Grammar Step-by-Step (LALR)** | `lark-parser.debugGrammar` | Launches the inline LALR(1) debugger (`lark-debug`) with gutter breakpoints in `.lark` files, `F10` token shift, `F11` micro shift/reduce, `Shift+F11` rule reduce, and `F5` continue. |
| **Lark: Debug Test Case (LALR)** | `lark-parser.debugTestCase` | Launches the inline LALR(1) debugger directly against a saved test case from the **Testing** explorer. |

## Virtual & Remote Workspaces

The extension automatically detects virtual workspaces (such as Remote Tunnels, SSH remotes, and browser-backed virtual file systems) and widens its document selector beyond local `file://` and `untitled:` schemes so syntax highlighting and language features remain available.
