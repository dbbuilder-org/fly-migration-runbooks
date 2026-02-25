import { writeFileSync, mkdirSync } from 'fs';
import { join } from 'path';

// Render
import { fetchRenderServices, fetchRenderDatabases, fetchRenderServiceEnvVars } from './render-api.js';
import { groupIntoProjects } from './group.js';
import { generateRenderRunbook } from './render-runbook.js';
import { generateIndexPage } from './index-page.js';

// Azure
import { SCAN_SUBSCRIPTIONS, fetchAzureWebApps, fetchAzureSqlDatabases, fetchAzureAppSettingKeys } from './azure-api.js';
import { groupAzureProjects } from './azure-group.js';
import { generateAzureRunbook } from './azure-runbook.js';
import { generateAzureIndexPage } from './azure-index.js';

const RENDER_API_KEY = process.env.RENDER_API_KEY ?? 'rnd_LCVBmWMcVfQeWT3gcrdlW7D8AuTN';
const OUT_DIR = process.env.OUT_DIR ?? join(process.cwd(), 'runbooks');

const args = process.argv.slice(2);
const provider = args.find(a => a.startsWith('--provider='))?.split('=')[1]
  ?? args[args.indexOf('--provider') + 1]
  ?? 'all';

async function generateRender() {
  console.log('\n── Render → Fly ────────────────────────────────────');
  console.log('Fetching Render services and databases...');

  const [services, databases] = await Promise.all([
    fetchRenderServices(RENDER_API_KEY),
    fetchRenderDatabases(RENDER_API_KEY),
  ]);
  console.log(`  ${services.length} web services, ${databases.length} Postgres databases`);

  console.log('Fetching env var keys for active services...');
  const activeServices = services.filter(s => s.status !== 'suspended');
  const envVarsByService = new Map<string, Array<{ key: string }>>();
  for (const svc of activeServices) {
    const vars = await fetchRenderServiceEnvVars(svc.id, RENDER_API_KEY);
    envVarsByService.set(svc.id, vars.map(v => ({ key: v.key })));
    process.stdout.write('.');
  }
  console.log(' done');

  const projects = groupIntoProjects(services, databases);
  console.log(`Grouped into ${projects.length} projects`);

  const renderDir = join(OUT_DIR, 'render');
  mkdirSync(renderDir, { recursive: true });

  const generatedAt = new Date().toISOString().slice(0, 10);
  for (const project of projects) {
    const content = generateRenderRunbook(project, envVarsByService);
    writeFileSync(join(renderDir, `${project.slug}.md`), content, 'utf8');
  }

  const indexContent = generateIndexPage(projects, generatedAt);
  writeFileSync(join(OUT_DIR, 'render-index.md'), indexContent, 'utf8');

  console.log(`✓ ${projects.length} runbooks → ${renderDir}/`);
  console.log(`✓ Index → ${OUT_DIR}/render-index.md`);

  const active = projects.filter(p => p.active);
  const suspended = projects.filter(p => !p.active);
  console.log(`  🟢 Active (${active.length}): ${active.map(p => p.slug).join(', ')}`);
  console.log(`  🔴 Suspended (${suspended.length}): ${suspended.map(p => p.slug).join(', ')}`);
}

async function generateAzure() {
  console.log('\n── Azure → Fly ─────────────────────────────────────');
  console.log(`Scanning ${SCAN_SUBSCRIPTIONS.length} subscriptions...`);

  const allApps: Awaited<ReturnType<typeof fetchAzureWebApps>> = [];
  const allDbs: Awaited<ReturnType<typeof fetchAzureSqlDatabases>> = [];

  for (const sub of SCAN_SUBSCRIPTIONS) {
    process.stdout.write(`  ${sub.name}...`);
    const [apps, dbs] = await Promise.all([
      fetchAzureWebApps(sub),
      fetchAzureSqlDatabases(sub),
    ]);
    allApps.push(...apps);
    allDbs.push(...dbs);
    console.log(` ${apps.length} apps, ${dbs.length} databases`);
  }

  console.log(`Total: ${allApps.length} apps, ${allDbs.length} SQL databases`);

  // Fetch app setting keys for running apps
  console.log('Fetching app setting keys...');
  const appSettingsByApp = new Map<string, string[]>();
  const runningApps = allApps.filter(a => a.state === 'Running');
  for (const app of runningApps) {
    const keys = await fetchAzureAppSettingKeys(app);
    appSettingsByApp.set(app.id, keys);
    process.stdout.write('.');
  }
  console.log(' done');

  const projects = groupAzureProjects(allApps, allDbs);
  console.log(`Grouped into ${projects.length} projects`);

  const azureDir = join(OUT_DIR, 'azure');
  mkdirSync(azureDir, { recursive: true });

  for (const project of projects) {
    const content = generateAzureRunbook(project, appSettingsByApp);
    writeFileSync(join(azureDir, `${project.slug}.md`), content, 'utf8');
  }

  const indexContent = generateAzureIndexPage(projects);
  writeFileSync(join(OUT_DIR, 'azure-index.md'), indexContent, 'utf8');

  console.log(`✓ ${projects.length} runbooks → ${azureDir}/`);
  console.log(`✓ Index → ${OUT_DIR}/azure-index.md`);

  const active = projects.filter(p => p.active);
  const stopped = projects.filter(p => !p.active);
  console.log(`  🟢 Active (${active.length}): ${active.map(p => p.slug).join(', ')}`);
  console.log(`  🔴 Stopped (${stopped.length}): ${stopped.map(p => p.slug).join(', ')}`);
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });

  if (provider === 'render' || provider === 'all') await generateRender();
  if (provider === 'azure' || provider === 'all') await generateAzure();

  console.log('\n✓ All runbooks generated.');
}

main().catch(err => {
  console.error('Error:', err);
  process.exit(1);
});
