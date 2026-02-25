import { execSync } from 'child_process';

// Use the Azure CLI token — no SDK needed
function getToken(subscriptionId: string): string {
  const result = execSync(
    `az account get-access-token --subscription "${subscriptionId}" --query accessToken -o tsv`,
    { encoding: 'utf8' }
  ).trim();
  return result;
}

async function azGet(subscriptionId: string, path: string): Promise<unknown> {
  const token = getToken(subscriptionId);
  const url = `https://management.azure.com${path}?api-version=2022-03-01`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error(`Azure API ${path} → ${res.status} ${res.statusText}`);
  }
  return res.json();
}

async function azGetSql(subscriptionId: string, path: string, apiVersion = '2021-11-01'): Promise<unknown> {
  const token = getToken(subscriptionId);
  const url = `https://management.azure.com${path}?api-version=${apiVersion}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return { value: [] };
  return res.json();
}

export interface AzureWebApp {
  id: string;
  name: string;
  resourceGroup: string;
  subscriptionId: string;
  subscriptionName: string;
  state: string;
  url: string;
  location: string;
  kind: string;
}

export interface AzureSqlDatabase {
  id: string;
  name: string;
  serverName: string;
  resourceGroup: string;
  subscriptionId: string;
  subscriptionName: string;
  edition: string;
  sku: string;
  status: string;
  location: string;
  serverFqdn: string;
}

export interface AzureAppSettings {
  name: string;
  value?: string;
}

export interface Subscription {
  id: string;
  name: string;
}

// Subscriptions to scan — determined from earlier survey
export const SCAN_SUBSCRIPTIONS: Subscription[] = [
  { id: '9c0c83b7-8645-46e0-8a95-ce05ce48adcb', name: 'Azure subscription 1' },
  { id: '38ee0583-7695-4b80-b4dc-ce8e5b5f6fec', name: 'MGC Pay-As-You-Go' },
  { id: '7b2beff3-b38a-4516-a75f-3216725cc4e9', name: 'Test Environment' },
  { id: '1cb8ad1b-de65-4721-b138-95f4479c61e8', name: 'Azure DevTest subscription 1' },
];

export async function fetchAzureWebApps(sub: Subscription): Promise<AzureWebApp[]> {
  try {
    const data = (await azGet(sub.id, `/subscriptions/${sub.id}/providers/Microsoft.Web/sites`)) as {
      value: Array<{
        id: string;
        name: string;
        properties: { resourceGroup?: string; state: string; defaultHostName: string; kind?: string };
        location: string;
      }>;
    };

    return (data.value ?? [])
      .filter(s => !s.properties.kind?.includes('functionapp')) // skip Functions
      .map(s => ({
        id: s.id,
        name: s.name,
        resourceGroup: s.id.split('/')[4] ?? '',
        subscriptionId: sub.id,
        subscriptionName: sub.name,
        state: s.properties.state,
        url: `https://${s.properties.defaultHostName}`,
        location: s.location,
        kind: s.properties.kind ?? 'app',
      }));
  } catch {
    return [];
  }
}

export async function fetchAzureSqlDatabases(sub: Subscription): Promise<AzureSqlDatabase[]> {
  try {
    const serversData = (await azGetSql(
      sub.id,
      `/subscriptions/${sub.id}/providers/Microsoft.Sql/servers`,
    )) as { value: Array<{ id: string; name: string; resourceGroup?: string; location: string; properties: { fullyQualifiedDomainName: string } }> };

    const results: AzureSqlDatabase[] = [];

    for (const server of serversData.value ?? []) {
      const rg = server.id.split('/')[4] ?? '';
      const dbData = (await azGetSql(
        sub.id,
        `/subscriptions/${sub.id}/resourceGroups/${rg}/providers/Microsoft.Sql/servers/${server.name}/databases`,
      )) as { value: Array<{ id: string; name: string; properties: { status: string; edition: string; currentServiceObjectiveName: string } }> };

      for (const db of dbData.value ?? []) {
        if (db.name === 'master') continue;
        results.push({
          id: db.id,
          name: db.name,
          serverName: server.name,
          resourceGroup: rg,
          subscriptionId: sub.id,
          subscriptionName: sub.name,
          edition: db.properties.edition ?? '',
          sku: db.properties.currentServiceObjectiveName ?? '',
          status: db.properties.status ?? '',
          location: server.location,
          serverFqdn: server.properties.fullyQualifiedDomainName,
        });
      }
    }

    return results;
  } catch {
    return [];
  }
}

export async function fetchAzureAppSettingKeys(app: AzureWebApp): Promise<string[]> {
  try {
    const token = getToken(app.subscriptionId);
    const url = `https://management.azure.com${app.id}/config/appsettings/list?api-version=2022-03-01`;
    const res = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) return [];
    const data = (await res.json()) as { properties?: Record<string, string> };
    return Object.keys(data.properties ?? {});
  } catch {
    return [];
  }
}
