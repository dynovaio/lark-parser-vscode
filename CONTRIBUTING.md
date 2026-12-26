# Contributing to Lark for Visual Studio Code

Thank you for your interest in contributing to **Lark for Visual Studio Code**! This guide covers setting up your local development environment, running the test suites, building the documentation portal, and submitting merge requests.

## 🚀 Development Environment

### Prerequisites

- **Node.js `22.17+`**
- **pnpm `12+`**
- **Python `3.11+`**
- **[`uv`][uv:homepage]** *(recommended for fast deterministic bundling of Python wheels)*

### Setup

```bash
# Clone the repository from GitLab
git clone https://gitlab.com/softbutterfly/open-source/lark-parser-vscode.git
cd lark-parser-vscode

# Install Node.js dependencies
pnpm install

# Bundle the pure-Python wheels into bundled/libs
pnpm run bundle:python

# Type-check, lint, and compile the extension
pnpm run check-types
pnpm run compile
```

### Launching in VS Code

1. Open the repository folder in Visual Studio Code.
2. Press **`F5`** to launch the **Extension Development Host**.
3. Open any `.lark` file (for example under `tests/syntaxes/`) to test syntax highlighting, diagnostics, tree views, and formatting interactively.

## 🧪 Running Tests & Quality Checks

The project uses a two-layer automated testing strategy:

```bash
# 1. Static type-checking, TypeScript linting, and Markdown linting
pnpm run check-types
pnpm run lint
pnpm run lint:docs

# 2. Layer 1: Fast headless unit & Python stdio bridge tests (< 1s)
pnpm run test:unit

# 3. Layer 2: Full VS Code Extension Host end-to-end tests
pnpm run test:e2e

# 4. Run full test suite with Cobertura/LCOV coverage report
pnpm run coverage
```

## 📚 Documentation Portal (MyST)

The documentation portal is built with **MyST (`mystmd` / Jupyter Book 2)**:

```bash
# Build static HTML documentation into _build/html
pnpm run docs:build

# Start live local preview server on 127.0.0.1
pnpm run docs:start
```

## 🏗️ Architecture Overview

- **Extension Client (`src/`)**: TypeScript VS Code extension bundled with `esbuild` (`dist/extension.js`). Manages Python `3.11+` discovery, LSP lifecycle, reactive configuration reloads, sidebar tree views (`Rules`, `Terminals`, and `Imports`), CodeLens navigation commands, and fallback formatting.
- **Bundled Language Server (`bundled/entrypoint.py`)**: Wraps [`lark-parser-language-server`][lsp:repository] (`v0.6.0`) communicating via JSON-RPC over `stdio`.
- **Fallback Formatter Bridge (`bundled/formatter_entrypoint.py`)**: Stateless JSON `stdin`/`stdout` bridge wrapping [`lark-parser-formatter`][formatter:repository] (`v0.3.0`) to provide full-document and range formatting whenever the LSP server is disabled or unavailable.

## 🔀 Merge Request Guidelines

1. Fork the [GitLab repository][repository:url] and create your feature or bugfix branch from `develop`.
2. Follow **Conventional Commits** (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `build:`, `ci:`, `chore:`) so automated Commitizen releases generate accurate semantic versions and changelogs.
3. Ensure `pnpm run check-types`, `pnpm run lint`, `pnpm run lint:docs`, and `pnpm run test:unit` pass before opening a Merge Request targeting `develop`.

## 📜 Code of Conduct

Please note that this project is released with a Contributor Code of Conduct. By participating in this project, you agree to abide by its terms.

[repository:url]: https://gitlab.com/softbutterfly/open-source/lark-parser-vscode
[lsp:repository]: https://gitlab.com/softbutterfly/open-source/lark-parser-language-server
[formatter:repository]: https://gitlab.com/softbutterfly/open-source/lark-parser-formatter
[uv:homepage]: https://docs.astral.sh/uv/
