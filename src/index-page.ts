import type { Project } from './group.js';

export function generateIndexPage(projects: Project[], generatedAt: string): string {
  const active = projects.filter(p => p.active);
  const suspended = projects.filter(p => !p.active);

  function row(p: Project): string {
    const dbCount = p.databases.length;
    const svcCount = p.services.length;
    const pgVersions = [...new Set(p.databases.map(d => `PG${d.version}`))].join(', ') || '—';
    const status = p.active ? '🟢' : '🔴';
    return `| ${status} | [${p.slug}](render/${p.slug}.md) | ${svcCount} | ${dbCount} | ${pgVersions} |`;
  }

  return `# Fly.io Migration Index

**Generated:** ${generatedAt}
**Source:** Render → Fly.io

## Summary

| | Total |
|---|---|
| Projects | ${projects.length} |
| Active | ${active.length} |
| Suspended | ${suspended.length} |
| Databases | ${projects.reduce((n, p) => n + p.databases.length, 0)} |
| Services | ${projects.reduce((n, p) => n + p.services.length, 0)} |

---

## Active Projects (${active.length})

| | Project | Services | Databases | PG Version |
|---|---|---|---|---|
${active.map(row).join('\n')}

## Suspended Projects (${suspended.length})

| | Project | Services | Databases | PG Version |
|---|---|---|---|---|
${suspended.map(row).join('\n')}

---

## Migration Order (Recommended)

Migrate in this order to minimize risk:
1. Suspended projects first — no live traffic, safe to practice on
2. Low-traffic active projects (solo apps, internal tools)
3. High-traffic / revenue-critical projects last

For each project:
1. Open its runbook from the table above
2. Work through the Pre-Flight checklist
3. Migrate databases first, verify row counts
4. Deploy services, smoke test on fly.dev URL
5. Cut DNS over during low-traffic window
6. Keep Render services suspended (not deleted) for 7 days

---

## Common Commands

\`\`\`bash
# List all your Fly apps
fly apps list

# Check a specific app
fly status --app APP_NAME
fly logs --app APP_NAME

# Connect to Fly Postgres
fly pg connect --app APP_NAME-db

# Set secrets
fly secrets set KEY=VALUE --app APP_NAME

# Scale down to free tier
fly scale vm shared-cpu-1x --vm-memory 256 --app APP_NAME
\`\`\`
`;
}
