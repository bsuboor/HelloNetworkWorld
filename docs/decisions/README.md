# Decision logs

**Author**: Bilal Suboor - Developer
**AI tool**: Claude - AI pair programmer / code generation
**Started**: December 2026

These files record every architecture and system design decision made while
building features 003, 004, 005 and the rest of 002. There is one file per
feature.

| Feature | Status | Decision log | Branch |
|---------|--------|--------------|--------|
| 003 Network Test Configuration | Built, waiting for review | [003-network-test-config.md](003-network-test-config.md) | `feat/003-soft-delete-and-seeding` |
| 004 Network Test Execution | In progress | [004-network-test-execution.md](004-network-test-execution.md) | `feat/004-network-test-execution` |
| 005 Health Reporting | Not started | Not written yet. It will be `005-health-reporting.md`. | `feat/005-health-reporting` (planned) |
| 002 Documentation Hub, remaining parts | Not started | Not written yet. It will be `002-documentation-hub.md`. | `feat/002-documentation-hub` (planned) |

The feature 003 log ends with a summary: the status of every requirement,
every known gap in one list, the rules it sets for later features, and the
commit hashes.

## How to read an entry

Each commit is one entry. An entry has the same five parts every time:

1. **Commit**: the commit message. Find its hash with `git log --oneline`.
   The last section of each file lists every hash for that feature.
2. **What was built**: the files and behaviour added in that commit.
3. **Why it was built this way**: the reasoning behind the main choices.
4. **Decisions**: each decision with its pros, its cons, and the alternatives
   that were rejected.
5. **How to check it**: commands or requests that prove the piece works.

## Rules that apply to every feature

- **Feature 004 onward: the C# code is built and tested in the AI workspace
  first**, on a copy of the repo, and again by the developer before each commit.
- **Feature 003 only: the C# code was not compiled where it was written.** The
  AI workspace could not download the .NET SDK or NuGet packages. Each piece
  was therefore built and tested by the developer before it was committed:
  `dotnet build HNW.sln` and `dotnet test HNW.sln` on a Windows machine with .NET 10, and a
  check in the running app against a local MariaDB 10.11. The React code is
  built with `vite build` and tested with `npm test` in the AI workspace and
  again on the developer machine. Push 1 of feature 003 is the one exception:
  it was committed first and built straight after.
- **One piece, one commit.** The developer reviews each piece before the
  commit is made. Review findings are recorded in the entry they changed.
- **Nothing here was merged into `main`.** `build-and-push.yml` deploys on a
  push to `main` or `develop`, so all work stays on feature branches.
- **Items that wait on a team decision were left out**: the common front end
  for the Zscaler and VeloCloud tools, the Emerald deployment, feature 006
  (authentication) and feature 007 (network policy automation, stub only).
- **The specs in `kitty-specs/` are the source of requirements.** Where a spec
  and a work package disagree, the entry says which one was followed and why.
