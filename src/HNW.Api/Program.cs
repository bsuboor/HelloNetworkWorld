/*
 * Program.cs
 * Ryan Loiselle — Developer / Architect
 * GitHub Copilot — AI pair programmer / code generation
 * February 2026
 *
 * ASP.NET Core 10 composition root for HelloNetworkWorld API.
 * Registers: CORS, EF Core (Pomelo MariaDB), Quartz.NET scheduler,
 * health checks, Swagger, global exception handler, rate limiter,
 * domain services, and HTTP middleware pipeline.
 * AI-assisted: composition root scaffolding; reviewed and directed by Ryan Loiselle.
 */

using HNW.Api.Infrastructure;
using HNW.Api.Services;
using HNW.Api.Services.Probes;
using HNW.Data;
using Microsoft.AspNetCore.Diagnostics.HealthChecks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using System.Text.Json;

var builder = WebApplication.CreateBuilder(args);

// ── CORS ─────────────────────────────────────────────────────────────────────
builder.Services.AddCors(options =>
{
    options.AddPolicy("DevCors", policy =>
        policy.WithOrigins("http://localhost:5175", "http://localhost:5173")
              .AllowAnyMethod()
              .AllowAnyHeader());

    options.AddPolicy("ProdCors", policy =>
        policy.WithOrigins(
            builder.Configuration.GetSection("AllowedOrigins").Get<string[]>()
                ?? Array.Empty<string>())
              .AllowAnyMethod()
              .AllowAnyHeader());
});

// ── EF Core / MariaDB ────────────────────────────────────────────────────────
var connectionString = builder.Configuration.GetConnectionString("DefaultConnection")
    ?? throw new InvalidOperationException("Connection string 'DefaultConnection' not found.");

builder.Services.AddDbContext<ApplicationDbContext>(options =>
    options.UseMySql(connectionString, ServerVersion.AutoDetect(connectionString)));

// ── Health Checks ────────────────────────────────────────────────────────────
builder.Services.AddHealthChecks()
    .AddMySql(connectionString, name: "mariadb", tags: new[] { "ready" });

// ── Controllers / Swagger ────────────────────────────────────────────────────
builder.Services.AddControllers()
    .AddJsonOptions(o =>
    {
        o.JsonSerializerOptions.Converters.Add(new System.Text.Json.Serialization.JsonStringEnumConverter());
    });
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(c =>
{
    c.SwaggerDoc("v1", new() { Title = "HelloNetworkWorld API", Version = "v1" });
});

// ── Global Exception Handling / ProblemDetails ───────────────────────────────
builder.Services.AddExceptionHandler<GlobalExceptionHandler>();
builder.Services.AddProblemDetails();

// ── Domain Services ──────────────────────────────────────────────────────────
builder.Services.AddScoped<INetworkTestService, NetworkTestService>();
builder.Services.AddScoped<IReferenceLinkService, ReferenceLinkService>();
builder.Services.AddScoped<NetworkTestSeeder>();
// Network policy hook: a do-nothing implementation until feature 007 replaces it
builder.Services.AddSingleton<INetworkPolicyService, NoOpNetworkPolicyService>();

// ── Network Probes (feature 004) ─────────────────────────────────────────────
// A timeout outside the allowed range stops the API at startup with a clear error
builder.Services.AddOptions<ProbeOptions>()
    .Bind(builder.Configuration.GetSection(ProbeOptions.SectionName))
    .Validate(o => o.IsValid(),
        $"Probe:TimeoutSeconds must be between {ProbeOptions.MinTimeoutSeconds} and {ProbeOptions.MaxTimeoutSeconds}.")
    .ValidateOnStart();
builder.Services.AddSingleton<TcpProbeHandler>();
builder.Services.AddSingleton(_ => new HttpProbeClient(HttpProbeClient.CreateHandler()));
builder.Services.AddSingleton<HttpProbeHandler>();
builder.Services.AddSingleton<OidcProbeHandler>();
builder.Services.AddSingleton<DnsProbeHandler>();
builder.Services.AddSingleton<NtpProbeHandler>();
builder.Services.AddSingleton<SmtpProbeHandler>();
builder.Services.AddSingleton<IProbeHandlerFactory, ProbeHandlerFactory>();
builder.Services.AddSingleton<NetworkProbeRunner>();

// ── Network Test Execution (feature 004) ─────────────────────────────────────
// A number outside the allowed range stops the API at startup with a clear error
builder.Services.AddOptions<StateChangeOptions>()
    .Bind(builder.Configuration.GetSection(StateChangeOptions.SectionName))
    .Validate(o => o.IsValid(),
        $"StateChange:ResultsToConfirm must be between {StateChangeOptions.MinResultsToConfirm} " +
        $"and {StateChangeOptions.MaxResultsToConfirm}.")
    .ValidateOnStart();
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton(ProbeLocation.FromConfiguration(builder.Configuration));
builder.Services.AddSingleton<TestRunLocks>();
builder.Services.AddScoped<INetworkTestExecutionService, NetworkTestExecutionService>();

// ── Run-now (feature 004) ────────────────────────────────────────────────────
// A number outside the allowed range stops the API at startup with a clear error
builder.Services.AddOptions<RunNowOptions>()
    .Bind(builder.Configuration.GetSection(RunNowOptions.SectionName))
    .Validate(o => o.IsValid(),
        $"RunNow:MaxConcurrentRuns must be between {RunNowOptions.MinMaxConcurrentRuns} " +
        $"and {RunNowOptions.MaxMaxConcurrentRuns}.")
    .ValidateOnStart();
builder.Services.AddSingleton<RunNowGate>();
builder.Services.AddScoped<INetworkTestRunNowService, NetworkTestRunNowService>();

// ── Scheduler (feature 004) ──────────────────────────────────────────────────
// Quartz.NET, the job that runs a test, the hook that feature 003 calls when a
// test changes, and the sync at startup and every minute
builder.Services.AddNetworkTestScheduling(builder.Configuration);

// ── Network health report (feature 004) ──────────────────────────────────────
// A value that is not Full or Summary stops the API at startup with a clear error
builder.Services.AddOptions<NetworkHealthOptions>()
    .Bind(builder.Configuration.GetSection(NetworkHealthOptions.SectionName))
    .Validate(o => o.IsValid(), "NetworkHealth:Detail must be Full or Summary.")
    .ValidateOnStart();
builder.Services.AddScoped<INetworkHealthService, NetworkHealthService>();

// ── HTTP Pipeline ─────────────────────────────────────────────────────────────
var app = builder.Build();

// "local" on a cluster means that OPENSHIFT_CLUSTER and OPENSHIFT_NAMESPACE are not set
app.Logger.LogInformation(
    "Network test results are stored with the location {Location}.",
    app.Services.GetRequiredService<ProbeLocation>().Value);

// Auto-apply EF Core migrations on startup
using (var scope = app.Services.CreateScope())
{
    var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
    db.Database.Migrate();

    // Seed the default network tests (FR-003-11). Runs after Migrate so the
    // table exists, and is safe to run on every startup.
    await scope.ServiceProvider.GetRequiredService<NetworkTestSeeder>().SeedAsync();
}

app.UseExceptionHandler();

if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
    app.UseCors("DevCors");
}
else
{
    app.UseCors("ProdCors");
}

app.UseSecurityHeaders();
app.UseAuthorization();
app.MapControllers();

// ── Health Check Endpoints ────────────────────────────────────────────────────
// /health/live — always 200 (pod is running)
app.MapHealthChecks("/health/live", new HealthCheckOptions
{
    Predicate = _ => false,
    ResponseWriter = async (ctx, _) =>
    {
        ctx.Response.ContentType = "application/json";
        await ctx.Response.WriteAsync("{\"status\":\"Healthy\"}");
    }
});

// /health/ready — 200 when DB is reachable, 503 otherwise
app.MapHealthChecks("/health/ready", new HealthCheckOptions
{
    Predicate = check => check.Tags.Contains("ready"),
    ResponseWriter = WriteHealthCheckResponse
});

// /health/network — the latest result of every test (feature 004). Always 200:
// it is not one of the health checks above, and OpenShift must not use it.
app.MapNetworkHealth();

// /api — project info
app.MapGet("/api", () => Results.Ok(new
{
    project = "HelloNetworkWorld",
    version = "0.1.0",
    description = "BC Gov network health check and standards reference hub"
}));

app.Run();

// ── HELPERS ──────────────────────────────────────────────────────────────────
// writes a consistent JSON body for health check responses
static async Task WriteHealthCheckResponse(HttpContext ctx, HealthReport report)
{
    ctx.Response.ContentType = "application/json";
    var result = new
    {
        status = report.Status.ToString(),
        checks = report.Entries.Select(e => new
        {
            name = e.Key,
            status = e.Value.Status.ToString(),
            description = e.Value.Description
        })
    };
    await ctx.Response.WriteAsync(JsonSerializer.Serialize(result));
}
