# Decision log: Feature 004, Network Test Execution

**Author**: Bilal Suboor - Developer
**AI tool**: Claude - AI pair programmer / code generation
**Spec**: [`kitty-specs/004-network-test-execution/spec.md`](../../kitty-specs/004-network-test-execution/spec.md)
**Branch**: `feat/004-network-test-execution`

See [README.md](README.md) for how to read an entry. Decision numbers continue
from feature 003, which ended at D74.

---

## Start here in a new session

Last updated 2026-12-31, with piece 7. This section and the ones up to "Agreed
before building" hold everything that was agreed outside the code.

### Where the work is

Pieces 1 to 7 are done. A test can be run from the page with the Run button,
and its result is saved and shown. A stored schedule can be turned into a
Quartz schedule, but nothing runs on a schedule yet. **Piece 8, the scheduler,
is next.**

"What passes and what fails" below is the one rule that all probes follow. Read
it before changing what any probe accepts.

"Decisions taken from the architecture document" holds four decisions of
2026-12-31 for pieces 5, 6 and 8, with the places where that document and
Ryan's specs disagree.

### The 10 pieces

One piece is one commit. "Agreed" items are settled. "Proposed" items are the
AI's plan, not yet reviewed, and can change when the piece is built.

| # | Piece | Status | How to check it |
|---|-------|--------|-----------------|
| 1 | Probe interface, timeout setting, TCP probe, factory | Done, `8bca00d` | Open port passes, closed port fails |
| 2 | HTTP and OIDC probes | Done, `3755322` | Status code and latency are returned |
| 3 | DNS probe | Done, `d8dd9dd` | A real lookup passes or fails |
| 4 | NTP and SMTP probes | Done, `8ee8d8d` | Fake local servers in the tests |
| 5 | Execution service: run the probe, save the result and the note, record a state change | Done, `3d883dd` | A pass followed by a fail writes one state change |
| 6 | `POST /api/network-tests/{id}/run-now` and the Run button | Done, `329af72` | First real result in the browser |
| 7 | Convert cron to Quartz format | Done. Find the hash with `git log --oneline` | `*/60` and weekday numbers are correct |
| 8 | Quartz job and scheduler, load all tests at startup, delete the no-op | Next | The log shows 3 scheduled jobs |
| 9 | `GET /health/network` with real data | Not started | The JSON matches FR-004-08 |
| 10 | Summary of this log, and the `AI/` tracking files | Not started | Documents only |

Run-now (piece 6) comes before the scheduler (piece 8) on purpose. Results are
then known to work, so a failure in piece 8 is a scheduling problem.

**Piece 8, scheduler.**

- To handle: make the schedule of a test with `QuartzCron.TryCreateSchedule`
  (piece 7). It sets UTC (D133). When it returns false, log the reason with
  the id of the test and carry on with the other tests (D131, D132, G6).
- To check: that the Quartz trigger keeps the time zone of the
  `CronExpression` it is built from (D133).
- Open: a row written to the database directly can hold a schedule below the
  minimum interval of 5 minutes, such as `* * * * *`. The conversion accepts
  it (D132). Decide whether the scheduler should refuse it.
- Agreed: the "Rules that later features must follow" table in
  [003-network-test-config.md](003-network-test-config.md) binds this piece.
  In short: UTC is set explicitly, a job stores only the test id, a job checks
  that its test exists and is enabled, every enabled test is loaded at startup,
  calls stay fast, and `NoOpNetworkTestSchedulerService` is deleted.
- To handle: the execution service is scoped, because it uses the database
  context. A job must create its own scope for every run, and must check
  `IsEnabled` before it calls the service (D46, D107).
- Agreed: the hook plus a re-read of the test table every minute, and a setting
  that switches the scheduler off (AD3).
- Proposed: load the tests after `Migrate()` and the seeder in `Program.cs`. One
  test that cannot be scheduled is logged and does not stop the others.

**Piece 9, health endpoint.**

- Agreed: it always returns HTTP 200. If it returned an error code, an outage
  outside the cluster could make OpenShift restart a healthy API.
- Proposed: `Healthy` when all pass, `Degraded` when some fail, `Unhealthy` when
  all fail. Disabled tests are left out, and a test with no result is `Pending`.

### How the work is done

These are Bilal Suboor's rules for this feature:

- One commit per piece. Stop before every commit and wait for him to say
  "commit". He does every push himself, to his fork only.
- Never edit workflow files, change git history or delete repo files without
  asking.
- Every decision goes in this file with its pros, cons and rejected
  alternatives. Questions for Ryan go in the table below.
- Every piece is tested in the AI workspace, then by him on Windows, before the
  commit. Test results on Linux do not prove Windows (D91).
- `CODING_STANDARDS.md` applies: a header in every new file, a comment above
  every method, and `} // end ClassName`.

### Setting up an AI workspace

- Install the .NET 10 SDK with the script at `https://dot.net/v1/dotnet-install.sh`.
  The network must allow `api.nuget.org`, `builds.dotnet.microsoft.com` and
  `dot.net`.
- Run `dotnet test HNW.sln` on a copy of the repo. Expect 894 passing at piece 7.
- When the AI runs on the Windows machine instead, Linux is covered with the
  `mcr.microsoft.com/dotnet/sdk:10.0` image in Podman. The repo is copied first
  and the copy is mounted read-only, so the Linux build never writes to the
  Windows `bin` and `obj` folders. Pieces 3 and 4 were checked this way.
- MariaDB 10.11 can be installed with `apt-get install mariadb-server`. Create
  the database and user named in `appsettings.json`.
- `dotnet ef` is not part of the repo. Install version 9.0.0, which matches EF
  Core. It needs a running database, because `Program.cs` connects to MariaDB
  while it starts. This was tried in a throwaway copy:

```powershell
dotnet tool install --global dotnet-ef --version 9.0.0
$env:ASPNETCORE_ENVIRONMENT = "Production"
dotnet ef migrations add <Name> --project src/HNW.Data --startup-project src/HNW.Api
```

- `Production` is set because `appsettings.Development.json` points to a
  database on another developer's machine (003, gap 20). Skip that line if
  `ConnectionStrings__DefaultConnection` is set instead.
- The files on the Windows machine have CRLF line endings, and git stores LF. A
  Linux shell must use `git -c core.autocrlf=true`, or every line shows as
  changed.

---

## For Ryan to confirm

| # | Question | Where |
|---|----------|-------|
| R1 | Does the API run as one replica in dev, test and prod for Phase 1? | A1 |
| R2 | `DEPLOYMENT_ANALYSIS.md` plans two or more copies of the API in Phase 2, but the scheduler cannot share jobs until the database-backed store in Phase 3. In between, every test would run once per copy, so twice with two copies. Can the shared job store move to before, or together with, the second replica? | A1 |
| R3 | Can the API deployment use the `Recreate` strategy, so that two copies never overlap during a deployment? | A1 |
| R4 | The DNS probe departs from NFR-004-04 when the destination is an IP address: it sends its own DNS query to that address. | D92 |
| R5 | An HTTP test passes on a status below 500, except 407. WP01 says below 599. | D84 |
| R6 | What is the realm path for the default SSO test? `https://common-sso.justice.gov.bc.ca/.well-known/openid-configuration` returned a 404, "Resource not found", when Bilal Suboor opened it on 2026-12-31, so there is no discovery document at the root. Keycloak normally serves it under a realm path. Until the path is known, this test can only show that the server answers: a 404 is below 500, so it passes, with a note that no discovery document was found. | D88 |
| R7 | Must the API use a forward proxy to reach the internet from Emerald? HTTP and OIDC tests use a proxy if one is configured for the container. TCP, DNS, NTP and SMTP tests cannot. | D90 |
| R8 | Do any test targets use a certificate from an internal government issuer? If so, that issuer must be added to the API container's trusted certificates, or those tests fail. | D86 |
| R9 | The SMTP probe departs from the spec: it reads the server's greeting and expects 220. The spec says to send `EHLO` and expect 250. | D103 |
| R10 | Can FR-003-11 be changed to name `time.cloudflare.com` for the default NTP test? This is the open question of D37 in the feature 003 log. New on 2026-12-31: the NTP probe got an answer from `time.cloudflare.com` three times out of three, and none from `1.1.1.1` in 10 seconds (three requests), from the same network in the same minute. One run from one network supports D37 but does not prove it. | [003, D37](003-network-test-config.md), piece 4 |
| R11 | Should a refusing NTP server (`DENY` or `RSTR`) fail instead of passing with a note? It is the one case where the rule in "What passes and what fails" is a close call. | D101 |
| R12 | How many results in a row should confirm a state change: 1, as FR-004-06 says, or 2, so that one odd result records nothing? It is a setting, and the default is 1 until this is answered. | AD1 |
| R13 | Run-now is public in phase 1: anyone who can reach the API can make it contact the target of a test. Piece 6 allows one run-now per test and 5 at once over all tests (`RunNow:MaxConcurrentRuns`), and does not stop runs one after another (L9). Is that enough until sign-in with Keycloak, or should run-now need sign-in, or the whole API a rate limit, before it is deployed? | D119, L9 |

---

## Assumptions

### A1. The API runs as one copy (one replica)

**For Ryan to confirm.** Status: assumed, not confirmed.

Feature 004 is built as if exactly one instance of the API is running in each
environment.

- Why it matters: FR-004-09 asks for the in-memory Quartz job store
  (`RAMJobStore`). Each copy of the API then has its own scheduler and does
  not know about the others. With two copies:
  - every test runs twice per scheduled time and stores two results;
  - both copies can record the same state change, or miss one;
  - a create, update, disable or delete changes the schedule only in the copy
    that handled the request. The other copy keeps its old schedule until it
    restarts.
- What supports it: `docs/deployment/DEPLOYMENT_ANALYSIS.md` lists
  "API replicas: 1 (dev)" and `RAMJobStore` for Phase 1. The feature 004 spec
  calls the in-memory store "simple, no HA".
- What conflicts with it: the same table lists 2 or more replicas for Phase 2,
  but the database-backed job store only for Phase 3. Phase 2 as written would
  run two or more copies on the in-memory store. The Phase 1 cell also says
  only "dev", so test and prod are not stated.
- Not covered even with one replica: a rolling update can run the old and the
  new pod at the same time for a short period. The effects above can happen
  during that overlap. A `Recreate` deployment strategy avoids it, at the cost
  of a short outage on each deployment.
- Pros of assuming one copy: it matches the spec, needs no extra tables, and
  needs no locking between processes.
- Cons: the API cannot be scaled out until this is revisited.
- Rejected, Quartz's database-backed clustered job store: the spec lists it as
  out of scope for this feature.
- Rejected, a lock in MariaDB around each run: it is extra code for a
  deployment that Phase 1 does not describe, and it would not fix the schedule
  going out of date in the other copy.

The questions for Ryan are R1, R2 and R3 above.

---

## What passes and what fails

This is the one rule behind every probe. The entries D84, D88, D94, D101 and
D104 each apply it to one protocol.

A network test answers one question: **can the API reach this service, and is
the service there to be used?** Every reply falls into one of three groups.

1. **No reply in the service's own protocol: fail.** Nothing came back, the
   connection was refused, or something else answered (a proxy, another
   protocol, a packet that does not match the request).
2. **The service answers that it is not available: fail.** The reply is the
   protocol's way of saying "there is no service for you here".
3. **The service answers the probe's request with "no": pass, with a note.**
   The service is there and works. It declined one request that the probe made
   up and that no real user depends on.

| Probe | Pass | Pass with a note (group 3) | Fail (groups 1 and 2) |
|-------|------|----------------------------|------------------------|
| TCP | The port accepts a connection | | Refused, unreachable, timeout |
| HTTP | Status below 500 | Redirect, 401, 403 (D114) | Status 500 and above, 407, certificate error, no answer |
| OIDC | A discovery document | A status below 500 without a document | As for HTTP |
| DNS, host name | The name resolves | | The name does not resolve |
| DNS, IP address | A matching reply | An error code such as `REFUSED` or `SERVFAIL`; a reply after a resend | No matching reply, closed port |
| NTP | A matching reply | A refusal (kiss code); a clock that is not synchronized; a reply after a resend | No matching reply, closed port |
| SMTP | A greeting with code 220 | | Any other greeting code, no SMTP greeting, no greeting at all |

### Why a refusing DNS or NTP server passes and a refusing SMTP server fails

The difference is what was refused.

- **DNS and NTP: one request of ours was refused.** The DNS probe asks for
  `example.com`, a name it has no use for. The NTP probe asks for the time as a
  client the server has never seen. A `REFUSED` or a kiss code is the answer to
  that one request. It does not say that the service is down: an internal DNS
  server refuses outside names and still resolves the names it is there for, and
  a healthy public NTP server sends `RATE` to a client that asks too often. The
  probe cannot ask the "right" question, because it does not know which names or
  clients the server is meant to serve. So it reports what it can prove, that the
  server is reachable and answering, and the note says that the answer was "no".
- **SMTP: the service itself was refused.** The SMTP probe asks nothing. The
  greeting is the server's own first statement, and the protocol gives it one
  meaning: 220 is "ready", and any other code is "no mail service for you on
  this connection" (RFC 5321 names 554 for exactly this). After such a greeting
  a client can do nothing but leave. No request of ours could have been a better
  one, so nothing is left that a note could qualify. An SMTP relay test exists
  to show that mail could be handed over from here, and it cannot.
- **HTTP follows the same line.** A 401, 403 or 404 is "no" to the one page the
  probe asked for, from a server that works. A 500 or 503 is the server saying
  that it cannot serve.

The close call is an NTP server that answers `DENY` or `RSTR`. Those codes
mean that this client will never be served, which is near to group 2. Bilal
Suboor decided on 2026-12-31 that they pass with a note, like DNS: the reply
still proves that the network path to the server is open, and a firewall rule
is what these tests are mostly used to check. The note is then the only sign
that no time will ever come from that server. This is question R11 for Ryan.

Two more rules hold for every probe:

- A note never turns a failure into a pass. It only says that a pass proves
  less than usual.
- A reply that cannot be matched to the probe's own request is not a reply. It
  is ignored, and the probe keeps waiting (D95, D100).

---

## Decisions taken from the architecture document

Source: "HelloNetworkWorld: Full Architecture", by Bilal Suboor, dated
2026-12-16 (version 2). It is not in this repository. It describes the
application as a new build, with a worker that is separate from the API. Ryan's
specs in `kitty-specs/` describe one API process that also schedules and
probes.

Bilal Suboor compared four items of that document with the specs on 2026-12-31
and decided each one. They are not built yet. Each gets a full entry in the
piece that builds it.

### AD1. A setting for how many results confirm a state change (piece 5)

- From the document: "A test's state changes only after several results in a
  row agree, so one slow reply does not flip the dashboard to red."
- Decision: a setting gives the number of results in a row that must agree
  before a state change is recorded. **The default is 1**, which is the spec.
  With 2, one odd result records nothing.
- The setting applies to the state-change record only. The dashboard and
  `/health/network` keep showing the latest result.
- With 2, the record carries the time of the first of the agreeing results,
  which is when the state really changed.
- Conflicts found, when the value is above 1:
  - FR-004-06 and the plan of feature 004 record a change when the latest
    result differs from the one before it.
  - A success criterion of 004 says "next execution inserts success result;
    state change logged". The change would be logged one run later.
  - A success criterion of 005 says the table "shows the timestamp of the
    recovered connectivity". This holds only because the record carries the
    time of the first agreeing result.
  - The document's own wording covers the dashboard too. That would conflict
    with FR-004-08 and with feature 005, which show the latest result. It was
    not adopted.
- Effects to know, when the value is above 1: a test that runs hourly confirms
  a failure one hour late, and a daily test one day late. A run-now result
  counts, so two runs in a row confirm at once. A test that alternates between
  pass and fail never records a change. Its results still show it.
- Question R12 for Ryan: should the default be 1 or 2?
- Built in piece 5. See D109.

### AD2. A Location column on results (piece 5)

- From the document: "every test and every result carries a location field
  naming where the probe ran. It starts with one value."
- Decision: a `Location` column on the results table only, added in the same
  migration as `Note`. The value is built from the `OPENSHIFT_CLUSTER` and
  `OPENSHIFT_NAMESPACE` variables, which `CODING_STANDARDS.md` section 9 names
  for the documentation hub. Without them it is "local". Correction, piece 5:
  an earlier version of this entry said that the documentation hub already
  reads them. No code read them before piece 5 (gap G2).
- Built in piece 5. See D113.
- Conflicts found: none. No spec lists the column, and no spec forbids it.
- Not adopted: a location on the test definition. There it would mean "where
  this test should run", which changes the API and the form of feature 003.
- What the column does not do: state changes and "the latest result" are still
  kept per test, not per test and location. A second probe location needs that
  work when it comes.

### AD3. The scheduler re-reads the test table, and can be switched off (piece 8)

- From the document: one worker "rebuilds its schedule from the test table at
  startup and re-reads it every minute".
- Decision, part 1: **the hook and the re-read are both built.** The hook
  (`INetworkTestSchedulerService`, from feature 003) changes the schedule at
  once when a test is created, changed, disabled or deleted. The re-read, once
  a minute, repairs anything the hook missed.
- Decision, part 2: a setting switches the scheduler off. It is on by default.
  When it is off, the API writes a clear line to its log at startup, the hook
  does nothing, and no test runs on a schedule in that process.
- Conflicts found:
  - The re-read alone would be slower than FR-004-02 and FR-004-03 imply,
    which tie the schedule change to the API call. A change could take up to a
    minute. It would also leave the hook of feature 003 with nothing to do.
    Building both removes this conflict.
  - With the switch off, FR-004-01 ("the scheduler starts with the
    application") and the criterion "Quartz shows 3 scheduled jobs" do not
    hold for that process. With the default they do.
- What the re-read also fixes: two weak points recorded in feature 003. The API
  can report success while the schedule is out of date (D45), and a lost job is
  not repaired by an edit that leaves the schedule alone (D44).
- What the switch makes possible: the scheduler can later run in a process of
  its own. It also gives one answer to R2: several API copies with the switch
  off, and one copy with it on, need no clustered job store.
- Risk: with the switch off in every process, no test runs and nothing fails.
  The startup log line is the only sign until piece 9 can show it.

### AD4. Run-now stays a direct call (piece 6)

- From the document: "Only the worker reaches out to targets", and the API and
  the worker "share only the database. Neither calls the other".
- Decision: piece 6 builds run-now as FR-004-07 says. The API runs the probe
  and returns the result.
- Conflict found: FR-004-07, and the criterion "returns a result within 10
  seconds", cannot hold once only a worker may contact targets. The API could
  then only ask for a run and wait for the worker.
- The later change, if the worker is built. Run-now would need all of these:
  1. A run-request table: test id, time of the request, status, the id of the
     result, and later who asked.
  2. `POST .../run-now` creates a request and returns its id. A new `GET`
     returns the status and the result. A disabled test still returns 400.
  3. The worker looks for new requests every second or two. The one-minute
     re-read of AD3 is too slow for a button.
  4. Claiming a request is one atomic update, so that two workers cannot both
     run it.
  5. A request that nobody picks up expires and is shown as failed. It must
     not run hours later, when the worker comes back.
  6. The page asks for the status until the result is there. One request
     cannot wait: pickup and a 10 second probe can pass the 15 second limit of
     the page (D77).
  7. At most one open request per test, a clean-up of old requests, and write
     access to the table for both database accounts.
  8. With more than one location, the request names the location that should
     run it.
- This is about one piece of work. It is not planned in feature 004.

---

## Known limits

### L1. A host with a broken IPv6 address is slow to test, and can fail

A host name can have several IP addresses. The TCP, HTTP and OIDC probes try
them one after another, in the order the operating system returns them, and
move to the next one only when the current one has failed.

- Effect: if a host has an IPv6 address that does not work and it is tried
  first, the probe waits for it before it tries the IPv4 address. The recorded
  latency includes that wait, so a healthy service looks slow.
- Measured on the developer machine (Windows): connecting to a closed port on
  `::1` took 2.05 seconds before the next address was tried.
- Worse case, expected but not tested: if a firewall silently drops the IPv6
  traffic, the wait can use up the whole probe timeout. The test then fails
  even though the IPv4 address works.
- How to recognise it: a latency that is steady at 2 seconds or more, or a
  timeout for a host that other tools can reach. A second test that uses the
  IPv4 address as its destination shows the difference. For HTTP and OIDC, use
  a TCP test for this, because a certificate rarely covers an IP address.
- Not changed, because the wait is real: a client that tries addresses in the
  same way has it too.
- Rejected, always use IPv4: a host that has only IPv6 could never be tested.
- Rejected, try all addresses at the same time and keep the fastest: it hides
  the broken address, and it is more code. It can be reconsidered if this
  happens with a real target.
- Reviewed in piece 5, when results began to be saved. Bilal Suboor decided on
  2026-12-31 not to fix it now. The reasons are in D115.

### L2. A DNS test with a host name ignores the port and does not test one server

When the destination of a DNS test is a host name, the probe asks the system to
resolve that name (D92). The system uses its own DNS servers.

- Effect: the test's port is not used. A test for `dns.google` on port 53 shows
  only that the name `dns.google` resolves through the DNS servers of the
  machine or container. It does not show that the server `dns.google` answers
  DNS queries.
- To test one DNS server, use its IP address as the destination.
- Not changed, because NFR-004-04 asks for exactly this behaviour: it tests the
  container's own name resolution.

### L3. A network that intercepts port 53 makes a DNS server test pass wrongly

Some networks and VPN clients catch every packet to port 53 and answer it
themselves, whatever the destination address is. The reply then carries the
address that was queried, so the probe cannot tell it from a real one.

- Effect: a DNS test by IP address can pass although the real server is down or
  blocked.
- How to recognise it: a DNS test for `192.0.2.1` passes. That address is
  reserved for documentation (RFC 5737), so no server can answer there.
- That check is not proof. A network could redirect only the well-known
  resolvers, such as `8.8.8.8`, and leave other addresses alone. The query to
  `192.0.2.1` would then still get no answer.
- Checked on the developer machine on 2026-12-31: the query to `192.0.2.1` got no
  answer, so there was no sign of interception on that network on that day.
  Emerald is not checked yet.

### L4. A host name lookup can be answered from a cache

The system, or a DNS server it uses, may still remember an earlier answer.

- Effect: a DNS test with a host name can pass for a while after the DNS
  servers have become unreachable. Its latency is then close to 0. How long this
  lasts depends on the system and on the record's lifetime.
- A DNS test by IP address is not affected: every run sends a packet.

### L5. A mail server that delays its greeting on purpose can time out

Some mail servers wait several seconds before they send their greeting. It is a
defence against spam software, which often does not wait. The wait is usually a
few seconds, it can be longer, and the server decides it.

- Effect: a healthy mail server fails with "No answer within 10 second(s)."
  when its delay is longer than the probe timeout. With a shorter delay it
  passes, and the latency includes the delay, so the server looks slow.
- How to recognise it: an SMTP test that always times out, or always shows the
  same latency of whole seconds, while a TCP test of the same host and port
  passes at once.
- What can be done: `Probe:TimeoutSeconds` can be raised, up to 60. It applies
  to every probe, and the web page stops waiting after 15 seconds (D77).
- Not changed: the probe cannot make the server greet sooner. Sending anything
  before the greeting is what the delay is there to catch, and such a server
  may then refuse the connection.
- Rejected, a longer timeout for SMTP only: a second setting that no spec asks
  for. It is the right fix if this happens with a real target.

### L6. An SMTP test on port 465 always times out

Port 465 expects TLS from the first byte, and the server says nothing until the
client has started it. The probe never starts TLS (D103), so it waits for a
greeting that does not come.

- Effect: the test fails with a timeout although the server is healthy.
- Ports 587 and 25 send their greeting in plain text and work.
- To check only that port 465 is reachable, use a TCP test.

### L7. Two runs of one test that overlap can leave a short change unrecorded

A scheduled run and a run-now of the same test can be in progress together.
Each result carries the time its probe started. The results are saved one
after the other (D111), but not always in the order in which they started.

- Effect: a result that started before a result that is already stored is
  saved, but it decides nothing about the state. Example: the test is passing.
  Run A starts and fails. Run B starts a second later and passes. B is saved
  first. A is saved second, and no state change is recorded. Saved in the other
  order, the same two results would record two changes: to failing and back.
- What is lost: at most a change that lasted as long as the overlap, which is
  seconds. The two results themselves are always saved.
- What cannot happen: the same change recorded twice.
- Accepted by Bilal Suboor on 2026-12-31.
- Rejected, hold the lock for the whole probe: the second run would wait up to
  the probe timeout before it starts, and a run-now would then pass the 15
  second limit of the page (D77).
- Rejected, let the second run reuse the result of the first: one probe and one
  result, but the two callers have different cancellation rules, and a run-now
  could return a result from before the button was pressed.

### L8. On OpenShift, run-now breaks when the probe timeout is above about 30 seconds

A run-now request stays open until its probe has ended. An OpenShift route
usually ends a request that has had no answer for about 30 seconds.

- Effect: with `Probe:TimeoutSeconds` above about 25, a run-now of a target
  that does not answer is cut off by the route. The page shows an error. The
  API notices the closed connection, cancels the probe and saves nothing (D81,
  D122), so the timeout is not recorded as a failing result either.
- With the default of 10 seconds there is no problem.
- The page waits 65 seconds for a run-now (D123). That only helps where nothing
  between the page and the API ends the request earlier, such as on a
  developer machine.
- The 30 seconds is the usual default and was not measured on Emerald. The
  routes there use AVI (`dataclass-medium`), whose own limit is not known to
  this log.
- Scheduled runs are not affected: no request is open while they run.
- Recorded by Bilal Suboor's decision on 2026-12-31. The fix, if a longer
  probe timeout is ever needed, is the run-request table of AD4, or a longer
  timeout on the route.

### L9. Nothing stops run-now requests one after another

`RunNow:MaxConcurrentRuns` (D119) limits how many run-now requests are in
progress at the same moment. One run-now per test at a time (D118) stops a
second run only while the first is in progress.

- Effect: a script can run the same test again as soon as each run has ended,
  for as long as it likes. Every run contacts the target and adds a result row,
  and results are never purged.
- The effect on a target is small: one connection at a time per test, and at
  most 5 at a time from this API.
- It is a question for Ryan (R13). The usual answers are sign-in for run-now,
  or a rate limit for the whole API.
- Both limits are kept in memory in one process (A1). Two copies of the API
  would each allow their own 5.

---

## Known gaps

### G1. The form has no choice between http and https

The port decides (D83): 80 and 8080 use http, and every other port uses https.
A plain http service on another port, such as 3000, always fails. Closing this
gap needs a new field on the test, a migration, an API change and a form
control. Bilal Suboor decided on 2026-12-31 to record it and not to build it in
feature 004.

### G2. The deployment does not set the two location variables yet

Every result stores where its probe ran, from `OPENSHIFT_CLUSTER` and
`OPENSHIFT_NAMESPACE` (D113). Nothing in this repository sets them. Until the
Helm chart in `bcgov-c/tenant-gitops-be808f` does, every environment stores
"local", and results from dev, test and prod cannot be told apart by this
column. The API writes the location to its log at startup, so "local" on a
cluster is visible there. The chart is outside this repository and outside
feature 004.

### G3. The web client's lint cannot run

`npm run lint` stops with "ESLint couldn't find an eslint.config.(js|mjs|cjs)
file". The web client has ESLint 9 and no configuration file for it. This was
found in piece 6 and was so before it. No JavaScript of features 003 and 004
has been checked by the linter. Adding a configuration is a change to the
project's tools, and is not part of feature 004.

### G4. The History dialog has no Note column, and shows nothing yet

The dialog calls the results endpoint of feature 005, which does not exist
(003, gap 14). Piece 6 changed only its time column, to BC time (D125). When
feature 005 builds the endpoint, the dialog needs a Note column, with the same
rules as D124: cut short, whole text reachable, plain text only.

### G5. The Run button has no automated test

The web client's tests run without a browser, so they cannot click a button.
Piece 6 tests the functions behind the button and the first view of
`ExpandableText`, and the button itself is checked by hand (see "Checking the
button by hand" in piece 6). Closing this gap needs a browser-like test
environment and a React testing library, which are new packages.

### G6. A schedule that can never run can be stored

The validator of feature 003 (`CronSchedule.Validate`) accepts `0 0 31 2 *`,
31 February, and any other date that does not exist in the months it names.
Such a test can be created through the API. The menus of the page cannot
build one, but the API accepts it.

- Effect: the test is stored and shown, and never runs on a schedule. The
  conversion to Quartz refuses it with a clear reason (D131), so it cannot
  stop the scheduler. The Run button still runs it.
- Piece 8 must log the reason for such a test and carry on with the others.
- Bilal Suboor decided on 2026-12-31 not to change the validator of feature
  003 in this piece, and to record the gap.
- The fix, when it is wanted: the validator uses the same rule as D131 and
  answers 400. A test in `QuartzCronTests` pins today's behaviour and says
  what to do when it starts to fail.

---

## Agreed before building

Bilal Suboor decided these on 2026-12-31. They are not built yet. Each one gets
a full entry, with pros, cons and rejected alternatives, in the piece that
builds it, and its row is then removed from this table.

| Piece | Decision |
|-------|----------|
| 8 | A job checks that its test still exists and is enabled before it runs (D46). |
| 8 | The Quartz trigger sets UTC explicitly (D17). |
| 8 | The hook changes the schedule at once, and the scheduler also re-reads the test table every minute (AD3). |
| 8 | A setting switches the scheduler off. It is on by default, and the API logs a clear line at startup when it is off (AD3). |
| 9 | `/health/network` always returns HTTP 200, with the status in the JSON. |

---

## Piece 1: probe foundation and TCP probe

**Commit**: `feat(004): add the probe runner and the TCP probe`

### What was built

New files are in `src/HNW.Api/Services/Probes/` unless a path is given.

| File | Change |
|------|--------|
| `INetworkProbeHandler.cs` | New. The interface every probe implements, and the `ProbeResult` record. |
| `TcpProbeHandler.cs` | New. Opens a TCP connection and closes it again. |
| `ProbeHandlerFactory.cs` | New. Picks the handler for a service type. Every type uses TCP for now. |
| `NetworkProbeRunner.cs` | New. Applies the timeout and turns an exception into a failed result. |
| `ProbeOptions.cs` | New. Reads `Probe:TimeoutSeconds`. |
| `SocketErrorText.cs` | New. Clear messages for connection errors. |
| `src/HNW.Api/Program.cs` | Registers the classes above. The placeholder comment "Probe services registered in feature 004" was replaced by the registrations. |
| `tests/HNW.Api.Tests/Probes/` | New. 27 tests. |

Nothing calls the runner yet. Piece 5 is the first caller.

### Why it was built this way

Every probe needs the same three things: a time limit, protection from
exceptions, and a result in one shape. They are written once, in the runner, so
each later probe contains only its own protocol.

### Decisions

#### D75. The names come from the spec and plan, not from WP01

`INetworkProbeHandler` and `ProbeHandlerFactory` are used. WP01 calls them
`INetworkProbe` and `INetworkProbeFactory`.

- Pros: the spec, the plan and `CODING_STANDARDS.md` section 7 agree on the
  handler name.
- Cons: WP01 no longer matches the code.
- Rejected, the WP01 names: three documents would be wrong instead of one.

The files are in a `Probes` subfolder of `Services`, which the standard layout
does not list. There will be about ten of them, and they belong together.

#### D76. The runner owns the timeout and the exceptions, not each handler

- Pros: a new handler cannot forget the timeout or crash the scheduler. Both
  rules are tested once, with a fake handler. The runner has no database
  access, so it needs none in its tests.
- Cons: one more class between the job and the handler.
- Rejected, a timeout in every handler: the same code five times.
- Rejected, put this in the execution service in piece 5: that class will
  already save results and detect state changes.
- The runner also stops waiting for a handler that ignores its cancellation
  token. That handler's work may continue in the background until it ends.

#### D77. The setting is `Probe:TimeoutSeconds`, from 1 to 60, checked at startup

NFR-004-01 calls it `ProbeTimeoutSeconds`. `appsettings.json` already has
`Probe:TimeoutSeconds` with the value 10, so that key was kept.

- Pros: no change to the settings file. A bad value stops the API with a clear
  message instead of making every test fail.
- Cons: a typing mistake in this setting stops the whole API.
- Rejected, replace a bad value with 10: the mistake would stay hidden.
- Limit: the web page stops waiting for the API after 15 seconds. With a
  timeout near or above that, the Run button can report an error while the
  probe is still running.

#### D78. TCP is the fallback for a service type without its own handler

- Pros: this is what the spec says. LDAP, database, file service and
  Kubernetes tests work with no extra code.
- Cons: for those types a pass means only that the port accepts connections,
  not that the service works. A service type added later would use TCP without
  any warning.
- Rejected, a separate `DatabaseProbeHandler`: the spec names one and makes its
  protocol handshake optional. Without the handshake it would be a copy of the
  TCP probe.
- Rejected, throw an error for an unknown type: the spec asks for the fallback.
- Between piece 1 and piece 4, HTTP, OIDC, DNS, NTP and SMTP also resolve to
  TCP. This has no effect, because nothing runs a probe before piece 5.

#### D79. Latency includes the DNS lookup, and is empty on failure

- Pros: it is the time a real client would wait. It is one measurement around
  one call.
- Cons: a slow DNS server looks like a slow destination. So does a host whose
  first address does not work (L1).
- Rejected, resolve the name first and time only the connection: more code, and
  it would need its own logic for hosts with several addresses.
- Rejected, store a latency for failures: a 10 second timeout would distort the
  average latency in feature 005.

#### D80. Common connection errors have our own messages

- Pros: the text is the same on Windows and Linux, and names the host and port.
  "Refused", "could not be resolved" and "unreachable" point to different
  causes.
- Cons: a small table to maintain. Less common errors still show the operating
  system's text.
- Rejected, store the operating system's text as it is: it differs between a
  developer machine and the container.

#### D81. A cancelled run is not a result

If the API shuts down during a probe, the runner throws instead of returning a
failure.

- Pros: a deployment cannot record a false failure or a false state change.
- Cons: that one scheduled run is lost.
- Rejected, store it as a failure: it would say something about the destination
  that is not true.

### How to check it

```powershell
dotnet build HNW.sln
dotnet test HNW.sln
```

Expect 174 passing tests: 147 from feature 003 and 27 new ones.

Checked in the AI workspace (Linux, .NET SDK 10.0.405, MariaDB 10.11.14):

- All 174 tests pass.
- The API starts, applies the migrations, and `/health/ready` returns 200.
- With `Probe__TimeoutSeconds=0` the API stops with "Probe:TimeoutSeconds must
  be between 1 and 60."

Checked on the developer machine (Windows) on 2026-12-31:

- All 174 tests pass.
- `Test-NetConnection example.com -Port 81` reported `TcpTestSucceeded: False`.
  The laptop's network therefore did not accept a connection on behalf of a
  port that is not open, which some proxies and VPN clients do and which would
  make a TCP probe pass wrongly. This checks the network, not the probe code,
  and it covers one host and one port.

---

## Piece 2: HTTP and OIDC probes

**Commit**: `feat(004): add the HTTP and OIDC probes`

### What was built

| File | Change |
|------|--------|
| `Probes/HttpProbeClient.cs` | New. Sends the GET request and applies the rules that both probes share. |
| `Probes/HttpProbeHandler.cs` | New. Requests `/`. |
| `Probes/OidcProbeHandler.cs` | New. Requests `/.well-known/openid-configuration` and looks for a discovery document. |
| `Probes/INetworkProbeHandler.cs` | `ProbeResult` has a new optional `Note`. |
| `Probes/ProbeHandlerFactory.cs` | `HttpEndpoint` and `OidcProvider` use their own handlers. |
| `Program.cs` | Registers the new classes. |
| `tests/HNW.Api.Tests/Probes/FakeHttpServer.cs` | New. A local web server for tests, with a throwaway certificate. |
| `tests/HNW.Api.Tests/Probes/HttpProbeTests.cs` | New. |
| `tests/HNW.Api.Tests/Probes/LocalhostAddress.cs` | New. The address that test servers listen on. |
| `tests/HNW.Api.Tests/Probes/TcpProbeHandlerTests.cs` | The host name test listens on the same address as the probe tries (D91). |

### Why it was built this way

An OIDC test is an HTTP test with a different path and one extra check. The
rules about status codes, redirects, certificates and errors are therefore in
one class, so the two probes cannot drift apart.

### Decisions

#### D82. Two handlers share one client class

- Pros: each rule exists once. The handlers are a few lines each.
- Cons: a reader must open two files to follow one probe.
- Rejected, one handler that checks the service type: the plan names two.

#### D83. The port decides between http and https

Ports 80 and 8080 use `http`. Every other port uses `https`. A test definition
stores only a host and a port, so nothing else can decide it.

- Pros: no new field. It covers the usual ports. `https` is the default, so a
  test does not go out unencrypted by accident.
- Cons: a plain http service on another port, such as 3000, always fails. An
  https service on 8080 is asked in plain http and may give a misleading pass,
  because many servers answer that with a 400. The error message for a failed
  secure connection says that https was used.
- Rejected, try https and then fall back to http: a broken certificate or TLS
  setup would be hidden by a pass over http.
- Rejected, a scheme field on the test: a database, API and form change that no
  spec asks for. It is the right fix if the port rule proves too narrow, and is
  recorded as gap G1.

#### D84. A status below 500 passes, except 407

- Pros: a 401, 403 or 404 proves that the request reached a server and came
  back. A 502 or 503 often means that a proxy or router answered for a service
  that is down. A 407 means that the proxy stopped the request.
- Cons: a block page also passes if it is sent with a status below 500, such as
  403, or as a redirect. A security gateway that answers in place of the real
  destination can therefore look like a pass. The saved status code is the only
  sign until piece 5 adds a note for a redirect, a 401 and a 403.
- Rejected, below 599 (WP01): almost every server error would pass.
- Rejected, only 200 to 399: a healthy API that needs a login would fail.
- The status code is saved whenever an HTTP answer arrived, including a 407 from
  a proxy. There is none for a timeout before the headers, a refused connection
  or a certificate error, because no HTTP answer exists.
- `ExpectedStatus` on the entity is not used. No API field or form sets it
  (feature 003, gap 21).

#### D85. Redirects are not followed

- Pros: the result describes the configured destination and no other. A server
  cannot send the probe on to an address that nobody configured.
- Cons: a redirect counts as a pass even if its target is broken.
- Rejected, follow redirects: the test could pass or fail because of a
  different host, which may have no egress rule.

#### D86. Certificate checks are always on

No code changes how certificates are checked. An untrusted issuer, a wrong host
name or an expired certificate is a failure, and the message names the problem.

- Pros: a pass means that a normal client could connect safely.
- Cons: a service with a certificate from an internal issuer fails until the API
  container trusts that issuer (R8). A test by IP address usually fails over
  https, because most certificates list only host names.
- Rejected, an option to ignore certificate errors: it would hide a real
  problem.
- The tests do not turn the checks off either. They add the fake server's
  certificate as a trusted issuer and leave every other check on.

#### D87. The response body has a size limit, or is not read

The destination is chosen by a user, so its response can be any size.

- The HTTP probe never reads the body. It stops after the headers. .NET limits
  the headers to 64 KB by default.
- The OIDC probe reads at most 256 KB, only for a status of 200, and for at most
  3 seconds. A larger or slower body counts as "no discovery document".
- Pros: a very large or endless response cannot use up memory.
- Cons: a real document above 256 KB would be missed. These documents are
  normally a few KB.
- The separate 3 second limit lets a server that stalls after its headers keep
  its status code. If the whole probe reaches its own timeout during those
  seconds, the result is a timeout and the status code is lost.

#### D88. An OIDC answer without a discovery document passes with a note

A discovery document is a JSON object with a text `issuer`. Without one, the
rule in D84 applies and `ProbeResult.Note` says that none was found.

- Pros: the default SSO test shows that the server answers, without claiming
  that login works (R6).
- Cons: a pass with a note is easy to misread as a full pass.
- Rejected, fail without a document: the default test would fail on every run
  until the realm path is known.
- Rejected, put the note in `ErrorMessage`: that field is documented as empty on
  success, and the dashboard shows it in its error style.
- The results table has no column for a note yet. Piece 5 adds one (decided
  2026-12-31).

#### D89. Every probe opens a new connection and keeps no cookies

- Pros: each run tests the DNS lookup, the connection and the certificate again.
  Latency is comparable between runs.
- Cons: slower than reusing a connection. At one run every 5 minutes or more,
  this does not matter.

#### D90. The system proxy setting is used if there is one

This is the .NET default. On Windows it is the system proxy. In a container it
is the `HTTP_PROXY`, `HTTPS_PROXY` and `NO_PROXY` variables.

- Pros: where a proxy is the only way out, HTTP tests can still work.
- Cons: the test then checks the path through the proxy, not the direct path. A
  TCP test and an HTTP test of the same host can disagree. An error from the
  proxy is worded as a proxy error to make this visible.
- Rejected, never use a proxy: HTTP tests would always fail where a proxy is
  required.

#### D91. Test servers listen on the first address of `localhost`

This was found when the tests were run on Windows, before the commit. There,
`localhost` is `::1` first and `127.0.0.1` second. The fake server listened only
on `127.0.0.1`, so each connection waited 2.05 seconds for `::1` to fail. That is
longer than the 2 second limit in the timeout test. The proxy lookup was ruled
out: it took 0.03 seconds and returned no proxy.

- What changed: the server asks the operating system for the addresses of
  `localhost` and listens on the first one, which is the one the probe tries
  first. The TCP test that connects by host name had the same problem. It was
  slow but did not fail, because it has no short limit. It is fixed the same way.
- Pros: no waiting, no change to the probe code or to any timeout, and the
  tests still cover connecting by host name.
- Cons: the tests use IPv6 on one machine and IPv4 on another.
- The certificate tests check at least as much as before. The certificate still
  names only `localhost`. The wrong host test connects to the same server by IP
  address, which the certificate does not cover. Each test now also checks for
  its own reason: `UntrustedRoot`, `RemoteCertificateNameMismatch` or
  `NotTimeValid`.
- Rejected, connect to `127.0.0.1` everywhere: the certificate would have to
  cover an IP address, and host name matching, which real tests rely on, would
  no longer be covered.
- Rejected, a longer timeout: it would hide the cause.
- Two tests still take about 2 seconds each on Windows, because they connect to
  a closed port on purpose.

### How to check it

```powershell
dotnet build HNW.sln
dotnet test HNW.sln
```

Expect 208 passing tests: 174 from before and 34 new ones. The run takes a few
seconds longer than before, because some tests wait for a real timeout.

Checked in the AI workspace (Linux, .NET SDK 10.0.405, MariaDB 10.11.14):

- All 208 tests pass, three times in a row, and the API starts.
- The tests were also run against deliberately broken probes: redirects
  followed, certificate checks off, 407 accepted, the body read by the HTTP
  probe, and no size limit for OIDC. Each one made at least one test fail.
- The Windows problem in D91 was reproduced by giving `localhost` two addresses,
  with no server on the first. The old tests made 28 refused connections and the
  new ones made 2, which are the two closed port tests.
- No request was sent to a real website or to the SSO server.

Checked on the developer machine (Windows) on 2026-12-31: all 208 tests pass, and
the run is fast again after the change in D91.

---

## Piece 3: DNS probe

**Commit**: `feat(004): add the DNS probe`

### What was built

| File | Change |
|------|--------|
| `Probes/DnsProbeHandler.cs` | New. Resolves a host name with the system's DNS, or sends a DNS query to an IP address. |
| `Probes/DnsMessage.cs` | New. Builds the query and decides whether a packet is the reply to it. |
| `Probes/ProbeHandlerFactory.cs` | `DnsResolve` uses its own handler. |
| `Program.cs` | Registers the new handler. |
| `tests/HNW.Api.Tests/Probes/FakeDnsServer.cs` | New. A local UDP server for tests. |
| `tests/HNW.Api.Tests/Probes/DnsProbeHandlerTests.cs` | New. |
| `tests/HNW.Api.Tests/Probes/DnsMessageTests.cs` | New. |
| `tests/HNW.Api.Tests/Probes/NetworkProbeRunnerTests.cs`, `HttpProbeTests.cs` | The factory now needs a DNS handler. One new factory test. |

### Why it was built this way

A DNS test can mean two things. "Does this name resolve from here?" is answered
by the system's own name resolution. "Does this DNS server answer?" can only be
answered by sending that server a query. The destination shows which one is
meant: a host name or an IP address. The message format is in its own class
with no network code, so every matching rule is tested without a socket.

### Decisions

#### D92. An IP address destination gets a real DNS query

Bilal Suboor decided this on 2026-12-31, before the piece was built.

- A host name is resolved with `Dns.GetHostAddressesAsync`, as NFR-004-04 says.
  One address or more is a pass.
- An IP address is treated as a DNS server. The probe sends it one query over
  UDP, to the test's port (53 by default).
- Reason: `Dns.GetHostAddressesAsync` returns an IP address unchanged and sends
  nothing. The default `8.8.8.8` test would pass on every run, also with no
  network at all.
- Pros: the default test, and the spec's success criterion for it, now test
  something. A failure means that no DNS reply came back from that address.
- Cons: this departs from NFR-004-04 for IP addresses (R4). The query does not
  use the system's DNS settings or a proxy (R7). The two kinds of destination
  behave differently, which a user must know (L2).
- Rejected, the spec's method for every destination: an IP address test could
  never fail.
- Rejected, a TCP connection to port 53: most DNS traffic is UDP, and a firewall
  can allow one and block the other.
- Rejected, a reverse lookup of the IP address through the system: it tests the
  system's DNS servers, not the address in the test.
- The probe uses the same check as .NET to tell the two apart
  (`IPAddress.TryParse`), so nothing can fall between the two paths.

#### D93. The query asks for the A record of `example.com`

Recursion is requested, as an ordinary client does.

- Pros: `example.com` is reserved for documentation (RFC 2606), so the query is
  about nobody's real service. It looks like ordinary traffic. The reply is
  small.
- Cons: a resolver that has lost its own upstream servers may take longer than
  the timeout to answer, and the test then fails with a timeout although the
  server is reachable.
- Rejected, the root (`.`, type NS): it depends on no domain, but some firewalls
  drop it because it looks like the queries used in amplification attacks.
- Rejected, a BC Government name: a public resolver would be sent that name on
  every run.
- Rejected, a name the user chooses: a new field, a migration and a form change
  that no spec asks for.
- The name does not decide the result (D94). No answer record is read.

#### D94. Any matching reply passes, and an error code gets a note

`REFUSED`, `SERVFAIL`, `NXDOMAIN` and every other response code pass.
`ProbeResult.Note` then says, for example: "The server answered with REFUSED:
it is reachable, but it did not resolve the test name example.com."

- Pros: the test is about reachability, and a reply with an error code proves
  that the packet reached a DNS server and came back. An internal DNS server
  that refuses outside names still passes.
- Cons: a server that answers every query with an error is shown as a pass. The
  note is the only sign, and it is not saved until piece 5 adds the column.
- Rejected, only "success" passes: a server that is reachable but does not
  resolve public names would fail, and the failure would point at the network.
- A reply that the server cut short (the "truncated" flag) passes with no note.
  The server did answer, and the probe does not need the rest.

#### D95. A packet is the reply only if it matches the query

A reply is accepted only when all of these hold:

1. It comes from the IP address and port that were queried. The probe uses a
   connected UDP socket, so the operating system drops everything else.
2. It has a complete 12-byte header.
3. Its ID equals the query's ID. The ID is random for every probe, from the
   system's secure random source.
4. It is marked as a response to a standard query. An echo of the probe's own
   packet is therefore not a reply.
5. It repeats exactly one question, the probe's own: the name (ignoring upper
   and lower case), the type and the class.

One exception to rule 5, decided by Bilal Suboor on 2026-12-31: some servers send
an error code with no question at all. That packet is accepted when rules 1 to
4 hold and the code is not "success".

- A packet that does not match is ignored and the probe keeps listening. Such a
  packet can cause neither a pass nor a failure. If nothing else arrives, the
  result is the runner's timeout.
- A packet of 4096 bytes or more is ignored too. A reply to this query is at
  most 512 bytes. Windows reports a packet that does not fit as an error and
  Linux cuts it off, so one rule was needed for both.
- Pros: a late reply to an earlier run, a stray packet and a packet from another
  host cannot produce a result.
- Cons: a server that answers from another address than the one queried fails
  with a timeout. Such a setup is rare, and normal clients reject it as well.
- Rejected, accept any packet from the server: an echo service or a late reply
  would pass.
- Not covered: a network that answers in place of the real server (L3).

#### D96. A lost packet is sent again, after 3 and after 6 seconds

UDP gives no delivery guarantee. The same query, with the same ID, is sent at
most three times: at the start, after 3 seconds and after 6 seconds. With the
default timeout of 10 seconds, the last one has 4 seconds to be answered.

- Pros: one lost packet is not saved as a failure, and so does not create a
  false state change in piece 5.
- Cons: the latency counts from the first send, so a reply after one resend
  shows about 3 seconds. A reply can also belong to the first query, from a
  server that took more than 3 seconds.
- For that reason the result gets a note whenever the reply came after a resend
  (asked for by Bilal Suboor on 2026-12-31): "The reply arrived only after the
  query was sent 2 times. A packet was probably lost, or the server took more
  than 3 second(s) to answer, so the latency does not show the server's normal
  speed." It can stand together with the note from D94.
- Rejected, one send only: every lost packet would be a failure.
- Rejected, a new ID for each send: a slow reply to the first query would then
  be thrown away.
- Rejected, count the latency from the last send: it would be wrong when the
  reply belongs to the first query.
- The interval and the count are constants in `DnsProbeHandler`, not settings.
  If `Probe:TimeoutSeconds` is 3 or less, no resend happens.
- A closed port is reported at once, not after the timeout, when the server's
  machine says so: "Nothing is listening on UDP port 53 at 8.8.8.8." Windows
  and Linux report this with different error codes, and both give this text.
  Many firewalls drop that message, and the result is then a timeout.

#### D97. The DNS message is built by hand, over UDP only

- Pros: no new package. The probe needs one fixed query and the first bytes of
  the reply, which is about 100 lines.
- Cons: code of our own to maintain. It reads no answer records, so it cannot be
  reused to resolve names.
- Rejected, a DNS client package: a new dependency for one packet, with its own
  retry and cache rules that would have to be turned off.
- Rejected, a second try over TCP when the reply is truncated: the reply to this
  query is small, and D94 already counts a truncated reply as an answer.

#### D98. Two tests use the machine's own name resolution

The host name path cannot be pointed at a fake server, because the system
decides where it sends its lookups.

- One test resolves `localhost`. No packet leaves the machine.
- One test resolves `hnw-dns-probe-test.invalid` and expects a failure. The
  `.invalid` domain is reserved (RFC 2606), so the name can never exist. The
  machine may send this lookup to its DNS server. The test also passes with no
  network, because the lookup fails either way.
- Every other DNS test uses the fake server on a loopback address.
- Cons: the header of the test project says that the tests need no network.
  That is still true, but one test may now send one DNS lookup.
- The IPv6 test (`::1`) returns without checking anything on a machine that has
  no IPv6. xUnit 2 cannot mark a test as skipped while it runs.

### How to check it

```powershell
dotnet build HNW.sln
dotnet test HNW.sln
```

Expect 264 passing tests: 208 from before and 56 new ones.

For this piece the AI ran on the developer machine, not in a cloud workspace.

Checked on the developer machine (Windows, .NET SDK 10.0.405) by the AI on
2026-12-31:

- All 264 tests pass, three times in a row.
- Real queries through the probe runner, from a throwaway program outside the
  repo: three to `8.8.8.8` passed, with a latency of 16 to 31 ms and no note. One
  to `192.0.2.1` failed with "No answer within 10 second(s)." after 10.0
  seconds, so there was no sign of interception on this network (L3).

Checked on Linux by the AI on 2026-12-31 (the `mcr.microsoft.com/dotnet/sdk:10.0`
image in Podman, .NET SDK 10.0.405, on a read-only copy of the repo):

- All 264 tests pass, three times in a row. IPv6 was available, so the `::1`
  test ran.
- The DNS tests were also run against 18 deliberately broken versions of the
  probe, one fault at a time. Among them: the ID, the response flag or the
  question not checked, a "success" reply without a question accepted, an error
  reply without a question rejected, no resend, resends without a limit, a new
  ID on a resend, the same ID for every probe, a packet that is too large
  accepted, a missing note, the Linux error code for a closed port not
  handled, cancellation swallowed, and an IP address handed to the system's
  resolver. Each one made at least one test fail.
- Not broken on purpose: rule 1 of D95. It is enforced by the operating system,
  and one test covers it by sending a valid reply from another port.

Checked by Bilal Suboor on the developer machine (Windows) on 2026-12-31: all 264
tests pass.

---

## Piece 4: NTP and SMTP probes

**Commit**: `feat(004): add the NTP and SMTP probes`

### What was built

| File | Change |
|------|--------|
| `Probes/NtpProbeHandler.cs` | New. Sends one NTP request over UDP and waits for the reply that matches it. |
| `Probes/NtpMessage.cs` | New. Builds the request, decides whether a packet is the reply, and reads what the reply says about the server. |
| `Probes/SmtpProbeHandler.cs` | New. Connects, reads the greeting, sends `QUIT`. |
| `Probes/SmtpGreeting.cs` | New. Reads a greeting of one or more lines and makes its text safe. |
| `Probes/UdpExchange.cs` | New. The UDP rules of piece 3, moved here so that DNS and NTP share them (D99). |
| `Probes/DnsProbeHandler.cs` | Uses `UdpExchange`. Its behaviour and its messages are unchanged. |
| `Probes/SocketErrorText.cs` | One new method for a failed name lookup, used by DNS and NTP. |
| `Probes/ProbeHandlerFactory.cs`, `Program.cs` | `NtpServer` and `SmtpRelay` use their own handlers. Every probe in the spec now has one. |
| `tests/.../Probes/FakeUdpServer.cs` | New. The serving code of `FakeDnsServer`, moved here for NTP to share. |
| `tests/.../Probes/FakeNtpServer.cs`, `FakeSmtpServer.cs` | New. Local servers for the tests. |
| `tests/.../Probes/NtpMessageTests.cs`, `NtpProbeHandlerTests.cs`, `SmtpGreetingTests.cs`, `SmtpProbeHandlerTests.cs` | New. |
| `tests/.../Probes/ProbeTestRunner.cs` | New. Builds the real runner around one handler. The HTTP and DNS timeout tests use it instead of building the whole factory. |
| `tests/.../Probes/FakeDnsServer.cs`, `DnsProbeHandlerTests.cs`, `HttpProbeTests.cs`, `NetworkProbeRunnerTests.cs` | Follow the changes above. No DNS test changed what it checks. |
| `docs/decisions/003-network-test-config.md` | The result of the real NTP queries is added to D37. |

### Why it was built this way

NTP is the second probe that uses UDP, and it needs the same four things as
DNS: replies only from the queried address, a way to match a reply to the
request, a resend after a lost packet, and one wording for a closed port. That
code is now in one class. Each of the two probes keeps only its own message
format.

SMTP is the first protocol where the server speaks first. The probe therefore
has nothing to send before it can judge the server, and it was built to send as
little as possible afterwards.

### Decisions

#### D99. DNS and NTP share one class for the UDP rules

The send, resend and listen loop of piece 3 moved from `DnsProbeHandler` to
`UdpExchange`, with the resend note and the socket error messages.

- Pros: each rule exists once (as in D82). A fix to the resend logic reaches
  both probes.
- Cons: `DnsProbeHandler`, which was already pushed, changed in this piece.
- What guards the change: no DNS test changed what it checks, and all of them
  pass. Their fake server was split in two files, and one test builds its
  runner with the new helper.
- Rejected, a copy of the loop in the NTP probe: about 50 lines of timing code
  twice, which would drift apart.

#### D100. The NTP request carries a random value, and the reply must return it

The request is a 48-byte client request, version 4. Its transmit timestamp
holds 8 random bytes from the system's secure random source, not the time. An
NTP server must copy that field into the "origin" field of its reply.

A reply is accepted only when all of these hold:

1. It comes from the IP address and port that were queried (D95, rule 1).
2. It is at least 48 bytes long.
3. Its first byte says "server reply" (mode 4). This is the check that the spec
   asks for. An echo of the probe's own packet has mode 3 and is not a reply.
4. Its origin field equals the random value of this probe.

A packet that does not match is ignored, as for DNS.

- Pros: a late reply to an earlier run, a stray packet or a broadcast cannot
  produce a result. The request does not give away the machine's clock.
- Cons: a server that does not copy the field, against RFC 5905, fails with a
  timeout. `time.cloudflare.com` copies it (see "How to check it").
- Rejected, the spec's check alone: any NTP server packet from that address
  would pass, also one that answers somebody else.
- The server's version number is not checked. A server may answer in version 3.
- The server's time is not read and not compared with the local clock. The test
  is about reachability. A clock check would need its own pass rule.
- Resends work as in D96: the same request, after 3 and after 6 seconds, with
  the same note.

#### D101. A refusing or unsynchronized NTP server passes with a note

Bilal Suboor decided this on 2026-12-31. The reason, and the comparison with
SMTP, is in "What passes and what fails".

- A refusal is a reply with stratum 0 and a four-letter "kiss code", such as
  `DENY`, `RSTR` or `RATE`. Note: "The server answered, but refused the request
  (kiss code RATE)."
- Not synchronized is a reply with the alarm value in its first byte, with
  stratum 16, or with stratum 0 and no refusal. The kiss codes `INIT` and `STEP`
  belong here: they describe the server's own clock. Note: "The server
  answered, but says its clock is not synchronized."
- Pros: the result separates "the network path is closed" from "the server
  said no".
- Cons: a server that will never give this client the time is shown as a pass
  (R11). The note is not saved until piece 5.
- A refusal ends the probe. The request is never sent again after one, in line
  with RFC 5905, which tells a client to stop after `DENY` or `RSTR`.
- The kiss code is put in the note only when it is four letters or digits,
  because the text comes from the server.
- Not handled: `RATE` asks a client to slow down. The schedule belongs to the
  user, and the probe does not change it.

#### D102. A host name with several addresses: the next one only after an error

The default NTP test uses a host name. The probe resolves it, then queries the
first address. It moves to the next address only when the operating system
reports an error for the current one: no route, or a closed port. It never
moves on after silence, because silence ends at the probe timeout.

- Pros: a machine with no IPv6 route still reaches a server whose first
  address is IPv6. This avoids the UDP form of L1.
- Cons: if the first address is silently dropped, the test times out although
  another address may work. A second test with that IP address shows it.
- Rejected, send to all addresses at once: more packets per test, and a result
  that no longer says which address answered.
- The latency includes the lookup, as for TCP (D79).
- When every address gives an error, the message names the last one.

#### D103. DEPARTURE FROM THE SPEC: the SMTP probe reads only the greeting

**For Ryan to confirm (R9).** Bilal Suboor decided this on 2026-12-31. The spec
says: read the banner, send `EHLO`, expect 250. The probe reads the greeting
and stops there. It never sends `EHLO`, never starts TLS, never logs in and
never sends mail.

- Pros: the greeting already answers the question (see D104). The probe does
  not start a mail session on a server it was only asked to reach, every few
  minutes, from an address that may not be allowed to relay.
- Cons: a server that greets with 220 and then rejects every `EHLO` passes. A
  test on port 465 cannot work (L6).
- Rejected, the spec's `EHLO`: it starts a mail session, and it needs a host
  name for the probe to present, which no setting provides.
- Rejected, `STARTTLS`: it would test the certificate, which is useful, but it
  is a second feature with its own failure cases.

#### D104. Only a 220 greeting passes

Any other complete greeting fails, for example 421 or 554. The message gives
the code and the server's text: "The mail server at mail.example.com on port
587 answered with 554, not 220: No SMTP service here".

- The reason is in "What passes and what fails": the greeting is the server's
  own statement about the whole service, not an answer to a request.
- Pros: a relay that has blocked the API's address shows as a failure, which
  is what it is for the user.
- Cons: a server that is briefly overloaded (421) is a failure for that run.
- Rejected, pass with a note (as for DNS and NTP): after such a greeting no
  mail can be handed over, so there is no working service for a note to
  qualify.
- The latency runs until the greeting is complete. It is empty on a failure
  (D79).

#### D105. The greeting has a size limit, and its text is made safe

The destination is chosen by a user, so the server can send anything.

- At most 4096 bytes are read. A greeting that is not complete by then fails:
  "The greeting of ... is longer than 4096 bytes. It was not read further."
- Data that cannot be a greeting fails at once, also in the middle of a line:
  "... answered, but not with an SMTP greeting." A web server or an SSH server
  on that port is therefore reported in milliseconds, not after the timeout.
- A greeting may have several lines ("220-" continues, "220 " ends). Every
  line must carry the same code.
- The server's text in a failure message is cut to 200 characters, and every
  character that is not printable ASCII becomes "?". A server cannot put
  control characters or a very long text into a stored result.
- Pros: memory and stored text are bounded, whatever the server does.
- Cons: a real greeting above 4096 bytes would fail. A greeting is normally
  one short line.

#### D106. `QUIT` is sent, and can never change the result

After a complete greeting, with any code, the probe sends `QUIT` and closes.
RFC 5321 expects this from a client, also after a 554 greeting. It keeps "lost
connection" lines out of the server's log.

- The result is decided before `QUIT` is sent. Every error while sending it is
  ignored, on purpose: a broken connection, a closed one, a cancellation.
- The send has its own limit of 1 second. It does not use the probe timeout, so
  a timeout that falls in that moment does not turn a pass into a failure.
- The probe does not wait for the server's answer to `QUIT`.
- When there is no complete greeting, nothing at all is sent.
- Cons: a server that stops reading can hold the probe for up to 1 second after
  the result is known. The latency is not affected.

### How to check it

```powershell
dotnet build HNW.sln
dotnet test HNW.sln
```

Expect 373 passing tests: 264 from before and 109 new ones.

For this piece the AI ran on the developer machine, not in a cloud workspace.

Checked on the developer machine (Windows, .NET SDK 10.0.405) by the AI on
2026-12-31:

- All 373 tests pass, three times in a row.
- Real NTP queries through the probe runner, from a throwaway program outside
  the repo. `time.cloudflare.com` (it resolved to `162.159.200.1` and
  `162.159.200.123`) passed three times out of three, with a latency of 4 to 18
  ms and no note. `1.1.1.1` failed with "No answer within 10 second(s)." after
  three requests. This is recorded in D37 of the feature 003 log and in R10.
- No connection was made to a real mail server.

Checked on Linux by the AI on 2026-12-31 (the `mcr.microsoft.com/dotnet/sdk:10.0`
image in Podman, .NET SDK 10.0.405, on a read-only copy of the repo):

- All 373 tests pass, three times in a row. IPv6 was available, so the `::1`
  tests ran.
- The DNS, NTP and SMTP tests were also run against 31 deliberately broken
  versions of the new and the shared code, one fault at a time. Among them, for
  NTP: the length, the mode or the origin field not checked, a fixed value in
  place of the random one, a missing note, `INIT` counted as a refusal, the
  next address not tried. For the shared UDP code: no resend, resends without
  a limit, a packet that is too large accepted, the Linux error code for a
  closed port not handled. For SMTP: any code passes, no size limit, the text
  not cleaned or not cut, `EHLO` sent, `QUIT` not sent, an error while sending
  `QUIT` not ignored, `QUIT` without its time limit. Each one made at least one
  test fail.
- Not broken on purpose: rule 1 of D100, as in piece 3. The operating system
  enforces it, and one test covers it by sending a valid reply from another
  port.

Checked by Bilal Suboor on the developer machine (Windows) on 2026-12-31: all 373
tests pass.

---

## Piece 5: execution service

**Commit**: `feat(004): add the execution service`

### What was built

| File | Change |
|------|--------|
| `Services/INetworkTestExecutionService.cs` | New. The interface, and what a run can end as. |
| `Services/NetworkTestExecutionService.cs` | New. Runs the probe, saves the result, records a state change. |
| `Services/TestTarget.cs` | New. The text that says what a test is pointed at. |
| `Services/TestRunLocks.cs` | New. One lock per test. |
| `Services/StateChangeOptions.cs` | New. Reads `StateChange:ResultsToConfirm`. |
| `Services/ProbeLocation.cs` | New. The name of the place the probes run from. |
| `Probes/HttpProbeClient.cs` | The security gateway note for a redirect, a 401 and a 403. |
| `Program.cs`, `appsettings.json` | Registers the classes above. The new setting, with its default of 1. A log line at startup with the location. |
| `HNW.Data/Models/NetworkTestResult.cs`, `ApplicationDbContext.cs` | Three new columns on results: `Note`, `Location`, `Target`. |
| `HNW.Data/Migrations/20261231192734_AddResultNoteLocationAndTarget.cs`, its `.Designer.cs`, and the model snapshot | Generated by `dotnet ef`. Not edited by hand. |
| `tests/HNW.Api.Tests/NetworkTestExecutionServiceTests.cs` | New. |
| `tests/HNW.Api.Tests/Probes/HttpProbeTests.cs` | Tests for the gateway note. The status test that expected no note for a 401 now uses a 400. |

Nothing calls the service yet. Piece 6 (run-now) is the first caller.

### Why it was built this way

The scheduler job and the run-now endpoint must save and compare a result in
exactly one way, so that work is in one service that both will call. The slow
part, the probe, is kept apart from the part that must not overlap, the save.

A result is only worth comparing with earlier results for the same target.
Each result therefore stores what it tested, and the comparison never looks
further back than the last result for another target.

### Decisions

#### D107. One scoped service, and it reports what happened without throwing

`RunAsync(testId)` returns one of three outcomes: `Saved`, with the result and
any state change; `TestNotFound`; or `TargetChanged` (D112).

- Pros: the job and the endpoint each turn an outcome into what suits them, a
  log line or an HTTP status. Neither has to catch exceptions for cases that
  are expected.
- Cons: a caller can forget to look at the outcome.
- The service does not check `IsEnabled`. The two callers have different
  rules: a job must skip a disabled test (D46), and run-now answers 400. A
  check here would have to know who is calling.
- The service is scoped, like the database context it uses. The lock table and
  the location are singletons.
- Rejected, the names of WP01 where they differ: as in D75.

#### D108. A result carries the time its probe started

`ExecutedAt` is taken before the probe runs, from a clock that tests can
replace.

- Pros: it is when the target was tested. A result that ends in a 10 second
  timeout is not dated 10 seconds late, so results line up with the schedule.
- Cons: results are not always saved in the order of their times (L7).
- Rejected, the time of the save: simple ordering, but the time would depend on
  how long the probe took.

#### D109. State, and the setting for how many results confirm a change

This builds AD1. `StateChange:ResultsToConfirm` is 1 by default, may be 1 to 5,
and is checked at startup like the probe timeout.

- A test has a state: passing or failing. It is the new state of its last
  state change, or, when it has none, the outcome of its first result (the
  baseline, D110). The first result therefore never records a change, because
  there is nothing to compare it with.
- A change is recorded when the newest results, as many as the setting says,
  all agree with each other and differ from the state.
- The record carries the time of the first of those results. With the default
  of 1 that is the result itself.
- With 1 this is FR-004-06: a result that differs from the one before it
  records a change.
- Pros: the spec's behaviour is the default, and the other behaviour needs no
  new code (R12).
- Cons: with a value above 1 a confirmed change is recorded one or more runs
  late, and a test that alternates never records one (AD1).
- Each change writes one line to the log: a warning when the test starts to
  fail, an information line when it recovers.
- `NetworkTestStateChange.Note` is left empty. No spec says what it should
  hold.

#### D110. A new baseline when the target of a test is edited

Bilal Suboor asked for this on 2026-12-31: after an edit of the destination,
the port or the service type, the old results describe a different target, so
the next result must start again and record no change.

- Each result stores its target in a new `Target` column, for example
  `TcpPort|db.example.com|1433`: service type, destination in lower case, port.
- Two targets are the same exactly when `NetworkTestService.UpdateAsync` of
  feature 003 would say that the target did not change. The destination is
  compared without letter case, so a change of letter case alone is not a new
  target.
- The baseline is the first result of the current unbroken run of results for
  the same target. The run goes back to the latest stored result for another
  target. Older results, and state changes from before the baseline, are not
  looked at.
- A to B and back to A: if a result for B was stored in between, A starts a
  new baseline. If B never ran, the results for A are still unbroken and A
  continues.
- An edit of the name, the schedule or the enabled flag changes nothing here.
- Pros: exact. No change to the code of feature 003. The history also says
  what each result tested, which it did not before: results from before an
  edit used to sit under the edited test with no sign of the old target.
- Cons: about 20 to 60 more bytes in every result row, and results are never
  purged. Two more small queries per run.
- Rejected, option A, use `UpdatedAt` of the test: no new column, but every
  edit sets it, also a rename, a schedule change, and enable or disable. Each
  of those would start a new baseline. Example: a test fails, someone renames
  it, it recovers. The recovery would never be recorded.
- Rejected, option C, a `TargetChangedAt` column on the test: the smallest in
  storage and the simplest to query. But it changes `NetworkTestService` of
  feature 003, which is waiting for review, and it migrates the test table.
  Old results would still not say what they tested, and only the latest edit
  would be known.
- Limit: results stored before this piece would have an empty target. None
  exist, because nothing saved a result before piece 5.

#### D111. One lock per test around the save, and one save

The lock covers reading the stored results, deciding, and saving. It does not
cover the probe. The result and its state change are written in one save.

- Why: a scheduled run and a run-now of the same test can finish at the same
  moment. Without the lock, both would read the same stored state and both
  would record the same change. With it, the second one sees what the first
  one stored.
- Pros: the same change cannot be recorded twice. A result is never stored
  without its state change, or the other way round.
- Cons: it works inside one process only, which is assumption A1. Two copies of
  the API could still both record a change. One small lock object per test is
  kept in memory for as long as the API runs.
- Known limit: L7. Rejected alternatives are listed there.

#### D112. A test that is deleted or edited while its probe runs

A probe can take as long as the timeout. After it, inside the lock, the test is
read again.

| What happened during the probe | What is stored | Outcome |
|--------------------------------|----------------|---------|
| The test was deleted | Nothing | `TestNotFound` |
| Its destination, port or service type was edited | Nothing | `TargetChanged` |
| It was disabled, renamed, or its schedule was edited | The result | `Saved` |

- A delete is a soft delete, so the row is still there and a save would have
  worked. Nothing is saved because the user removed the test: a result dated
  after the delete would be wrong if the row is ever looked at again.
- An edited target stores nothing because the result describes the old target.
  Saved under the new one, it could record a false state change.
- A disabled test keeps the result: the probe did test this target, and a
  disabled test keeps its history.
- A cancelled run stores nothing, as D81 says.
- Not handled as a case of its own: the row is removed from the database
  between the second read and the save. The save then fails and the error goes
  to the caller. The API has no way to remove a row.

#### D113. Note, Location and Target columns, from a generated migration

This builds AD2 and the earlier decision to save the note.

| Column | Type | Holds |
|--------|------|-------|
| `Note` | text, up to 1000, optional | `ProbeResult.Note` |
| `Location` | text, up to 100, required | Where the probe ran, for example `emerald/be808f-dev` |
| `Target` | text, up to 320, required | What was tested (D110) |

- The migration was generated with `dotnet ef` 9.0.0 and not edited. It holds
  the three columns and nothing else, so the hand-written migration of feature
  003 had left the model snapshot correct.
- `Location` is "cluster/namespace" from `OPENSHIFT_CLUSTER` and
  `OPENSHIFT_NAMESPACE`. A variable that is missing is left out, and with
  neither the value is "local". It is read once at startup and written to the
  log. Nothing sets the variables yet (G2).
- `ErrorMessage` is cut to 2000 characters and `Note` to 1000 before the save,
  so a long text cannot make the save fail. The longest note today is about 270
  characters: two notes joined, such as the gateway note and the "no discovery
  document" note.
- Existing rows would get an empty `Location` and `Target`. None exist.
- Not chosen: the note in `ErrorMessage`, which is shown in the error style and
  documented as empty on success.
- For the developer: the columns are added to a database the next time the API
  starts against it, because the API applies migrations at startup.

#### D114. A pass on a redirect, a 401 or a 403 gets a security gateway note

"The answer (HTTP 302) may come from a security gateway or a sign-in page in
front of the destination, not from the destination itself."

- It applies to every status from 300 to 399, to 401 and to 403. It is in the
  class that the HTTP and the OIDC probe share.
- An OIDC result can carry it together with the "no discovery document" note.
  The gateway note comes first.
- Pros: the weak point of D84 is visible on the result. A block page that is
  sent as a redirect or a 403 no longer looks like a plain pass.
- Cons: a healthy API that answers 401 to a request without a login gets the
  note too. The probe cannot tell the two apart.
- The address a redirect points to is not stored. It is text from the server,
  and D85 already keeps the probe away from it.
- The result is still a pass. A note never changes that ("What passes and what
  fails").

#### D115. L1, the broken IPv6 address, is not fixed in this piece

Bilal Suboor decided this on 2026-12-31.

- What changed with this piece: results are saved and never purged. A latency
  that includes a wait for a broken address, or a failure caused by it, now
  stays in the history, and a false failure can record a state change.
- Why it is still not fixed: it has not been seen on a real target. The 2
  seconds in L1 were measured on Windows against a closed local port. Whether
  pods on Emerald have an IPv6 route at all is not known.
- The fix is a piece of its own: trying the addresses at the same time changes
  the TCP, HTTP, OIDC and SMTP probes, which are built and tested.
- When to come back to it: a real target shows a steady latency of 2 seconds or
  more, or a timeout that other tools do not see.

### How to check it

```powershell
dotnet build HNW.sln
dotnet test HNW.sln
```

Expect 442 passing tests: 373 from before and 69 new ones.

The tests cover the three cases that were asked for: a change of letter case
only (the same target), A to B and back to A when B ran in between (a new
baseline), and the same when B never ran (A continues).

For this piece the AI ran on the developer machine, not in a cloud workspace.

Checked on the developer machine (Windows, .NET SDK 10.0.405) by the AI on
2026-12-31:

- All 442 tests pass, three times in a row.
- The migration, on a throwaway `mariadb:10.11` container on port 3307, which
  was removed afterwards. All five migrations applied to an empty database.
  The new one was then reverted and applied again. The table had the three new
  columns with the types above. The developer's own database was not used.
- The service itself, against that same throwaway database, because the unit
  tests use an in-memory database that does not run real SQL. With a scripted
  probe: a plain change and recovery, the new baseline after an edit, the
  three cases above, state changes from an older run ignored, texts cut to
  their columns, and, with the setting at 2, a change confirmed by the second
  result and dated at the first. All gave the same result as the unit tests.

Checked on Linux by the AI on 2026-12-31 (the `mcr.microsoft.com/dotnet/sdk:10.0`
image in Podman, .NET SDK 10.0.405, on a read-only copy of the repo):

- All tests pass: 441 three times in a row, and 442 once after the last test
  was added.
- The tests were also run against 31 deliberately broken versions of the new
  code, one fault at a time. Among them: no lock, the time taken at the save,
  a deleted test or an edited target still saved, the run not cut at the last
  result for another target, old state changes counted, the setting ignored,
  the change dated at the last result, a text not cut, the state change not
  saved, the destination compared with letter case, the port or the service
  type left out of the target, no note for a 403 or for a redirect, and a note
  for every 4xx.
- 30 of the 31 made at least one test fail on the first run. One did not: using
  the earliest result for another target where the latest is needed. No test
  switched targets more than twice. A test that goes A, B, A, B, A was added,
  and that fault now fails it. This is the 69th new test.

Checked by Bilal Suboor on the developer machine (Windows) on 2026-12-31: all 442
tests pass.

---

## Piece 6: run-now and the Run button

**Commit**: `feat(004): add run-now and the Run button`

### What was built

| File | Change |
|------|--------|
| `Services/INetworkTestRunNowService.cs` | New. The interface, and the result that run-now returns. |
| `Services/NetworkTestRunNowService.cs` | New. The rules of run-now, and its messages. |
| `Services/RunNowGate.cs` | New. One run-now per test, and a limit over all tests. |
| `Services/RunNowOptions.cs` | New. Reads `RunNow:MaxConcurrentRuns`. |
| `Controllers/NetworkTestsController.cs` | The endpoint `POST /api/network-tests/{id}/run-now`. |
| `Infrastructure/GlobalExceptionHandler.cs` | Two new exceptions: 409 and 429. |
| `Services/INetworkTestService.cs`, `NetworkTestService.cs` | The latest result of a test in the list now carries its `Note`. |
| `Program.cs`, `appsettings.json` | Registers the classes above. The new setting, with its default of 5. |
| `tests/HNW.Api.Tests/NetworkTestRunNowServiceTests.cs` | New. |
| `HNW.WebClient/src/api/networkTestsApi.js` | The run-now call waits 65 seconds. |
| `HNW.WebClient/src/pages/TestsPage.jsx` | The Run button, the line above the table, the error message and the note in the table, BC time. |
| `HNW.WebClient/src/pages/DashboardPage.jsx` | The note on a tile, long texts cut short, BC time. |
| `HNW.WebClient/src/components/ExpandableText.jsx` | New. A long text with "Show all" and "Show less". |
| `HNW.WebClient/src/utils/bcTime.js`, `resultText.js` | New. The time of a result in BC time, and the words shown for a result and a run. |
| `HNW.WebClient/src/index.css` | Styles for the parts above, and the layout of the table of tests (D127). |
| `bcTime.test.js`, `resultText.test.js`, `ExpandableText.test.jsx` | New. |

No migration and no new package.

### Why it was built this way

Run-now has rules that a scheduled run does not have: a disabled test is
refused, and somebody is waiting for the answer. Those rules are in a service
of their own. The probe, the saved result and the state change still come from
the execution service of piece 5, so a result is saved in one way only.

The API is public in phase 1 (R13). The Run button is therefore not the only
caller, and what stops repeated runs has to be in the API as well as on the
page.

### What the endpoint answers

| Case | Answer |
|------|--------|
| The probe ran and passed, or ran and failed | 200 with the saved result |
| The test does not exist, or is deleted, before or during the probe | 404 |
| The test is disabled | 400, "This test is disabled. Enable it to run it." |
| A run-now of this test is in progress | 409, "This test is already running." |
| 5 run-now requests are in progress (the setting) | 429, "5 tests are already being run by hand, which is the limit. Wait for one to finish, then try again." |
| The destination, port or service type was edited during the probe | 409, "The test was edited while it ran. Nothing was saved. Run it again." |
| The test was disabled during the probe | 200 with the saved result (D112) |
| The caller closed the connection | The probe is cancelled and nothing is saved (D81) |

The result has `id`, `isSuccess`, `latencyMs`, `statusCode`, `errorMessage`,
`note`, `executedAt`, `location` and `stateChanged`.

### Decisions

#### D116. The rules of run-now are in their own service

- `NetworkTestRunNowService` checks the test, asks the gate (D118, D119), calls
  the execution service, and turns its outcome into a result or an exception.
  The controller method is two lines, like the others in that file.
- Pros: the execution service stays as piece 5 left it, and the scheduler job
  of piece 8 can call it without the rules of run-now.
- Cons: one more class and one more interface.
- Rejected, put the checks in the controller: every other check of this API is
  in a service, and the header of the controller says so.
- Rejected, put the checks in the execution service: a scheduled run must skip
  a disabled test silently and must not be counted by the limit (D107).

#### D117. A probe that fails is a 200

- The request worked: the probe ran and its result is saved. The result says
  that the target failed, with `isSuccess` false and the reason.
- Pros: the page can tell "the target is down" from "the run could not be
  done". The first is a result, the second is an error.
- Rejected, 502 or 503 for a failing target: a proxy or a monitoring tool would
  read it as a failure of this API.

#### D118. One run-now per test at a time, and the second gets 409

Bilal Suboor decided this on 2026-12-31.

- `RunNowGate` keeps the ids of the tests that are being run by hand. A second
  request for the same test is refused at once with "This test is already
  running."
- Pros: many clicks, or a script, give one probe and one result. The answer is
  immediate.
- Cons: it works inside one process only (A1). With two copies of the API, two
  run-now requests of one test could run together. The results would still be
  saved one after the other, but only inside each copy (D111).
- A scheduled run does not block a run-now, and is not blocked by one. That
  overlap is L7.
- Rejected, let the second request wait for the first and return that result:
  the caller would get a result from before the request was sent.
- Rejected, let both run: two probes to the same target for nothing.

#### D119. At most 5 run-now requests at once over all tests, and the next gets 429

Bilal Suboor decided this on 2026-12-31. It is a question for Ryan (R13).

- The setting is `RunNow:MaxConcurrentRuns`. The default is 5 and the allowed
  range is 1 to 50. A value outside the range stops the API at startup with a
  clear error, like the other settings of this feature.
- Why: the API is public in phase 1, and every run-now makes the API contact a
  target and hold a request open for up to the probe timeout.
- Scheduled runs are not counted, so the Run button can never hold up the
  schedule.
- A request that is refused takes no place: not a disabled test, an unknown
  test, or a test that is already running.
- **What it does not do**: it limits runs at the same time only. It does not
  stop someone from running tests again and again, one after the other. That
  is known limit L9.
- Cons: it works inside one process only (A1). Two copies of the API would
  allow 5 each.
- Rejected, a limit per caller: the API has no sign-in yet, and an IP address
  behind the OpenShift router is not a reliable name for a caller.
- Rejected, ASP.NET rate limiting middleware: it is the right tool for L9, but
  it is a decision for the whole API and not for one endpoint (R13).

#### D120. The checks run in a fixed order, so the caller gets the real reason

- The order is: 404 (unknown or deleted), 400 (disabled), 409 (already
  running), 429 (the limit).
- A deleted test that is also disabled is 404, not 400. A caller must not learn
  from the answer that a deleted test existed.
- A disabled test is 400 also when the limit is reached. Waiting would not
  help, so "try again" would be the wrong advice.
- A test that is already running is 409 also when the limit is reached, for the
  same reason.

#### D121. Deleted during the probe is 404, and edited during the probe is 409

These were the proposals of piece 5 (D112). They are now built.

- Deleted: the same answer as for a test that was deleted before the request.
- Edited: the result would describe a target that the test no longer has, so
  nothing is saved, and the message says to run the test again.
- Pros: 409 tells the page that a second try makes sense. 404 tells it that the
  test is gone.

#### D122. A caller that closes the connection gets no result, and it is not an error

- The request's cancellation reaches the probe. The run stops and nothing is
  saved (D81). The place in the gate is given back.
- No code of this project handles the closed connection. ASP.NET Core ends
  such a request itself.
- This was found with a real call. The AI first wrote code for this case in
  `GlobalExceptionHandler`. A real request that was abandoned after 2 seconds
  never reached that code: the line it would have logged was not in the log,
  and no error was logged either. The code and its two tests were removed
  again.

#### D123. The Run button: one state per test, and it always comes back

Bilal Suboor decided on 2026-12-31 that the button must come back after a
failed run.

- While a run is in progress, the button of that test says "Running..." and is
  disabled. The buttons of other tests stay usable. Before this piece, one run
  disabled every Run button.
- The button comes back when the run ends in any way: a pass, a failure, a
  refusal by the API, a lost connection or a timeout. This is one `finally`
  block in `TestsPage.jsx`.
- The list is loaded again at once, not after 3 seconds (003, gap 13).
- A line above the table says what happened: "db-check passed in 23 ms.",
  "db-check failed: (the reason)", or the message of the API. A note is shown
  under it. The line has a Dismiss button, and starting the test again removes
  it. Before this piece, a failed run showed nothing.
- In the table, a result without a latency, such as a failed one, shows the
  time only. The first version showed "- ms -" in front of it.
- The run-now call waits 65 seconds, not the 15 seconds of the other calls.
  `Probe:TimeoutSeconds` can be up to 60 (D77), and a result that arrives must
  not be reported as an error. See L8 for what this does not solve.
- When the wait ends anyway, the line says that the result may still have been
  saved, and the list is loaded again.
- Cons: the state is in the page. A second browser tab shows the button as
  usable during a run, and a click there gets the 409 of D118. Loading the
  page again during a run closes the connection, which cancels the run and
  saves nothing (D122). Bilal Suboor found this in his own check.

#### D124. The error message and the note are shown, cut short, as plain text

Bilal Suboor decided this on 2026-12-31.

- Tests table, "Last Result" cell: under the latency and the time, the error
  message of a failing result, and the note of a result that has one.
- Dashboard tile: the note, under the "Last:" line. The error message was
  already there.
- The line after a run shows the whole text.
- A text of more than 90 characters is cut, and ends with three dots. In the table a "Show all"
  button shows the whole text, and "Show less" cuts it again. A dashboard tile
  is itself a button and cannot hold another one, so a cut text ends with
  "(select the tile to read all)" and selecting the tile shows the whole text.
- **Plain text only.** These texts come from the server that was tested. They
  are given to React as text, which shows them as text. `dangerouslySetInnerHTML`
  is not used anywhere in the web client. A test renders a text with an `<img>`
  and a `<script>` tag and checks that both are shown as characters.
- The History dialog is not part of this. Its endpoint belongs to feature 005
  and does not exist yet (003, gap 14). It will need a Note column (G4).

#### D125. Result times are shown in fixed BC time

Agreed before building. It matches D59 of feature 003.

- The format is `2026-12-31 12:09:41 BC time`. The date is always shown,
  because the latest result of a daily test can be from yesterday.
- `bcTime.js` moves the time by the one offset constant of the web client
  (`BC_UTC_OFFSET_MINUTES`) and reads the UTC fields. The time zone of the
  browser is never used. Tests run it with the computer set to five different
  time zones and expect the same text.
- Three places changed: the tests table, the History dialog and the dashboard
  tile. The table showed the time without a date before.
- Storage stays in UTC, and the API still sends UTC.

#### D126. The list of tests carries the note of the latest result

- `NetworkTestResultSummaryDto`, from feature 003, has one new field at its
  end, `Note`. Nothing was removed or renamed.
- Why: the table and the dashboard read the latest result from the list of
  tests, and had no other way to get the note.

#### D127. The layout of the table of tests

Bilal Suboor asked for this on 2026-12-31, after his own check: the Last Result
column was so narrow that words broke in the middle and the row of the SSO
test was very tall, while the Actions column had unused space.

- Last Result has a minimum width of 17rem. The latency and the time are one
  line that never wraps.
- The error message and the note break between words. A word is broken only
  when it is longer than the column. A long word does not make the column
  wider, so it cannot stretch the table.
- The cause of the first layout: the text used `overflow-wrap: anywhere`, which
  lets the browser count every letter as a place to break when it sizes a
  column, so the column shrank to almost nothing. It now uses `break-word`.
- The five buttons take two lines, three and then two. In one line they need
  about 400 pixels, which the page does not have beside the other seven
  columns: its content is at most 1232 pixels wide.
- The cells of this table have 10 pixels at each side, not 16, to make room.
- When the window is too narrow for the table, the table scrolls sideways
  inside its own box. The columns are not crushed, and the rest of the page
  does not scroll sideways.
- Cons: below about 1250 pixels of window width, the Actions column is reached
  by scrolling sideways.
- Rejected, all five buttons in one line: the table would scroll sideways on
  every screen.
- Rejected, a fixed table layout with a width per column: host names and test
  names differ too much in length for fixed widths.
- Checked by the AI with screenshots from headless Edge of the running page,
  with the three default tests, at window widths of 1920, 1280, 1000 and 480
  pixels. A row with a word of about 300 letters was checked with a copy of the
  table's HTML and the real stylesheet, because that needs a result that the
  developer's database does not have. The sideways scroll itself cannot be
  seen in a still picture: the pictures show that the table is cut at the edge
  of its box and that the page keeps its width.

### How to check it

```powershell
dotnet build HNW.sln
dotnet test HNW.sln
cd src/HNW.WebClient
npm test
npm run build
```

Expect 477 passing .NET tests: 442 from before and 35 new ones. Expect 159
passing web tests: 114 from before and 45 new ones.

`npm test` must be started from a path with an upper-case drive letter, such as
`C:\Users\...`. From Git Bash with `/c/Users/...`, every test file fails with
"Cannot read properties of undefined (reading 'config')". This is a problem of
the test tool on Windows, not of the tests.

`npm run lint` cannot run: the web client has no ESLint configuration file
(G3).

For this piece the AI ran on the developer machine, not in a cloud workspace.

Checked on the developer machine (Windows, .NET SDK 10.0.405) by the AI on
2026-12-31:

- All 477 .NET tests pass, three times in a row.
- All 159 web tests pass, and `npm run build` succeeds.
- The endpoint, with real HTTP calls. The API ran on port 5299 against a
  throwaway `mariadb:10.11` container on port 3307, with the limit set to 2.
  The container was removed afterwards, and the developer's own database was
  not used. The targets were local, plus `192.0.2.1` and `192.0.2.2`, which
  never answer, to hold a run open for 10 seconds.

| Call | Answer |
|------|--------|
| A TCP test to an open local port | 200, `isSuccess` true, 3 ms |
| A TCP test to a closed local port | 200, `isSuccess` false, "Connection refused by 127.0.0.1 on port 1." |
| An id that no test has | 404 |
| A disabled test | 400, with the message |
| The same test again while its first run was held open | 409, "This test is already running.", in 14 ms |
| A third test while two runs were held open | 429, with the limit of 2 in the message |
| The third test again after the two had ended | 200 |
| A deleted test | 404 |
| A run abandoned by the caller after 2 seconds | No result saved, no error in the log, and the same test could be run again at once |
| An HTTP test to a local server that answers 302 | 200, `isSuccess` true, `statusCode` 302, and the security gateway note. The list of tests then carried the same note. |
| `GET` on the address | 405 |

Checked on Linux by the AI on 2026-12-31 (the `mcr.microsoft.com/dotnet/sdk:10.0`
image in Podman, .NET SDK 10.0.405, on a read-only copy of the repo):

- All 477 .NET tests pass, three times in a row.
- The run-now tests were also run against 30 deliberately broken versions of
  the new C# code, one fault at a time. Among them: a disabled test runs, a
  deleted and disabled test answered as 400, the place in the gate never given
  back, a second run of one test allowed, the limit not enforced or off by
  one, the limit checked before the test, an edited target answered as 404, a
  field of the result not returned, the 409 or the 429 answered as 500,
  another route or HTTP method, and the note missing from the list of tests.
  All 30 made at least one test fail.


Checked on Windows by the AI, on a copy of the web client:

- The web tests were run against 31 deliberately broken versions of the new
  JavaScript, one fault at a time. Among them: the browser's time zone used
  for the hours or for the date, the offset added the wrong way, the label left
  out, a text of exactly 90 characters cut, a failure shown as a pass, a
  latency of 0 left out, the note dropped, a timeout not recognised, the wrong
  test removed from the running tests, and the server's text set as HTML. All
  31 made at least one test fail.

**Not covered by any automated test**: the Run button itself, the line above
the table, and the click on "Show all". The repo has no setup for testing a
React page in a browser, and adding one means new packages (G5). What the
button does was put into small functions that are tested (`resultText.js`),
and the rest is checked by hand with the list below.

#### Checking the button by hand

Start the API and the web client, and open the Network Tests page.

1. **A test that passes.** Add a TCP Port test for `127.0.0.1`, port 3306 (the
   local MariaDB). Click Run. The button says "Running..." and is disabled, then
   comes back. A green line says "... passed in N ms." The row shows the
   latency and a time that ends in "BC time".
2. **A test that fails.** Add a TCP Port test for `127.0.0.1`, port 1. Click
   Run. A red line says "... failed: Connection refused by 127.0.0.1 on port
   1." The button is back, and a second click runs the test again. The row
   shows the same reason in red under the time.
3. **A test with a note.** Add an HTTP Endpoint test for `github.com`, port 80.
   Click Run. The green line has a second line that starts with "Note:". The
   row shows the note cut short with "Show all", and "Show all" shows the whole
   text.
4. **Many clicks.** Add a TCP Port test for `192.0.2.1`, port 81, which takes
   10 seconds to fail. Click Run. The button cannot be clicked again while it
   says "Running...". The Run buttons of the other tests still work.
5. **Already running.** Open the page in a second browser tab. Click Run for
   the test of step 4 in the first tab, then click its Run button in the
   second tab while the first still says "Running...". The second tab shows a
   red line, "This test is already running.", and its button comes back. Do
   not load the first tab again for this: that closes its connection, which
   cancels the run (D122), so there is nothing left to collide with.
6. **A disabled test.** Disable a test. Its Run button is disabled.
7. **The API is down.** Stop the API and click Run. A red line says that the
   API could not be reached, and the button comes back.
8. **BC time.** Compare the time in a row with the clock: it is UTC minus 7
   hours, whatever time zone the computer is set to.
9. **The dashboard.** The tile of the test of step 3 shows the note, cut short.
   Selecting the tile shows the whole note.

Checked by Bilal Suboor on the developer machine (Windows) on 2026-12-31, by
hand in the browser: the three default tests pass from the Run button and
their BC times are right. A pass, a failure, a note with "Show all", "already
running" from a second tab, and a stopped API all behave as described, and the
button always comes back. The layout of D127 looks right.

---

## Piece 7: cron to Quartz

**Commit**: `feat(004): add the cron to Quartz conversion`

### What was built

| File | Change |
|------|--------|
| `Services/QuartzCron.cs` | New. Turns a stored 5-part cron expression into Quartz text, and into a Quartz schedule in UTC. |
| `tests/HNW.Api.Tests/CronRunTimes.cs` | New. Works out run times from the stored expression, with no code shared with the conversion. |
| `tests/HNW.Api.Tests/QuartzCronTests.cs` | New. |

No change to the code of feature 003, no new package and no migration. Nothing
calls the conversion yet. Piece 8 (the scheduler) is its first caller.

### Why it was built this way

The stored expression and Quartz disagree in four places, and each one gives a
wrong schedule without any error if the text is passed on as it is:

| | Stored expression (5 parts) | Quartz (6 parts) |
|---|---|---|
| Seconds | None | A first field for seconds |
| Weekday numbers | 0 or 7 is Sunday, 1 is Monday | 1 is Sunday, 2 is Monday |
| The two day fields | Both can be `*` | Exactly one of them must be `?` |
| A step above the field | `*/60` means minute 0 | Refused |

So the text is not passed on. Every field is expanded to the set of values it
matches, with `CronSchedule.TryExpandField` of feature 003, and the Quartz text
is written from those sets.

### What the conversion writes

| Stored | Quartz | Note |
|--------|--------|------|
| `*/15 * * * *` | `0 0,15,30,45 * * * ?` | A step becomes its list of values |
| `*/60 * * * *` and `0 * * * *` | `0 0 * * * ?` | The same text for both |
| `30 14 * * 1-5` | `0 30 14 ? * MON,TUE,WED,THU,FRI` | A range becomes day names |
| `0 0 * * 5-7` | `0 0 0 ? * SUN,FRI,SAT` | The 7 is Sunday |
| `0 0 * * 0-7` | `0 0 0 * * ?` | Every day, so the weekday is not used |
| `0 12 1 */3 *` | `0 0 12 1 1,4,7,10 ?` | |

### Decisions

#### D128. The Quartz text is written from the expanded values

This was agreed in D38 of feature 003.

- Seconds are always `0`. A field that holds every value of its range is
  written as `*`. Any other field is written as the list of its values.
- The Quartz text never holds a step or a range, so no rule of Quartz about
  steps and ranges can apply. A test checks that the text has no `/` and no
  `-`.
- What Quartz 3.22.17 does with the stored text was checked, and each fact is
  pinned by a test:
  - `0 */60 * * * ?` is refused: "Increment > 59 : 60". D38 expected this and
    had not checked it.
  - Day number 1 is Sunday, and day number 0 is refused.
  - `*` in both day fields is refused, and so is `?` in both.
  - `0 0 0 31 2 ?` is accepted, and has no run time (D131).
- Pros: one expansion for validation (feature 003) and for scheduling, so the
  two cannot disagree about what a field means.
- Cons: the text can be long. `*/5` is a list of 12 minutes. It is only ever
  read in a log line.
- Rejected, put `0` in front and replace `*` with `?`: `*/60` would stop the
  scheduler, and every weekly test would run one day early.
- Rejected, a cron library that reads the 5-part form and schedules by itself:
  Quartz is the scheduler of this project (spec, FR-004-01).

#### D129. Weekdays are written as names, not numbers

Bilal Suboor decided this on 2026-12-31.

- `MON` means the same to cron, to Quartz and to the person who reads the log.
  `1` is Monday in the stored expression and Sunday in Quartz.
- Pros: a wrong day cannot hide behind a number that looks right.
- Cons: none found. Quartz accepts names in a list.
- Rejected, Quartz numbers 1 to 7: correct for Quartz, but a log line would
  show `2` beside a stored `1` for the same Monday.

#### D130. Which day field gets the `?`

- If the weekday field does not hold all seven days, day-of-month gets `?` and
  the weekdays are written. Otherwise the weekday field gets `?`.
- 7 is folded into 0 first, so `0`, `7` and `0,7` are all one Sunday.
- "Holds all seven days" is judged by the values, not by the text. `0-7`,
  `0-6`, `1-7` and `*/1` all mean every day.
- Both day fields restricted cannot be converted, and the conversion says so.
  Feature 003 already refuses to store such an expression (D11). Its check
  looks at the text (`*` or not), which is stricter, so every expression that
  feature 003 stores passes this rule.

#### D131. A schedule that can never run is refused

Bilal Suboor asked for this on 2026-12-31.

- Example: `0 0 31 2 *`, 31 February.
- What Quartz does with it: the expression is accepted as valid, and the
  question "when is the next run" has no answer. A scheduler cannot take a
  trigger that never runs.
- The rule: at least one of the named months must be long enough for the
  smallest named day. February counts as 29 days, so a schedule for 29
  February is accepted: it runs in leap years.
- Refused, for example: `0 0 31 2 *`, `0 0 30 2 *`, `0 0 31 4,6,9,11 *`.
  Accepted: `0 0 29 2 *`, `0 0 30 2,4 *` (it runs on 30 April), `0 0 31 * *`.
- The validator of feature 003 accepts these expressions, so one can be
  stored. That is known gap G6.
- Pros: the reason is a clear text, and piece 8 can log it and carry on.
- Rejected, let Quartz refuse it when the job is scheduled: the error would
  come from inside the scheduler, at startup, and could stop the other tests
  from being loaded.

#### D132. The conversion returns a reason and never throws

- `TryConvert` and `TryCreateSchedule` return false with a text for: an empty
  expression, not 5 fields, a field that cannot be read, both day fields
  restricted, and a schedule that can never run.
- `TryCreateSchedule` also catches a refusal by Quartz itself. That is not
  expected: 2,000 generated expressions and every named case are accepted.
- Why: piece 8 loads every enabled test at startup. One stored expression that
  cannot be run must cost one log line, not the whole schedule.
- The conversion does not apply the storage rules of feature 003, such as the
  minimum interval of 5 minutes. Those decide what may be stored. A row that
  was written to the database directly with `* * * * *` converts. Whether
  piece 8 should refuse to schedule such a row is open, and is noted under
  piece 8.

#### D133. UTC is set where the schedule is made

Bilal Suboor decided on 2026-12-31 to have this in piece 7.

- Quartz uses the time zone of the machine unless it is told otherwise. On the
  developer machine that is "British Columbia Standard Time", and in a
  container it is usually UTC. The same schedule would run 7 hours apart on
  the two.
- `TryCreateSchedule` returns a Quartz `CronExpression` with UTC set, so piece
  8 does not have to remember it. D17 of feature 003 says that stored
  expressions are in UTC.
- A test shows the difference: the Quartz text for `0 10 * * *` runs at 10:00
  UTC every day in UTC. In `America/Los_Angeles` it runs at 18:00 UTC on 13
  March 2027 and at 17:00 UTC on 14 March 2027, the day the clocks change
  there. British Columbia no longer changes its clocks, so that zone is used
  for the test.
- To check in piece 8: that the trigger keeps the time zone of the
  `CronExpression` it is built from.

#### D134. The proof compares run times, not text

Bilal Suboor asked for this on 2026-12-31.

- `CronRunTimes`, in the test project, works out run times from the stored
  expression. It shares no code with the conversion, with `CronSchedule` or
  with Quartz. It does not expand a field: for one value at a time, it asks
  whether an item of the field matches. It walks the calendar day by day and
  takes the weekday from .NET.
- It has an end date and a largest number of runs, so it always ends, also for
  an expression that never runs.
- For each expression, the run times Quartz gives for the converted text must
  equal the run times of `CronRunTimes`:

| Set | Expressions | What is compared |
|-----|-------------|------------------|
| Named cases, one or more for every rule | 53 | The next 50 runs, from 6 start times |
| Rare schedules, once a year or less | 8 | Every run from 2027 to the end of 2060. The number of runs was also counted by hand. |
| Every schedule the menus of the page can build | 212 | The next 40 runs |
| Generated from a fixed seed, all accepted by the validator of feature 003 | 2,000 | The next 25 runs, within 9 years |

- The 6 start times are: 1 January 2027, just before the end of a month, just
  before 29 February 2028, just before the end of a year, just before the
  clock change in `America/Los_Angeles`, and a time that is not on a full
  minute.
- Of the 2,000 generated expressions, 1,999 convert: 790 restrict the weekday
  and 580 the day of the month. 49,795 run times are compared. One is refused
  because it can never run, and `CronRunTimes` finds no run for it either.
- Some run times are also written in the tests as dates that were checked
  against a calendar, in case Quartz and `CronRunTimes` are wrong in the same
  way. 1 January 2027 is a Friday. `0 9 * * 1` must first run on Monday 4
  January 2027, and each weekday number 0 to 7 has its own date. 29 February
  runs in 2028, 2032, 2036, 2040 and 2044. Day 31 runs in the seven long
  months.
- Cons: `CronRunTimes` is written by the same AI as the conversion. The dates
  from the calendar are the part that does not depend on it.
- Rejected, a third-party cron library as the second opinion: a new package in
  the test project, and Bilal Suboor chose the hand-written calculation.
- Rejected, compare the Quartz text only: the text can look right and run on
  the wrong day, which is the fault this piece exists to prevent.

### How to check it

```powershell
dotnet build HNW.sln
dotnet test HNW.sln
```

Expect 894 passing tests: 477 from before and 417 new ones. Most of the new
ones are one case each of a list: 212 schedules of the page, 53 named cases
(used twice), and so on.

For this piece the AI ran on the developer machine, not in a cloud workspace.

Checked on the developer machine (Windows, .NET SDK 10.0.405, time zone
"British Columbia Standard Time") by the AI on 2026-12-31:

- All 894 tests pass, three times in a row.
- Quartz was first tried in a throwaway program outside the repo, to see what
  it does with `*/60`, day numbers, the two day fields and 31 February. The
  tests named under D128 pin what was seen.

Checked on Linux by the AI on 2026-12-31 (the `mcr.microsoft.com/dotnet/sdk:10.0`
image in Podman, .NET SDK 10.0.405, time zone UTC, on a read-only copy of the
repo):

- All 890 tests pass, three times in a row, before the last four test cases
  were added. All 894 pass, three times in a row, with them.
- The download of the NuGet packages inside the container was very slow on
  this day: 24 minutes for the first run, and no package at all in 15 minutes
  for the second. The second run was stopped and started again with the
  package folder of the Windows machine mounted read-only
  (`-v C:\Users\...\.nuget\packages:/winpkgs:ro` and
  `NUGET_FALLBACK_PACKAGES=/winpkgs`). The build then took 32 seconds and
  downloaded nothing. Bilal Suboor approved this. It is the faster way for the
  later pieces too.

Deliberate faults, checked on Windows by the AI on a copy of the repo outside
the repo folder, because of the slow download:

- The tests were run against 30 deliberately broken versions of the
  conversion, one fault at a time. Among them: 7 not folded into Sunday, every
  weekday one day late, the cron day numbers passed to Quartz, the `?` in the
  other field, "restricted" judged by the text, the never-run check removed,
  February with 28 or with 30 days, UTC not set, the seconds field as `*`,
  minutes and hours swapped, a list of months or days dropped, a step not
  expanded, and a field text copied as it is.
- 29 of the 30 made at least one test fail on the first run. "UTC not set"
  made 279 tests fail on this machine, whose time zone is 7 hours from UTC.
- One did not: counting 30 of the 31 days of the month as "every day". The
  run times stay right with that fault, so the comparison of run times cannot
  see it. What goes wrong is narrower: `0 0 1-30 * 1` would be accepted, and
  its day-of-month part dropped without a word. Four test cases were added:
  30 of 31 days, and 6 of 7 weekdays, are still a restriction. That fault now
  fails two of them.
- The same fault run was also started in the Linux container with its time
  zone set to `America/Los_Angeles`. It was stopped while it was still
  downloading packages, and gave no result.


Checked by Bilal Suboor on the developer machine (Windows) on 2027-01-01: all 894
tests pass.
