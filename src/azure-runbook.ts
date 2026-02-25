import type { AzureProject } from './azure-group.js';
import type { AzureWebApp, AzureSqlDatabase } from './azure-api.js';

const FLY_REGION = 'ord';
const TODAY = new Date().toISOString().slice(0, 10);

function appBlock(app: AzureWebApp): string {
  const stateIcon = app.state === 'Running' ? '🟢' : '🔴';
  return `- ${stateIcon} **${app.name}** _(${app.state})_
  - URL: ${app.url}
  - Location: ${app.location} · Kind: ${app.kind}`;
}

function dbBlock(db: AzureSqlDatabase): string {
  return `- **${db.name}** on \`${db.serverName}\`
  - Server FQDN: \`${db.serverFqdn}\`
  - Edition: ${db.edition} · SKU: ${db.sku} · Status: ${db.status}
  - Location: ${db.location}`;
}

function sqlServerMigrationNote(dbs: AzureSqlDatabase[]): string {
  if (dbs.length === 0) return '';

  const hasHighTier = dbs.some(d => d.edition === 'GeneralPurpose' || d.sku.startsWith('GP_') || d.sku.startsWith('BC_'));
  const warning = hasHighTier
    ? `> ⚠️  This project uses **${dbs.find(d => d.sku.startsWith('GP_') || d.sku.startsWith('BC_'))?.sku}** (premium tier). Plan migration carefully.\n\n`
    : '';

  return `${warning}### SQL Server Migration: Choose Your Path

Azure SQL Server is **not Postgres**. You have two options:

#### Option A — Move compute to Fly, keep Azure SQL (recommended for complex schemas)

Keep Azure SQL as-is. Move only the App Service to Fly.io. The app connects to Azure SQL over the public internet (with TLS).

**Pros:** Zero schema changes, no data migration, fastest cutover.
**Cons:** Ongoing Azure SQL cost, cross-cloud latency (~5–15ms ord↔eastasia).

\`\`\`bash
# Your existing connection string works as-is from Fly:
# Server=tcp:${dbs[0]?.serverFqdn},1433;Database=${dbs[0]?.name};...
# Just set it as a Fly secret instead of an App Setting.
\`\`\`

#### Option B — Migrate to Fly Postgres (full migration, more work)

Requires schema translation from SQL Server DDL to Postgres DDL. Not automatic.

Tools:
- [pgloader](https://pgloader.io/) — automated SQL Server → Postgres migration
- [SSMA for PostgreSQL](https://docs.microsoft.com/en-us/sql/ssma/postgresql/) — Microsoft's official schema migration tool
- Manual DDL rewrite for complex stored procedures/T-SQL

**Estimated effort:** ${dbs[0]?.edition === 'Basic' ? '1–3 days for Basic/simple schemas' : '1–2 weeks for complex stored procedures and T-SQL'}

\`\`\`bash
# If choosing Option B — pgloader approach:
# 1. Install pgloader
brew install pgloader  # or: apt install pgloader

# 2. Create target Fly Postgres
fly pg create --name ${dbs[0]?.name?.toLowerCase() ?? 'db'}-pg --region ${FLY_REGION}

# 3. Run pgloader
pgloader mssql://<user>:<password>@${dbs[0]?.serverFqdn}/${dbs[0]?.name} \\
         pgsql://postgres:<password>@<fly-pg-host>/${dbs[0]?.name?.toLowerCase()}

# 4. Verify row counts on both sides before cutting over
\`\`\`

**Recommendation:** Start with Option A to get the app running on Fly quickly. Plan Option B as a follow-up project once the app is stable on Fly.`;
}

function appMigrationSection(app: AzureWebApp, appSettingKeys: string[]): string {
  const flyAppName = app.name.toLowerCase().replace(/[^a-z0-9-]/g, '-');
  const secretsBlock = appSettingKeys.length > 0
    ? appSettingKeys.map(k => `  ${k}="FILL_IN" \\`).join('\n')
    : '  KEY="VALUE" \\';

  return `### App: ${app.name}

**State:** ${app.state} | **URL:** ${app.url}
**Fly target:** \`${flyAppName}\`

#### Step 1 — Export app settings from Azure
\`\`\`bash
az webapp config appsettings list \\
  --subscription "${app.subscriptionId}" \\
  --name "${app.name}" \\
  --resource-group "${app.resourceGroup}" \\
  --output json > ${app.name}-appsettings.json

# Review the file — it contains connection strings, secrets, etc.
# Do NOT commit this file.
\`\`\`

#### Step 2 — Create Fly app
\`\`\`bash
fly apps create ${flyAppName} --org personal
\`\`\`

#### Step 3 — Set secrets on Fly
\`\`\`bash
# Replace with actual values from ${app.name}-appsettings.json
fly secrets set \\
${secretsBlock}
  --app ${flyAppName}
\`\`\`

#### Step 4 — Add fly.toml (if not present)
\`\`\`bash
# Run from the repo root — generates a basic fly.toml without deploying
fly launch --no-deploy --name ${flyAppName} --region ${FLY_REGION}

# Then edit fly.toml:
# - Set internal_port to match the app's port (usually 8080 or 80)
# - Set ASPNETCORE_URLS or PORT env var as needed
# - Add [[vm]] block for memory sizing
\`\`\`

#### Step 5 — Deploy
\`\`\`bash
fly deploy --app ${flyAppName} --remote-only
\`\`\`

#### Step 6 — Verify
\`\`\`bash
fly status --app ${flyAppName}
fly logs --app ${flyAppName}
curl -sf ${app.url.replace('azurewebsites.net', 'fly.dev')} || echo "Try /health or /"
\`\`\`

#### Azure-specific dependencies to replace

| Azure Service | Fly / Cloud Replacement |
|---|---|
| App Insights | Fly metrics + Sentry (already configured) |
| Azure Service Bus | Fly.io + Redis (Upstash) or NATS |
| Azure Blob Storage | Cloudflare R2 (already have account) |
| Azure Key Vault | Fly secrets |
| Azure IoT Hub | Evaluate: keep or replace with MQTT broker |
| Azure SignalR | Self-host SignalR or use Ably/Pusher |

- [ ] All app settings exported and mapped to Fly secrets
- [ ] No hardcoded \`azurewebsites.net\` URLs in the codebase
- [ ] Azure Blob Storage connection strings updated to R2
- [ ] Azure Service Bus replaced or still pointing at Azure (document if keeping)`;
}

export function generateAzureRunbook(
  project: AzureProject,
  appSettingsByApp: Map<string, string[]>,
): string {
  const { slug, apps, databases, subscriptionName } = project;
  const activeApps = apps.filter(a => a.state === 'Running');

  return `# Migration Runbook: ${slug} (Azure)

**Provider:** Azure App Service → Fly.io
**Generated:** ${TODAY}
**Subscription:** ${subscriptionName}
**Resource Group:** ${project.resourceGroup}
**Target region:** ${FLY_REGION} (Chicago)
**Status:** ${project.active ? '🟢 Active' : '🔴 Stopped/Unused'}

---

## Inventory

### App Services (${apps.length})
${apps.length > 0 ? apps.map(appBlock).join('\n') : '_None_'}

### Azure SQL Databases (${databases.length})
${databases.length > 0 ? databases.map(dbBlock).join('\n') : '_None — app may use Postgres on Render or an external DB_'}

---

## Pre-Flight Checklist

- [ ] Azure CLI authenticated: \`az account show\`
- [ ] Correct subscription set: \`az account set --subscription "${project.subscriptionId}"\`
- [ ] Fly CLI authenticated: \`fly auth whoami\`
- [ ] App settings exported for each service (Step 1 in each section below)
- [ ] Custom domains documented (Azure Portal → each App Service → Custom Domains)
- [ ] Any Azure-managed certificates noted (need to re-provision on Fly)
- [ ] Continuous deployment (GitHub Actions / Azure DevOps) pipelines updated to target Fly

---

${databases.length > 0 ? `## Database Strategy\n\n${sqlServerMigrationNote(databases)}\n\n---\n\n` : ''}## App Service Migration${activeApps.length > 1 ? 's' : ''}

${apps.length > 0
  ? apps.map(app => appMigrationSection(app, appSettingsByApp.get(app.id) ?? [])).join('\n\n---\n\n')
  : '_No app services in this project._'}

---

## DNS Cutover

\`\`\`bash
# Get Fly app IPs
${apps.map(a => `fly ips list --app ${a.name.toLowerCase().replace(/[^a-z0-9-]/g, '-')}`).join('\n')}

# Update DNS:
# A record → <fly ip>
# Or CNAME → <appname>.fly.dev
# Re-provision SSL on Fly:
${apps.map(a => `# fly certs add yourdomain.com --app ${a.name.toLowerCase().replace(/[^a-z0-9-]/g, '-')}`).join('\n')}
\`\`\`

- [ ] DNS TTL lowered to 60s before cutover
- [ ] DNS updated
- [ ] Fly SSL certs provisioned
- [ ] Old \`azurewebsites.net\` URL still responds (before stopping Azure app)
- [ ] Custom domain resolves to Fly

---

## Post-Migration

- [ ] All services responding on fly.dev and custom domains
- [ ] No Azure-specific errors in Fly logs
- [ ] Azure App Services **Stopped** (not deleted — keep 7 days)
- [ ] Azure SQL databases **not deleted** until migration verified

## Stop Azure services (after verification)

\`\`\`bash
az account set --subscription "${project.subscriptionId}"
${apps.map(a => `az webapp stop --name "${a.name}" --resource-group "${a.resourceGroup}"`).join('\n')}
\`\`\`

---

## Rollback

\`\`\`bash
# Re-start Azure App Services
az account set --subscription "${project.subscriptionId}"
${apps.map(a => `az webapp start --name "${a.name}" --resource-group "${a.resourceGroup}"`).join('\n')}
# Point DNS back to azurewebsites.net CNAME
\`\`\`

---

## Notes

_Add project-specific notes here._
`;
}
