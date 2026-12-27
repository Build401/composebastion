# Apps-first implementation and local verification

Verified on 9 October 2026. The implementation follows the apps-first plan: shared connection discovery and stable identities, additive schema and APIs, account personalization, scoped inventory/search/problems, Home and app details, responsive containers, and consolidated navigation. Existing deployment, recovery, terminal, and self-management protections remain covered by their regression suites. No production deployment was performed.

## Results

| Check | Result |
| --- | --- |
| Clean dependency install | `npm ci` succeeded with Node 24.19.0 and npm 11.19.0, within the repository's supported versions |
| Build and typecheck | All four workspaces passed; final web build/typecheck passed after responsive and accessibility refinements |
| Migration lint and OpenAPI | Passed; generated OpenAPI JSON and Markdown updated |
| Unit/regression suites | 1,468 passed: API 1,166, agent 33, web 102, shared 167 |
| New database/API integration cases | 10 passed, including additive/idempotent upgrade, same-name recreation, account isolation, grants, viewer restrictions, audit rollback, pagination, older unresolved failures, and configuration backup compatibility |
| Existing database integration cases | 137 passed; one baseline assertion failure, described below |
| Browser matrix | All 278 passed: Chromium desktop/mobile, Firefox critical desktop/mobile, and WebKit critical desktop/mobile |
| Product screenshots | All 32 refreshed; Home and Connections inspected visually, along with desktop/320px dark-mode Home |

The browser checks include two distinct hosts, shared counts and URL search, direct links, one-click external Open, clipboard success/failure, preference persistence, custom scopes, connection errors, keyboard tabs and focus restoration, and cards/list layouts at 1280px, 390px, and 320px in both themes. Existing deployment, recovery, lifecycle, permission, confirmation, and self-management workflows were exercised through the configured suites.

API/database checks used a disposable PostgreSQL 18 container and task-only data. Browser workflows used the repository's method-aware API fixtures against the local production build. They verify UI behavior and request contracts; discovery intentionally performs no external reachability probing.

## Baseline findings

The existing `githubDeploymentJobs.integration.test.ts` assertion at line 431 expects SQLSTATE `23503`; PostgreSQL returns `23001` when the existing restriction prevents deleting a stack with an unresolved binding. The same test reproduces the identical failure on unchanged `HEAD` code: eight cases pass and this one fails. The deletion remains blocked. No production behavior or existing assertion was changed to hide this failure.

The original workspace contains pre-existing duplicate source/migration/screenshot files and duplicate invalid `@types` directories. Validation used a separate copy of the canonical tracked files plus this implementation and a fresh `npm ci`, excluding those unrelated duplicates. Existing uncommitted work and duplicate files were preserved.

See [the user guide](apps-first.md), [the additive migration](../infra/postgres/046_app_access_preferences.sql), and [OpenAPI](openapi.md).
