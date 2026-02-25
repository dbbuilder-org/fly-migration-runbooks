import { writeFileSync, mkdirSync } from 'fs';
import { join } from 'path';
import { fetchRenderServices, fetchRenderDatabases, fetchRenderServiceEnvVars } from './render-api.js';
import { groupIntoProjects } from './group.js';
import { generateRenderRunbook } from './render-runbook.js';
import { generateIndexPage } from './index-page.js';

const RENDER_API_KEY = process.env.RENDER_API_KEY ?? 'rnd_LCVBmWMcVfQeWT3gcrdlW7D8AuTN';
const OUT_DIR = process.env.OUT_DIR ?? join(process.cwd(), 'runbooks');

async function main() {
  console.log('Fetching Render services and databases...');

  const [services, databases] = await Promise.all([
    fetchRenderServices(RENDER_API_KEY),
    fetchRenderDatabases(RENDER_API_KEY),
  ]);

  console.log(`  ${services.length} web services, ${databases.length} Postgres databases`);

  // Fetch env var keys for active services (don't fetch values — keep them out of files)
  console.log('Fetching env var keys for active services...');
  const activeServices = services.filter(s => s.status !== 'suspended');
  const envVarsByService = new Map<string, Array<{ key: string }>>();

  // Batch with a small delay to avoid rate limiting
  for (const svc of activeServices) {
    const vars = await fetchRenderServiceEnvVars(svc.id, RENDER_API_KEY);
    envVarsByService.set(svc.id, vars.map(v => ({ key: v.key })));
    process.stdout.write('.');
  }
  console.log(' done');

  const projects = groupIntoProjects(services, databases);
  console.log(`Grouped into ${projects.length} projects`);

  // Create output directories
  const renderDir = join(OUT_DIR, 'render');
  mkdirSync(renderDir, { recursive: true });

  const generatedAt = new Date().toISOString().slice(0, 10);

  // Write per-project runbooks
  let written = 0;
  for (const project of projects) {
    const content = generateRenderRunbook(project, envVarsByService);
    const filePath = join(renderDir, `${project.slug}.md`);
    writeFileSync(filePath, content, 'utf8');
    written++;
  }

  // Write index
  const indexContent = generateIndexPage(projects, generatedAt);
  writeFileSync(join(OUT_DIR, 'index.md'), indexContent, 'utf8');

  console.log(`\n✓ Generated ${written} runbooks → ${renderDir}/`);
  console.log(`✓ Index → ${OUT_DIR}/index.md`);
  console.log('\nProjects:');

  const active = projects.filter(p => p.active);
  const suspended = projects.filter(p => !p.active);

  console.log(`  🟢 Active (${active.length}): ${active.map(p => p.slug).join(', ')}`);
  console.log(`  🔴 Suspended (${suspended.length}): ${suspended.map(p => p.slug).join(', ')}`);
}

main().catch(err => {
  console.error('Error:', err);
  process.exit(1);
});
