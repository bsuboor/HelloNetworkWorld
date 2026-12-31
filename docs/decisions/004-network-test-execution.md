# Decision log: Feature 004, Network Test Execution

**Author**: Bilal Suboor - Developer
**AI tool**: Claude - AI pair programmer / code generation
**Spec**: [`kitty-specs/004-network-test-execution/spec.md`](../../kitty-specs/004-network-test-execution/spec.md)
**Branch**: `feat/004-network-test-execution`

See [README.md](README.md) for how to read an entry. Decision numbers continue
from feature 003, which ended at D74.

---

## Start here in a new session

Last updated 2026-12-31, with piece 2. This section and the ones up to "Agreed
before building" hold everything that was agreed outside the code.

### Where the work is

Pieces 1 and 2 are done. **Piece 3, the DNS probe, is next.** Nothing calls the
probes yet, so no test runs until piece 5.

### The 10 pieces

One piece is one commit. "Agreed" items are settled. "Proposed" items are the
AI's plan, not yet reviewed, and can change when the piece is built.

| # | Piece | Status | How to check it |
|---|-------|--------|-----------------|
| 1 | Probe interface, timeout setting, TCP probe, factory | Done, `8bca00d` | Open port passes, closed port fails |
| 2 | HTTP and OIDC probes | Done. Find the hash with `git log --oneline` | Status code and latency are returned |
| 3 | DNS probe | Next | A real lookup passes or fails |
| 4 | NTP and SMTP probes | Not started | Fake local servers in the tests |
| 5 | Execution service: run the probe, save the result and the note, record a state change | Not started | A pass followed by a fail writes one state change |
| 6 | `POST /api/network-tests/{id}/run-now` and the Run button | Not started | First real result in the browser |
| 7 | Convert cron to Quartz format | Not started | `*/60` and weekday numbers are correct |
| 8 | Quartz job and scheduler, load all tests at startup, delete the no-op | Not started | The log shows 3 scheduled jobs |
| 9 | `GET /health/network` with real data | Not started | The JSON matches FR-004-08 |
| 10 | Summary of this log, and the `AI/` tracking files | Not started | Documents only |

Run-now (piece 6) comes before the scheduler (piece 8) on purpose. Results are
then known to work, so a failure in piece 8 is a scheduling problem.

**Piece 3, DNS.** Agreed: see the table in "Agreed before building".

**Piece 4, NTP and SMTP.**

- From the spec: NTP sends a request on UDP 123 and checks the first byte of the
  reply. SMTP connects, reads the banner, sends EHLO and expects a 250.
- Proposed: limit how much is read from the SMTP server, as in D87.
- The default NTP test targets `time.cloudflare.com` (D37).

**Piece 5, execution service.**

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
- Run `dotnet test HNW.sln` on a copy of the repo. Expect 208 passing at piece 2.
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
| R4 | The DNS probe departs from NFR-004-04 when the destination is an IP address. | Agreed list, piece 3 |
| R5 | An HTTP test passes on a status below 500, except 407. WP01 says below 599. | D84 |
| R6 | What is the realm path for the default SSO test? `https://common-sso.justice.gov.bc.ca/.well-known/openid-configuration` returned a 404, "Resource not found", when Bilal Suboor opened it on 2026-12-31, so there is no discovery document at the root. Keycloak normally serves it under a realm path. Until the path is known, this test can only show that the server answers: a 404 is below 500, so it passes, with a note that no discovery document was found. | D88 |
| R7 | Must the API use a forward proxy to reach the internet from Emerald? HTTP and OIDC tests use a proxy if one is configured for the container. TCP, DNS, NTP and SMTP tests cannot. | D90 |
| R8 | Do any test targets use a certificate from an internal government issuer? If so, that issuer must be added to the API container's trusted certificates, or those tests fail. | D86 |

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
| 3 | When the destination is an IP address, the DNS probe sends a real DNS query to it. Any valid DNS reply is a pass. A host name still uses `Dns.GetHostAddressesAsync`, as the spec says. Reason: that method returns an IP address unchanged without sending a query, so the default `8.8.8.8` test could never fail. |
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
