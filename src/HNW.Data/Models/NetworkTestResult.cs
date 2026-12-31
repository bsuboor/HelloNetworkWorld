/*
 * NetworkTestResult.cs
 * Ryan Loiselle — Developer / Architect
 * GitHub Copilot — AI pair programmer / code generation
 * February 2026
 *
 * EF Core entity storing the result of a single network test execution.
 * Results are never purged — full history is kept for trendline reporting.
 * AI-assisted: entity property scaffolding; reviewed and directed by Ryan Loiselle.
 */

namespace HNW.Data.Models;

/// <summary>
/// Result of a single execution of a <see cref="NetworkTestDefinition"/>.
/// Indexed on ExecutedAt and FK for efficient trendline queries.
/// </summary>
public class NetworkTestResult
{
    // ── IDENTITY ──────────────────────────────────────────────────────────────
    public Guid              Id                        { get; set; } = Guid.NewGuid();
    public Guid              NetworkTestDefinitionId   { get; set; }
    public NetworkTestDefinition? NetworkTestDefinition { get; set; }

    // ── COLUMN LENGTHS ───────────────────────────────────────────────────────
    public const int MaxErrorMessageLength = 2000;
    public const int MaxNoteLength         = 1000;
    public const int MaxLocationLength     = 100;
    public const int MaxTargetLength       = 320;   // service type (50) + destination (253) + port (5) + separators

    // ── RESULT ────────────────────────────────────────────────────────────────
    public DateTimeOffset ExecutedAt    { get; set; } = DateTimeOffset.UtcNow;
    public bool           IsSuccess     { get; set; }
    public int?           LatencyMs     { get; set; }  // round-trip time (null if probe failed before measuring)
    public int?           StatusCode    { get; set; }  // HTTP status code for HttpEndpoint/OidcProvider tests
    public string?        ErrorMessage  { get; set; }  // failure detail (null on success)
    public string?        Note          { get; set; }  // what a passing result proves less than usual (feature 004)

    // ── WHERE AND WHAT (feature 004) ─────────────────────────────────────────
    // Where the probe ran from, for example "emerald/be808f-dev" or "local".
    public string Location { get; set; } = string.Empty;

    // What was tested: service type, destination in lower case and port. The test
    // can be edited later, so each result keeps the target it describes.
    public string Target   { get; set; } = string.Empty;

} // end NetworkTestResult
