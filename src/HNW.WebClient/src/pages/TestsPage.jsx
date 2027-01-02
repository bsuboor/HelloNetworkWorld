/**
 * TestsPage.jsx — Network Test Configuration
 * Ryan Loiselle — Developer / Architect
 * GitHub Copilot — AI pair programmer / code generation
 * February 2026
 *
 * Allows users to configure, enable/disable, and manually trigger network tests.
 * Includes cron expression builder, service type dropdown with default port,
 * and per-test result history modal.
 *
 * Implements: 003-network-test-config, 004-network-test-execution
 * AI-assisted: component scaffold + TanStack Query integration;
 * reviewed and directed by Ryan Loiselle.
 *
 * Modified December 2026 by Bilal Suboor with Claude (feature 003):
 * the form and table now match the API contract (destination, latestResult,
 * 5-field cron, optional port) and show validation errors from the API.
 * The schedule is built with the CronBuilder component (FR-003-08).
 *
 * Modified December 2026 by Bilal Suboor with Claude (feature 004):
 * the Run button shows "Running…" for its own test only, comes back when the
 * run ends in any way, and a line above the table says what happened. The
 * table shows the error message or the note of the latest result, and result
 * times are in fixed BC time.
 * A test that the scheduler cannot use is marked "Not scheduled", with the reason.
 * A banner says when scheduled runs are switched off or the scheduler has stopped.
 * When the tests cannot be read, the page says so, and does not say "no tests configured yet".
 */

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  getNetworkTests,
  createNetworkTest,
  updateNetworkTest,
  deleteNetworkTest,
  toggleNetworkTest,
  runNetworkTestNow,
  getTestResults,
  RUN_NOW_TIMEOUT_MS,
} from "../api/networkTestsApi";
import CronBuilder from "../components/CronBuilder.jsx";
import ExpandableText from "../components/ExpandableText.jsx";
import SchedulerBanner from "../components/SchedulerBanner.jsx";
import { LOAD_EMPTY, LOAD_LOADING, testsLoadMessage, testsLoadState } from "../utils/testsLoad.js";
import { formatBcTime } from "../utils/bcTime.js";
import {
  RUN_ERROR,
  RUN_PASSED,
  latencyAndTime,
  runErrorMessage,
  runResultMessage,
  withRunning,
  withoutRunning,
} from "../utils/resultText.js";

// ── Constants ──────────────────────────────────────────────────────────────

/** Service types with default port suggestions */
const SERVICE_TYPES = [
  { value: "TcpPort",         label: "TCP Port",           defaultPort: null },
  { value: "HttpEndpoint",    label: "HTTP Endpoint",      defaultPort: 443  },
  { value: "DnsResolve",      label: "DNS Resolve",        defaultPort: 53   },
  { value: "NtpServer",       label: "NTP Server",         defaultPort: 123  },
  { value: "SmtpRelay",       label: "SMTP Relay",         defaultPort: 587  },
  { value: "LdapServer",      label: "LDAP Server",        defaultPort: 636  },
  { value: "OidcProvider",    label: "OIDC Provider",      defaultPort: 443  },
  { value: "DatabaseServer",  label: "External Database",  defaultPort: null, hint: "Oracle 1521 · SQL Server 1433 · PostgreSQL 5432 · MySQL 3306" },
  { value: "FileService",     label: "File Service",       defaultPort: 445  },
  { value: "KubernetesApi",   label: "Kubernetes API",     defaultPort: 6443 },
  { value: "CustomTcp",       label: "Custom TCP",         defaultPort: null },
];

/** Form state. Field names match the API request (CreateNetworkTestRequest). */
const EMPTY_FORM = {
  name:           "",
  destination:    "",
  port:           "",
  serviceType:    "TcpPort",
  cronExpression: "*/15 * * * *",
  isEnabled:      true,
};

// ── Helpers ─────────────────────────────────────────────────────────────────

/** Default port for a service type, or null when the user must supply one */
const defaultPortFor = (serviceType) =>
  SERVICE_TYPES.find((s) => s.value === serviceType)?.defaultPort ?? null;

/** Readable message from a failed API call (RFC 7807 ProblemDetails or a network error) */
const apiErrorMessage = (error) => {
  const problem = error?.response?.data;
  if (problem?.detail) return problem.detail;
  if (problem?.errors) return Object.values(problem.errors).flat().join(" ");
  if (problem?.title)  return problem.title;
  return error?.message ?? "The request failed.";
};

// ── Sub-components ──────────────────────────────────────────────────────────

function TestFormModal({ test, onClose, onSaved }) {
  const isEdit = Boolean(test?.id);
  const [form, setForm] = useState(() =>
    isEdit
      ? {
          name:           test.name,
          destination:    test.destination,
          port:           test.port ?? "",
          serviceType:    test.serviceType,
          cronExpression: test.cronExpression,
          isEnabled:      test.isEnabled,
        }
      : { ...EMPTY_FORM }
  );
  const [errors, setErrors] = useState({});
  // message from the schedule builder while the schedule cannot be saved
  // (for example weekly with no days ticked); null when the schedule is fine
  const [scheduleError, setScheduleError] = useState(null);

  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: isEdit
      ? (data) => updateNetworkTest(test.id, data)
      : createNetworkTest,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["network-tests"] });
      onSaved?.();
      onClose();
    },
  });

  const setField = (field, value) =>
    setForm((prev) => ({ ...prev, [field]: value }));

  const handleServiceTypeChange = (e) => {
    const svcType = e.target.value;
    // pre-fill the default port; clear the field when the type has no default
    setForm((prev) => ({
      ...prev,
      serviceType: svcType,
      port: defaultPortFor(svcType) ?? "",
    }));
  };

  // Show hint for service types that require user-supplied port
  const activeServiceType = SERVICE_TYPES.find((s) => s.value === form.serviceType);
  const portHint = activeServiceType?.hint ?? null;

  // The port may be left empty only when the service type has a default port
  const portIsRequired = defaultPortFor(form.serviceType) === null;

  // Quick checks for instant feedback. The API repeats and extends them
  // (destination format, minimum schedule interval) and is the source of truth.
  const validate = () => {
    const errs = {};
    const port = form.port === "" ? null : Number(form.port);
    if (!form.name.trim())        errs.name = "Name is required";
    if (!form.destination.trim()) errs.destination = "Host / IP is required";
    if (port === null) {
      if (portIsRequired) errs.port = "Port is required for this service type";
    } else if (!Number.isInteger(port) || port < 1 || port > 65535) {
      errs.port = "Port must be 1–65535";
    }
    setErrors(errs);
    // the schedule builder shows its own message, so it only needs to block the save
    return Object.keys(errs).length === 0 && scheduleError === null;
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!validate()) return;

    // Payload matches CreateNetworkTestRequest. A null port tells the API to
    // apply the service type default. isEnabled is only accepted on update.
    const payload = {
      name:           form.name.trim(),
      destination:    form.destination.trim(),
      port:           form.port === "" ? null : Number(form.port),
      serviceType:    form.serviceType,
      cronExpression: form.cronExpression.trim(),
    };
    mutation.mutate(isEdit ? { ...payload, isEnabled: form.isEnabled } : payload);
  };

  return (
    <div className="hnw-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <div className="hnw-modal">
        <div className="hnw-modal__header">
          <h2 id="modal-title">{isEdit ? "Edit Network Test" : "Add Network Test"}</h2>
          <button onClick={onClose} aria-label="Close">&times;</button>
        </div>
        <form onSubmit={handleSubmit}>
          <div className="hnw-modal__body">
            {mutation.isError && (
              <div className="hnw-alert hnw-alert--error" role="alert">
                {apiErrorMessage(mutation.error)}
              </div>
            )}
            <div className="hnw-form-group">
              <label htmlFor="test-name">Name *</label>
              <input
                id="test-name"
                value={form.name}
                onChange={(e) => setField("name", e.target.value)}
                placeholder="e.g. DIAM OIDC endpoint"
              />
              {errors.name && <p className="hnw-form-error">{errors.name}</p>}
            </div>

            <div className="hnw-form-group">
              <label htmlFor="test-service-type">Service type *</label>
              <select id="test-service-type" value={form.serviceType} onChange={handleServiceTypeChange}>
                {SERVICE_TYPES.map((s) => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </select>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: "16px" }}>
              <div className="hnw-form-group" style={{ margin: 0 }}>
                <label htmlFor="test-host">Host / IP / FQDN *</label>
                <input
                  id="test-host"
                  value={form.destination}
                  onChange={(e) => setField("destination", e.target.value)}
                  placeholder="e.g. common-sso.justice.gov.bc.ca"
                />
                {errors.destination && <p className="hnw-form-error">{errors.destination}</p>}
              </div>
              <div className="hnw-form-group" style={{ margin: 0 }}>
                <label htmlFor="test-port">Port{portIsRequired ? " *" : ""}</label>
                <input
                  id="test-port"
                  type="number"
                  min="1"
                  max="65535"
                  value={form.port}
                  onChange={(e) => setField("port", e.target.value)}
                  placeholder={portHint ? "Select port for your DB" : ""}
                />
                {portHint && <p className="hnw-form-hint">{portHint}</p>}
                {errors.port && <p className="hnw-form-error">{errors.port}</p>}
              </div>
            </div>

            <CronBuilder
              value={form.cronExpression}
              onChange={(expression, error) => {
                setScheduleError(error);
                // keep the last valid expression while the schedule is incomplete
                if (expression) setField("cronExpression", expression);
              }}
            />

            {/* A new test is always created enabled, so the switch only shows when editing */}
            {isEdit && (
              <div className="hnw-form-group" style={{ marginBottom: 0 }}>
                <label style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: "normal" }}>
                  <input
                    type="checkbox"
                    checked={form.isEnabled}
                    onChange={(e) => setField("isEnabled", e.target.checked)}
                  />
                  Test is enabled
                </label>
              </div>
            )}
          </div>

          <div className="hnw-modal__footer">
            <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={mutation.isPending}>
              {mutation.isPending ? "Saving…" : isEdit ? "Save Changes" : "Add Test"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function HistoryModal({ test, onClose }) {
  const { data: results = [], isLoading } = useQuery({
    queryKey: ["test-results", test.id],
    queryFn: () => getTestResults(test.id, 50),
  });

  return (
    <div className="hnw-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="history-title">
      <div className="hnw-modal" style={{ maxWidth: "800px" }}>
        <div className="hnw-modal__header">
          <h2 id="history-title">History — {test.name}</h2>
          <button onClick={onClose} aria-label="Close">&times;</button>
        </div>
        <div className="hnw-modal__body">
          {isLoading ? (
            <p className="hnw-loading">Loading…</p>
          ) : results.length === 0 ? (
            <p className="text-muted">No results yet.</p>
          ) : (
            <table className="hnw-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Result</th>
                  <th>Latency (ms)</th>
                  <th>Error</th>
                </tr>
              </thead>
              <tbody>
                {results.map((r) => (
                  <tr key={r.id}>
                    <td>{formatBcTime(r.executedAt)}</td>
                    <td>
                      <span className={`hnw-badge hnw-badge--${r.passed ? "pass" : "fail"}`}>
                        {r.passed ? "Pass" : "Fail"}
                      </span>
                    </td>
                    <td>{r.latencyMs ?? "—"}</td>
                    <td style={{ fontSize: "0.8125rem", color: "#6b6b6b" }}>{r.errorMessage ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="hnw-modal__footer">
          <button className="btn-secondary" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}

// ── Main page ───────────────────────────────────────────────────────────────

export default function TestsPage() {
  const queryClient = useQueryClient();
  const [showForm, setShowForm]       = useState(false);
  const [editTest, setEditTest]       = useState(null);
  const [historyTest, setHistoryTest] = useState(null);

  const testsQuery = useQuery({
    queryKey: ["network-tests"],
    queryFn: getNetworkTests,
    refetchInterval: 30_000,
  });

  // "Could not be read" is its own state. It must never look like "no tests yet".
  const loadState = testsLoadState(testsQuery);
  const loadMessage = testsLoadMessage(loadState, testsQuery.dataUpdatedAt);
  const tests = testsQuery.data ?? [];

  const toggleMutation = useMutation({
    mutationFn: ({ id, enabled }) => toggleNetworkTest(id, enabled),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["network-tests"] }),
  });

  const deleteMutation = useMutation({
    mutationFn: deleteNetworkTest,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["network-tests"] }),
  });

  // ids of the tests whose run-now is in progress; each has its own disabled button
  const [runningIds, setRunningIds] = useState([]);
  // what the last run of each test did: { [testId]: { kind, text, note } }
  const [runMessages, setRunMessages] = useState({});

  // Runs one test now. The button of this test is disabled until the run ends.
  // The finally block gives the button back after a pass, a failure, a refusal
  // by the API and a lost connection alike, so the user can always try again.
  const handleRunNow = async (test) => {
    setRunningIds((ids) => withRunning(ids, test.id));
    setRunMessages(({ [test.id]: _previous, ...others }) => others);

    let message;
    try {
      message = runResultMessage(test.name, await runNetworkTestNow(test.id));
    } catch (error) {
      message = runErrorMessage(test.name, error, apiErrorMessage(error), RUN_NOW_TIMEOUT_MS);
    } finally {
      setRunningIds((ids) => withoutRunning(ids, test.id));
      // load the list at once: it shows the new result, or that the test is gone
      queryClient.invalidateQueries({ queryKey: ["network-tests"] });
    }
    setRunMessages((messages) => ({ ...messages, [test.id]: message }));
  };

  // removes the line of one test from above the table
  const dismissRunMessage = (testId) =>
    setRunMessages(({ [testId]: _dismissed, ...others }) => others);

  const handleDelete = (test) => {
    if (!window.confirm(`Delete "${test.name}"? It will stop running and disappear from this list.`)) return;
    deleteMutation.mutate(test.id);
  };

  const svcLabel = (type) =>
    SERVICE_TYPES.find((s) => s.value === type)?.label ?? type;

  // badge state: disabled, not scheduled (the scheduler cannot use the cron expression, so
  // the test never runs by itself), pending (never run), pass or fail from the latest result
  const statusOf = (t) => {
    if (!t.isEnabled)      return "disabled";
    if (t.scheduleProblem) return "unscheduled";
    if (!t.latestResult) return "pending";
    return t.latestResult.isSuccess ? "pass" : "fail";
  };
  const STATUS_LABELS = { disabled: "Disabled", unscheduled: "Not scheduled", pending: "Pending", pass: "Pass", fail: "Fail" };

  return (
    <>
      <div className="flex justify-between items-center" style={{ marginBottom: 24 }}>
        <h1 style={{ margin: 0, color: "#003366" }}>Network Tests</h1>
        <button className="btn-primary" onClick={() => { setEditTest(null); setShowForm(true); }}>
          + Add Test
        </button>
      </div>

      {/* shown only when scheduled runs are switched off or the scheduler has stopped */}
      <SchedulerBanner />

      {loadState === LOAD_LOADING && <p className="hnw-loading">Loading tests…</p>}

      {/* the tests could not be read, or could not be read again */}
      {loadMessage && (
        <div className={`hnw-alert hnw-alert--${loadMessage.kind}`} role="alert">{loadMessage.text}</div>
      )}

      {/* only when the tests were read and there are none; not when they could not be read */}
      {loadState === LOAD_EMPTY && (
        <div className="hnw-alert hnw-alert--info">
          No tests configured yet. Click <strong>+ Add Test</strong> to create your first network reachability test.
        </div>
      )}

      {/* what the Run button did, one line per test; texts are plain text, never HTML */}
      <div aria-live="polite">
        {Object.entries(runMessages).map(([testId, message]) => (
          <div
            key={testId}
            className={`hnw-alert hnw-alert--${message.kind === RUN_PASSED ? "success" : "error"} hnw-run-message`}
            role={message.kind === RUN_ERROR ? "alert" : "status"}
          >
            <div>
              <div>{message.text}</div>
              {message.note && <div className="hnw-run-message__note"><strong>Note: </strong>{message.note}</div>}
            </div>
            <button
              type="button"
              className="hnw-link-button"
              onClick={() => dismissRunMessage(testId)}
              aria-label={`Dismiss: ${message.text}`}
            >
              Dismiss
            </button>
          </div>
        ))}
      </div>

      {tests.length > 0 && (
        /* a narrow window scrolls the table sideways; its columns are not crushed */
        <div className="hnw-table-scroll">
        <table className="hnw-table hnw-table--tests">
          <thead>
            <tr>
              <th>Name</th>
              <th>Host : Port</th>
              <th>Type</th>
              <th>Schedule</th>
              <th>Status</th>
              <th>Last Result</th>
              <th>Network Policy</th>
              <th className="hnw-table__actions" style={{ textAlign: "right" }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {tests.map((t) => (
              <tr key={t.id} style={{ opacity: t.isEnabled ? 1 : 0.6 }}>
                <td>
                  <strong>{t.name}</strong>
                </td>
                <td style={{ fontFamily: "monospace" }}>
                  {t.destination}:{t.port ?? "—"}
                </td>
                <td>{svcLabel(t.serviceType)}</td>
                <td className="hnw-table__schedule" style={{ fontSize: "0.8125rem" }}>
                  <span style={{ fontFamily: "monospace" }}>{t.cronExpression}</span>
                </td>
                <td>
                  <span className={`hnw-badge hnw-badge--${statusOf(t)}`}>
                    {STATUS_LABELS[statusOf(t)]}
                  </span>
                </td>
                <td className="hnw-table__result" style={{ fontSize: "0.8125rem" }}>
                  {/* latency and time stay on one line; without a latency, the time only */}
                  <div className="hnw-result-line">
                    {t.latestResult
                      ? latencyAndTime(t.latestResult.latencyMs, formatBcTime(t.latestResult.executedAt))
                      : "—"}
                  </div>
                  {/* why the scheduler cannot use the cron expression of this test */}
                  {t.scheduleProblem && (
                    <div className="hnw-result-detail hnw-result-detail--error">
                      <ExpandableText text={t.scheduleProblem} label="Not scheduled" />
                    </div>
                  )}
                  {/* why the latest result failed, cut short when it is long */}
                  {t.latestResult && !t.latestResult.isSuccess && t.latestResult.errorMessage && (
                    <div className="hnw-result-detail hnw-result-detail--error">
                      <ExpandableText text={t.latestResult.errorMessage} />
                    </div>
                  )}
                  {/* what the latest result proves less than usual (feature 004) */}
                  {t.latestResult?.note && (
                    <div className="hnw-result-detail">
                      <ExpandableText text={t.latestResult.note} label="Note" />
                    </div>
                  )}
                </td>
                <td>
                  {t.policyStatus === "PrPending" && t.policyPrUrl ? (
                    <a
                      href={t.policyPrUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="hnw-badge hnw-badge--pending"
                      title="Network policy PR open — awaiting merge"
                      style={{ textDecoration: "none" }}
                    >
                      PR Open
                    </a>
                  ) : (
                    <span className="hnw-badge hnw-badge--disabled" style={{ opacity: 0.5 }}>
                      {t.policyStatus ?? "Unknown"}
                    </span>
                  )}
                </td>
                <td className="hnw-table__actions">
                  <div className="flex flex-gap" style={{ justifyContent: "flex-end" }}>
                    <button
                      className="btn-secondary"
                      style={{ padding: "4px 10px", fontSize: "0.8125rem" }}
                      onClick={() => handleRunNow(t)}
                      disabled={!t.isEnabled || runningIds.includes(t.id)}
                      aria-busy={runningIds.includes(t.id)}
                      title={t.isEnabled ? "Run test now" : "Enable the test to run it"}
                    >
                      {runningIds.includes(t.id) ? "Running…" : "Run"}
                    </button>
                    <button
                      className="btn-secondary"
                      style={{ padding: "4px 10px", fontSize: "0.8125rem" }}
                      onClick={() => setHistoryTest(t)}
                    >
                      History
                    </button>
                    <button
                      className="btn-secondary"
                      style={{ padding: "4px 10px", fontSize: "0.8125rem" }}
                      onClick={() => { setEditTest(t); setShowForm(true); }}
                    >
                      Edit
                    </button>
                    <button
                      className="btn-secondary"
                      style={{ padding: "4px 10px", fontSize: "0.8125rem" }}
                      onClick={() => toggleMutation.mutate({ id: t.id, enabled: !t.isEnabled })}
                    >
                      {t.isEnabled ? "Disable" : "Enable"}
                    </button>
                    <button
                      className="btn-danger"
                      style={{ padding: "4px 10px", fontSize: "0.8125rem" }}
                      onClick={() => handleDelete(t)}
                    >
                      Delete
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}

      {showForm && (
        <TestFormModal
          test={editTest}
          onClose={() => { setShowForm(false); setEditTest(null); }}
        />
      )}

      {historyTest && (
        <HistoryModal
          test={historyTest}
          onClose={() => setHistoryTest(null)}
        />
      )}
    </>
  );
}
