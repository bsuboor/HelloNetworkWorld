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

---

## Push 2: request validation and default ports

**Commit**: `feat(003): validate network test requests and resolve default ports`

### What was built

| File | Change |
|------|--------|
| `src/HNW.Api/Services/CronSchedule.cs` | New. Checks a 5-field cron expression and the 5-minute minimum interval. |
| `src/HNW.Api/Services/NetworkTestValidator.cs` | New. Destination, port and name rules, plus the default port table. |
| `src/HNW.Api/Services/NetworkTestService.cs` | `CreateAsync` and `UpdateAsync` validate first, trim text, and fill in the default port. All lookups go through one helper. |
| `tests/HNW.Api.Tests/` | New xUnit project with tests for both classes. |
| `HNW.sln` | Added the test project. |

Behaviour:

- An invalid request returns `400` with an RFC 7807 `ProblemDetails` body. The
  `detail` field lists every broken rule.
- `POST` with `"port": null` and a type that has a default (for example
  `OidcProvider`) stores the default port (443).
- `TcpPort`, `CustomTcp` and `DatabaseServer` have no default. A request
  without a port is rejected.

### Why it was built this way

The service stored whatever it was given. The spec needs server-side checks
for the destination (NFR-003-01), the port (NFR-003-02) and the schedule
(FR-003-09, NFR-003-03). The rules are pure functions with no database or
network use, so they live in two static classes that can be unit tested
without starting the API.

### Decisions

#### D7. Validation is a plain class called from the service

The work package allowed "FluentValidation or DataAnnotations". Neither was
used.

- Pros: no new package. Rules that involve two fields (port is required only
  for some service types) are simple `if` statements. Errors flow through the
  existing `BadRequestException` and `GlobalExceptionHandler`, so the response
  format matches every other error in the API.
- Cons: validation is not visible in Swagger the way attributes are. The
  service must remember to call it.
- Rejected, DataAnnotations attributes: cross-field rules need
  `IValidatableObject`, and the framework would return its own
  `ValidationProblemDetails` shape, which differs from the handler's shape.
- Rejected, FluentValidation: a new dependency for five rules, and its
  automatic ASP.NET integration package is deprecated.

#### D8. The cron check is custom code, with a limited syntax

Each field may use `*`, `*/N`, a number, a range `A-B`, a stepped range
`A-B/N`, or a comma list of those. Names such as `MON` or `JAN` are rejected.

- Pros: the UI only ever produces this subset. The parser is about 60 lines
  and every branch is unit tested. It gives a specific message per field.
- Cons: a valid cron expression that uses names is rejected. Custom parsers
  can have bugs that a mature library would not.
- Rejected, Quartz `CronExpression.IsValidExpression`: Quartz uses a 6 or 7
  field format with different day-of-week numbers, so the 5-field input would
  have to be converted before it could be checked. It also cannot answer "how
  far apart are the runs".
- Rejected, a library such as Cronos or NCrontab: a new dependency, and the
  interval check would still be custom.

#### D9. 6-field Quartz expressions are rejected outright

The existing React page sent 6-field expressions such as `0 */5 * * * ?`. The
spec (NFR-003-03) and the data model say "5-part standard cron; no seconds".
The spec was followed. The React page is fixed in a later push.

- Pros: one stored format. The database never mixes two formats.
- Cons: the old page cannot create tests until the later push lands.

#### D10. The interval check is conservative

It expands the minute and hour fields into sets and measures the smallest gap
between runs, including the gap across an hour boundary.

- Pros: it is exact for the minute and hour fields and never lets a schedule
  through that runs under 5 minutes apart.
- Cons: `*/7 * * * *` is rejected, because minute 56 to minute 0 is 4 minutes.
  That is correct by the rule but may surprise someone.
- Rejected, compare only the `*/N` step: `0,3 * * * *` has no step and would
  slip through.
- Rejected, ask a scheduler for the next 100 run times and measure them:
  needs a scheduler library in the validation path, and sampling is not proof.

#### D11. A schedule cannot restrict both day-of-month and day-of-week

Quartz.NET (feature 004) does not support both at once. Rejecting it here
means every stored expression can be scheduled.

- Cons: standard cron allows it. That case is rare.

#### D12. Destination rules

- IPv4 must be a strict dotted quad. `IPAddress.TryParse` was not used alone
  because it accepts `1` and `1.2`.
- IPv6 is checked with `IPAddress.TryParse`. Brackets and zone ids are
  rejected.
- A host name follows RFC 1123. A single label such as `mariadb` is allowed
  because in-cluster service names are valid targets.
- A scheme, a port or a path in the destination is rejected.
- The label pattern is anchored with `\z`. In .NET, `$` also matches before a
  trailing newline, so `abc\n.com` would have passed. This was found in
  review before the commit, and a test now covers it.
- Rejected, allow a full URL: the stored value would then carry its own port
  and scheme, which conflicts with the `Port` and `ServiceType` columns.
- Not done: blocking loopback or link-local addresses. The API has no
  authentication until feature 006, so anyone who can reach it can make the
  server probe an address of their choice. This is the purpose of the tool,
  but it should be reviewed when authentication is added.

#### D13. `DatabaseServer` requires a port

NFR-003-02 names only `TcpPort` and `CustomTcp` as requiring a port. The
default port table in the same spec lists `DatabaseServer` as "user
supplied". The table was followed, because there is no single correct
database port to fall back on.

#### D14. All errors are returned together in `detail`

- Pros: the user can fix everything in one attempt.
- Cons: `detail` is one string, so a client cannot map an error to a field.
- Rejected, an `errors` object keyed by field: `GlobalExceptionHandler` would
  need to change, and that file is shared by every feature.

#### D15. The test project lives in `tests/`, and uses xUnit

- Pros: `Containerfile.api` restores and publishes only
  `src/HNW.Api/HNW.Api.csproj` and copies only `src/HNW.Api` and
  `src/HNW.Data`. It never touches `HNW.sln`, so a new project in the solution
  cannot break the container build. CI already runs `dotnet test HNW.sln`, so
  the tests run on every pull request with no workflow change.
- Cons: the coding standards layout shows only `src/`. This adds a top-level
  folder.
- Rejected, `src/HNW.Api.Tests`: `build-and-push.yml` triggers on `src/**`, so
  a test-only change would start an image build.
- Rejected, NUnit or MSTest: no project convention existed. xUnit is the most
  common choice for ASP.NET Core.

#### D16. Lookups use a LINQ query, not `FindAsync`

`FindAsync` returns an entity that is already tracked without running a query,
so it can skip the soft delete filter. One helper, `FindOrThrowAsync`, now
does every lookup with `FirstOrDefaultAsync`.

- Cons: `FindAsync` can avoid a database round trip. That saving does not
  matter here.

### How to check it

```powershell
dotnet build HNW.sln
dotnet test HNW.sln
```

With the API running:

1. `POST /api/network-tests` with `"destination": "https://example.com"`
   returns 400.
2. `POST /api/network-tests` with `"cronExpression": "* * * * *"` returns 400
   and the detail says the schedule is too frequent.
3. `POST /api/network-tests` with `"serviceType": "OidcProvider"` and no port
   returns 201 with `"port": 443`.
