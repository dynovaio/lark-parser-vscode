# Features

**Lark for Visual Studio Code** combines static grammar highlighting with live semantic intelligence and Concrete Syntax Tree (CST) formatting tailored specifically for Lark EBNF grammars.

## Syntax Highlighting & Markdown Injection

The extension ships a comprehensive TextMate grammar (`source.lark`) covering the complete Lark specification:

- **Rules & Modifiers**: Highlights rule identifiers, conditional inlining (`?`), token keeping (`!`, `!?`, `?!`), pinned rules, template parameters (`rule{a, b}:`), and numeric priorities (`rule.2:`).
- **Terminals**: Highlights terminal definitions (`TERMINAL:`), underscore-prefixed internal terminals (`_WS:`), template parameters (`TOKEN{A}:`), and signed priority specifiers (`TERM.-1:`).
- **Directives**:
  - `%import` with single symbols, `->` aliases, parenthesized multi-import lists `%import common (WS, NUMBER)` across multiple lines, and multi-dot relative paths (`%import .local.RULE`, `%import ..shared.WS`).
  - `%declare` supporting both uppercase terminals and lowercase abstract rules.
  - `%ignore`, `%override`, and `%extend` across single-line and multiline definitions.
- **Comments & Literals**:
  - Both C-style (`//`) and Python-style (`#`) line comments, including comments placed between multiline `|` alternatives without breaking rule scope highlighting.
  - Double-quoted strings with optional case-insensitive flags (`"select"i`), regular expressions (`/[a-z]+/imslux`) with protected `#` and `//` sequences inside patterns, character ranges (`"a".."z"`), exact/bounded repetitions (`~ 3`, `~ 1..4`), and backslash (`\`) line continuations.
- **Embedded Markdown Fenced Blocks**: Injects `source.lark` syntax highlighting directly inside ```` ```lark ```` code blocks within `.md` files.

## Language Server Intelligence (LSP)

Powered by **`lark-parser-language-server` (`v0.5.1`)**, the extension provides real-time IDE feedback over JSON-RPC `stdio`:

- **Diagnostics**: Immediate reporting of EBNF syntax errors, undefined rule or terminal references, duplicate definitions, and Lark grammar compilation errors.
- **Autocompletion**: Context-aware completion items for defined rules, terminals, imported symbols, and Lark directives.
- **Formatted Hover Cards**: Hovering over any rule or terminal displays a clean Markdown preview containing its formatted definition snippet, symbol kind, modifiers, and import origin.
- **Navigation**:
  - **Go to Definition** (`F12`): Jump directly to the declaration of any rule, terminal, or template parameter.
  - **Find References** (`Shift+F12`): Inspect every reference to a symbol across the grammar.
  - **Document Symbols**: Populates VS Code's native Outline view, Breadcrumbs, and `Ctrl+Shift+O` (`Cmd+Shift+O`) symbol picker.

## Activity Bar Views (`Rules` & `Terminals`)

The extension adds a dedicated **Lark** icon to the VS Code Activity Bar containing two synchronized tree views:

- **Rules**: Lists all grammar rules (`SymbolKind.Method`) in the active `.lark` editor.
- **Terminals**: Lists all terminal definitions (`SymbolKind.Constant`) in the active `.lark` editor.

Clicking any entry reveals and selects the symbol's identifier in the active editor. Both views stay synchronized automatically on startup, tab switches, and live edits, and clear cleanly when switching away from `.lark` files.

## Dual-Mode CST Formatting

Formatting is powered by **`lark-parser-formatter` (`v0.2.1`)**, a Concrete Syntax Tree formatter that preserves comments and guarantees semantic equivalence.

```mermaid
flowchart LR
    Editor["VS Code Format Document / Selection"] --> Check{"Is Lark Language Server running?"}
    Check -- "Yes (Default)" --> LSP["LSP Formatting Handler<br/>(lark-parser-language-server v0.5.1)"]
    Check -- "No (Disabled or Stopped)" --> Fallback["Fallback Formatting Provider<br/>(bundled/formatter_entrypoint.py)"]
    LSP --> Engine["lark-parser-formatter v0.2.1"]
    Fallback --> Engine
    Engine --> Config["FormatterConfig.discover()<br/>(.lark-formatter.toml / pyproject.toml)"]
```

- **Full Document & Range Formatting**: Supports both *Format Document* and *Format Selection* (formatting only the top-level rules overlapping your selection while aligning colons consistently with the rest of the file).
- **Seamless Fallback Provider**: If you disable the Language Server (`"lark.server.enabled": false`), the extension automatically activates its built-in fallback formatting provider so document and selection formatting continue working uninterrupted.
- **Syntax-Error Resilience**: If a grammar currently contains incomplete or invalid syntax while you are typing, formatting safely leaves the buffer untouched rather than corrupting your code.
