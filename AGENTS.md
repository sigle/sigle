# AGENTS.md

## Overview

Sigle is a decentralized Web3 blogging platform built as a pnpm monorepo with Next.js 16, an Effect API server, and Stacks blockchain integration. The repository uses Turbo for task orchestration and requires Node.js 26+ with pnpm 12.

## Architecture

```
sigle/
├── apps/
│   ├── sigle/          - Next.js frontend (port 3000)
│   ├── server/         - Effect API backend (port 3001)
│   └── docs/           - Astro + Fumadocs documentation
└── packages/
    └── sdk/            - Shared TypeScript SDK
```

## Key Commands

These commands should be run from the monorepo root.

```bash
# Install dependencies
pnpm install

# Build
pnpm build

# check (format, lint, typecheck)
pnpm vp check

# Run all tests
pnpm test

# Run all tests with coverage, reported in each package's coverage/ directory
pnpm test:coverage

# Run the website end-to-end tests (Playwright, see CONTRIBUTING.md)
pnpm e2e

# Sync vendored reference repositories (e.g., Effect)
pnpm repos:sync
```

### Single Test Execution

```bash
# Run single test file
cd apps/server && pnpm vp test run src/jobs/publish-draft.test.ts
```

### Server Development

```bash
# Start the API server and the website with hot reload, rebuilding the SDK on
# change. The server uses SQLite (apps/server/.data/sigle.db)
pnpm dev

# Create a Drizzle migration after changing src/db/schema.ts
cd apps/server && pnpm drizzle-kit generate --name <migration-name>

# Regenerate the SDK's API types after changing an API schema (needs the SDK built)
cd packages/sdk && pnpm codegen
```

## Vendored Repositories

This project vendors external repositories under `repos/` (gitignored):

- If `repos/effect` is missing or empty, run `pnpm repos:sync` to clone/update the vendored repositories
- Use vendored repositories as read-only reference material when working with related libraries
- Prefer examples and patterns from the vendored source code over generated guesses or web search results
- Do not edit files under `repos/` unless explicitly asked
- Do not import from `repos/` - application code should continue importing from normal package dependencies
- When writing Effect code, inspect `repos/effect/` for examples of idiomatic usage, tests, module structure, and API design. Treat it as the source of truth for Effect patterns.

## Code Style Guidelines

### TypeScript Conventions

- Use explicit types for function parameters and return values where it aids readability
- Avoid `any` - use `unknown` with type guards instead
- Use TypeScript inference for obvious types
- Prefer interfaces for object shapes, types for unions/primitives
- No explicit module boundary types required

### Naming Conventions

- **Files**: PascalCase for React components (`PublishDialog.tsx`), kebab-case for Next.js route files and other modules (`page-client.tsx`, `read-legacy-json.ts`); shadcn primitives in `components/ui/` keep their kebab-case names.
- **Variables/Functions**: camelCase (`userName`, `getPosts`)
- **Constants**: UPPER_SNAKE_CASE for config values, camelCase for others
- **Classes/Interfaces**: PascalCase
- **Booleans**: Prefix with `is`, `has`, `can` (`isLoading`, `hasAccess`)

## PR Requirements

1. Fork repository and branch from `main`
2. Pass checks: `pnpm vp check` (use `pnpm vp check --fix` to fix format and lint)
3. Don't break tests - include tests for bug fixes
4. Keep PRs isolated and focused

<!--VITE PLUS START-->

# Using Vite+, the Unified Toolchain for the Web

This project is using Vite+, a unified toolchain built on top of Vite, Rolldown, Vitest, tsdown, Oxlint, Oxfmt, and Vite Task. Vite+ wraps runtime management, package management, and frontend tooling in a single global CLI called `vp`. Vite+ is distinct from Vite, and it invokes Vite through `vp dev` and `vp build`. Run `vp help` to print a list of commands and `vp <command> --help` for information about a specific command.

Docs are local at `node_modules/vite-plus/docs` or online at https://viteplus.dev/guide/.

## Built-in Commands vs Scripts

`vp <name>` runs a built-in command. `vp run <name>` runs a `package.json` script or a `vite.config.ts` task. Scripts cannot overwrite built-ins, so `vp dev` and `vp run dev` may do different things. Check `package.json` and `vite.config.ts` first, and run `vp run <name>` when the project defines a script or task with that name.

## Running Scripts

Run TypeScript and JavaScript files with `vpx <file>`, for example `vpx ./scripts/seed.ts --dry-run`. It handles enums, decorators, JSX, and tsconfig `paths`, so do not add `tsx` or `ts-node` to run scripts. `vpx --watch <file>` reruns the file when a file it uses changes, in place of `tsx watch`. `vp node <file>` runs plain Node.js.

## Tool Versions

Run `vp toolchain` to show versions and relationships in the active Vite+
release. Add a tool name to select part of the graph. For example, run
`vp toolchain vite`. Use `--global` to ignore the local `vite-plus` package. Use
`vp why <package>` to show the package-manager dependency graph.

## Review Checklist

- [ ] Run `vp install` after pulling remote changes and before getting started.
- [ ] Run `vp check` and `vp test` to format, lint, type check and test changes.
- [ ] Check if there are `vite.config.ts` tasks or `package.json` scripts necessary for validation, run via `vp run <script>`.
- [ ] If setup, runtime, or package-manager behavior looks wrong, run `vp env doctor` and include its output when asking for help.

<!--VITE PLUS END-->
