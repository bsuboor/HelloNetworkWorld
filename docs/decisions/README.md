# Decision logs

**Author**: Bilal Suboor - Developer
**AI tool**: Claude - AI pair programmer / code generation
**Started**: December 2026

These files record every architecture and system design decision made while
building features 003, 004 and 005. There is one file per feature.

| Feature | Decision log | Branch |
|---------|--------------|--------|
| 003 Network Test Configuration | [003-network-test-config.md](003-network-test-config.md) | `feat/003-soft-delete-and-seeding` |
| 004 Network Test Execution | [004-network-test-execution.md](004-network-test-execution.md) | `feat/004-network-test-execution` |
| 005 Health Reporting | [005-health-reporting.md](005-health-reporting.md) | `feat/005-health-reporting` |

## How to read an entry

Each commit is one entry. An entry has the same five parts every time:

1. **Commit**: the commit message. Find its hash with `git log --oneline`.
   The last section of each file lists every hash for that feature.
2. **What was built**: the files and behaviour added in that commit.
3. **Why it was built this way**: the reasoning behind the main choices.
4. **Decisions**: each decision with its pros, its cons, and the alternatives
   that were rejected.
5. **How to check it**: commands or requests that prove the piece works.

## Rules that apply to all three features

- **The code was not compiled where it was written.** The AI workspace could
  not download the .NET SDK or NuGet packages. Every C# change must be checked
  with `dotnet build HNW.sln` and `dotnet test HNW.sln` on a developer machine
  or in CI before it is merged. The React code was built with `vite build`.
- **Nothing here was merged into `main`.** `build-and-push.yml` deploys on a
  push to `main` or `develop`, so all work stays on feature branches.
- **Items that wait on a team decision were left out**: the common front end
  for the Zscaler and VeloCloud tools, the Emerald deployment, feature 006
  (authentication) and feature 007 (network policy automation, stub only).
- **The specs in `kitty-specs/` are the source of requirements.** Where a spec
  and a work package disagree, the entry says which one was followed and why.
