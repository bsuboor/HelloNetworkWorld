/*
 * NetworkTestsController.cs
 * Ryan Loiselle — Developer / Architect
 * GitHub Copilot — AI pair programmer / code generation
 * February 2026
 *
 * Thin HTTP controller for network test definition CRUD.
 * Delegates all business logic to INetworkTestService.
 * AI-assisted: controller scaffolding; reviewed and directed by Ryan Loiselle.
 *
 * Modified December 2026 by Bilal Suboor with Claude (feature 004): the
 * run-now endpoint, which delegates to INetworkTestRunNowService.
 */

using HNW.Api.DTOs;
using HNW.Api.Services;
using Microsoft.AspNetCore.Mvc;

namespace HNW.Api.Controllers;

[ApiController]
[Route("api/network-tests")]
public class NetworkTestsController(INetworkTestService service, INetworkTestRunNowService runNow) : ControllerBase
{
    // ── QUERIES ──────────────────────────────────────────────────────────────

    // returns one page of network test definitions (FR-003-01).
    // Query: ?page=1&pageSize=50. Response: PagedResult with items and totals.
    [HttpGet]
    public async Task<IActionResult> GetAll(
        [FromQuery] int page = Paging.DefaultPage,
        [FromQuery] int pageSize = Paging.DefaultPageSize,
        CancellationToken ct = default)
    {
        var result = await service.GetAllAsync(page, pageSize, ct);
        return Ok(result);
    }

    // returns a single network test definition by id
    [HttpGet("{id:guid}")]
    public async Task<IActionResult> GetById(Guid id, CancellationToken ct)
    {
        var item = await service.GetByIdAsync(id, ct);
        return Ok(item);
    }

    // ── MUTATIONS ────────────────────────────────────────────────────────────

    // creates a new network test definition
    [HttpPost]
    public async Task<IActionResult> Create([FromBody] CreateNetworkTestRequest request, CancellationToken ct)
    {
        var created = await service.CreateAsync(request, ct);
        return CreatedAtAction(nameof(GetById), new { id = created.Id }, created);
    }

    // updates an existing network test definition
    [HttpPut("{id:guid}")]
    public async Task<IActionResult> Update(Guid id, [FromBody] UpdateNetworkTestRequest request, CancellationToken ct)
    {
        var updated = await service.UpdateAsync(id, request, ct);
        return Ok(updated);
    }

    // deletes a network test definition (soft delete)
    [HttpDelete("{id:guid}")]
    public async Task<IActionResult> Delete(Guid id, CancellationToken ct)
    {
        await service.DeleteAsync(id, ct);
        return NoContent();
    }

    // enables or disables a network test without editing other fields
    [HttpPatch("{id:guid}/toggle")]
    public async Task<IActionResult> Toggle(Guid id, CancellationToken ct)
    {
        var updated = await service.ToggleAsync(id, ct);
        return Ok(updated);
    }

    // ── RUN NOW ──────────────────────────────────────────────────────────────

    // Runs the probe of one test now, outside its schedule, and returns the stored
    // result (FR-004-07). A probe that failed is still 200, with isSuccess false.
    // 404: unknown or deleted test. 400: disabled test. 409: this test is already
    // being run, or was edited while it ran. 429: too many run-now requests at once.
    [HttpPost("{id:guid}/run-now")]
    public async Task<IActionResult> RunNow(Guid id, CancellationToken ct)
    {
        var result = await runNow.RunAsync(id, ct);
        return Ok(result);
    }

} // end NetworkTestsController
