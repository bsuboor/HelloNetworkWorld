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
} from "../api/networkTestsApi";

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

/**
 * Common cron presets for the builder.
 * Standard 5-field cron: minute hour day-of-month month day-of-week.
 * The API rejects 6-field Quartz expressions and anything under 5 minutes apart.
 */
const CRON_PRESETS = [
  { label: "Every 5 minutes",  value: "*/5 * * * *" },
  { label: "Every 15 minutes", value: "*/15 * * * *" },
  { label: "Every 30 minutes", value: "*/30 * * * *" },
  { label: "Every hour",       value: "0 * * * *" },
  { label: "Every 6 hours",    value: "0 */6 * * *" },
  { label: "Daily at midnight",value: "0 0 * * *" },
  { label: "Custom",           value: "custom" },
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

function CronBuilder({ value, onChange }) {
  const [preset, setPreset] = useState(() => {
    const match = CRON_PRESETS.find((p) => p.value === value);
    return match ? match.value : "custom";
  });

  const handlePreset = (e) => {
    const selected = e.target.value;
    setPreset(selected);
    if (selected !== "custom") onChange(selected);
  };

  return (
    <div>
      <div className="hnw-form-group">
        <label htmlFor="cron-preset">Schedule preset</label>
        <select id="cron-preset" value={preset} onChange={handlePreset}>
          {CRON_PRESETS.map((p) => (
            <option key={p.value} value={p.value}>{p.label}</option>
          ))}
        </select>
      </div>
      <div className="hnw-form-group">
        <label htmlFor="cron-expression">Cron expression (5 fields)</label>
        <input
          id="cron-expression"
          type="text"
          value={value}
          onChange={(e) => { setPreset("custom"); onChange(e.target.value); }}
          placeholder="*/15 * * * *"
        />
        <p className="hnw-form-hint">
          Format: <code>minute hour day-of-month month day-of-week</code>.
          Runs must be at least 5 minutes apart. Times are in UTC.
        </p>
      </div>
    </div>
  );
}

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
    if (form.cronExpression.trim().split(/\s+/).length !== 5)
      errs.cronExpression = "Cron expression must have 5 fields";
    setErrors(errs);
    return Object.keys(errs).length === 0;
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
              onChange={(v) => setField("cronExpression", v)}
            />
            {errors.cronExpression && (
              <p className="hnw-form-error">{errors.cronExpression}</p>
            )}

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
                    <td>{new Date(r.executedAt).toLocaleString()}</td>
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

  const { data: tests = [], isLoading, isError } = useQuery({
    queryKey: ["network-tests"],
    queryFn: getNetworkTests,
    refetchInterval: 30_000,
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, enabled }) => toggleNetworkTest(id, enabled),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["network-tests"] }),
  });

  const deleteMutation = useMutation({
    mutationFn: deleteNetworkTest,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["network-tests"] }),
  });

  const runNowMutation = useMutation({
    mutationFn: runNetworkTestNow,
    onSuccess: () => {
      setTimeout(() => queryClient.invalidateQueries({ queryKey: ["network-tests"] }), 3000);
    },
  });

  const handleDelete = (test) => {
    if (!window.confirm(`Delete "${test.name}"? It will stop running and disappear from this list.`)) return;
    deleteMutation.mutate(test.id);
  };

  const svcLabel = (type) =>
    SERVICE_TYPES.find((s) => s.value === type)?.label ?? type;

  // badge state from the API's latestResult: disabled, pending (never run), pass or fail
  const statusOf = (t) => {
    if (!t.isEnabled)    return "disabled";
    if (!t.latestResult) return "pending";
    return t.latestResult.isSuccess ? "pass" : "fail";
  };
  const STATUS_LABELS = { disabled: "Disabled", pending: "Pending", pass: "Pass", fail: "Fail" };

  return (
    <>
      <div className="flex justify-between items-center" style={{ marginBottom: 24 }}>
        <h1 style={{ margin: 0, color: "#003366" }}>Network Tests</h1>
        <button className="btn-primary" onClick={() => { setEditTest(null); setShowForm(true); }}>
          + Add Test
        </button>
      </div>

      {isLoading && <p className="hnw-loading">Loading tests…</p>}
      {isError && (
        <div className="hnw-alert hnw-alert--error">
          Failed to load tests. Is the API running?
        </div>
      )}

      {!isLoading && tests.length === 0 && (
        <div className="hnw-alert hnw-alert--info">
          No tests configured yet. Click <strong>+ Add Test</strong> to create your first network reachability test.
        </div>
      )}

      {tests.length > 0 && (
        <table className="hnw-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Host : Port</th>
              <th>Type</th>
              <th>Schedule</th>
              <th>Status</th>
              <th>Last Result</th>
              <th>Network Policy</th>
              <th style={{ textAlign: "right" }}>Actions</th>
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
                <td style={{ fontSize: "0.8125rem", fontFamily: "monospace" }}>{t.cronExpression}</td>
                <td>
                  <span className={`hnw-badge hnw-badge--${statusOf(t)}`}>
                    {STATUS_LABELS[statusOf(t)]}
                  </span>
                </td>
                <td style={{ fontSize: "0.8125rem" }}>
                  {t.latestResult
                    ? `${t.latestResult.latencyMs ?? "—"} ms — ${new Date(t.latestResult.executedAt).toLocaleTimeString()}`
                    : "—"}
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
                <td>
                  <div className="flex flex-gap" style={{ justifyContent: "flex-end" }}>
                    <button
                      className="btn-secondary"
                      style={{ padding: "4px 10px", fontSize: "0.8125rem" }}
                      onClick={() => runNowMutation.mutate(t.id)}
                      disabled={!t.isEnabled || runNowMutation.isPending}
                      title="Run test now"
                    >
                      ▶ Run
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
