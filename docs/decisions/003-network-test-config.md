# Decision log: Feature 003, Network Test Configuration

**Author**: Bilal Suboor - Developer
**AI tool**: Claude - AI pair programmer / code generation
**Spec**: [`kitty-specs/003-network-test-config/spec.md`](../../kitty-specs/003-network-test-config/spec.md)
**Branch**: `feat/003-soft-delete-and-seeding`

See [README.md](README.md) for how to read an entry.

---

## Push 1: soft delete

**Commit**: `feat(003): soft delete for network test definitions`

### What was built

| File | Change |
|------|--------|
| `src/HNW.Data/Models/NetworkTestDefinition.cs` | Added `IsDeleted` (bool) and `DeletedAt` (nullable timestamp). |
| `src/HNW.Data/ApplicationDbContext.cs` | Added a global query filter on `NetworkTestDefinition`, plus matching filters on `NetworkTestResult` and `NetworkTestStateChange`. |
| `src/HNW.Data/Migrations/20261230210000_AddNetworkTestSoftDelete.cs` | New migration that adds the two columns. |
| `src/HNW.Data/Migrations/20261230210000_AddNetworkTestSoftDelete.Designer.cs` | Migration metadata, copied from the updated snapshot. |
| `src/HNW.Data/Migrations/ApplicationDbContextModelSnapshot.cs` | Added the two properties to the snapshot. |
| `src/HNW.Api/Services/NetworkTestService.cs` | `DeleteAsync` now marks the row as deleted. It used to remove the row. |

Behaviour: `DELETE /api/network-tests/{id}` still returns 204. The row stays in
the database with `IsDeleted = 1`. Every later read treats it as missing, so
`GET /api/network-tests/{id}` returns 404 for it.

### Why it was built this way

FR-003-05 asks for a soft delete. The worklog said the service did a hard
delete and that soft delete was deferred. A hard delete also removed every
result for that test, because the foreign key cascades. The project rule is
that results are never purged, so a hard delete broke that rule.

This change goes first because it is the only schema change in feature 003.
Features 004 and 005 read the same table. Landing the schema early means the
later features are written against the final table shape.

### Decisions

#### D1. Soft delete uses a flag column plus an EF Core global query filter

A global query filter is a rule set once in the `DbContext`. EF Core adds
`WHERE IsDeleted = 0` to every query on that entity.

- Pros: no query can forget the filter. The scheduler (004) and the reports
  (005) are safe by default.
- Cons: the filter is invisible at the call site. A developer who needs
  deleted rows must know to call `IgnoreQueryFilters()`.
- Rejected, filter in every query by hand: one forgotten `Where` would let the
  scheduler keep running a deleted test.
- Rejected, move deleted rows to an archive table: needs a second table and
  copy logic, and results would lose their foreign key target.
- Rejected, keep the hard delete: it purges result history.

#### D2. Two columns: `IsDeleted` and `DeletedAt`

- Pros: `IsDeleted` gives a simple filter. `DeletedAt` records when, which
  helps with support questions and a future clean-up job.
- Cons: the two columns can disagree if code sets only one of them.
- Rejected, `DeletedAt` alone (null means live): one column less, but the
  filter `DeletedAt IS NULL` is less obvious to read, and the earlier team
  feedback already named an `IsDeleted` column.

#### D3. Matching query filters on results and state changes

- Pros: history that belongs to a deleted test is hidden from every report
  without extra code. It also removes an EF Core warning about a filtered
  entity being the required end of a relationship.
- Cons: every query on results now joins to the definitions table. The join is
  on the primary key, so the cost is small.
- Rejected, no filter on the child tables: the cross-test state change list in
  feature 005 would show events for deleted tests.

#### D4. Deleting also sets `IsEnabled = false`

- Pros: a deleted test cannot be scheduled even by a query that bypasses the
  filter.
- Cons: if a restore feature is added later, it cannot know whether the test
  was enabled before it was deleted.
- Rejected, leave `IsEnabled` unchanged: it keeps the old state for a restore
  feature that is not in any spec.

#### D5. The migration was written by hand

The normal way is `dotnet ef migrations add`. That tool was not available in
the AI workspace, and it also needs a running MariaDB because `Program.cs`
calls `ServerVersion.AutoDetect`.

- Pros: no tool or database needed to produce it.
- Cons: a hand-written migration can drift from the model. EF Core 9 throws at
  startup if the snapshot does not match the model.
- How the risk was reduced: only two simple columns were added. The column
  types (`tinyint(1)`, `datetime(6)`) were copied from columns of the same C#
  type that `dotnet ef` generated earlier. The Designer file is a copy of the
  snapshot with only the class header changed.
- Rejected, leave the migration for a developer to generate: the branch would
  not start until someone ran the tool.
- Follow-up: run `dotnet ef migrations has-pending-model-changes --project src/HNW.Data --startup-project src/HNW.Api`.
  It must report no pending changes.

#### D6. No restore endpoint and no endpoint that lists deleted tests

- Pros: stays inside the spec. Less API surface to secure before feature 006.
- Cons: a deleted test can only be restored with SQL.
- Rejected, add `POST /api/network-tests/{id}/restore`: not in the spec.

### How to check it

```powershell
dotnet build HNW.sln
dotnet ef migrations has-pending-model-changes --project src/HNW.Data --startup-project src/HNW.Api
```

With the API running:

1. `POST /api/network-tests` to create a test. Note the `id`.
2. `DELETE /api/network-tests/{id}` returns 204.
3. `GET /api/network-tests/{id}` returns 404.
4. In MariaDB, `SELECT Id, IsDeleted, DeletedAt FROM NetworkTestDefinitions;`
   still shows the row, with `IsDeleted = 1`.
