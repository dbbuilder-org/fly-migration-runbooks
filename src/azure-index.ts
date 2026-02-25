import type { AzureProject } from './azure-group.js';

export function generateAzureIndexPage(projects: AzureProject[]): string {
  const today = new Date().toISOString().slice(0, 10);
  const active = projects.filter(p => p.active);
  const stopped = projects.filter(p => !p.active);

  function row(p: AzureProject): string {
    const dbCount = p.databases.length;
    const appCount = p.apps.length;
    const dbType = dbCount > 0 ? 'SQL Server' : '—';
    const status = p.active ? '🟢' : '🔴';
    const sub = p.subscriptionName.replace('Azure ', '').replace(' subscription 1', '');
    return `| ${status} | [${p.slug}](azure/${p.slug}.md) | ${appCount} | ${dbCount} | ${dbType} | ${sub} |`;
  }

  return `# Azure → Fly Migration Index

**Generated:** ${today}
**Source:** Azure App Service → Fly.io

## Summary

| | Total |
|---|---|
| Projects | ${projects.length} |
| Active | ${active.length} |
| Stopped | ${stopped.length} |
| SQL Databases | ${projects.reduce((n, p) => n + p.databases.length, 0)} |
| App Services | ${projects.reduce((n, p) => n + p.apps.length, 0)} |

---

## ⚠️ SQL Server vs Postgres Note

Azure SQL databases use **SQL Server**, not Postgres. Each runbook covers two migration paths:

1. **Option A (Fast):** Move only the App Service to Fly. Keep Azure SQL as the database.
   - No schema changes · No data migration · 5–15ms cross-cloud latency
   - Best for complex schemas with stored procedures / T-SQL

2. **Option B (Full):** Migrate to Fly Postgres using pgloader.
   - Eliminates ongoing Azure SQL costs
   - Requires schema translation · 1–14 days of effort depending on complexity

---

## Active Projects (${active.length})

| | Project | Apps | Databases | DB Type | Subscription |
|---|---|---|---|---|---|
${active.map(row).join('\n')}

## Stopped Projects (${stopped.length})

| | Project | Apps | Databases | DB Type | Subscription |
|---|---|---|---|---|---|
${stopped.map(row).join('\n')}

---

## Azure-Specific Migration Notes

### Replace These Azure Services

| Azure Service | Replacement on Fly |
|---|---|
| Application Insights | Fly metrics + Sentry (already have org) |
| Azure Blob Storage | Cloudflare R2 (already have account) |
| Azure Service Bus | Redis/Upstash + BullMQ, or NATS |
| Azure Key Vault | Fly secrets (\`fly secrets set\`) |
| Azure IoT Hub | Keep or replace with Fly + MQTT broker |
| Azure SignalR | Self-host or Ably/Pusher |
| Azure DevOps CI/CD | GitHub Actions with \`fly deploy\` action |
| Azure App Insights | Sentry (already configured for several projects) |

### Subscriptions Being Migrated

| Subscription | ID |
|---|---|
${[...new Set(projects.map(p => `| ${p.subscriptionName} | \`${p.subscriptionId}\` |`))].join('\n')}

---

## Common Azure→Fly Commands

\`\`\`bash
# Export all app settings for an Azure app
az webapp config appsettings list \\
  --name APP_NAME --resource-group RG_NAME \\
  --subscription SUB_ID --output json

# Stop an Azure App Service (after migration verified)
az webapp stop --name APP_NAME --resource-group RG_NAME

# Start it back up (rollback)
az webapp start --name APP_NAME --resource-group RG_NAME

# Set secrets on Fly from a JSON file of app settings
cat appsettings.json | jq -r '.[] | "\\(.name)=\\(.value)"' | \\
  xargs fly secrets set --app FLY_APP_NAME
\`\`\`
`;
}
