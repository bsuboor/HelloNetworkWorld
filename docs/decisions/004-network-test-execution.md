# Decision log: Feature 004, Network Test Execution

**Author**: Bilal Suboor - Developer
**AI tool**: Claude - AI pair programmer / code generation
**Spec**: [`kitty-specs/004-network-test-execution/spec.md`](../../kitty-specs/004-network-test-execution/spec.md)
**Branch**: `feat/004-network-test-execution`

See [README.md](README.md) for how to read an entry. Decision numbers continue
from feature 003, which ended at D74.

---

## For Ryan to confirm

| # | Question | Where |
|---|----------|-------|
| R1 | Does the API run as one replica in dev, test and prod for Phase 1? | A1 |
| R2 | `DEPLOYMENT_ANALYSIS.md` plans two or more copies of the API in Phase 2, but the scheduler cannot share jobs until the database-backed store in Phase 3. In between, every test would run once per copy, so twice with two copies. Can the shared job store move to before, or together with, the second replica? | A1 |
| R3 | Can the API deployment use the `Recreate` strategy, so that two copies never overlap during a deployment? | A1 |
| R4 | The DNS probe departs from NFR-004-04 when the destination is an IP address. | Agreed list, piece 3 |
| R5 | An HTTP test passes on a status below 500, except 407. WP01 says below 599. | Agreed list, piece 2 |
| R6 | What is the realm path for the default SSO test? `https://common-sso.justice.gov.bc.ca/.well-known/openid-configuration` returned a 404, "Resource not found", when Bilal Suboor opened it on 2026-12-31, so there is no discovery document at the root. Keycloak normally serves it under a realm path. Until the path is known, this test can only show that the server answers: a 404 is below 500, so it passes, with a note that no discovery document was found. | Agreed list, piece 2 |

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

## Agreed before building

Bilal Suboor decided these on 2026-12-31. They are not built yet. Each one gets
a full entry, with pros, cons and rejected alternatives, in the piece that
builds it.

| Piece | Decision |
|-------|----------|
| 2 | An HTTP status below 500 is a pass, except 407 (proxy authentication required), which is a failure. The status code is always saved. |
| 2 | Redirects are not followed. |
| 2 | Certificate checks are never turned off. A certificate error is a failure with a clear message. |
| 2 | If an OIDC address does not return a JSON discovery document, the HTTP rule above applies, and the result notes that no discovery document was found. |
| 3 | When the destination is an IP address, the DNS probe sends a real DNS query to it. Any valid DNS reply is a pass. A host name still uses `Dns.GetHostAddressesAsync`, as the spec says. Reason: that method returns an IP address unchanged without sending a query, so the default `8.8.8.8` test could never fail. |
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
- Cons: a slow DNS server looks like a slow destination.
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
