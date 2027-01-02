/*
 * NetworkTestService.cs
 * Ryan Loiselle — Developer / Architect
 * GitHub Copilot — AI pair programmer / code generation
 * February 2026
 *
 * Implementation of INetworkTestService — CRUD for network test definitions.
 * All database access via ApplicationDbContext + EF Core.
 * Implements: 003-network-test-config (WP02)
 * AI-assisted: service implementation; reviewed and directed by Ryan Loiselle.
 *
 * Modified December 2026 by Bilal Suboor with Claude (feature 003):
 * soft delete, request validation, default port resolution, paged list,
 * scheduler hook calls, network policy hook calls.
 */

using HNW.Api.DTOs;
using HNW.Api.Infrastructure;
using HNW.Data;
using HNW.Data.Models;
using Microsoft.EntityFrameworkCore;

namespace HNW.Api.Services;

public class NetworkTestService(
    ApplicationDbContext db,
    INetworkTestSchedulerService scheduler,
    INetworkPolicyService networkPolicy,
    ILogger<NetworkTestService> logger) : INetworkTestService
{
    // ── CONSTANTS ────────────────────────────────────────────────────────────

    // largest page a client may request from GET /api/network-tests
    public const int MaxPageSize = 200;

    // ── QUERIES ──────────────────────────────────────────────────────────────

    // returns one page of network test definitions with their latest result, newest first;
    // throws BadRequestException when page or pageSize is out of range
    public async Task<PagedResult<NetworkTestDefinitionDto>> GetAllAsync(
        int page, int pageSize, CancellationToken ct = default)
    {
        var pagingError = Paging.Validate(page, pageSize, MaxPageSize);
        if (pagingError is not null)
            throw new BadRequestException(pagingError);

        var totalCount = await db.NetworkTestDefinitions.CountAsync(ct);

        // Id is a tie-breaker: without it, two rows with the same CreatedAt could
        // swap places between requests and appear on two pages or on none.
        var defs = await db.NetworkTestDefinitions
            .AsNoTracking()
            .OrderByDescending(d => d.CreatedAt)
            .ThenBy(d => d.Id)
            .Skip(Paging.Offset(page, pageSize))
            .Take(pageSize)
            .ToListAsync(ct);

        // Attach most recent result per definition (only for the rows on this page)
        var ids = defs.Select(d => d.Id).ToList();
        var lastResults = await db.NetworkTestResults
            .Where(r => ids.Contains(r.NetworkTestDefinitionId))
            .GroupBy(r => r.NetworkTestDefinitionId)
            .Select(g => g.OrderByDescending(r => r.ExecutedAt).First())
            .ToListAsync(ct);

        var resultMap = lastResults.ToDictionary(r => r.NetworkTestDefinitionId);
        var items = defs.Select(d => ToDto(d, resultMap.GetValueOrDefault(d.Id))).ToList();
        return new PagedResult<NetworkTestDefinitionDto>(items, page, pageSize, totalCount);
    }

    // returns a single definition by id; throws NotFoundException if not found
    public async Task<NetworkTestDefinitionDto> GetByIdAsync(Guid id, CancellationToken ct = default)
    {
        var def = await FindOrThrowAsync(id, ct);
        return ToDto(def, await GetLatestResultAsync(id, ct));
    }

    // ── MUTATIONS ────────────────────────────────────────────────────────────

    // creates a new definition; returns the created DTO; throws BadRequestException when invalid
    public async Task<NetworkTestDefinitionDto> CreateAsync(CreateNetworkTestRequest request, CancellationToken ct = default)
    {
        EnsureValid(request.Name, request.Destination, request.Port, request.ServiceType, request.CronExpression);

        var def = new NetworkTestDefinition
        {
            Name           = request.Name.Trim(),
            Destination    = request.Destination.Trim(),
            Port           = NetworkTestValidator.ResolvePort(request.ServiceType, request.Port),
            ServiceType    = request.ServiceType,
            CronExpression = CronSchedule.Normalise(request.CronExpression),
            IsEnabled      = true,
            CreatedAt      = DateTimeOffset.UtcNow,
            UpdatedAt      = DateTimeOffset.UtcNow,
        };

        db.NetworkTestDefinitions.Add(def);
        await db.SaveChangesAsync(ct);

        // a new test is always enabled, so it always gets a job
        await NotifySchedulerAsync(def.Id, "schedule",
            () => scheduler.ScheduleAsync(def.Id, def.CronExpression, CancellationToken.None));

        // a new test has a new egress target, so ask for a policy check (FR-003-10)
        await RequestPolicyCheckAsync(def.Id);

        return ToDto(def, null);
    }

    // updates a definition; returns updated DTO; throws NotFoundException or BadRequestException
    public async Task<NetworkTestDefinitionDto> UpdateAsync(
        Guid id, UpdateNetworkTestRequest request, CancellationToken ct = default)
    {
        var def = await FindOrThrowAsync(id, ct);
        EnsureValid(request.Name, request.Destination, request.Port, request.ServiceType, request.CronExpression);

        // remember the values the scheduler cares about, to see what changed
        var wasEnabled   = def.IsEnabled;
        var previousCron = def.CronExpression;

        // remember the egress target: where the test connects, on which port,
        // and with which protocol (the protocol follows from the service type)
        var previousDestination = def.Destination;
        var previousPort        = def.Port;
        var previousServiceType = def.ServiceType;

        def.Name           = request.Name.Trim();
        def.Destination    = request.Destination.Trim();
        def.Port           = NetworkTestValidator.ResolvePort(request.ServiceType, request.Port);
        def.ServiceType    = request.ServiceType;
        def.CronExpression = CronSchedule.Normalise(request.CronExpression);
        def.IsEnabled      = request.IsEnabled;
        def.UpdatedAt      = DateTimeOffset.UtcNow;

        // Host names are not case sensitive, so a change of letter case alone
        // is not a new target.
        var egressTargetChanged =
            !string.Equals(def.Destination, previousDestination, StringComparison.OrdinalIgnoreCase)
            || def.Port != previousPort
            || def.ServiceType != previousServiceType;

        // The stored policy status described the old target. It says nothing
        // about the new one, so it goes back to Unknown until a check runs.
        if (egressTargetChanged)
        {
            def.PolicyStatus = NetworkPolicyStatus.Unknown;
            def.PolicyPrUrl  = null;
        }

        await db.SaveChangesAsync(ct);

        // Tell the scheduler only when the change affects the job (FR-003-04).
        // The job looks up name, destination and port when it runs, so a change
        // to those fields needs no scheduler call.
        if (!def.IsEnabled)
        {
            if (wasEnabled)
                await NotifySchedulerAsync(def.Id, "unschedule",
                    () => scheduler.UnscheduleAsync(def.Id, CancellationToken.None));
        }
        else if (!wasEnabled || def.CronExpression != previousCron)
        {
            await NotifySchedulerAsync(def.Id, "reschedule",
                () => scheduler.RescheduleAsync(def.Id, def.CronExpression, CancellationToken.None));
        }

        // a new egress target needs a new policy check (FR-003-10)
        if (egressTargetChanged)
            await RequestPolicyCheckAsync(def.Id);

        return ToDto(def, await GetLatestResultAsync(id, ct));
    }

    // soft-deletes a definition; throws NotFoundException
    public async Task DeleteAsync(Guid id, CancellationToken ct = default)
    {
        var def = await FindOrThrowAsync(id, ct);

        // Soft delete: the row and its result history stay in the database.
        // IsEnabled is also cleared so a deleted test can never be scheduled,
        // even by a query that bypasses the global filter.
        def.IsDeleted = true;
        def.DeletedAt = DateTimeOffset.UtcNow;
        def.IsEnabled = false;
        def.UpdatedAt = DateTimeOffset.UtcNow;
        await db.SaveChangesAsync(ct);

        // always remove the job, even if the test was already disabled (FR-003-05)
        await NotifySchedulerAsync(def.Id, "unschedule",
            () => scheduler.UnscheduleAsync(def.Id, CancellationToken.None));
    }

    // toggles IsEnabled and returns updated DTO; throws NotFoundException
    public async Task<NetworkTestDefinitionDto> ToggleAsync(Guid id, CancellationToken ct = default)
    {
        var def = await FindOrThrowAsync(id, ct);

        def.IsEnabled = !def.IsEnabled;
        def.UpdatedAt = DateTimeOffset.UtcNow;
        await db.SaveChangesAsync(ct);

        // enabling adds the job, disabling removes it (FR-003-06)
        if (def.IsEnabled)
            await NotifySchedulerAsync(def.Id, "schedule",
                () => scheduler.ScheduleAsync(def.Id, def.CronExpression, CancellationToken.None));
        else
            await NotifySchedulerAsync(def.Id, "unschedule",
                () => scheduler.UnscheduleAsync(def.Id, CancellationToken.None));

        return ToDto(def, await GetLatestResultAsync(id, ct));
    }

    // ── LOOKUP HELPERS ───────────────────────────────────────────────────────

    // loads a live (not soft-deleted) definition for update; throws NotFoundException.
    // A LINQ query is used instead of FindAsync so the global query filter always applies.
    private async Task<NetworkTestDefinition> FindOrThrowAsync(Guid id, CancellationToken ct) =>
        await db.NetworkTestDefinitions.FirstOrDefaultAsync(d => d.Id == id, ct)
            ?? throw new NotFoundException($"NetworkTestDefinition {id} not found.");

    // returns the most recent result for a definition, or null when it has never run
    private async Task<NetworkTestResult?> GetLatestResultAsync(Guid id, CancellationToken ct) =>
        await db.NetworkTestResults
            .AsNoTracking()
            .Where(r => r.NetworkTestDefinitionId == id)
            .OrderByDescending(r => r.ExecutedAt)
            .FirstOrDefaultAsync(ct);

    // ── SCHEDULER HOOK ───────────────────────────────────────────────────────

    // Calls the scheduler after a change has been saved. The database is the
    // source of truth: if the scheduler fails, the saved change stands, the
    // failure is logged, and the request still succeeds. The scheduler picks
    // the change up the next time it loads every test (at startup, feature 004).
    // Callers pass CancellationToken.None to the scheduler on purpose: once the
    // change is saved, a client that disconnects must not cancel this step.
    // Because no request token reaches the scheduler, an OperationCanceledException
    // thrown here can only come from inside the scheduler. It is a scheduler
    // failure like any other, so it is caught and logged, not rethrown.
    private async Task NotifySchedulerAsync(Guid definitionId, string action, Func<Task> call)
    {
        try
        {
            await call();
        }
        catch (Exception ex)
        {
            logger.LogError(ex,
                "Scheduler could not {Action} network test {DefinitionId}. The change is saved " +
                "and will be applied the next time the scheduler loads all tests.",
                action, definitionId);
        }
    }

    // ── NETWORK POLICY HOOK ──────────────────────────────────────────────────

    // Asks the network policy service to check the saved test (FR-003-10).
    // Same rules as the scheduler hook: it runs after the save, it is called
    // with CancellationToken.None, and a failure is logged and not returned.
    // The test then simply keeps PolicyStatus = Unknown.
    private async Task RequestPolicyCheckAsync(Guid definitionId)
    {
        try
        {
            await networkPolicy.RequestPolicyCheckAsync(definitionId, CancellationToken.None);
        }
        catch (Exception ex)
        {
            logger.LogError(ex,
                "Network policy check could not be requested for network test {DefinitionId}. " +
                "The test is saved and its PolicyStatus stays Unknown.",
                definitionId);
        }
    }

    // ── VALIDATION HELPERS ───────────────────────────────────────────────────

    // throws BadRequestException (400) listing every rule the request breaks
    private static void EnsureValid(
        string? name, string? destination, int? port, NetworkServiceType serviceType, string? cronExpression)
    {
        var errors = NetworkTestValidator.Validate(name, destination, port, serviceType, cronExpression);
        if (errors.Count > 0)
            throw new BadRequestException(string.Join(" ", errors));
    }

    // ── MAPPING HELPERS ──────────────────────────────────────────────────────

    // maps entity + optional last result to DTO
    private static NetworkTestDefinitionDto ToDto(NetworkTestDefinition d, NetworkTestResult? last) =>
        new(
            Id:             d.Id,
            Name:           d.Name,
            Destination:    d.Destination,
            Port:           d.Port,
            ServiceType:    d.ServiceType.ToString(),
            CronExpression: d.CronExpression,
            IsEnabled:      d.IsEnabled,
            PolicyStatus:   d.PolicyStatus.ToString(),
            PolicyPrUrl:    d.PolicyPrUrl,
            CreatedAt:      d.CreatedAt,
            UpdatedAt:      d.UpdatedAt,
            LatestResult:   last is null ? null : new NetworkTestResultSummaryDto(
                IsSuccess:    last.IsSuccess,
                LatencyMs:    last.LatencyMs,
                ErrorMessage: last.ErrorMessage,
                ExecutedAt:   last.ExecutedAt,
                Note:         last.Note
            ),
            ScheduleProblem: ScheduleCheck.ProblemFor(d.CronExpression)
        );

} // end NetworkTestService
