[![Community-Project][repository:banner]][dynova:homepage]

[![Visual Studio Marketplace Version][vsm:badge:version]][vsm:extension]
[![Visual Studio Marketplace Installs][vsm:badge:installs]][vsm:extension]
[![Open VSX Version][openvsx:badge:version]][openvsx:extension]
[![Open VSX Downloads][openvsx:badge:downloads]][openvsx:extension]
[![Apache 2.0 License][repository:badge:license]][repository:license]

[![Lark Language][badge:language]][lark:homepage]
[![Visual Studio Code][badge:tool]][vscode:homepage]
[![Codacy Grade Badge][codacy:grade]][codacy:dashboard]
[![Codacy Coverage Badge][codacy:coverage]][codacy:dashboard]
[![GitLab Pipeline Status][repository:pipeline]][repository:commits]

# Lark for Visual Studio Code

**Rich language support, LSP intelligence, and CST formatting for Lark grammar files in Visual Studio Code.**

The **Lark for Visual Studio Code** extension (`dynova.vscode-lark-parser`) brings complete IDE capabilities to [Lark][lark:homepage] grammar files (`.lark`), combining instant TextMate syntax highlighting with semantic analysis powered by [`lark-parser-language-server`][lsp:repository] and deterministic Concrete Syntax Tree (CST) formatting powered by [`lark-parser-formatter`][formatter:repository].

![Lark Syntax Highlighting and Diagnostics](./images/_lark_feature_sample_1.png)

![Lark Views and Navigation](./images/_lark_feature_sample_2.png)

## ✨ Features

- **Complete Syntax Highlighting**: Full TextMate grammar for `.lark` files and embedded ```` ```lark ```` fenced code blocks in Markdown:
  - Rule definitions (with `?`, `!`, `!?`, `?!` modifiers and `{...}` template parameters)
  - Terminal definitions (including template parameters and numeric priorities)
  - Directives (`%import` with relative multi-dot paths `..module`, `%ignore`, `%declare` for terminals and abstract rules, `%override`, `%extend`)
  - Both `//` and `#` comment styles, including comments between multiline `|` alternatives
  - Case-insensitive strings (`"..."i`), regular expressions (`/.../[imslux]` with dedicated flag scopes), character ranges (`"a".."z"`), repetition bounds (`~ 1..3`), and backslash line continuations
- **Multi-File Language Server Protocol (LSP) Intelligence**:
  - Cross-file `%import` resolution across standard Lark libraries (`common`, `unicode`, `python`, `lark`), relative modules (`.base`, `..shared`), and custom `lark.grammar.importPaths`
  - **Dual Earley / LALR(1) Validation & Two-Phase Analysis**: Real-time syntax, semantic, LALR(1) shift/reduce & reduce/reduce conflict diagnostics, and static linter diagnostics (with `// lark-lint: disable-next-line` inline suppression), context-aware autocompletion, and rich Markdown hover previews
  - **Quick Fixes, Interactive AST Refactorings & Refactor Preview** (`Ctrl+.` / `Ctrl+Shift+R`): Auto-imports, symbol stub generation, unused import/symbol cleanup, interactive rule/terminal extraction with custom name validation, extract rules to an imported `.lark` file, convert repeated patterns to parameterized templates, symbol inlining, left-factoring, and native VS Code *Refactor Preview*
  - Cross-file Go to Definition (`F12`), Find References (`Shift+F12`), and safe Rename Symbol (`F2`) across the entire workspace import graph
  - Inline **CodeLens** reference counts (`N references` opening Peek References), `%override` / `%extend` origin links, and lightbulb `💡` improvement suggestions (`lark.codeLens.improvements.enabled`)
  - Theme-agnostic **LSP Semantic Highlighting** (distinguishing template parameters `{x}`, tree aliases `-> node_name`, stdlib imports, and `%declare` abstract symbols) and **AST Folding Ranges** (including `#region` / `#endregion`)
- **Dedicated Activity Bar Views**:
  - **Rules**, **Terminals**, hierarchical **Imports**, **Tree Aliases & Nodes** (emitted `-> alias`, `rule`, and `?rule` runtime nodes with arity hints and producer branch navigation), and **Improvements** tree views in the Lark sidebar
- **Code Generation, Sample Sentences & Interactive LALR(1) Debugger**:
  - **Typed Python Stubs & Standalone LALR(1) Export**: Generate `Transformer`, `@v_args(inline=True)`, or `ast_utils.Ast` + `Visitor` skeletons directly into Python editors, and export standalone Python parsers or pure-JSON `lark-lalr-v1` tables (with optional `lark.codegen.standaloneOnSave`)
  - **Sample Sentence Generator**: Reproducible seeded sentence generation with one-click actions to open in **Live Playground**, save to the native **Testing** explorer, copy as **`@pytest.mark.parametrize`**, or export JSON
  - **Inline LALR(1) Debugger (`lark-debug`)**: Zero-dependency step-by-step parser debugging with `.lark` breakpoints, `F5` launch without `launch.json`, `F10` (Token Shift), `F11` (Micro Shift/Reduce), `Shift+F11` (Rule Reduce), LR(1) state/value stack inspection, and one-click debugging from **Testing** explorer cases
- **Interactive Visualizations & Live Playground**:
  - **Railroad (Syntax) Diagrams**: Single-rule (cursor-tracking with Pin/Unpin) and full-grammar diagrams with template expansion, inline nonterminal expansion, custom CSS (`lark.railroad.customCss`), and **SVG** / standalone **HTML** export
  - **Dependency & LALR(1) State Graphs**: Interactive layered DAGs with recursive cycle (SCC) and unreachable-symbol detection, LALR(1) automaton states and conflict inspection, persistent dragged node layouts, and **SVG** / **Graphviz DOT** export
  - **Lark Live Playground**: Parse live in-memory buffers or a linked native VS Code editor directly from the **`▶ Test Rule`** CodeLens or editor toolbar with Parse Tree SVG (compact/cluster, vertical/horizontal, **`_ambig`** branch switcher), Token Stream table, Pretty Text, **`+ Save as Test Case`** integrated with the native **VS Code Test Explorer**, and **`Export ▾`** menu (SVG / JSON / DOT)
- **Dual-Mode CST Formatting**:
  - Full-document (*Format Document*) and selection (*Format Selection*) formatting with comment preservation, `// lark-fmt: off` / `// lark-fmt: on` suppression blocks, colon alignment, and `%import` grouping/collapsing
  - Automatic fallback to the bundled formatter whenever the Language Server is disabled (`lark.server.enabled: false`) or unavailable
  - Project-first configuration discovery (`.lark-formatter.toml` > `[tool.lark.format]` in `pyproject.toml` > optional VS Code fallback settings `lark.format.*`)

## 🛠️ Requirements

- **Visual Studio Code `1.93.0` or higher** (or any Open VSX compatible editor such as VSCodium, Cursor, or Windsurf)
- **Python `3.11` or higher** available on your machine (via `lark.server.pythonPath`, the official VS Code Python extension, or system `PATH`)

All required Python libraries (`lark-parser-language-server` `0.9.1` and `lark-parser-formatter` `0.4.1`) are **pre-bundled inside the extension** as pure-Python wheels. No `pip`, `uv`, Poetry, or virtual environment setup is required for end users, and the extension works completely offline out of the box.

## 📦 Installation

### From Visual Studio Marketplace

1. Open Visual Studio Code and navigate to the **Extensions** view (`Ctrl+Shift+X` / `Cmd+Shift+X`).
2. Search for **`dynova.vscode-lark-parser`** (*Lark* by *Dynova*).
3. Click **Install** (or install directly from the [Visual Studio Marketplace ↗][vsm:extension]).

### From Open VSX Registry

Install **`dynova.vscode-lark-parser`** from your editor's built-in Extensions panel or directly from [Open VSX Registry ↗][openvsx:extension].

## ⚙️ Quick Configuration

Extension settings in VS Code `settings.json`:

```json
{
    "lark.server.enabled": true,
    "lark.server.pythonPath": "",
    "lark.server.arguments": [],
    "lark.server.trace": "off",
    "lark.grammar.importPaths": [],
    "lark.analysis.parser": "earley",
    "lark.analysis.startRules": ["start"],
    "lark.analysis.diagnosticsDebounce": 100,
    "lark.analysis.modelDebounce": 300,
    "lark.codeLens.references.enabled": true,
    "lark.codeLens.improvements.enabled": true
}
```

Formatting style rules are configured at the project level in **`.lark-formatter.toml`** or **`pyproject.toml`** (`[tool.lark.format]`) so your CLI, CI pipelines, and editor always produce identical output. Optional `lark.format.*` VS Code settings are also available as a **fallback only** when neither project file exists:

```toml
# .lark-formatter.toml
align_colons  = "trailing"
indent_width  = 4
column_limit  = 80
comment_style = "//"
group_imports = true
```

## 📚 Documentation

Full user guides covering all features, commands, Python resolution rules, and `.lark-formatter.toml` options are available on our [documentation portal ↗][docs:url].

## 📝 Release Notes

All notable changes across releases are documented in our [change log ↗][repository:changelog].

## 🤝 Contributing

Contributions, bug reports, and feature requests are welcome! Check our [contribution guidelines ↗][repository:contributing] and [open issues ↗][repository:issues] to get started.

## 👥 Contributors

See the list of contributors on our [contributors page ↗][repository:contributors].

## 📜 License

This project is licensed under the Apache-2.0 License. See the [LICENSE ↗][repository:license] file for details.

## ⚠️ Disclaimer

The Lark Parser community originally published syntax highlighting support in [Lark grammar syntax support ↗][upstream:marketplace] under the [Lark Parser GitHub organization ↗][upstream:github], initially authored by [Dirk Thomas ↗][upstream:author]. This extension builds upon that foundation and is independently maintained and expanded with full LSP and formatting support by [Dynova ↗][dynova:homepage] as an open-source community project.

[dynova:homepage]: https://dynova.io
[repository:banner]: https://gitlab.com/softbutterfly/open-source/open-source-office/-/raw/master/assets/dynova/dynova-open-source--banner--community-project.png
[repository:pipeline]: https://gitlab.com/softbutterfly/open-source/lark-parser-vscode/badges/master/pipeline.svg
[repository:commits]: https://gitlab.com/softbutterfly/open-source/lark-parser-vscode/-/commits/master
[repository:issues]: https://gitlab.com/softbutterfly/open-source/lark-parser-vscode/-/issues
[repository:contributors]: https://gitlab.com/softbutterfly/open-source/lark-parser-vscode/-/graphs/develop
[repository:changelog]: https://gitlab.com/softbutterfly/open-source/lark-parser-vscode/-/blob/develop/CHANGELOG.md
[repository:contributing]: https://gitlab.com/softbutterfly/open-source/lark-parser-vscode/-/blob/develop/CONTRIBUTING.md
[repository:license]: https://gitlab.com/softbutterfly/open-source/lark-parser-vscode/-/blob/develop/LICENSE
[repository:badge:license]: https://img.shields.io/badge/license-Apache%202.0-blue.svg

[docs:url]: https://softbutterfly.gitlab.io/open-source/lark-parser-vscode

[vsm:extension]: https://marketplace.visualstudio.com/items?itemName=dynova.vscode-lark-parser
[vsm:badge:version]: https://vsmarketplacebadges.dev/version-short/dynova.vscode-lark-parser.svg?label=VS%20Marketplace
[vsm:badge:installs]: https://vsmarketplacebadges.dev/installs-short/dynova.vscode-lark-parser.svg

[openvsx:extension]: https://open-vsx.org/extension/dynova/vscode-lark-parser
[openvsx:badge:version]: https://img.shields.io/open-vsx/v/dynova/vscode-lark-parser?label=Open%20VSX
[openvsx:badge:downloads]: https://img.shields.io/open-vsx/dt/dynova/vscode-lark-parser

[codacy:grade]: https://app.codacy.com/project/badge/Grade/dbab850f30e948a389f05c0126fddfd3
[codacy:coverage]: https://app.codacy.com/project/badge/Coverage/dbab850f30e948a389f05c0126fddfd3
[codacy:dashboard]: https://app.codacy.com/gl/softbutterfly/lark-parser-vscode/dashboard?utm_source=gl&utm_medium=referral&utm_content=&utm_campaign=Badge_grade

[badge:language]: https://img.shields.io/badge/Language-Lark-blue.svg
[badge:tool]: https://img.shields.io/badge/Tool-Visual%20Studio%20Code-blue.svg
[lark:homepage]: https://github.com/lark-parser/lark
[vscode:homepage]: https://code.visualstudio.com

[lsp:repository]: https://gitlab.com/softbutterfly/open-source/lark-parser-language-server
[formatter:repository]: https://gitlab.com/softbutterfly/open-source/lark-parser-formatter

[upstream:marketplace]: https://marketplace.visualstudio.com/items?itemName=dirk-thomas.vscode-lark
[upstream:github]: https://github.com/lark-parser/vscode-lark
[upstream:author]: https://github.com/dirk-thomas
