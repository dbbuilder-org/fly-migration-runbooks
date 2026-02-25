import type { Project } from './group.js';
import type { RenderService, RenderDatabase } from './render-api.js';

const FLY_REGION = 'ord'; // Chicago — close to Render's oregon latency-wise; change as needed

function planToFlyVmSize(plan: string): string {
  if (plan.includes('1gb') || plan.includes('2gb')) return '1gb';
  return '512mb'; // basic_256mb → shared-cpu-1x with 512mb is fine for most apps
}

function pgVersionToFlyImage(version: string): string {
  const v = parseInt(version, 10);
  if (v >= 17) return 'flyio/postgres-flex:17';
  if (v >= 16) return 'flyio/postgres-flex:16';
  if (v >= 15) return 'flyio/postgres-flex:15';
  return 'flyio/postgres-flex:16';
}

function serviceBlock(svc: RenderService): string {
  const suspended = svc.status === 'suspended' ? ' _(suspended — verify before migrating)_' : '';
  return `- **${svc.name}**${suspended}
  - Render ID: \`${svc.id}\`
  - URL: ${svc.url}
  - Repo: ${svc.repo}`;
}

function dbBlock(db: RenderDatabase): string {
  const suspended = db.status !== 'available' ? ` _(${db.status})_` : '';
  return `- **${db.name}**${suspended}
  - Render ID: \`${db.id}\`
  - PG version: ${db.version} · Plan: ${db.plan} · Region: ${db.region}
  - Database: \`${db.databaseName}\` · User: \`${db.databaseUser}\``;
}

export function generateRenderRunbook(project: Project, envVarsByService: Map<string, Array<{ key: string }>>): string {
  const { slug, services, databases } = project;
  const flyAppBase = slug;
  const today = new Date().toISOString().slice(0, 10);

  const activeServices = services.filter(s => s.status !== 'suspended');
  const activeDbs = databases.filter(d => d.status === 'available');

  const multiDb = activeDbs.length > 1;

  // ── Per-database migration sections ─────────────────────────────────────────
  const dbSections = activeDbs.map(db => {
    const flyDbName = `${flyAppBase}-db${multiDb ? `-${db.name.replace(`${slug}-`, '').replace('-db', '').replace('db', '') || '0'}` : ''}`;
    const vmSize = planToFlyVmSize(db.plan);
    const pgImage = pgVersionToFlyImage(db.version);

    return `### Database: ${db.name}

**Fly target app:** \`${flyDbName}\`

#### Step 1 — Get Render connection string
\`\`\`bash
# From Render dashboard → ${db.name} → Connect → External Database URL
# Looks like: postgres://${db.databaseUser}:PASSWORD@dpg-xxx.oregon-postgres.render.com/${db.databaseName}
RENDER_DB_URL="postgres://${db.databaseUser}:PASTE_PASSWORD_HERE@${db.id.replace('-a', '')}.oregon-postgres.render.com/${db.databaseName}"
\`\`\`

#### Step 2 — Dump from Render
\`\`\`bash
DUMP_FILE="${slug}-${db.databaseName}-${today}.dump"
pg_dump --format=custom --compress=0 --no-owner --no-acl \\
  "$RENDER_DB_URL" -f "$DUMP_FILE"

# Verify dump size (should be > 0)
ls -lh "$DUMP_FILE"
\`\`\`

#### Step 3 — Provision Fly Postgres
\`\`\`bash
fly pg create \\
  --name ${flyDbName} \\
  --region ${FLY_REGION} \\
  --vm-size ${vmSize} \\
  --image ${pgImage} \\
  --volume-size 1

# Save the connection string printed by fly pg create:
FLY_DB_URL="postgres://postgres:PASSWORD@${flyDbName}.flycast:5432/postgres"
\`\`\`

#### Step 4 — Restore to Fly
\`\`\`bash
# Connect a WireGuard tunnel first if not using flycast from a Machine:
fly pg connect --app ${flyDbName}

# In a separate terminal — restore via proxy
pg_restore --format=custom --no-owner --no-acl \\
  --dbname "$FLY_DB_URL" \\
  "$DUMP_FILE"
\`\`\`

#### Step 5 — Verify row counts
\`\`\`sql
-- Run on BOTH Render and Fly, compare output
SELECT schemaname, tablename, n_live_tup
FROM pg_stat_user_tables
ORDER BY n_live_tup DESC;
\`\`\`

- [ ] Row counts match between Render and Fly
- [ ] No errors in pg_restore output`;
  }).join('\n\n---\n\n');

  // ── Per-service migration sections ───────────────────────────────────────────
  const serviceSections = activeServices.map(svc => {
    const flyAppName = svc.name;
    const envKeys = envVarsByService.get(svc.id) ?? [];
    const secretsBlock = envKeys.length > 0
      ? `\`\`\`bash\nfly secrets set \\\\\n${envKeys.map(e => `  ${e.key}="FILL_IN" \\\\`).join('\n')}\n  --app ${flyAppName}\n\`\`\``
      : `\`\`\`bash\n# Retrieve env vars from Render dashboard → ${svc.name} → Environment\nfly secrets set KEY=VALUE --app ${flyAppName}\n\`\`\``;

    return `### Service: ${svc.name}

**Fly target app:** \`${flyAppName}\`
**Repo:** ${svc.repo}

#### Step 1 — Create Fly app
\`\`\`bash
fly apps create ${flyAppName} --org personal
\`\`\`

#### Step 2 — Set secrets
${secretsBlock}

#### Step 3 — Update DATABASE_URL to point to Fly Postgres
\`\`\`bash
# Replace the DATABASE_URL secret with your Fly Postgres connection string
fly secrets set DATABASE_URL="postgres://postgres:PASSWORD@${flyAppBase}-db.flycast:5432/postgres" \\
  --app ${flyAppName}
\`\`\`

#### Step 4 — Deploy
\`\`\`bash
# Ensure fly.toml exists at repo root (run fly launch --no-deploy first if not)
fly deploy --app ${flyAppName} --remote-only
\`\`\`

#### Step 5 — Smoke test
\`\`\`bash
fly status --app ${flyAppName}
fly logs --app ${flyAppName}
curl -sf https://${flyAppName}.fly.dev/health || echo "CHECK HEALTH ENDPOINT"
\`\`\`

- [ ] \`fly status\` shows 1+ machines running
- [ ] No crash loops in \`fly logs\`
- [ ] Health check returns 200`;
  }).join('\n\n---\n\n');

  // ── Suspended-only note ───────────────────────────────────────────────────────
  const suspendedNote = !project.active
    ? `> ⚠️  All services and databases for this project are **suspended** on Render. Verify these are still needed before migrating.\n\n`
    : '';

  // ── Full runbook ─────────────────────────────────────────────────────────────
  return `# Migration Runbook: ${slug}

**Provider:** Render → Fly.io
**Generated:** ${today}
**Target region:** ${FLY_REGION} (Chicago)
**Status:** ${project.active ? '🟢 Active' : '🔴 Suspended'}

${suspendedNote}## Inventory

### Services (${services.length})
${services.map(serviceBlock).join('\n')}

### Databases (${databases.length})
${databases.length > 0 ? databases.map(dbBlock).join('\n') : '_No Render Postgres databases — may use external DB or none_'}

---

## Pre-Flight Checklist

- [ ] All env vars documented (Render Dashboard → each service → Environment)
- [ ] Custom domains noted (Render Dashboard → each service → Custom Domains)
- [ ] Cron jobs / workers noted (if any background workers exist)
- [ ] Fly CLI installed and authenticated: \`fly auth whoami\`
- [ ] WireGuard configured if accessing Fly Postgres internally: \`fly wireguard create\`
- [ ] Maintenance window agreed (aim for < 15 min downtime)

---

## Database Migration${activeDbs.length > 1 ? 's' : ''}

${activeDbs.length > 0 ? dbSections : '_No active databases to migrate._'}

---

## Service Migration${activeServices.length > 1 ? 's' : ''}

${activeServices.length > 0 ? serviceSections : '_No active services to migrate._'}

---

## DNS Cutover

For each custom domain pointing at Render:

\`\`\`bash
# Get Fly app IP
fly ips list --app ${flyAppBase}-api   # or whichever service

# Update DNS at name.com (or wherever the domain is registered):
# A record  →  <fly ip>
# CNAME     →  ${flyAppBase}-api.fly.dev  (if using CNAME flattening)
\`\`\`

- [ ] DNS TTL lowered to 60s at least 1 hour before cutover
- [ ] DNS updated to Fly IPs
- [ ] SSL certificate provisioned: \`fly certs add yourdomain.com --app ${flyAppBase}-api\`
- [ ] Old Render URL returns correct response (before suspending)
- [ ] DNS propagated — verify with: \`dig yourdomain.com +short\`
- [ ] TTL restored to normal (3600s)

---

## Post-Migration Verification

- [ ] All services responding on fly.dev URLs
- [ ] All services responding on custom domains
- [ ] Database writes working (create a test record, verify it persists)
- [ ] Logs clean — no DB connection errors
- [ ] Render services suspended (not deleted — keep 7 days as fallback)

---

## Rollback

If anything fails after DNS cutover:

\`\`\`bash
# 1. Point DNS back to Render
# 2. Re-enable Render service (Render Dashboard → Resume)
# 3. Verify Render DB is still intact (it should be — we didn't drop it)
\`\`\`

- [ ] Render services NOT deleted until 7 days post-migration
- [ ] Render databases NOT deleted until data verified on Fly

---

## Notes

_Add any project-specific notes here during migration._
`;
}
