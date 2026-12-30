# Features

**Lark for Visual Studio Code** combines instant grammar highlighting and smart editing ergonomics with multi-file Language Server intelligence and Concrete Syntax Tree (CST) formatting tailored specifically for Lark EBNF grammars.

## Syntax Highlighting, Semantic Coloring & Editor Ergonomics

The extension pairs a comprehensive TextMate grammar (`source.lark`) with LSP Semantic Tokens (`semanticTokenScopes`) so every VS Code color theme renders rich semantic distinctions out of the box:

- **Rules & Modifiers**: Highlights rule identifiers, conditional inlining (`?`), token keeping (`!`, `!?`, `?!`), template parameters (`rule{a, b}:`), and numeric priorities (`rule.2:`).
- **Terminals**: Highlights terminal definitions (`TERMINAL:`), underscore-prefixed internal terminals (`_WS:`), template parameters (`TOKEN{A}:`), and signed priority specifiers (`TERM.-1:`).
- **Directives**:
  - `%import` with single symbols, `->` aliases (distinguishing uppercase terminal vs lowercase rule aliases), parenthesized multi-import lists `%import common (WS, NUMBER)` across multiple lines, and multi-dot relative paths (`%import .local.RULE`, `%import ..shared.WS`).
  - `%declare` supporting both uppercase terminals and lowercase abstract rules.
  - `%ignore`, `%override`, and `%extend` across single-line and multiline definitions.
- **Comments & Literals**:
  - Both C-style (`//`) and Python-style (`#`) line comments, including comments placed between multiline `|` alternatives without breaking rule scope highlighting.
  - Double-quoted strings with optional case-insensitive flags (`"select"i`), regular expressions (`/[a-z\/]+/imslux`) with dedicated `storage.modifier.flag.lark` flag scopes, character ranges (`"a".."z"`), exact/bounded repetitions (`~ 3`, `~ 1..4`), and backslash (`\`) line continuations.
- **Theme-Agnostic Semantic Highlighting**:
  - Distinguishes local template parameters (`x` inside `sep{x, delim}:`) from global rules, highlights tree node aliases (`-> node_name`), marks symbols imported from Lark's standard library (`common`, `unicode`, `python`, `lark`) with `defaultLibrary`, and differentiates `%declare` abstract declarations.
- **Smart Editing & Folding**:
  - Automatic indentation after multiline rule headers (`rule:`) and continuation alignment when pressing `Enter` on `| alternative` branches.
  - First-line mode detection (`// -*- mode: lark -*-` or `# -*- lark -*-`) for extensionless buffers.
  - AST-driven folding for multiline rules, terminals, `%override`/`%extend` blocks, grouped `%import` lists, comment blocks, and `#region` / `#endregion` or `// lark-fmt: off` / `// lark-fmt: on` markers (with static off-side folding fallback when the server is disabled).
- **Embedded Markdown Fenced Blocks**: Injects `source.lark` syntax highlighting directly inside ```` ```lark ```` code blocks within `.md` files.

## Multi-File Language Server Intelligence (LSP)

Powered by **`lark-parser-language-server` (`v0.9.1`)**, the extension indexes your workspace import graph alongside Lark's built-in standard grammars (`common.lark`, `unicode.lark`, `python.lark`, `lark.lark`) over JSON-RPC `stdio`:

- **Diagnostics, LALR(1) Validation & Static Linting**: Two-phase analysis separating fast syntax/semantic diagnostics (`lark.analysis.diagnosticsDebounce`, default `100 ms`) from static linting and improvement discovery (`lark.analysis.modelDebounce`, default `300 ms`). Supports `"earley"` (default), `"lalr"`, and `"both"` modes via `lark.analysis.parser` and custom entry points via `lark.analysis.startRules`, reporting undefined rule or terminal references, duplicate definitions, unresolved `%import` targets, unused imports or template parameters, unreachable symbols, regex collisions/shadowing, and LALR(1) shift/reduce or reduce/reduce conflicts (with `// lark-lint: disable-next-line` inline suppression). Dependent open files automatically re-validate when an imported `.lark` grammar changes.
- **Contextual Autocompletion**: Suggests stdlib and workspace module paths after `%import`, available exported symbols inside `%import common (...)` or after `common.`, local template parameters inside `rule{x, y}:`, rules, terminals, and directives.
- **Cross-File Hover Cards**: Hovering over any local or imported symbol displays a formatted Markdown preview containing its definition body, symbol kind, modifiers, and origin grammar file.
- **Navigation & Refactoring**:
  - **Go to Definition** (`F12`): Jump directly to the declaration of any local symbol, template parameter, workspace-imported symbol, or standard library definition (opening `common.lark` directly at `WS`, `NUMBER`, etc.).
  - **Find References** (`Shift+F12`): Locate every reference to a symbol across the entire workspace import graph.
  - **Rename Symbol** (`F2`): Safely rename rules, terminals, template parameters, and aliases across all importing `.lark` files in the workspace while enforcing Lark's lowercase-rule / uppercase-terminal lexical rules.
  - **Quick Fixes & Interactive AST Refactorings** (`Ctrl+.` / `Ctrl+Shift+R`): Auto-import undefined symbols from `common`/`unicode` or workspace modules, generate rule/terminal stubs, clean up unused imports/parameters/symbols, interactively extract selections into rules or terminals (with live lexical validation and occurrence scope choice), extract rules into a new imported `.lark` file, convert repeated patterns into parameterized templates, inline symbols or `%import` directives, left-factor common prefixes, and collapse module imports—with optional native VS Code **Refactor Preview**.
  - **Inline CodeLens**: Displays live cross-file reference counts (`N references`, clickable to open VS Code's *Peek References* view), inheritance origin links (`overrides base.expr` / `extends base.expr`), and actionable lightbulb improvement lenses (`💡 ...`, toggleable via `lark.codeLens.improvements.enabled`).
  - **Document Symbols**: Populates VS Code's native Outline view, Breadcrumbs, and `Ctrl+Shift+O` (`Cmd+Shift+O`) symbol picker.

## Activity Bar Views (`Rules`, `Terminals`, `Imports`, `Tree Aliases & Nodes` & `Improvements`)

The extension adds a dedicated **Lark** icon to the VS Code Activity Bar containing five synchronized tree views:

- **Rules**: Lists all grammar rules (`SymbolKind.Method`) in the active `.lark` editor.
- **Terminals**: Lists all terminal definitions (`SymbolKind.Constant`) in the active `.lark` editor.
- **Imports**: Displays a two-level hierarchy of every `%import` module (`stdlib`, resolved workspace filename, or `unresolved`) and its imported symbols (`WS`, `expr -> base_expr`). Clicking a module or symbol opens the target grammar file directly at its definition.
- **Tree Aliases & Nodes**: Lists the runtime AST nodes emitted by the grammar (`-> alias`, fixed `rule`, and conditional `?rule`) with arity and signature hints, expandable navigation across all local and imported producer branches, and a collapsed **Inlined Helpers (not emitted)** section for `_rule` wrappers.
- **Improvements**: Lists structural improvement suggestions from the Language Server (such as left-factoring common prefixes, extracting repeated literals into terminals, inlining bridge rules, collapsing imports, or converting patterns to templates). Supports inline **Apply** (`$(wand)`) and **Dismiss** (`$(close)`) actions, persists dismissed IDs per grammar in `workspaceState` (synchronized with server CodeLenses), and provides **Reset Dismissed Improvements** (`$(refresh)`) in the view title bar.

All five views stay synchronized automatically on startup, tab switches, configuration changes (`lark.grammar.importPaths`, `lark.analysis.*`, `lark.codeLens.improvements.enabled`), and live edits (aligned to `lark.analysis.modelDebounce`), and clear cleanly when switching away from `.lark` files.

## Visual Diagrams & Live Playground

- **Railroad (Syntax) Diagrams**: Render single-rule diagrams that automatically follow the cursor (with a *Pin rule* toggle) or full-grammar diagrams with live search filtering, toggles for terminals, parameterized template expansion, and imported symbols, inline expansion of nonterminal references, `Ctrl`/`Cmd`+click navigation to rule definitions, optional custom CSS (`lark.railroad.customCss`), and **SVG** / standalone **HTML** export.
- **Grammar Dependency & LALR(1) State Graphs**:
  - **Dependencies**: Directed rule and module dependency graph highlighting strongly connected recursive cycles (Tarjan SCCs) and unreachable symbols.
  - **LALR(1) States**: Interactive automaton graph displaying kernel/closure items (`•`), reductions, shift/reduce and reduce/reduce conflicts, rule filtering, and truncation notices controlled by `lark.graphs.maxLalrStates`.
  - Drag-and-drop node positioning persisted per grammar in `workspaceState` (with **Reset Layout**), zoom/pan controls, double-click jump to definition, and **SVG** / **Graphviz DOT** export.
- **Lark Live Playground & Parse Tree Inspector**:
  - Launch directly from the inline **`▶ Test Rule`** CodeLens (`lark.codeLens.playground.enabled`), editor title bar, editor context menu, or the **Rules** Activity Bar view.
  - Parse sample input against your live in-memory `.lark` buffer using either the compact inline input or a **linked native VS Code editor** (**`Open in Editor`** / **`Link…`** / **`Unlink`**) with full line numbers, multi-cursor, autocomplete, user keybindings, native `DiagnosticCollection` error squiggles, and live cursor status.
  - Streamlined controls with quick **`Start`** + segmented **`Earley | LALR`** selector, collapsible **`Options ▾`** popover (`Lexer`, `Ambiguity`, `Keep all tokens`, `Maybe placeholders`), **`+ Save as Test Case`** (prompted via native VS Code input box and persisted in `.vscode/lark-tests/<grammar>.json`), translucent error banners with **`Jump to error`** and expected token chips, **Parse Tree (SVG)** (compact/cluster layouts, vertical/horizontal directions, collapsible subtrees, conditional **`_ambig`** branch comparison, zoom `%`, and a single **`Export ▾`** menu for SVG/JSON/Graphviz DOT), **Token Stream** table, and **Pretty Text** output.
  - **Native VS Code Test Explorer Integration (`Testing`)**: Browse, filter, run individually or in batch, and inspect failures for all saved grammar test cases in `.vscode/lark-tests/*.json` with inline **`Open in Live Playground`**, **`Debug Test Case (LALR)`**, and **`Delete Test Case`** actions.
  - Click any parse tree node or token row to highlight its offset range in the input (inline or linked editor) and reveal its grammar definition.

## Code Generation, Sample Sentences & Interactive LALR(1) Debugger

- **Typed Python Transformer / Visitor Generator**: Run **`Lark: Generate Typed Python Transformer / Visitor...`** to produce `lark.Transformer`, `@v_args(inline=True)`, or `ast_utils.Ast` + `Visitor` skeletons directly into a Python editor.
- **Standalone LALR(1) Parser Export**: Run **`Lark: Export Standalone LALR(1) Parser (.py / .json)...`** to generate zero-dependency Python parsers (normal or compressed) or pure-JSON `lark-lalr-v1` tables (no `pickle`), with optional regeneration on save via `lark.codegen.standaloneOnSave`.
- **Sample Sentence Generator**: Generate reproducible seeded example inputs for any start rule, then send any sentence to **Live Playground**, save it to the **Testing** explorer, copy as **`@pytest.mark.parametrize`**, or export JSON.
- **Inline LALR(1) Step-by-Step Debugger (`lark-debug`)**: Set breakpoints in `.lark` rules, aliases, or terminals and press **`F5`** (no `launch.json` required) to step through **`F10`** (Token Shift), **`F11`** (Micro Shift/Reduce), **`Shift+F11`** (Rule Reduce), and **`F5`** (Continue) while inspecting the **Lookahead & Action**, **Value Stack**, **LR(1) State Stack**, and **Consumed Tokens**.

## Dual-Mode CST Formatting

Formatting is powered by **`lark-parser-formatter` (`v0.4.1`)**, a Concrete Syntax Tree formatter that preserves comments and guarantees semantic equivalence.

```mermaid
flowchart LR
    Editor["VS Code Format Document / Selection"] --> Check{"Is Lark Language Server running?"}
    Check -- "Yes (Default)" --> LSP["LSP Formatting Handler<br/>(lark-parser-language-server v0.9.1)"]
    Check -- "No (Disabled or Stopped)" --> Fallback["Fallback Formatting Provider<br/>(bundled/formatter_entrypoint.py)"]
    LSP --> Engine["lark-parser-formatter v0.4.1"]
    Fallback --> Engine
    Engine --> Config["FormatterConfig.discover()<br/>(.lark-formatter.toml / pyproject.toml)"]
```

- **Full Document & Range Formatting**: Supports both *Format Document* and *Format Selection* (formatting only the top-level rules overlapping your selection while aligning colons consistently with the rest of the file).
- **Formatting Suppression Ranges**: Supports `// lark-fmt: off` ... `// lark-fmt: on` (or `# lark-fmt: off` / `lark-formatter: off`) comment directives to preserve hand-aligned sections verbatim.
- **Seamless Fallback Provider**: If you disable the Language Server (`"lark.server.enabled": false`), the extension automatically activates its built-in fallback formatting provider so document and selection formatting continue working uninterrupted.
- **Syntax-Error Resilience**: If a grammar currently contains incomplete or invalid syntax while you are typing, formatting safely leaves the buffer untouched rather than corrupting your code.
