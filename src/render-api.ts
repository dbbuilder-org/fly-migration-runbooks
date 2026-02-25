const BASE = 'https://api.render.com/v1';

async function get(path: string, apiKey: string): Promise<unknown> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!res.ok) throw new Error(`Render API ${path} → ${res.status} ${res.statusText}`);
  return res.json();
}

export interface RenderService {
  id: string;
  name: string;
  type: string;
  status: string;
  url: string;
  repo: string;
  env: string | null;
}

export interface RenderDatabase {
  id: string;
  name: string;
  status: string;
  plan: string;
  region: string;
  version: string;
  databaseName: string;
  databaseUser: string;
}

export async function fetchRenderServices(apiKey: string): Promise<RenderService[]> {
  const data = (await get('/services?limit=100&type=web_service', apiKey)) as Array<{ service: RenderService }>;
  return data.map(d => ({
    id: d.service.id,
    name: d.service.name,
    type: d.service.type,
    status: d.service.suspended ?? d.service.status ?? 'unknown',
    url: (d.service as unknown as Record<string, unknown>).serviceDetails?.url as string ?? '',
    repo: d.service.repo ?? '',
    env: d.service.env,
  }));
}

export async function fetchRenderDatabases(apiKey: string): Promise<RenderDatabase[]> {
  const data = (await get('/postgres?limit=100', apiKey)) as Array<{ postgres: RenderDatabase }>;
  return data.map(d => ({
    id: d.postgres.id,
    name: d.postgres.name,
    status: d.postgres.status,
    plan: d.postgres.plan,
    region: d.postgres.region,
    version: d.postgres.version,
    databaseName: d.postgres.databaseName,
    databaseUser: d.postgres.databaseUser,
  }));
}

export async function fetchRenderServiceEnvVars(serviceId: string, apiKey: string): Promise<Array<{ key: string; value?: string }>> {
  try {
    const data = (await get(`/services/${serviceId}/env-vars`, apiKey)) as Array<{ envVar: { key: string; value?: string } }>;
    return data.map(d => ({ key: d.envVar.key, value: d.envVar.value }));
  } catch {
    return [];
  }
}
