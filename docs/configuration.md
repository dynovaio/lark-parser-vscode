# Configuration Reference

**Lark for Visual Studio Code** separates **editor & language server settings** (configured in VS Code) from **grammar formatting style rules** (configured in `.lark-formatter.toml` or `pyproject.toml`).

## VS Code Extension Settings (`lark.*`)

Configure these options in your User, Remote, or Workspace `settings.json`:

| Setting | Type | Default | Scope | Description |
| :--- | :--- | :--- | :--- | :--- |
| `lark.server.enabled` | `boolean` | `true` | `window` | Enable the Lark Parser Language Server. When set to `false`, the server stops immediately and formatting automatically falls back to the bundled Lark Parser Formatter. |
| `lark.server.pythonPath` | `string` | `""` | `machine-overridable` | Explicit path to a Python `3.11+` executable. Leave empty to auto-detect from the VS Code Python extension or system `PATH`. |
| `lark.server.arguments` | `string[]` | `[]` | `machine-overridable` | Extra CLI flags passed to `lark-parser-language-server` (for example `["--log-level", "DEBUG"]`). |
| `lark.server.trace` | `"off" \| "messages" \| "verbose"` | `"off"` | `window` | Trace JSON-RPC traffic between VS Code and the Language Server in the *Lark Parser Extension Trace* output channel. |
| `lark.grammar.importPaths` | `string[]` | `[]` | `resource` | Additional search directories for resolving non-relative `%import` grammar modules (resolved relative to the workspace root or as absolute paths). |
| `lark.analysis.parser` | `"earley" \| "lalr" \| "both"` | `"earley"` | `resource` | Parser engine used for grammar validation and conflict diagnostics (`"earley"`, strict `"lalr"`, or dual `"both"`). |
| `lark.analysis.startRules` | `string[]` | `["start"]` | `resource` | Entry-point rule names used for reachability linting and LALR(1) validation. |
| `lark.analysis.diagnosticsDebounce` | `integer` | `100` | `window` | Debounce delay (ms) before fast syntax and semantic diagnostics run after edits. |
| `lark.analysis.modelDebounce` | `integer` | `300` | `window` | Debounce delay (ms) before full grammar linting, improvements, and symbol-model updates run after edits. |
| `lark.codeLens.references.enabled` | `boolean` | `true` | `window` | Show inline CodeLens reference counts (`N references`) and `%override` / `%extend` origin links above rules and terminals. |
| `lark.codeLens.improvements.enabled` | `boolean` | `true` | `window` | Show inline lightbulb `💡` CodeLens suggestions for grammar improvements above rules and literals. |
| `lark.codeLens.playground.enabled` | `boolean` | `true` | `window` | Show inline `▶ Test Rule` CodeLens actions above rules to launch the Live Playground. |
| `lark.railroad.followCursor` | `boolean` | `true` | `window` | Automatically update the single-rule Railroad Diagram panel as the editor cursor moves between rules and terminals. |
| `lark.railroad.expandTemplates` | `boolean` | `true` | `window` | Expand parameterized template calls (`rule{a, b}`) inline in Railroad Diagrams by default. |
| `lark.railroad.customCss` | `string` | `""` | `resource` | Optional workspace-relative path to a custom CSS stylesheet applied to Railroad Diagrams and standalone HTML exports. |
| `lark.playground.debounce` | `integer` | `150` | `window` | Debounce delay (ms) before re-parsing test input in the Lark Live Playground. |
| `lark.graphs.maxLalrStates` | `integer` | `250` | `window` | Maximum number of LALR(1) automaton states rendered at once in the LALR State Graph view. |
| `lark.codegen.standaloneOnSave` | `boolean` | `false` | `resource` | Automatically regenerate a standalone LALR(1) parser artifact whenever a `.lark` grammar file is saved. |
| `lark.codegen.standaloneFormat` | `"python" \| "python-compressed" \| "json"` | `"python"` | `resource` | Artifact format generated when `lark.codegen.standaloneOnSave` is enabled. |
| `lark.codegen.standaloneOutputPath` | `string` | `""` | `resource` | Workspace-relative file or directory path for automatic standalone parser generation on save. Leave empty to write beside the saved grammar. |
| `lark.format.*` | *various* | *see below* | `resource` | Optional fallback formatter settings used **only** when neither `.lark-formatter.toml` nor `[tool.lark.format]` in `pyproject.toml` is found in the file's directory hierarchy. |

- Changing any `lark.server.*` setting—or switching the active interpreter in the official Python extension (`ms-python.python`)—automatically reloads the server without restarting VS Code.
- Changing `lark.grammar.importPaths`, `lark.analysis.*`, or `lark.codeLens.*` updates the running Language Server dynamically via `workspace/didChangeConfiguration` and refreshes diagnostics, CodeLens, and the **Imports** / **Improvements** sidebar views in place.

## Python `3.11+` & Package Resolution Order

```mermaid
flowchart TD
    Start["Resolve Python 3.11+ Interpreter"] --> Step1{"1. lark.server.pythonPath set?"}
    Step1 -- "Yes & >= 3.11" --> Found["Selected Python 3.11+ Executable"]
    Step1 -- "No or < 3.11" --> Step2{"2. ms-python.python active env?"}
    Step2 -- "Yes & >= 3.11" --> Found
    Step2 -- "No or < 3.11" --> Step3{"3. python3 / python in system PATH?"}
    Step3 -- "Yes & >= 3.11" --> Found
    Step3 -- "None >= 3.11" --> Err["Log error in Lark Output Channel"]

    Found --> PkgCheck{"Are lark-parser-language-server >= 0.9.0\nand lark-parser-formatter >= 0.4.1\ninstalled in that environment?"}
    PkgCheck -- "Yes" --> UseEnv["Run packages from User Python Environment"]
    PkgCheck -- "No" --> UseBundled["Run pre-bundled wheels from bundled/libs\n(Offline, zero pip install)"]
```

1. **Interpreter discovery**:
   - **`lark.server.pythonPath`**: Checked first when non-empty.
   - **VS Code Python Extension (`ms-python.python`)**: Queries the active workspace interpreter (activating the Python extension on demand if installed).
   - **System `PATH`**: Probes `python3` and `python`.
2. **Library resolution**:
   - If the selected Python `3.11+` environment already contains final or compatible versions of both `lark-parser-language-server` (`>= 0.9.0`) and `lark-parser-formatter` (`>= 0.4.1`), those environment packages are used (pre-release `.devN` builds below a required final release automatically fall back to the bundled stable wheel).
   - Otherwise, the extension transparently executes the pure-Python wheels pre-bundled inside `bundled/libs`—requiring zero network access and zero `pip` installation.

## Formatter Configuration (`.lark-formatter.toml`, `pyproject.toml` & `lark.format.*` Fallback)

Both the Language Server and the offline fallback formatter resolve formatting configuration with the same strict precedence order, keeping VS Code, the `lark-format` CLI, and CI pipelines aligned:

### Configuration Discovery Precedence

Starting from the directory of the `.lark` file being formatted (or the workspace root for unsaved `untitled:` buffers), the formatter walks up parent directories looking for:

1. **`.lark-formatter.toml`**
2. **`[tool.lark.format]`** inside **`pyproject.toml`**
3. **VS Code fallback settings (`lark.format.*`)** — applied **only** when neither project TOML file exists

Standard VS Code editor indentation settings (`editor.tabSize`, `editor.insertSpaces`, and `files.insertFinalNewline`) are automatically applied on top of the resolved configuration.

### Inline Formatting Suppression Directives

To keep hand-formatted blocks untouched while formatting the rest of a file, wrap them with `lark-fmt: off` and `lark-fmt: on` comments (using either `//` or `#`, or `lark-formatter: off/on`):

```lark
// lark-fmt: off
matrix_row: "[" NUMBER "," NUMBER "," NUMBER "]"
// lark-fmt: on
```

### Example `.lark-formatter.toml`

```toml
align_colons                        = "trailing"
grouped_alignments                  = false
align_labels                        = true
align_first_tokens                  = false
align_pipes_with_colon              = false
column_limit                        = 80
wrap_long_lines                     = false
allow_short_rules_on_a_single_line  = false
allow_short_blocks_on_a_single_line = false
min_empty_lines                     = 1
max_empty_lines_to_keep             = 1
comment_style                       = "//"
lift_inline_comments                = true
align_trailing_comments             = true
reflow_comments                     = false
group_imports                       = true
collapse_imports                    = true
group_ignores                       = true
```

### Example `pyproject.toml`

```toml
[tool.lark.format]
align_colons  = "trailing"
column_limit  = 88
comment_style = "//"
group_imports = true
group_ignores = true
```

### Supported Formatter Options

| Option | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `align_colons` | `"none" \| "trailing" \| "hanging"` | `"trailing"` | Controls how the `:` separator is positioned relative to rule and terminal names. |
| `grouped_alignments` | `bool` | `false` | Compute colon alignment per blank-line/comment-separated group rather than globally across the file. |
| `indent_width` | `int` | `4` | Spaces per indentation level (overridden in VS Code by `editor.tabSize`). |
| `use_tab` | `bool` | `false` | Indent with hard tabs `\t` instead of spaces (overridden in VS Code by `editor.insertSpaces`). |
| `tab_width` | `int` | `4` | Visual width of a tab character when `use_tab = true`. |
| `min_empty_lines` | `int` | `1` | Minimum blank lines enforced between top-level definitions. |
| `max_empty_lines_to_keep` | `int` | `1` | Maximum consecutive blank lines preserved between rules. |
| `column_limit` | `int` | `80` | Soft line-width limit guiding multiline expansion and wrapping. |
| `wrap_long_lines` | `bool` | `false` | Wrap long expansion sequences exceeding `column_limit` with `\` line continuations. |
| `allow_short_rules_on_a_single_line` | `bool` | `false` | Keep simple single- or multi-branch rules on one line when they fit within `column_limit`. |
| `single_line_overrules_hanging_colon` | `bool` | `false` | Keep short rules on one line even when `align_colons = "hanging"`. |
| `allow_short_blocks_on_a_single_line` | `bool` | `false` | Collapse short parenthesized groups `( ... )` onto a single line. |
| `align_labels` | `bool` | `true` | Vertically align `-> alias` labels across the alternatives of a rule. |
| `align_first_tokens` | `bool` | `false` | Align the first token after `\|` to the column of the first token on the opening line. |
| `align_pipes_with_colon` | `bool` | `false` | Vertically align continuation `\|` pipes under the rule's `:` colon. |
| `comment_style` | `"//" \| "#"` | `"//"` | Output prefix emitted for comments (`//` or `#`; both styles are always parsed on input). |
| `lift_inline_comments` | `bool` | `true` | Promote trailing inline comments to a leading comment line above the rule, alternative, or directive. |
| `align_trailing_comments` | `bool` | `true` | Vertically align trailing comments across consecutive lines when `lift_inline_comments = false`. |
| `reflow_comments` | `bool` | `false` | Reflow consecutive standalone comment lines to fit within `column_limit`. |
| `group_imports` | `bool` | `true` | Sort `%import` directives alphabetically by path, placing relative imports (`.`, `..`) first. |
| `collapse_imports` | `bool` | `true` | Merge comment-free, non-aliased `%import` directives sharing a path into `%import path (A, B)`. |
| `group_ignores` | `bool` | `true` | Collect all `%ignore` directives at the bottom of the file with no blank lines between them. |
