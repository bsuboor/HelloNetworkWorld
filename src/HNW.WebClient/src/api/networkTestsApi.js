/*
 * networkTestsApi.js — HNW.WebClient
 * Ryan Loiselle — Developer / Architect
 * GitHub Copilot — AI pair programmer / code generation
 * February 2026
 *
 * Axios service functions for the /api/network-tests endpoints.
 * All API calls centralised here — never inline fetch/axios in components.
 * AI-assisted: service function scaffolding; reviewed and directed by Ryan Loiselle.
 */

import axios from 'axios';
import { getAuthHeaders } from './AuthConfig.js';

// ── CLIENT ───────────────────────────────────────────────────────────────────
const client = axios.create({
  baseURL: window.__env__?.apiUrl ?? 'http://localhost:5200',
  timeout: 15_000,
});

// adds Authorization header when a valid token is available
client.interceptors.request.use(config => {
  const headers = getAuthHeaders();
  if (headers.Authorization) config.headers.Authorization = headers.Authorization;
  return config;
});

// ── QUERIES ──────────────────────────────────────────────────────────────────

// Largest page the API allows for /api/network-tests (NetworkTestService.MaxPageSize)
const TESTS_MAX_PAGE_SIZE = 200;
// Safety stop for the page walk below: 50 pages x 200 = 10,000 tests
const TESTS_MAX_PAGES = 50;

// returns one page of test definitions:
// { items, page, pageSize, totalCount, totalPages, hasNextPage }
export const getNetworkTestsPage = async (page = 1, pageSize = TESTS_MAX_PAGE_SIZE) => {
  const { data } = await client.get('/api/network-tests', {
    params: { page, pageSize },
  });
  return data;
};

// returns every network test definition (with latest result summary) as one array.
// The list endpoint is paged, so this walks the pages until the API reports no more.
export const getNetworkTests = async () => {
  const all = [];
  for (let page = 1; page <= TESTS_MAX_PAGES; page += 1) {
    const result = await getNetworkTestsPage(page);
    all.push(...result.items);
    if (!result.hasNextPage) break;
  }
  return all;
};

// returns a single test definition by id
export const getNetworkTest = async (id) => {
  const { data } = await client.get(`/api/network-tests/${id}`);
  return data;
};

// returns aggregated result summary for a test (window: '24h' | '7d' | '30d')
export const getTestResultSummary = async (id, window = '7d') => {
  const { data } = await client.get(`/api/network-tests/${id}/results/summary`, {
    params: { window },
  });
  return data;
};

// returns paginated result history for a test
export const getTestResults = async (id, page = 1, pageSize = 50) => {
  const { data } = await client.get(`/api/network-tests/${id}/results`, {
    params: { page, pageSize },
  });
  return data;
};

// ── MUTATIONS ────────────────────────────────────────────────────────────────

// creates a new network test definition
export const createNetworkTest = async (payload) => {
  const { data } = await client.post('/api/network-tests', payload);
  return data;
};

// updates an existing network test definition
export const updateNetworkTest = async (id, payload) => {
  const { data } = await client.put(`/api/network-tests/${id}`, payload);
  return data;
};

// deletes a network test definition
export const deleteNetworkTest = async (id) => {
  await client.delete(`/api/network-tests/${id}`);
};

// toggles enable/disable state of a test
export const toggleNetworkTest = async (id) => {
  const { data } = await client.patch(`/api/network-tests/${id}/toggle`);
  return data;
};

// How long the page waits for a run-now. The API setting Probe:TimeoutSeconds
// can be up to 60, so this call waits longer than the 15 seconds of the others.
export const RUN_NOW_TIMEOUT_MS = 65_000;

// Runs one test now, outside its schedule, and returns the stored result:
// { id, isSuccess, latencyMs, statusCode, errorMessage, note, executedAt, location, stateChanged }.
// A probe that failed is a normal answer with isSuccess false.
// The API answers 404 (deleted), 400 (disabled), 409 (already running, or
// edited while it ran) or 429 (too many runs at once) when it does not run.
export const runNetworkTestNow = async (id) => {
  const { data } = await client.post(`/api/network-tests/${id}/run-now`, null, {
    timeout: RUN_NOW_TIMEOUT_MS,
  });
  return data;
};

// ── NETWORK HEALTH ───────────────────────────────────────────────────────────

// returns the report of GET /health/network: { overallStatus, message, checkedAt, detail,
// scheduler: { state, message, lastSyncAt }, counts, tests }. The API always answers 200.
export const getNetworkHealth = async () => {
  const { data } = await client.get('/health/network');
  return data;
};

// ── REFERENCE LINKS (documentation hub) ─────────────────────────────────────

// returns all reference links (category + URL + description)
export const getReferenceLinks = async () => {
  const { data } = await client.get('/api/reference-links');
  return data;
};
