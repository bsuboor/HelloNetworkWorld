# Decision log: Feature 004, Network Test Execution

**Author**: Bilal Suboor - Developer
**AI tool**: Claude - AI pair programmer / code generation
**Spec**: [`kitty-specs/004-network-test-execution/spec.md`](../../kitty-specs/004-network-test-execution/spec.md)
**Branch**: `feat/004-network-test-execution`

See [README.md](README.md) for how to read an entry. Decision numbers continue
from feature 003, which ended at D74.

---

## Start here in a new session

Last updated 2026-12-31, with piece 4. This section and the ones up to "Agreed
before building" hold everything that was agreed outside the code.

### Where the work is

Pieces 1 to 4 are done, so every probe is built. **Piece 5, the execution
service, is next.** Nothing calls the probes yet, so no test runs until piece 5.

"What passes and what fails" below is the one rule that all probes follow. Read
it before changing what any probe accepts.

### The 10 pieces

One piece is one commit. "Agreed" items are settled. "Proposed" items are the
AI's plan, not yet reviewed, and can change when the piece is built.

| # | Piece | Status | How to check it |
|---|-------|--------|-----------------|
| 1 | Probe interface, timeout setting, TCP probe, factory | Done, `8bca00d` | Open port passes, closed port fails |
| 2 | HTTP and OIDC probes | Done, `3755322` | Status code and latency are returned |
| 3 | DNS probe | Done, `d8dd9dd` | A real lookup passes or fails |
| 4 | NTP and SMTP probes | Done. Find the hash with `git log --oneline` | Fake local servers in the tests |
| 5 | Execution service: run the probe, save the result and the note, record a state change | Next | A pass followed by a fail writes one state change |
| 6 | `POST /api/network-tests/{id}/run-now` and the Run button | Not started | First real result in the browser |
| 7 | Convert cron to Quartz format | Not started | `*/60` and weekday numbers are correct |
| 8 | Quartz job and scheduler, load all tests at startup, delete the no-op | Not started | The log shows 3 scheduled jobs |
| 9 | `GET /health/network` with real data | Not started | The JSON matches FR-004-08 |
| 10 | Summary of this log, and the `AI/` tracking files | Not started | Documents only |

Run-now (piece 6) comes before the scheduler (piece 8) on purpose. Results are
then known to work, so a failure in piece 8 is a scheduling problem.

**Piece 5, execution service.**

- To handle: a result can carry two notes joined into one text, for example an
  NTP refusal that arrived after a resend. The longest today is about 260
  characters.
- To handle: an SMTP failure message holds text that the mail server sent. The
  probe has already cut it to 200 characters and removed control characters
  (D105).
- Agreed: `INetworkTestExecutionService` uses `NetworkProbeRunner` and stores the
  result. A `Note` column is added with a migration made by `dotnet ef`. The
  gateway note is added to the HTTP and OIDC probes.
- Proposed: a test's first result is not a state change, because there is
  nothing to compare it with.
- Proposed: one lock per test id, so that run-now and a scheduled run cannot
  both compare with the same previous result. This relies on A1.
- Proposed: cut `ErrorMessage` to its column length of 2000 before saving, and
  give `Note` a length limit too.
- D81 still holds: a run cancelled by a shutdown saves nothing.

**Piece 6, run-now.**

- Agreed: the result is saved and counts toward state changes. A disabled test
  returns 400. Result times are shown in fixed BC time.
- The times to change are in `TestsPage.jsx` (two places) and
  `DashboardPage.jsx` (one place). They use the browser's time zone today.
- `TestsPage.jsx` waits 3 seconds after a run before it reloads, and shows
  nothing when a run fails (003, gap 13). Proposed: fix both.
- The page gives up on any request after 15 seconds (D77).

**Piece 7, cron conversion.**

- Agreed: build it from the expanded values, with a test for `*/60` (D38).
- To handle: standard cron counts weekdays from 0 (Sunday) and also accepts 7
  for Sunday. Quartz counts from 1 (Sunday). Without a conversion, a weekly test
  runs on the wrong day. Quartz also needs `?` in one of the two day fields.

**Piece 8, scheduler.**

- Agreed: the "Rules that later features must follow" table in
  [003-network-test-config.md](003-network-test-config.md) binds this piece.
  In short: UTC is set explicitly, a job stores only the test id, a job checks
  that its test exists and is enabled, every enabled test is loaded at startup,
  calls stay fast, and `NoOpNetworkTestSchedulerService` is deleted.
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
- Run `dotnet test HNW.sln` on a copy of the repo. Expect 373 passing at piece 4.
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
| HTTP | Status below 500 | Redirect, 401, 403 (note added in piece 5) | Status 500 and above, 407, certificate error, no answer |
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

---

## Known gaps

### G1. The form has no choice between http and https

The port decides (D83): 80 and 8080 use http, and every other port uses https.
A plain http service on another port, such as 3000, always fails. Closing this
gap needs a new field on the test, a migration, an API change and a form
control. Bilal Suboor decided on 2026-12-31 to record it and not to build it in
feature 004.

---

## Agreed before building

Bilal Suboor decided these on 2026-12-31. They are not built yet. Each one gets
a full entry, with pros, cons and rejected alternatives, in the piece that
builds it, and its row is then removed from this table.

| Piece | Decision |
|-------|----------|
| 5 | `ProbeResult.Note` is saved in a new optional `Note` column on the results table. The migration is generated with `dotnet ef`, not written by hand. Not chosen: storing the note in `ErrorMessage`, which would show text in the error style on a passing test. |
| 5 | A test that passes on a redirect, a 401 or a 403 gets a note that the reply may come from a security gateway and not from the destination. This makes the weak point of D84 visible. An OIDC result can need this note and the "no discovery document" note together. |
| 5, 6 | A run-now result is saved and counts toward state changes. |
| 6 | Run-now on a disabled test returns 400. |
| 6 | The page shows result times in fixed BC time (UTC-7), not in the browser's time zone. This matches D59. |
| 8 | A job checks that its test still exists and is enabled before it runs (D46). |
| 8 | The Quartz trigger sets UTC explicitly (D17). |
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
