import type { AzureWebApp, AzureSqlDatabase } from './azure-api.js';

export interface AzureProject {
  slug: string;
  subscriptionName: string;
  subscriptionId: string;
  resourceGroup: string;
  apps: AzureWebApp[];
  databases: AzureSqlDatabase[];
  active: boolean;
}

// Normalize Azure service names to project slugs
// "mbox-prod-api" → "mbox-prod"
// "mbox-legacy-identity" → "mbox-legacy"
// "PaymentAPI-Ecommerce-Windermere-Sandbox" → "paymentapi-ecommerce-windermere" (too specific — use RG)
function nameToSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/-(api|web|ui|app|frontend|backend|dashboard|identity|emails|assets|email|factory-map|tracker)(-[a-z0-9]+)?$/, '')
    .replace(/-(prod|dev|staging|test|sandbox|legacy)$/, (m, _, offset, str) => {
      // Keep -prod/-dev suffix for mbox since mbox-prod and mbox-dev are separate environments
      const prefix = str.slice(0, offset);
      if (prefix === 'mbox' || prefix === 'foproco') return m;
      return '';
    });
}

// Group by resource group — more reliable than name parsing for Azure
function rgToSlug(rg: string): string {
  return rg
    .toLowerCase()
    .replace(/^rg-/, '')
    .replace(/-prod$/, '')  // rg-fv-test stays as-is (it IS a test env)
    .replace(/-production$/, '');
}

export function groupAzureProjects(
  apps: AzureWebApp[],
  databases: AzureSqlDatabase[],
): AzureProject[] {
  const map = new Map<string, AzureProject>();

  function getOrCreate(slug: string, app: AzureWebApp): AzureProject {
    if (!map.has(slug)) {
      map.set(slug, {
        slug,
        subscriptionName: app.subscriptionName,
        subscriptionId: app.subscriptionId,
        resourceGroup: app.resourceGroup,
        apps: [],
        databases: [],
        active: false,
      });
    }
    return map.get(slug)!;
  }

  // Group apps by resource group (most reliable grouping for Azure)
  for (const app of apps) {
    const slug = rgToSlug(app.resourceGroup);
    getOrCreate(slug, app).apps.push(app);
  }

  // Group databases — match by server name prefix or resource group
  for (const db of databases) {
    const byRg = rgToSlug(db.resourceGroup);
    // Try exact RG match first
    if (map.has(byRg)) {
      map.get(byRg)!.databases.push(db);
      continue;
    }
    // Fuzzy: find project whose slug is contained in the server name or DB name
    const fuzzy = [...map.keys()].find(k => db.serverName.includes(k) || db.name.toLowerCase().includes(k));
    if (fuzzy) {
      map.get(fuzzy)!.databases.push(db);
      continue;
    }
    // Create a new project for orphan databases
    const slug = rgToSlug(db.resourceGroup);
    if (!map.has(slug)) {
      map.set(slug, {
        slug,
        subscriptionName: db.subscriptionName,
        subscriptionId: db.subscriptionId,
        resourceGroup: db.resourceGroup,
        apps: [],
        databases: [],
        active: false,
      });
    }
    map.get(slug)!.databases.push(db);
  }

  // Mark active
  for (const project of map.values()) {
    project.active = project.apps.some(a => a.state === 'Running') ||
                     project.databases.some(d => d.status === 'Online');
  }

  return [...map.values()].sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    return a.slug.localeCompare(b.slug);
  });
}
