/*
 * DashboardPage.jsx — HNW.WebClient
 * Ryan Loiselle — Developer / Architect
 * GitHub Copilot — AI pair programmer / code generation
 * February 2026
 *
 * Landing page dashboard. Shows summary cards, per-test status tiles,
 * trendline charts (on tile click), and a state changes timeline.
 * Auto-refreshes every 60 seconds via TanStack Query refetchInterval.
 * AI-assisted: dashboard layout scaffold; reviewed and directed by Ryan Loiselle.
 *
 * Modified December 2026 by Bilal Suboor with Claude (feature 004): a tile
 * shows the time of the latest result in fixed BC time, its note, and a long
 * error message or note cut short until the tile is selected.
 * A test that the scheduler cannot use shows "Not scheduled" with the reason.
 * A banner says when scheduled runs are switched off or the scheduler has stopped.
 * When the tests cannot be read, the page says so, and shows no zeros and no "no tests" message.
 */

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { getNetworkTests, getTestResultSummary } from '../api/networkTestsApi.js';
import { formatBcTime } from '../utils/bcTime.js';
import { shortenText } from '../utils/resultText.js';
import SchedulerBanner from '../components/SchedulerBanner.jsx';
import { LOAD_LOADING, canShowTests, testsLoadMessage, testsLoadState } from '../utils/testsLoad.js';

// ── BC GOV COLOUR PALETTE ────────────────────────────────────────────────────
const COLOUR_PASS    = '#2E8540'; // BC Gov green
const COLOUR_FAIL    = '#D8292F'; // BC Gov red
const COLOUR_PENDING = '#F2A900'; // BC Gov amber
const COLOUR_NAVY    = '#003366'; // BC Gov navy

// ── PAGE ─────────────────────────────────────────────────────────────────────
export default function DashboardPage() {
  const refreshMs = (window.__env__?.refreshIntervalSeconds ?? 60) * 1000;
  const [selectedTestId, setSelectedTestId] = useState(null);

  const testsQuery = useQuery({
    queryKey: ['network-tests'],
    queryFn: getNetworkTests,
    refetchInterval: refreshMs,
  });

  // "Could not be read" is its own state. It must never look like "there are no
  // tests": no zeros in the boxes, and no invitation to add a first test.
  const loadState = testsLoadState(testsQuery);
  const loadMessage = testsLoadMessage(loadState, testsQuery.dataUpdatedAt);
  const tests = testsQuery.data ?? [];

  if (loadState === LOAD_LOADING) return <LoadingSpinner />;

  const passing = tests.filter(t => t.latestResult?.isSuccess === true).length;
  const failing = tests.filter(t => t.latestResult?.isSuccess === false).length;
  const pending = tests.filter(t => !t.latestResult).length;

  return (
    <div className="hnw-dashboard">
      <h1>Network Health Dashboard</h1>

      {/* shown only when scheduled runs are switched off or the scheduler has stopped */}
      <SchedulerBanner />

      {/* the tests could not be read, or could not be read again */}
      {loadMessage && (
        <div className={`hnw-alert hnw-alert--${loadMessage.kind}`} role="alert">{loadMessage.text}</div>
      )}

      {/* numbers and tiles only when the tests were read at least once */}
      {canShowTests(loadState) && (
      <>
      {/* ── SUMMARY CARDS ────────────────────────────────────────── */}
      <div className="hnw-summary-cards">
        <SummaryCard label="Total Tests"  value={tests.length}  />
        <SummaryCard label="Passing"      value={passing}       colour={COLOUR_PASS}    />
        <SummaryCard label="Failing"      value={failing}       colour={COLOUR_FAIL}    />
        <SummaryCard label="Pending"      value={pending}       colour={COLOUR_PENDING} />
      </div>

      {/* ── TEST TILES ───────────────────────────────────────────── */}
      <h2>Tests</h2>
      {tests.length === 0 ? (
        <EmptyState
          message="No network tests configured."
          action="Go to Network Tests to add your first test."
          actionHref="/tests"
        />
      ) : (
        <div className="hnw-test-tiles">
          {tests.map(test => (
            <TestTile
              key={test.id}
              test={test}
              isSelected={test.id === selectedTestId}
              onClick={() => setSelectedTestId(test.id === selectedTestId ? null : test.id)}
            />
          ))}
        </div>
      )}

      {/* ── TRENDLINE CHART (expanded on tile click) ─────────────── */}
      {selectedTestId && <TrendlineChart testId={selectedTestId} />}
      </>
      )}
    </div>
  );
} // end DashboardPage

// ── SUBCOMPONENTS ────────────────────────────────────────────────────────────

function SummaryCard({ label, value, colour = COLOUR_NAVY }) {
  return (
    <div className="hnw-summary-card" style={{ borderTopColor: colour }}>
      <div className="hnw-summary-card__value" style={{ color: colour }}>{value}</div>
      <div className="hnw-summary-card__label">{label}</div>
    </div>
  );
} // end SummaryCard

// A long error message or note is cut short on a tile. The tile is a button, so
// it cannot hold a "Show all" button of its own: selecting the tile shows the
// whole text. The text is plain text from the tested server, never HTML.
const tileText = (text, isSelected) => {
  if (isSelected) return text;
  const short = shortenText(text);
  return short.isShortened ? `${short.text} (select the tile to read all)` : short.text;
};

function TestTile({ test, isSelected, onClick }) {
  const result  = test.latestResult;
  const status  = !result ? 'pending' : result.isSuccess ? 'pass' : 'fail';
  const colour  = status === 'pass' ? COLOUR_PASS : status === 'fail' ? COLOUR_FAIL : COLOUR_PENDING;
  const statusLabel = status === 'pass' ? 'Healthy' : status === 'fail' ? 'Unhealthy' : 'Pending';

  return (
    <button
      className={`hnw-test-tile ${isSelected ? 'hnw-test-tile--selected' : ''}`}
      style={{ borderLeftColor: colour }}
      onClick={onClick}
      aria-expanded={isSelected}
    >
      <div className="hnw-test-tile__header">
        <span className="hnw-test-tile__name">{test.name}</span>
        <span className="hnw-test-tile__status" style={{ color: colour }}>{statusLabel}</span>
      </div>
      <div className="hnw-test-tile__meta">
        <span>{test.destination}:{test.port ?? '—'}</span>
        <span className="hnw-test-tile__type">{test.serviceType}</span>
      </div>
      {result && (
        <div className="hnw-test-tile__last-check">
          Last: {formatBcTime(result.executedAt)}
          {result.latencyMs != null && <span> · {result.latencyMs}ms</span>}
          {result.errorMessage && (
            <span className="hnw-test-tile__error"> · {tileText(result.errorMessage, isSelected)}</span>
          )}
        </div>
      )}
      {/* what the latest result proves less than usual (feature 004) */}
      {result?.note && (
        <div className="hnw-test-tile__note">
          <strong>Note: </strong>{tileText(result.note, isSelected)}
        </div>
      )}
      {/* the scheduler cannot use the cron expression, so the test never runs by itself */}
      {test.scheduleProblem && (
        <div className="hnw-test-tile__note hnw-test-tile__note--problem">
          <strong>Not scheduled: </strong>{tileText(test.scheduleProblem, isSelected)}
        </div>
      )}
      {test.policyStatus === 'PrPending' && (
        <div className="hnw-test-tile__policy-badge">
          Network Policy PR Pending —{' '}
          <a href={test.policyPrUrl} target="_blank" rel="noreferrer">View PR</a>
        </div>
      )}
    </button>
  );
} // end TestTile

function TrendlineChart({ testId }) {
  const { data: summary } = useQuery({
    queryKey: ['test-summary', testId, '7d'],
    queryFn: () => getTestResultSummary(testId, '7d'),
  });

  if (!summary) return null;

  return (
    <div className="hnw-trendline">
      <h3>7-Day Trend</h3>
      <div className="hnw-trendline__stats">
        <span>Uptime: <strong>{summary.uptimePercent?.toFixed(1)}%</strong></span>
        <span>Avg Latency: <strong>{summary.avgLatencyMs}ms</strong></span>
        <span>Runs: <strong>{summary.totalRuns}</strong></span>
      </div>
      <ResponsiveContainer width="100%" height={200}>
        <LineChart data={summary.dataPoints ?? []}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis dataKey="time" tick={{ fontSize: 11 }} />
          <YAxis />
          <Tooltip />
          <Line type="monotone" dataKey="latencyMs" stroke={COLOUR_NAVY} dot={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
} // end TrendlineChart

function EmptyState({ message, action, actionHref }) {
  return (
    <div className="hnw-empty-state">
      <p>{message}</p>
      {actionHref && <a href={actionHref} className="hnw-btn">{action}</a>}
    </div>
  );
} // end EmptyState

function LoadingSpinner() {
  return <div className="hnw-loading" aria-busy="true" aria-label="Loading…">Loading…</div>;
} // end LoadingSpinner
