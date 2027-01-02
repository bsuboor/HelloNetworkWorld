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
- Result (added at wrap-up): EF Core 9 already makes this check when
  `Migrate()` runs at startup, and stops with an error if the snapshot and
  the model differ. The API started cleanly against MariaDB 10.11 and applied
  the migration. The risk named above did not occur, and the separate command
  was not needed.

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

---

## Push 3: React tests page matches the API

**Commit**: `fix(003): tests page sends 5-field cron and matches the API contract`

### What was built

| File | Change |
|------|--------|
| `src/HNW.WebClient/src/pages/TestsPage.jsx` | The form and the table now use the same field names and formats as the API. |

Before this commit, creating a test from the page always failed:

- The cron presets were 6-field Quartz expressions (`0 */5 * * * ?`). Push 2
  made the API reject those.
- The form sent `host`. The API expects `destination`.
- The table read `t.host` and `t.lastResult.passed`. The API returns
  `destination` and `latestResult.isSuccess`.
- A 400 from the API was not shown anywhere, so a failed save looked like
  nothing happened.

Changes:

- Cron presets are 5-field (`*/5 * * * *`, `0 * * * *`, and so on).
- The form field is `destination`, and the payload contains only fields the
  API accepts.
- The port may be left empty when the service type has a default. The page
  then sends `null` and the API applies the default.
- Default ports for SMTP (587) and LDAP (636) now match the spec table.
- The API's `ProblemDetails.detail` is shown in a red alert inside the form.
- The status badge has a "Pending" state for a test that has never run.
- The delete prompt no longer says history is removed, because push 1 made
  delete a soft delete.

### Why it was built this way

This is a targeted repair so the page works again. It is not the full cron
builder from FR-003-08. That builder (frequency selector, time picker, day
checkboxes) is a later push. Fixing the contract first gives a working page
to test the API against.

### Decisions

#### D17. Cron schedules are in UTC

The form states "Times are in UTC". This is a rule for the whole system, not
only a label.

- Binding on feature 004: the Quartz trigger must set the time zone
  explicitly with `.InTimeZone(TimeZoneInfo.Utc)`. It must not rely on the
  server's local time zone.
- Pros: a schedule runs at the same moment on a developer laptop (Pacific
  time) and in an OpenShift container (UTC). The meaning of a stored
  expression does not depend on where the server runs or how it is configured.
- Cons: a user in BC must convert. BC keeps Pacific time at UTC-7 all year, so
  the conversion is always "add 7 hours": daily at 08:00 Pacific is 15:00 UTC.
- Rejected, server local time: the same expression would run at different
  times in different environments.
- Rejected, a time zone column per test: a schema change and extra UI that no
  spec asks for.
- Rejected, convert browser local time to UTC in the form: the same stored
  schedule would be entered and read differently by users whose browsers are
  set to different time zones, and any client other than this page would
  still need a stated rule.
- Follow-up: results are stored as UTC and shown in the browser's local time.
  The cron builder push should repeat the UTC note next to its time picker.
- **Updated in push 9 (D59).** Storage and scheduling stay in UTC, and that
  part of this decision is unchanged. What changed is entry. This decision
  rejected converting local time to UTC in the form, because users in
  different time zones would enter and read the same schedule differently.
  That objection was about the browser's time zone. The cron builder offers
  entry in one fixed zone, BC time (UTC-7), which is the same for every user,
  so the objection does not apply to it. The browser's time zone is still
  never used.

#### D18. Targeted fix now, full cron builder later

- Pros: a small diff that is easy to review. The page works one push earlier.
- Cons: the "Custom" option still has a text box for a raw cron expression.
  `CODING_STANDARDS.md` section 8 says users should never type raw cron. The
  page breaks that rule until the builder push replaces the text box.
- Rejected, build the full builder in this commit: it would mix a bug fix with
  a new feature in one commit.

#### D19. The Timeout and Description inputs were removed

The API has no fields for them. The values were silently dropped on save.

- Pros: the form no longer accepts input that is thrown away.
- Cons: two inputs from the original scaffold are gone.
- Rejected, add `TimeoutMs` and `Description` columns: a schema change that no
  spec asks for. The probe timeout is one global setting
  (`Probe:TimeoutSeconds`, NFR-004-01).

#### D20. An empty port is sent as `null`

- Pros: the API stays the single place that decides the stored port.
- Cons: the default port table now exists twice, in `NetworkTestValidator.cs`
  and in `SERVICE_TYPES` in this file. The two can drift.
- Rejected, an endpoint that returns the service types and their default
  ports: the right long-term fix, but a new endpoint for an 11-row table that
  rarely changes.

#### D21. API errors are shown inside the form

One helper, `apiErrorMessage`, reads `detail` from an RFC 7807 response, then
falls back to the framework's `errors` object, then to the network error.

- Cons: the message is one block of text at the top of the form. It is not
  placed next to the field that caused it (see D14).

#### D22. The "enabled" checkbox only shows when editing

`CreateNetworkTestRequest` has no `IsEnabled` field, so a new test is always
enabled. The old "Enable test immediately" checkbox did nothing on create.

- Rejected, add `IsEnabled` to the create request: a contract change for a
  case the toggle button already covers.

### Known gaps after this push

- The **Run** button calls `POST /api/network-tests/{id}/run-now`, which does
  not exist until feature 004.
- The **History** dialog calls the results endpoint, which does not exist
  until feature 005. It still reads `r.passed` and is fixed there.
- `src/api/networkTestsApi.js` reads `window.__env__` when the module loads,
  which is before `main.jsx` has fetched `/config.json`. The base URL is
  therefore always `http://localhost:5200`. This works for local development
  and fails in a deployed container. It is not fixed in this commit.

### How to check it

`npx vite build` passed. The build proves the page compiles. It does not
prove the form works, so check it in a browser:

1. Start the API (`dotnet run --project src/HNW.Api`) and the client
   (`npm run dev` in `src/HNW.WebClient`).
2. Open `http://localhost:5175/tests` and click **+ Add Test**.
3. Choose "OIDC Provider". The port fills with 443.
4. Enter `common-sso.justice.gov.bc.ca`, keep "Every 15 minutes", and save.
   The test appears in the table with a "Pending" badge.
5. Add another test with the host `https://example.com`. The form shows the
   API's error message and stays open.

---

## Push 4: paged list endpoint

**Commit**: `feat(003): paginate GET /api/network-tests`

### What was built

| File | Change |
|------|--------|
| `src/HNW.Api/DTOs/PagedResult.cs` | New. `PagedResult<T>` response envelope and the `Paging` rules. |
| `src/HNW.Api/Services/INetworkTestService.cs` | `GetAllAsync` takes `page` and `pageSize` and returns a `PagedResult`. |
| `src/HNW.Api/Services/NetworkTestService.cs` | `GetAllAsync` counts the rows, then loads one page. |
| `src/HNW.Api/Controllers/NetworkTestsController.cs` | `GetAll` reads `?page=` and `?pageSize=` from the query string. |
| `tests/HNW.Api.Tests/PagingTests.cs` | New unit tests for the rules and the page maths. |
| `src/HNW.WebClient/src/api/networkTestsApi.js` | `getNetworkTestsPage` fetches one page. `getNetworkTests` walks every page and still returns an array. |

**This is a breaking change to the response shape.** `GET /api/network-tests`
used to return a JSON array. It now returns an object:

```json
{
  "items": [ { "id": "...", "name": "..." } ],
  "page": 1,
  "pageSize": 50,
  "totalCount": 3,
  "totalPages": 1,
  "hasNextPage": false
}
```

- `page` defaults to 1. `pageSize` defaults to 50. The largest `pageSize` is 200.
- A value outside the allowed range returns 400.
- The React pages were updated in this same commit. `TestsPage.jsx` and
  `DashboardPage.jsx` did not change, because `getNetworkTests` still gives
  them an array.

### Why it was built this way

FR-003-01 asks for a paginated list. The endpoint returned every row. Each
row also triggers a lookup of its latest result, so an unbounded list means
an unbounded `IN (...)` clause. A page limit puts a ceiling on both.

### Decisions

#### D23. The response is an envelope object, not an array with headers

- Pros: the totals travel with the data, so a client needs no extra request
  to know how many pages exist. Feature 005 needs the same thing for result
  history (FR-005-01), so one shared type serves both.
- Cons: every consumer of the old array breaks and must be updated.
- Rejected, keep the array and put the total in an `X-Total-Count` header: no
  breaking change, but the browser can only read that header across origins
  if CORS exposes it. Local development is cross-origin (5175 to 5200), so
  `Program.cs` would need a CORS change, and a forgotten header fails
  silently.
- Rejected, leave the list unpaged: does not meet FR-003-01.

#### D24. Page-number paging (`page` and `pageSize`), not a cursor

- Pros: simple to call and to reason about. A client can jump to any page.
  It is the format FR-005-01 already uses for results.
- Cons: the database still reads and discards the skipped rows, so deep pages
  get slower. A row added or deleted between two requests can shift a row
  onto the next page.
- Rejected, cursor (keyset) paging: stable and fast at any depth, but harder
  to use and not needed for a table that holds tens of rows.

#### D25. Out-of-range values return 400, they are not silently clamped

- Pros: a client that asks for 1000 rows learns that it got an error. With
  clamping it would receive 200 rows and might believe that was everything.
- Cons: a careless client gets an error where clamping would have worked.

#### D26. Default page size 50, maximum 200, maximum page number 100,000

- 50 covers any realistic number of tests in one request.
- 200 bounds the latest-result lookup to 200 ids.
- The page cap keeps `(page - 1) * pageSize` far inside the range of `int`,
  so the row offset cannot overflow. A unit test covers the largest case.
- Cons: the numbers are judgement calls, not measured limits.

#### D27. Ordering is `CreatedAt` descending, then `Id`

- Pros: two rows with the same `CreatedAt` always sort the same way. Without
  a tie-breaker a row could appear on two pages or on none.
- Cons: `Id` is a random GUID, so the tie-break order has no meaning. It only
  needs to be stable.

#### D28. The shared types live in `src/HNW.Api/DTOs/`

`CODING_STANDARDS.md` section 4 lists a `DTOs/` folder, but the existing DTOs
sit inside `INetworkTestService.cs`.

- Pros: `PagedResult<T>` is used by more than one service, so it does not
  belong in one service's file. The new file follows the documented layout.
- Cons: DTOs now live in two places.
- Rejected, move the existing DTOs into `DTOs/` as well: a refactor of code
  that works, in a commit about something else.

#### D29. The React client loads every page and keeps giving the pages an array

- Pros: the tests table and the dashboard need all tests at once (the
  dashboard counts them). Neither page had to change, so the risk of a
  regression is low.
- Cons: the browser still loads every test, so paging protects the API
  contract more than it reduces work today. Above 200 tests the client makes
  one request per 200.
- Rejected, a pager control under the tests table: real server-side paging in
  the UI, but the dashboard would still need the full list, and the page
  count today is one.
- Safety: the page walk stops after 50 pages (10,000 tests) so a bad
  `hasNextPage` value can never loop forever.

#### D30. The total is a separate `COUNT` query

- Cons: two queries per request, and the count can be one off if a row is
  added between them.
- Rejected, one query with a window function (`COUNT(*) OVER ()`): EF Core
  cannot express it in LINQ without raw SQL.

### How to check it

```powershell
dotnet build HNW.sln
dotnet test HNW.sln
```

`npx vite build` passed. With the API and the client running:

1. `GET /api/network-tests` returns the object shown above.
2. `GET /api/network-tests?page=1&pageSize=1` returns one item, and
   `hasNextPage` is true when more than one test exists.
3. `GET /api/network-tests?pageSize=500` returns 400.
4. `GET /api/network-tests?page=0` returns 400.
5. `http://localhost:5175/tests` and `http://localhost:5175/` still list the
   tests.

---

## Push 5: no emojis in the user interface

**Commit**: `style(003): remove emojis from the web client`

### What was built

| File | Line | Before | After |
|------|------|--------|-------|
| `src/HNW.WebClient/src/pages/DashboardPage.jsx` | status label | `✅ Healthy` | `Healthy` |
| `src/HNW.WebClient/src/pages/DashboardPage.jsx` | status label | `❌ Unhealthy` | `Unhealthy` |
| `src/HNW.WebClient/src/pages/DashboardPage.jsx` | status label | `⏳ Pending` | `Pending` |
| `src/HNW.WebClient/src/pages/DashboardPage.jsx` | policy badge | `🔔 Network Policy PR Pending` | `Network Policy PR Pending` |
| `src/HNW.WebClient/src/pages/TestsPage.jsx` | Run button | `▶ Run` | `Run` |

These were the only five emojis in the web client. Every one of them already
had text beside it, so no label was left empty.

### Why it was built this way

The interface should look professional. Emojis also render differently on
each operating system, and a screen reader reads them aloud ("white heavy
check mark Healthy").

### Decisions

#### D31. The web client shows no emojis, and this overrides FR-005-06

FR-005-06 in the feature 005 spec asks for the text "⏳ Pending first run".
Feature 005 will show "Pending first run" without the emoji.

- Pros: one consistent, text-based style. Status is carried by the word and
  by the BC Gov colour on the tile, so nothing depends on an emoji font.
- Cons: the page differs from the letter of the spec. Colour plus text is a
  little less eye-catching than an icon.
- Rejected, replace the emojis with icons from an icon library: a new
  dependency for five labels.
- Rule for later pushes: where a symbol is the only label on a button or a
  status, use text.

#### D32. Typographic symbols were left in place

`×` on the dialog close buttons, `→` in one link description, and `·`, `…`
and `—` used as punctuation are not emojis and were not changed. The close
buttons have `aria-label="Close"`.

- Cons: `×` is still a symbol-only button for sighted users. It is the
  conventional close control, so it was kept.

### How to check it

`npx vite build` passed. In the browser:

1. `http://localhost:5175/` shows "Healthy", "Unhealthy" or "Pending" on each
   tile with no emoji.
2. `http://localhost:5175/tests` shows a button labelled "Run".

---

## Push 6: default seeded tests

**Commit**: `feat(003): seed the default network tests on startup`

### What was built

| File | Change |
|------|--------|
| `src/HNW.Api/Services/NetworkTestSeeder.cs` | New. Holds the three default tests and inserts the ones that are missing. |
| `src/HNW.Api/Program.cs` | Registers the seeder and runs it once at startup, right after `Migrate()`. |
| `tests/HNW.Api.Tests/NetworkTestSeederTests.cs` | New tests for the defaults and for the seeding rules. |
| `tests/HNW.Api.Tests/CronScheduleTests.cs` | One new test that pins how `*/60` is expanded (see D38). |
| `tests/HNW.Api.Tests/HNW.Api.Tests.csproj` | Added `Microsoft.EntityFrameworkCore.InMemory` 9.0.0 for the seeder tests. |

The three defaults:

| Fixed id (last digits) | Name | Destination | Port | Type | Schedule |
|------------------------|------|-------------|------|------|----------|
| `...0001` | BC Gov Common SSO (OIDC) | `common-sso.justice.gov.bc.ca` | 443 | `OidcProvider` | `*/15 * * * *` |
| `...0002` | Google Public DNS | `8.8.8.8` | 53 | `DnsResolve` | `*/30 * * * *` |
| `...0003` | Cloudflare NTP | `time.cloudflare.com` | 123 | `NtpServer` | `0 * * * *` |

Behaviour at every startup:

1. The seeder looks up the three fixed ids, including soft-deleted rows.
2. It inserts only the defaults whose id has never existed.
3. It never updates or restores an existing row.

### Why it was built this way

FR-003-11 asks for three default tests on first startup. They give features
004 and 005 real rows to run and report on. The rules for this push were set
before it was built: fixed ids, an existence check that uses
`IgnoreQueryFilters()`, a deleted default must stay deleted, and startup must
never fail on a duplicate id.

### Decisions

#### D33. Seeding runs in code at startup, not as `HasData` in a migration

The reference links are seeded with `HasData`. The tests are not. An earlier
recommendation in this project was to put the test seed into the soft delete
migration with `HasData`. That recommendation was reversed here.

- Pros: these rows are user data. A user can edit, disable or delete a
  default test. `HasData` is meant for fixed reference data: EF Core tracks
  those rows in the model snapshot, and a later change to the seed produces a
  migration that overwrites or deletes the row. A startup seeder only ever
  inserts. It also needs no hand-written migration (see D5).
- Cons: the project now seeds in two different ways. The seeder runs a query
  on every startup.
- Rejected, `HasData`: explained above.
- Rejected, a SQL script run by hand: easy to forget in a new environment.

#### D34. Fixed ids, and the existence check ignores the soft delete filter

- Pros: a fixed id is how the seeder recognises its own rows, whatever a user
  renamed them to. `IgnoreQueryFilters()` makes a soft-deleted default count
  as "exists". Without it the seeder would try to insert the row again and
  fail on a duplicate primary key.
- Cons: the ids are hand-picked values (`00000003-0000-0000-0000-00000000000N`),
  not random GUIDs. They must never be changed.
- Rejected, match on destination and service type: a user who edits the
  destination of a default would get a second copy on the next startup.

#### D35. Insert what is missing, per id. Do not only seed an empty table

- Pros: a database that already has user-created tests still receives the
  defaults. A default added in a later release would reach existing
  environments.
- Cons: "first startup" in the spec is read loosely. An environment that
  already has tests gains three more on the startup after this deploys.
- Rejected, seed only when the table is empty: an existing development
  database would never get the defaults.

#### D36. One row per save, and a duplicate key from another instance is tolerated

Two copies of the API can start at the same moment in OpenShift. Both can
pass the existence check, and then one insert fails on the primary key.

- Pros: the seeder catches `DbUpdateException`, checks whether the row now
  exists, and carries on if it does. Startup does not fail. Any other
  database error is rethrown, so a real fault is not hidden.
- Cons: three small saves instead of one. The extra check costs one query,
  only in the failure case.
- Rejected, one save for all three rows: one duplicate would roll back the
  other two inserts.
- Not covered by a unit test: the in-memory provider does not raise
  `DbUpdateException` for a duplicate key, so this path is checked by reading
  the code. See D41.

#### D37. DEPARTURE FROM FR-003-11: the NTP default targets `time.cloudflare.com`, not `1.1.1.1`

**For Ryan to confirm.** The spec lists `1.1.1.1` (port 123, `NtpServer`).

- Reason: `1.1.1.1` is Cloudflare's public DNS resolver. It is not expected
  to answer NTP on UDP 123, so that default would fail on every run in every
  environment. A default that always fails teaches users to ignore red tiles.
  `time.cloudflare.com` is Cloudflare's public NTP service.
- Pros: the default test can pass when the network path is open, which is
  what a connectivity check should show.
- Cons: it departs from the written spec. The destination is a host name, so
  the test now also depends on DNS resolution. A failure can mean "DNS is
  blocked" or "NTP is blocked".
- Not verified: no NTP request was sent to either address while building
  this. The claim about `1.1.1.1` should be confirmed before the spec is
  changed.
- Checked on 2026-12-31, with the NTP probe of feature 004 (piece 4), from the
  developer machine: `time.cloudflare.com` answered three requests out of three
  (4 to 18 ms). `1.1.1.1` did not answer: the probe sent its request three times
  in 10 seconds and got no reply. The same network let NTP through to
  `time.cloudflare.com` in the same minute, so the path was open. This supports
  the reason above. It is one run from one network, so it is evidence, not
  proof. See R10 in [004-network-test-execution.md](004-network-test-execution.md).
- Also for Ryan: `CODING_STANDARDS.md` section 10 lists the default egress
  rules as DNS (53) and `common-sso.justice.gov.bc.ca` (443). Neither target
  has an egress rule for UDP 123, so on Emerald this test fails until a
  NetworkPolicy allows it. That may be the intended demonstration.
- Rejected, keep `1.1.1.1` as written: follows the spec but ships a default
  that is expected to fail.
- Rejected, drop the NTP default: the spec asks for three.

#### D38. "Every 60 minutes" is stored as `0 * * * *`, because it is clearer

`CronSchedule` accepts both `0 * * * *` and `*/60 * * * *`. It expands
`*/60` to the single value minute 0, so the two forms run at exactly the same
times. A unit test now pins that behaviour.

- Pros of `0 * * * *`: it states the schedule directly, "at minute 0 of every
  hour". `*/60` only works because a step larger than the range leaves just
  the first value, which a reader has to know.
- Cons: none in behaviour. It is a readability choice.
- Rejected, `*/60 * * * *`: valid here, but less clear.
- Follow-up for feature 004: Quartz.NET is expected to reject a minute step
  above 59, so `*/60` may not be accepted if a field is passed to Quartz as
  written. The conversion to Quartz format should be built from the expanded
  value sets, not from the raw text, and a test should cover `*/60`. This has
  not been verified against Quartz yet.
- Verified in feature 004, piece 7 (D128 of that log): Quartz 3.22.17 refuses
  `0 */60 * * * ?` with "Increment > 59 : 60". The conversion is built from
  the expanded values, and a test covers `*/60`.

#### D39. The seeder writes to the database directly, not through `NetworkTestService`

- Pros: `CreateAsync` always generates a new id, so it cannot produce the
  fixed ids that D34 needs.
- Cons: the seeder skips request validation and, later, the scheduler and
  policy hooks. Two things cover that: a unit test runs every default through
  `NetworkTestValidator`, and feature 004 loads all enabled tests into the
  scheduler at startup, after seeding has finished.

#### D40. The seeder runs in `Program.cs` after `Migrate()`, not as a hosted service

`CODING_STANDARDS.md` section 9 mentions an `IHostedService` seed for links.

- Pros: the order is explicit and guaranteed. The table exists before the
  seeder runs, and the rows exist before the scheduler (004) loads them.
- Cons: seeding blocks startup for a few milliseconds. `Program.cs` gains its
  first `await`.
- Rejected, a hosted service: hosted services start in registration order,
  which is easy to break by reordering two lines.

#### D41. The seeder tests use the EF Core in-memory provider

- Pros: the tests need no MariaDB, so they run anywhere, including CI without
  a database service. The provider supports global query filters and
  `IgnoreQueryFilters()`, which is the behaviour under test.
- Cons: it is not MariaDB. It does not enforce relational rules the same way
  and does not raise `DbUpdateException` on a duplicate key (D36).
- Rejected, test against the real MariaDB service in CI: closer to
  production, but the tests could not run on a laptop without a database.
- Rejected, no automated test: the "deleted default is not re-added" rule is
  the most important rule in this push and should not rely on manual checks.

### How to check it

```powershell
dotnet build HNW.sln
dotnet test HNW.sln
```

With MariaDB running:

1. Start the API. The log shows `Seeded 3 default network test(s).`
2. `GET /api/network-tests` includes the three defaults.
3. Restart the API. No seed line is logged, and the list is unchanged.
4. `DELETE /api/network-tests/00000003-0000-0000-0000-000000000003`, then
   restart the API. The NTP default does not come back, and startup does not
   fail.
5. In MariaDB, `SELECT Id, Name, IsDeleted FROM NetworkTestDefinitions WHERE Id LIKE '00000003-%';`
   shows three rows, one with `IsDeleted = 1`.

---

## Push 7: scheduler hook

**Commit**: `feat(003): call a scheduler hook when a test's schedule changes`

### What was built

| File | Change |
|------|--------|
| `src/HNW.Api/Services/INetworkTestSchedulerService.cs` | New interface: `ScheduleAsync`, `RescheduleAsync`, `UnscheduleAsync`. |
| `src/HNW.Api/Services/NoOpNetworkTestSchedulerService.cs` | New. Does nothing except log each call. |
| `src/HNW.Api/Services/NetworkTestService.cs` | Calls the hook after create, update, delete and toggle. |
| `src/HNW.Api/Program.cs` | Registers the no-op implementation. |
| `tests/HNW.Api.Tests/NetworkTestServiceSchedulerTests.cs` | New tests with a recording fake scheduler. |

Which change makes which call:

| Change | Call to the hook |
|--------|------------------|
| Create | `ScheduleAsync(id, cron)` |
| Update, cron changed, test enabled | `RescheduleAsync(id, cron)` |
| Update, test goes from disabled to enabled | `RescheduleAsync(id, cron)` |
| Update, test goes from enabled to disabled | `UnscheduleAsync(id)` |
| Update, only name, destination, port or type changed | none |
| Update, test was disabled and stays disabled | none |
| Toggle to enabled | `ScheduleAsync(id, cron)` |
| Toggle to disabled | `UnscheduleAsync(id)` |
| Delete | `UnscheduleAsync(id)` |

No test runs yet. Until feature 004, each call only writes a log line such as
`Scheduler hook (no-op until feature 004): schedule test ... with cron '*/15 * * * *'.`

### Why it was built this way

FR-003-04, 05 and 06 each have two halves: change the stored definition, and
change the running job. Feature 003 owns the first half and feature 004 owns
the second. The hook is the seam between them. Feature 003 can be finished
and tested now, and feature 004 only has to supply a second implementation of
one interface.

### Decisions

#### D42. An interface with a do-nothing implementation, replaced in feature 004

- Pros: `NetworkTestService` does not know Quartz exists. Its scheduling
  behaviour is unit tested today with a fake. Feature 004 changes one line in
  `Program.cs` to swap the implementation.
- Cons: an interface with one real implementation is extra indirection. The
  no-op makes it look as if scheduling works when nothing runs.
- Rejected, call Quartz directly from `NetworkTestService`: ties feature 003
  to feature 004 and makes the service hard to test.
- Rejected, add the calls later, during feature 004: FR-003-04 to 06 would
  stay unfinished, and 004 would have to edit 003's service.

#### D43. The hook receives an id and a cron expression, not the entity

- Pros: the scheduler cannot keep or change an EF Core entity that belongs to
  a request's `DbContext`. The interface is easy to fake.
- Cons: if a scheduler ever needs another field, the interface must change.
- Rejected, pass `NetworkTestDefinition`: a long-lived scheduler holding a
  tracked entity is a classic source of stale data bugs.

#### D44. An update calls the hook only when the cron or the enabled state changed

This follows FR-003-04 ("reschedules cron job if schedule changed").

- Pros: no needless scheduler work. It relies on a rule that feature 004 must
  keep: the job stores only the test id and loads everything else when it
  runs, so a new destination or port needs no reschedule.
- Cons: if the scheduler has lost a job, editing the name of the test will
  not bring it back.
- Rejected, reschedule on every update: self-healing, but it does work the
  spec does not ask for and hides a lost job instead of exposing it.

#### D45. The hook is called after the database save, and its failure does not fail the request

The database is the source of truth. If the hook throws, the change is
already saved, the error is logged, and the API still returns success.

- Pros: a scheduler problem cannot block configuration. A client never gets a
  500 for a change that was in fact saved, so it will not retry and create a
  duplicate.
- Cons: the API can report success while the running schedule is out of date.
  The only signal is an error line in the log.
- Rejected, return 500 when the hook fails: the client would believe the save
  failed.
- Rejected, roll the save back when the hook fails: Quartz and MariaDB do not
  share a transaction, so a rollback can itself fail and leave the two out of
  step.
- Binding on feature 004: the scheduler must load every enabled test at
  startup, which repairs any drift left by a failed hook call.

#### D46. Binding on feature 004: a job checks its test before it runs

A failed `UnscheduleAsync` (D45) can leave a job behind for a test that has
been disabled or deleted.

- Rule: every job must load its test when it fires, and do nothing unless
  the test still exists and is enabled. A soft-deleted test is filtered out
  by the global query filter, so "not found" covers it.
- Pros: a stale job is harmless. A test that a user disabled never runs
  again, whatever state the scheduler is in.
- Cons: one extra read per run. The job needs that read anyway to get the
  destination and port (D44).
- This rule is also written as a comment on the interface, so whoever
  implements it sees it.

#### D47. The hook is called with `CancellationToken.None`, and a cancellation is logged like any failure

- Pros: once the change is saved, a client that disconnects cannot cancel the
  scheduler step and leave the two out of step. Because no request token
  reaches the scheduler, an `OperationCanceledException` raised there can
  only come from inside the scheduler, so it is a scheduler failure. It is
  caught and logged with the rest. This was a review finding: the first
  version excluded `OperationCanceledException` from the catch, which would
  have turned a scheduler-side cancellation into a 500 after a successful
  save. Two tests now cover a thrown cancellation and a cancelled task.
- Cons: a slow scheduler call cannot be abandoned by the caller. Feature 004
  should keep these calls fast.
- Rejected, pass the request's token: a disconnect between the save and the
  scheduler call would leave a saved change unscheduled.

#### D48. Delete always calls `UnscheduleAsync`, even for a disabled test

- Pros: after a delete there is definitely no job. The call is safe when no
  job exists.
- Cons: one call that is usually unnecessary.

#### D49. `ScheduleAsync` and `RescheduleAsync` are both "create or replace"

The interface keeps the three names from the feature 004 plan. Both
scheduling methods must be safe to call whether or not a job exists.

- Pros: a caller never needs to know the scheduler's current state, which it
  cannot know after a failed call (D45).
- Cons: two methods that do nearly the same thing. They are kept apart
  because the spec names them and the log is clearer with both.

#### D50. The no-op scheduler is a singleton and logs at Information level

- Pros: the real scheduler in feature 004 will also be a singleton, so the
  lifetime does not change at the swap. The log line makes the hook visible
  during manual testing.
- Cons: one log line per change is noise once the real scheduler exists. The
  no-op class should be deleted in feature 004.

### How to check it

```powershell
dotnet build HNW.sln
dotnet test HNW.sln
```

With the API running, watch its console and use the tests page:

1. Add a test. The log shows `schedule test ...`.
2. Edit it and change only the name. No scheduler line is logged.
3. Edit it and change the schedule. The log shows `reschedule test ...`.
4. Click Disable. The log shows `unschedule test ...`.
5. Click Enable. The log shows `schedule test ...`.
6. Delete it. The log shows `unschedule test ...`.

---

## Push 8: network policy hook

**Commit**: `feat(003): request a network policy check when a test's egress target changes`

### What was built

| File | Change |
|------|--------|
| `src/HNW.Api/Services/INetworkPolicyService.cs` | New interface with one method, `RequestPolicyCheckAsync(id)`. |
| `src/HNW.Api/Services/NoOpNetworkPolicyService.cs` | New. Logs the request and changes nothing. |
| `src/HNW.Api/Services/NetworkTestService.cs` | Calls the hook after create, and after an update that changes the egress target. Resets the stored policy status when the target changes. |
| `src/HNW.Api/Program.cs` | Registers the no-op implementation. |
| `tests/HNW.Api.Tests/NetworkTestServicePolicyTests.cs` | New tests with a recording fake. |
| `tests/HNW.Api.Tests/NetworkTestServiceSchedulerTests.cs` | One helper updated for the new constructor parameter. |

The **egress target** of a test is its destination, its port and its service
type. The service type matters because it decides the protocol (TCP or UDP).

| Change | Hook call | Stored policy status |
|--------|-----------|----------------------|
| Create | `RequestPolicyCheckAsync(id)` | `Unknown` |
| Update that changes destination, port or service type | `RequestPolicyCheckAsync(id)` | reset to `Unknown`, PR URL cleared |
| Update of name, schedule or enabled state only | none | unchanged |
| Update that changes only the letter case of the destination | none | unchanged |
| Toggle, delete | none | unchanged |

Nothing is checked yet. Until feature 007, each call writes one log line and
`PolicyStatus` stays `Unknown`.

### Why it was built this way

FR-003-10 says a save should trigger the network policy automation check.
The check itself is feature 007, which is out of scope. As with the scheduler
hook in push 7, feature 003 supplies the trigger and an interface, and
feature 007 supplies the behaviour. The stub is deliberately tiny so that
policy logic does not start growing inside feature 003.

### Decisions

#### D51. One interface, `INetworkPolicyService`, with a do-nothing stub

The name comes from the feature 007 plan.

- Pros: feature 007 replaces one registration in `Program.cs`. The trigger
  rules are unit tested now.
- Cons: the same extra indirection as D42.
- Rejected, leave FR-003-10 for feature 007: the requirement belongs to 003.

#### D52. The stub leaves `PolicyStatus` as `Unknown`

- Pros: it matches FR-007-06, which says that without a GitHub token the
  automation is skipped and the status is `Unknown`. The UI already shows
  that value.
- Rejected, set a new status such as `NotChecked`: the enum is shared with
  feature 007 and should not be changed for a stub.

#### D53. "Fire and forget" is the job of the implementation, not the caller

The feature 003 plan says the check should be "fire and forget", and
NFR-007-01 says it must not block the create response. `NetworkTestService`
still awaits the hook. The rule is on the other side: the method must only
queue the work and return.

- Pros: no `Task.Run` in the service. A background task started from a
  request would outlive the request's `DbContext`, which is disposed when the
  request ends. That is a common source of "cannot access a disposed
  context" errors.
- Cons: the rule is a convention. A slow implementation would slow down
  saves. The rule is written as a comment on the interface.
- Rejected, `_ = Task.Run(...)` in the service: explained above. An
  unobserved exception would also be lost.

#### D54. The hook fires on create and on an update that changes the egress target

FR-003-10 says "on save". The feature 003 plan and FR-007-01 say "on POST",
meaning create only. This push follows FR-003-10.

- Pros: a test whose destination or port changed needs a different egress
  rule. Without a check on update, feature 007 would never learn about it.
- Cons: it goes further than the two plans. Feature 007 must handle a check
  request for a test that was checked before.
- Rejected, create only: an edited destination would keep a policy status
  that belongs to the old destination.
- Rejected, every update: a rename or a schedule change does not affect
  network access, and feature 007 would open or re-check for nothing.

#### D55. A changed egress target resets `PolicyStatus` to `Unknown` and clears `PolicyPrUrl`

- Pros: the stored status never describes a destination the test no longer
  uses. `Covered` for the old host says nothing about the new one.
- Cons: see the second note for feature 007 below.
- Rejected, keep the old status until the new check finishes: the UI would
  show `Covered` for a target that has not been checked.

#### D56. A failed request is logged, not returned, and uses `CancellationToken.None`

The same rules as the scheduler hook (D45, D47). The test is saved either
way and keeps `PolicyStatus = Unknown`.

#### D57. Toggle, delete and the seeder do not request a check

- Toggle does not change where the test connects.
- Delete could, in theory, ask feature 007 to remove an egress rule. Removing
  access is a decision for a person, and FR-007 has no such requirement.
- The seeder writes directly to the database (D39). `CODING_STANDARDS.md`
  section 10 says the default egress rules already cover DNS and the SSO
  host. The NTP default has no rule (D37).

#### D58. Hook order on create: scheduler first, then policy

- Reason: scheduling is what makes the test run. If the policy request were
  first and were slow, the test would start later for no benefit.
- Cons: none known. The two calls are independent.

### Notes for feature 007

These are not built. They are consequences of how the hook works that the
implementer of feature 007 must handle.

1. **A failed policy check request is never retried.** If
   `RequestPolicyCheckAsync` throws, the failure is logged and dropped (D56).
   Nothing asks again, so the test stays `Unknown` for good. The same is
   true when the GitHub token is missing at the time of the request. Feature
   007 needs a way to recheck tests that stay `Unknown`. The feature 007 plan
   already lists `POST /api/network-tests/{id}/refresh-policy` for a manual
   recheck. A periodic sweep over tests with `PolicyStatus = Unknown` would
   cover the cases nobody notices.
2. **Clearing `PolicyPrUrl` can leave the old pull request open.** When the
   egress target changes, D55 clears the stored URL. If that pull request was
   still open (`PrPending`), it stays open in the GitOps repository and the
   API no longer knows about it. Someone could merge it and open access to a
   destination that no test uses any more. Feature 007 should decide what
   happens to the old pull request: close it, or keep a history of pull
   requests per test so it can still be found. Until then, the log is the
   only record of the old URL, and only if feature 007 logged it.

### How to check it

```powershell
dotnet build HNW.sln
dotnet test HNW.sln
```

With the API running, watch its console and use the tests page:

1. Add a test. The log shows `Network policy hook (no-op until feature 007): policy check requested ...`
   after the scheduler line.
2. Edit it and change only the name or the schedule. No policy line is logged.
3. Edit it and change the host or the port. The policy line is logged again.
4. Disable, enable and delete it. No policy line is logged.

---

## Push 9: cron schedule builder

**Commit**: `feat(003): cron schedule builder with BC time and UTC entry`

### What was built

| File | Change |
|------|--------|
| `src/HNW.WebClient/src/utils/cronSchedule.js` | New. All schedule logic as pure functions: build, parse, convert between BC time and UTC, describe, validate, and decide what to save. |
| `src/HNW.WebClient/src/utils/cronSchedule.test.js` | New. 114 Vitest unit tests. |
| `src/HNW.WebClient/src/components/CronBuilder.jsx` | New. The form control. It only draws controls and calls the functions above. |
| `src/HNW.WebClient/src/pages/TestsPage.jsx` | Uses the new component. The preset list and the raw cron text box are gone. |
| `src/HNW.WebClient/src/index.css` | Styles for the builder. |
| `src/HNW.WebClient/package.json`, `package-lock.json` | Added Vitest 3.2.7 as a dev dependency and an `npm test` script. |

What the user sees:

- **How often**: every N minutes or hours, daily, or weekly.
- **Interval menu**: 5, 6, 10, 12, 15, 20, 30 or 60 minutes, or 2, 3, 4, 6 or
  12 hours.
- **Daily and weekly**: a switch for the entry zone, "BC time (UTC-7)" or
  "UTC", with BC time selected first. A 24-hour time. Day checkboxes for
  weekly.
- **Summary**: always the schedule in BC time, the schedule in UTC, and the
  UTC cron expression that will be saved. A note appears when the day of the
  week differs between the two zones.
- **No text box for cron.** This closes the gap recorded in D18.

### Why it was built this way

FR-003-08 asks for a builder so that a schedule is always valid and nobody
types cron syntax. The layout and the handling of two edge cases were agreed
before any code was written: a saved schedule the menus cannot represent,
and a time that falls on a different day in UTC.

### Decisions

#### D59. Times can be entered in BC time or UTC. Storage and scheduling stay UTC

This updates D17. The switch defaults to BC time. Whatever the entry mode,
the builder converts to UTC before it reports the expression, so the API,
the database and the feature 004 scheduler only ever see UTC.

- Pros: a BC user enters "Monday 18:00" and does no arithmetic. Every user
  sees and enters the same BC time, because the offset is fixed and is not
  taken from the browser.
- Cons: the offset is a constant, `BC_UTC_OFFSET_MINUTES = -7 * 60`, in one
  place. If BC ever changes its clock rule, that constant is wrong until
  someone edits it. A user outside BC still has to think in BC time or UTC.
- Rejected, UTC entry only with a local preview: correct, but the user has to
  pick "Tuesday 01:00" to get "Monday 18:00".
- Rejected, use the browser's time zone: the reason D17 gave still holds. Two
  users in different zones would enter and read the same schedule
  differently.

#### D60. When the conversion crosses midnight, the ticked days move too

BC time is 7 hours behind UTC. From 17:00 BC time onward, the UTC time is on
the next day. Monday 18:00 BC time is saved as `0 1 * * 2`, Tuesday 01:00
UTC.

- Pros: the saved expression means exactly the moments the user chose.
- Cons: the stored day differs from the day the user ticked, which can
  confuse someone reading the database or the tests table. The summary always
  shows both, and says so when the days differ.
- Tested: Sunday to Monday, Saturday to Sunday (day 6 wraps to day 0), several
  days at once, and the exact boundary at 17:00 BC time.
- Rejected, convert only the time and leave the days: Monday 18:00 BC time
  would run on Monday 01:00 UTC, which is Sunday evening in BC.

#### D61. ADDITION TO THE SPEC: hour intervals of 2, 3, 4, 6 and 12 hours

FR-003-08 lists every N minutes, daily and weekly. The page that existed
before had an "Every 6 hours" preset.

- Pros: a common schedule stays available. A test saved as `0 */6 * * *`
  opens in the menus.
- Cons: an option the spec does not list. Hour intervals are anchored to
  midnight UTC, so "every 6 hours" runs at 17:00, 23:00, 05:00 and 11:00 BC
  time. The summary lists the run times in both zones.
- The five values are divisors of 24, so the runs are evenly spaced across
  midnight.
- Rejected, follow the spec exactly: `0 */6 * * *` would show as a custom
  schedule that cannot be edited.

#### D62. Minute intervals are the divisors of 60, from 5 up

The menu offers 5, 6, 10, 12, 15, 20, 30 and 60.

- Pros: a divisor of 60 gives evenly spaced runs across the hour boundary. A
  value such as 7 does not: minute 56 to minute 0 is 4 minutes, which the API
  rejects (D10). 5 is the API's minimum.
- Cons: 6 and 12 are unusual choices that make the menu longer.
- A unit test computes the divisors and compares them with the list.

#### D63. A saved schedule the menus cannot represent is kept, not converted

Examples: `0 8-17 * * 1-5`, or anything created through the API. The builder
shows the expression read-only with one button, "Replace with a new
schedule".

- Pros: nothing is lost or silently rewritten. Editing the name or port of
  such a test cannot change its schedule, because the builder never reports
  a new expression unless the user presses the button.
- Cons: a custom schedule cannot be adjusted, only kept or replaced. After
  "Replace", the only way back is to cancel the form.
- Rejected, a text box for custom schedules: section 8 of the coding
  standards says users never type cron.
- Rejected, convert to the nearest schedule the menus can show: it would
  change when the test runs without the user asking.

#### D64. The saved expression is sent unchanged unless the schedule really changes

A review finding, made before the form was built. The menus can show some
expressions that the builder would write differently: `0 9 * * 1-5` (rebuilt
as `1,2,3,4,5`), `0 9 * * 7` (rebuilt as `0`), `*/60 * * * *` (rebuilt as
`0 * * * *`). If the form always sent the rebuilt text, renaming such a test
would change its cron expression, and the API would reschedule the job for
no reason (D44).

- Rule: one pure function, `expressionToSave(savedExpression, schedule)`,
  compares the meaning of the form's schedule with the saved one. If they
  are the same, it returns the saved text exactly. Otherwise it returns the
  newly built expression.
- Pros: a rename never touches the schedule. The rule compares meaning, not
  "did the user click something", so a change that is undone also returns
  the saved text.
- Cons: a non-standard spelling stays in the database until someone really
  changes the schedule.
- Tested with `1-5`, `7` and `*/60`, in both entry modes, plus a real change
  and an undone change.
- Rejected, a "dirty" flag set on any interaction: switching the entry mode
  or ticking and unticking a day would count as a change.

#### D65. A weekly schedule with no days ticked cannot be saved

- The builder shows "Tick at least one day." as soon as the last day is
  unticked, and reports no expression. The form refuses to save while that
  message is showing.
- Pros: an impossible schedule never reaches the API.
- Rejected, stop the user unticking the last day: a checkbox that refuses to
  untick feels broken.
- Rejected, disable the Save button: a disabled button does not say why.

#### D66. The logic is in a module of pure functions, and the component only draws

- Pros: the rules that matter (day shift, round trip, what to save) are
  tested without a browser or React. The component has almost no logic left
  to get wrong.
- Cons: two files to read. The component itself has no automated test. It
  was rendered once in a temporary test to confirm it draws each state, and
  it needs a manual check in the browser.
- Rejected, React Testing Library tests for the component: three more dev
  dependencies (a DOM emulator and two test libraries) for a thin layer.

#### D67. The builder keeps its schedule in UTC internally

The entry mode is a view. Switching it never changes the schedule and never
reports a new expression.

- Pros: one source of truth. A test checks that converting to BC time and
  back returns the same schedule for every expression the builder can make.
- Cons: every change converts shown-zone values to UTC and back.

#### D68. The cron expression is visible in the summary, read-only

The spec's success criterion mentions a hidden field.

- Pros: the user and a reviewer can see exactly what will be saved, in UTC.
- Cons: cron syntax is on screen for users who do not know it. The two
  plain-language lines above it carry the meaning.

#### D69. The time is two 24-hour menus, not a native time input

- Pros: a native time input shows AM and PM in many browsers, which is easy
  to misread next to UTC. Two menus look the same everywhere.
- Cons: two clicks, and no keyboard typing of a time.

#### D70. Vitest 3.2.7 for front-end unit tests

The web client had no test runner. `npm test` now runs `vitest run`.

- Why Vitest: it reads the existing `vite.config.js`, so there is no second
  build configuration.
- Why 3.2.7: it supports Vite 5, 6 and 7 and uses the project's own Vite
  6.4.1. Vitest 4.1.12 also supports Vite 6, but `npm install` crashed while
  resolving its peer dependencies with npm 10.9.9, and only worked with
  `--legacy-peer-deps`, which can produce a lock file that `npm ci` rejects.
  Vitest 5.1.2 needs Vite 6.4 or later and Node 22.12 or later, which is
  tighter than the project's `"vite": "^6.0.0"`.
- Verified: after the lock file was updated, a clean `npm ci`, `npm test`
  and `npm run build` all passed.
- Cons: Vitest 3 is two major versions behind the newest release.
- **Correction (added at wrap-up).** `npm audit` was not run when this
  version was chosen. Only compatibility was checked. `npm audit` reports
  three findings that came in with Vitest 3.2.7: `vitest` (critical),
  `tinypool` (critical) and `@vitest/mocker` (moderate). npm's suggested fix
  is Vitest 5.1.2. Vitest is a development tool and is not part of the built
  site, but the choice of version 3 should be revisited in its own commit.
  That means checking that Vitest 5 installs cleanly with npm, that `npm ci`
  accepts the lock file, and that the developer machine has Node 22.12 or
  later. See gap 25 in the summary.
- **Resolved in push 11 (D71).** Vitest was moved to 5.1.2.
- **CI does not run these tests.** `build-and-test.yml` runs `npm ci` and
  `npm run build` for the front end, and nothing else. No workflow file was
  changed. To run them in CI, someone with access to the workflows would add
  a step that runs `npm test` in `src/HNW.WebClient`. Until then they run
  only when a developer runs `npm test`.

### How to check it

```powershell
cd src\HNW.WebClient
npm ci
npm test
npm run build
```

Expect 114 tests. Then in the browser, on the tests page:

1. Add a test. The schedule opens on "Every 15 minutes".
2. Choose Weekly, tick only Monday, set 18:00 in BC time. The summary shows
   "Monday at 18:00", "Tuesday at 01:00", the day note, and `0 1 * * 2`.
3. Switch to UTC entry. The ticked day becomes Tuesday and the time 01:00.
   The summary does not change.
4. Untick every day. "Tick at least one day." appears and Save does nothing.
5. Save a valid weekly test, reopen it, change only its name and save. The
   API log shows no reschedule line.
6. With a REST client, `PUT` a test with `"cronExpression": "0 8-17 * * 1-5"`.
   Open it in the form: the custom schedule notice appears. Rename it and
   save. The expression is unchanged.

---

## Push 11: dependency security updates in the web client

**Commit**: `chore(003): update Vitest to 5.1.2 and clear npm audit findings in the web client`

This entry was added after the summary below was first written, so pushes 10
and 11 are out of order in time: push 10 is the wrap-up commit, and this push
follows it.

### What was built

| File | Change |
|------|--------|
| `src/HNW.WebClient/package.json` | Four version ranges raised (table below). |
| `src/HNW.WebClient/package-lock.json` | Updated by `npm install` for those four packages, then by `npm audit fix` for packages the project does not depend on directly. |

| Package | Kind | Before | After | Major upgrade? |
|---------|------|--------|-------|----------------|
| `vitest` | dev | `^3.2.7` (3.2.7) | `^5.1.2` (5.1.2) | Yes, 3 to 5 |
| `vite` | dev | `^6.0.0` (6.4.1) | `^6.4.6` (6.4.6) | No |
| `axios` | runtime | `^1.7.7` | `^1.23.0` (1.23.0) | No |
| `react-router-dom` | runtime | `^6.26.0` | `^6.30.6` (6.30.6) | No |

No source file changed. No `--force` and no `--legacy-peer-deps` was used.
`npm audit fix` changed only the lock file: 33 indirect packages moved to
newer versions inside the ranges their parents already allow, and 1 was
added. `package.json` was not touched by it.

`npm audit` before and after:

| | Total | Critical | High | Moderate | Low |
|---|-------|----------|------|----------|-----|
| `main`, before any of this work | 21 | 2 | 12 | 6 | 1 |
| After push 9 (Vitest 3.2.7 added) | 24 | 4 | 12 | 7 | 1 |
| After the four direct updates | 15 | 1 | 9 | 4 | 1 |
| After `npm audit fix`, the state of this push | 2 | 0 | 1 | 1 | 0 |

Cleared by the four direct updates: `vitest`, `tinypool`, `@vitest/mocker`,
`vite`, `axios`, `follow-redirects`, `form-data`, `picomatch` and
`@remix-run/router`.

Cleared by `npm audit fix`: `cross-spawn` (the last critical),
`brace-expansion`, `browserslist`, `flatted`, `js-yaml`, `lodash`, `nanoid`,
`postcss`, `source-map-js`, `@humanfs/node`, `baseline-browser-mapping`,
`semver` and `@babel/core`.

Still open: `react-router` (high) and `react-router-dom` (moderate). See D73.
No new finding was introduced at either step.

### Why it was built this way

`npm audit` was first run during the wrap-up. It showed that push 9 had added
three findings with Vitest 3.2.7, two of them critical, and that three direct
dependencies had fixes available without a major upgrade (D70 correction).

### Decisions

#### D71. Vitest 5.1.2 replaces 3.2.7

This reverses the version choice in D70.

- Pros: it clears all three findings that push 9 introduced. Unlike Vitest 4,
  it installed with npm 10.9.9 without any flag.
- Cons: Vitest 5.1.2 requires Node `^22.12.0`, `^24.0.0` or `>=26.0.0`.
  - The developer machine has Node 26.15.1, which qualifies.
  - `build-and-test.yml` asks for Node `"22"` and `Containerfile.frontend`
    uses `node:22-alpine`. Both are floating labels. Neither names a version
    below 22.12, and both currently resolve to a later 22.x release. Neither
    guarantees 22.12 or later in writing. Neither file was changed.
  - The Containerfile runs `npm ci`, which installs Vitest although the image
    build never runs it.
- Rejected, stay on Vitest 3: two critical findings would remain.
- Rejected, remove Vitest: the schedule logic would lose its 114 tests.

#### D72. The minimum versions were raised in `package.json`, not only in the lock file

- Pros: a fresh install can never select one of the vulnerable versions, even
  if the lock file is regenerated. `vite ^6.4.6` also satisfies Vitest 5,
  which needs Vite 6.4.0 or later.
- Cons: four lines of `package.json` changed where a lock-only update would
  have changed none.

#### D73. `react-router-dom` stays on version 6, so two findings remain

6.30.6 is the newest 6.x release. It clears the `@remix-run/router` finding.
Two findings stay open: `react-router` (high) and `react-router-dom`
(moderate, only because it depends on `react-router`).

Four advisories sit behind them:

| Advisory | Severity | Fixed from |
|----------|----------|------------|
| Slow regular expression (ReDoS) in `matchPath` and `matchRoutes` trailing-slash handling | High | 7.18.3 |
| Open redirect via a backslash in `<Link>` and `useNavigate` | Moderate | 7.18.0 |
| Open redirect via a tab character in `redirect()` paths | Moderate | 7.18.3 |
| Constructor injection in server-side rendering hydration | Moderate | 7.18.0 |

- No 6.x release fixes them. The first fixed release is 7.18.3, and npm
  suggests 7.18.8. That is a major upgrade.
- The open Dependabot branch for this package targets 7.13.1, which is still
  affected. Merging it would not clear these findings.
- Pros of staying on 6 in this commit: no breaking change to routing code
  inside a security patch commit.
- Cons: one high and one moderate finding stay open in a runtime dependency
  that ships in the built site.

How the app uses React Router today, checked by searching the web client:

- It imports only `BrowserRouter`, `Routes`, `Route` and `NavLink`.
- The three `NavLink` targets are fixed strings: `/`, `/tests` and `/docs`.
- It does not use `useNavigate`, `<Navigate>`, `redirect()`, loaders, data
  routers or server-side rendering. No link or redirect made with React
  Router takes its address from user input.
- So the three moderate advisories concern functions the app does not call,
  or calls only with fixed strings.
- The high one is about matching a URL against the routes, which `Routes`
  does with whatever address the visitor opens. A crafted address could slow
  down that visitor's own browser tab. The exact conditions were not tested.

Plain HTML links that take their address from data, also checked:

- `policyPrUrl` (dashboard and tests page) is written only by the server. No
  request field sets it, and it is always empty until feature 007.
- `link.url` (docs page) comes from `GET /api/reference-links`. Today those
  rows come only from seed data, because that controller has no create or
  update endpoint.
- Rule for feature 002: once links can be created through the API, a link's
  URL is user input shown as a clickable address. It must be checked on the
  server (https only, as NFR-002-02 requires) before it is stored.

#### D74. `npm audit fix` was run, without `--force`

After the four direct updates, 13 findings remained in packages the project
does not depend on directly, including one critical (`cross-spawn`). It was
first tried on a scratch copy, where it left only the two React Router
findings, and the lock file was copied into the repository after `npm ci`,
the tests and the build passed.

- Pros: every finding that can be fixed without a breaking change is fixed.
  The command only moves indirect packages to versions their parents already
  accept, so `package.json` does not change.
- Cons: 33 indirect packages changed version in one step, and none was
  reviewed one by one. Most are build and lint tools. The evidence that
  nothing broke is `npm ci`, 114 passing tests, a passing build and a manual
  check of the pages.
- Rejected, `npm audit fix --force`: it would install React Router 7 (D73).
- Rejected, `overrides` in `package.json` to pin each indirect package: more
  to maintain, for the same result.

### How to check it

Checked in the AI workspace on Node 22.24.0, using the exact files in this
commit: a clean `npm ci`, `npm test` (114 tests pass on Vitest 5.1.2),
`npm run build` and `npm audit`. The developer checked the pages in the
browser after the four direct updates. The pages should be checked once more
after `npm audit fix`.

Not checked there: the running app. `axios` and `react-router-dom` are
runtime dependencies, and a passing build does not prove that requests and
navigation still work.

```powershell
cd src\HNW.WebClient
npm ci
npm test
npm run build
npm audit
npm run dev
```

`npm audit` should report 2 findings: `react-router` (high) and
`react-router-dom` (moderate).

Then open the dashboard, the tests page and the docs page, add a test, and
confirm the page changes and the API calls still work.

---

## Feature 003 summary

This section closes the log for feature 003. It has three parts: the status
of each requirement, every known gap in one place, and the commit hashes.

### Requirement status

| Requirement | Status | Where |
|-------------|--------|-------|
| FR-003-01 paginated list | Done | Push 4 |
| FR-003-02 get by id | Done | Existed before this work |
| FR-003-03 create with validation | Done | Push 2 |
| FR-003-04 update, reschedule if the schedule changed | Partly done. The definition is updated and the scheduler hook is called. No job exists to reschedule until feature 004. | Push 2, push 7 |
| FR-003-05 soft delete, disable the job | Partly done. Soft delete is done and the hook is called. No job exists until feature 004. | Push 1, push 7 |
| FR-003-06 toggle | Partly done. Same reason as FR-003-05. | Existed before, push 7 |
| FR-003-07 default port per service type | Done | Push 2, push 3 |
| FR-003-08 cron builder UI | Done, with additions (D59, D61) | Push 9 |
| FR-003-09 server-side cron validation, 5-minute minimum | Done | Push 2 |
| FR-003-10 trigger the network policy check | Partly done. The trigger is done. The check is a stub until feature 007. | Push 8 |
| FR-003-11 default seeded tests | Done, with one departure (D37) | Push 6 |
| NFR-003-01 destination rules | Done | Push 2 |
| NFR-003-02 port rules | Done | Push 2 |
| NFR-003-03 5-part cron, no seconds, 5-minute minimum | Done | Push 2 |

### Known gaps in feature 003

Everything that is unfinished, unverified, or different from the spec, in one
list of 51 items. Each item names the decision that explains it where there is one.

#### A. Requirements that cannot be finished inside feature 003

1. **No test ever runs.** The scheduler hook only logs (D42). Scheduling,
   rescheduling and removing a real job is feature 004. This is the second
   half of FR-003-04, 05 and 06, and of the success criterion about the
   toggle endpoint and the Quartz job.
2. **`PolicyStatus` is always `Unknown`.** The network policy hook is a stub
   (D51, D52). The real check is feature 007, which is out of scope.

#### B. Departures from the spec, for Ryan to confirm

3. **The NTP default test targets `time.cloudflare.com`, not `1.1.1.1`**
   (D37, FR-003-11). Neither address has been tested for NTP.
   Update, 2026-12-31: both were tested in feature 004. `time.cloudflare.com`
   answered and `1.1.1.1` did not. The result is recorded in D37.
4. **Emojis were removed from the interface** (D31). This also overrides the
   text of FR-005-06 in the feature 005 spec.
5. **Hour intervals (2, 3, 4, 6, 12) were added to the schedule builder**
   (D61). FR-003-08 lists only minutes, daily and weekly.
6. **Times can be entered in BC time, fixed at UTC-7** (D59). The spec does
   not mention time zones. Storage and scheduling are UTC (D17).
7. **The cron expression is shown read-only in the form** (D68). The spec's
   success criterion mentions a hidden field.
8. **The policy hook also fires on an update that changes the destination,
   port or service type** (D54). The feature 003 plan and FR-007-01 say
   create only.
9. **`DatabaseServer` requires a port** (D13). NFR-003-02 names only
   `TcpPort` and `CustomTcp`.
10. **The default tests are added on any startup where they are missing**,
    not only the first (D35).
11. **`GET /api/network-tests` changed shape** from an array to an object
    with `items` and totals (D23). Any other consumer of that endpoint breaks.
12. **The Timeout and Description inputs were removed from the form** (D19).
    They came from the original page, not from the spec, and the API has no
    fields for them. There is no per-test timeout.

#### C. Buttons that call endpoints that do not exist yet

13. **Run** calls `POST /api/network-tests/{id}/run-now` (feature 004). The
    call fails and the page shows nothing.
14. **History** calls the results endpoint (feature 005). The dialog shows
    "No results yet". It also still reads the old field name `r.passed`.
15. **The dashboard trend chart** calls the summary endpoint (feature 005).

#### D. Defects that existed before this work and were not fixed

16. **The web client always calls `http://localhost:5200`.**
    `networkTestsApi.js` reads its configuration before `main.jsx` has loaded
    `/config.json`. A deployed page would fail. A second problem sits behind
    it: `public/config.json` sets `apiUrl` to `/api`, and every request path
    already starts with `/api`. Both must be fixed before any deployment.
17. **Page header and navigation.** The BC logo file is missing from
    `public/`. The "Skip to main content" link is always visible because
    `App.jsx` uses a class name that `index.css` does not define. The title
    runs into the subtitle. The navigation links use class names that
    `index.css` does not define either.
18. **Dashboard styling.** `DashboardPage.jsx` uses 17 class names that
    `index.css` does not define, so the page is largely unstyled.
19. **Dashboard counts.** A disabled test with an old result is still counted
    as passing or failing.
20. **`appsettings.Development.json`** points to a database socket and user
    on the original developer's machine.
21. **`ExpectedStatus`** exists on the entity but is not in any DTO or form.
22. **A vulnerability warning (NU1902) for MySqlConnector 2.4.0** was
    reported by `dotnet build` on the developer machine. The package comes in
    through Pomelo and the MySQL health check, not a direct reference. It has
    not been investigated.

#### E. Security

23. **There is no authentication** (feature 006). Anyone who can reach the
    API can create a test and make the server connect to an address of their
    choice (D12). Nothing blocks loopback, link-local or cloud metadata
    addresses.
24. **There is no rate limiting.** `Program.cs` does not configure one,
    although its header comment lists it.
25. **React Router must be upgraded to version 7, in its own commit.**
    `npm audit` reports 2 findings in the web client after push 11, down from
    24: `react-router` (high) and `react-router-dom` (moderate). Counts are
    from `npm audit` on 2026-12-31.
    - To do: upgrade `react-router-dom` to 7.18.3 or later. npm suggests
      7.18.8. It is a major upgrade, so routing code may need changes.
    - The open Dependabot branch targets 7.13.1, which is still affected.
    - Four advisories are behind the two findings: one high (a slow regular
      expression in route matching) and three moderate. See D73 for the list
      and for how the app uses React Router today.
    - No link or redirect in the web client takes its address from user
      input today (D73). That changes if feature 002 lets users create
      reference links.
    - Every other finding was cleared in push 11 (D71, D74). None of the
      findings, open or cleared, was assessed for whether it could be
      exploited here.

#### F. Not verified or not tested

26. **Neither NTP address has been sent an NTP request** (D37).
    Update, 2026-12-31: done in feature 004. The result is recorded in D37.
27. **Quartz and `*/60`.** Quartz is expected to reject a minute step above
    59. This has not been checked. Feature 004 should build the Quartz
    expression from the expanded values (D38).
28. **The seeder's duplicate-key path** has no test, because the in-memory
    provider does not raise that error (D36).
29. **The hand-written migration (D5) has been checked, by the API itself.**
    EF Core 9 compares the model snapshot with the model when `Migrate()`
    runs at startup, and stops with an error if they differ. The API started
    cleanly against MariaDB 10.11 and applied the migration, so that check
    has passed. The separate command,
    `dotnet ef migrations has-pending-model-changes`, was not run. It would
    repeat the same check.
30. **The `CronBuilder` component has no automated test** (D66). Its logic
    module has 114.
31. **CI does not run the web client's tests** (D70).
32. **There are no HTTP-level tests.** Status codes such as the 400 for a bad
    page size were checked by hand, not by an automated test.
33. **The service and seeder tests use the EF Core in-memory provider**, not
    MariaDB (D41).
34. **Nothing has been deployed.** Every check was on a Windows developer
    machine with a local MariaDB 10.11. Nothing ran on OpenShift.

#### G. Limits that were accepted on purpose

35. Validation errors come back as one string, not per field (D14).
36. The default port table exists in both C# and JavaScript and can drift
    (D20). The interval menus exist only in JavaScript, so the API accepts
    schedules the menus cannot show (D63).
37. BC time is a fixed constant, UTC-7 (D59).
38. A deleted test cannot be restored through the API (D6). Deleting a test
    does not remove its egress policy (D57).
39. The web client loads every page of tests, so paging protects the API more
    than it reduces work (D29). The total is a separate query (D30).
40. A failed scheduler or policy hook call is only logged. Nothing retries it
    (D45, D56, and the notes for feature 007 in push 8).
41. The default tests are written straight to the database and skip the hooks
    (D39).
42. The tests table shows each schedule as a raw UTC cron expression, not in
    words.
43. Two tests can have the same name. Nothing checks for duplicates.
44. The dialog close buttons show only a `×` symbol, with an accessible label
    (D32).
45. DTOs live in two places (D28).

#### H. Process

46. **The work is on a fork**, `bsuboor/HelloNetworkWorld`, on branch
    `feat/003-soft-delete-and-seeding`. `AI/nextSteps.md` names the branch
    `feat/003-network-test-config`. There is no pull request yet.
47. **The pipeline expects a `develop` branch that does not exist.**
48. **`CODING_STANDARDS.md` section 11 says architectural decisions need
    direction from Ryan Loiselle.** The decisions in this log were made by
    Bilal Suboor, with AI assistance, while Ryan was away. They are all
    recorded here so that he can review and reverse any of them.
49. **`spec-kitty validate-tasks`** (section 12) was not run.
50. **`AI/nextSteps.md` was not updated.** Its master list still shows
    feature 003 as not started.
51. **Vitest 5.1.2 needs Node 22.12 or later** (D71). CI asks for Node `"22"`
    and the front-end Containerfile uses `node:22-alpine`. Both are floating
    labels that resolve to a recent 22.x today, but neither states a minimum.

### Rules that later features must follow

These decisions in this log bind features that are not built yet.

| For | Rule | Decision |
|-----|------|----------|
| 004 | The Quartz trigger sets its time zone to UTC explicitly. | D17 |
| 004 | The Quartz expression is built from expanded values, and a test covers `*/60`. | D38 |
| 004 | A job stores only the test id and loads the rest when it runs. | D44 |
| 004 | The scheduler loads every enabled test at startup, which repairs drift. | D45 |
| 004 | A job checks that its test still exists and is enabled before it runs. | D46 |
| 004 | Scheduler calls stay fast, because the caller cannot cancel them. | D47 |
| 004 | `NoOpNetworkTestSchedulerService` is deleted when the real one lands. | D50 |
| 005 | "Pending first run" is shown without an emoji. | D31 |
| 005 | The History dialog reads the real field names. | Gap 14 |
| 002 | A link URL supplied through the API is checked on the server (https only) before it is stored. | D73 |
| 007 | The policy check method returns quickly and works in its own scope. | D53 |
| 007 | Tests that stay `Unknown` need a way to be rechecked. | Push 8 notes |
| 007 | An old pull request can be left open when a target changes. | Push 8 notes |

### Commit hashes

Branch `feat/003-soft-delete-and-seeding`, on top of `main` at `8d321ba`.

| Push | Hash | Commit message |
|------|------|----------------|
| 1 | `17cf336` | feat(003): soft delete for network test definitions |
| 2 | `6ba8486` | feat(003): validate network test requests and resolve default ports |
| 3 | `774b8c1` | fix(003): tests page sends 5-field cron and matches the API contract |
| 4 | `5f0076d` | feat(003): paginate GET /api/network-tests |
| 5 | `bb94ea9` | style(003): remove emojis from the web client |
| 6 | `467efe3` | feat(003): seed the default network tests on startup |
| 7 | `80ab18f` | feat(003): call a scheduler hook when a test's schedule changes |
| 8 | `2f3b934` | feat(003): request a network policy check when a test's egress target changes |
| 9 | `1c39c7f` | feat(003): cron schedule builder with BC time and UTC entry |
| 10 | `1f9d5b0` | docs(003): wrap up the feature 003 decision log |
| 11 | not listed | chore(003): update Vitest to 5.1.2 and clear npm audit findings in the web client |

Push 11 is the newest commit to change this file. A commit cannot contain its
own hash, so it is not listed. Find it with:

```powershell
git log --oneline -1 -- docs/decisions/003-network-test-config.md
```

Totals for pushes 1 to 9: 36 files changed, 5712 lines added, 167 removed.
Tests at push 9: 147 xUnit tests and 114 Vitest tests, all passing on the
developer machine. Push 10 changed documents only. Push 11 changed only
`package.json` and `package-lock.json` in the web client.
