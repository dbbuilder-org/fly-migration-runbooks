import type { RenderService, RenderDatabase } from './render-api.js';

export interface Project {
  slug: string;           // e.g. "u-rent"
  services: RenderService[];
  databases: RenderDatabase[];
  active: boolean;        // false if all suspended
}

// Normalize a service/db name to a project slug:
// "u-rent-api" → "u-rent"
// "247-consultant-ai" → "247-consultant"
// "warranty-genius-api-na9a" → "warranty-genius"
// "aestheticiq-scraper-py" → "aestheticiq"
const SUFFIX_RE = /-(api|web|ui|app|frontend|backend|dashboard|admin|worker|scraper|orchestrator|site)(-[a-z0-9]{4})?$/;
const DB_RE = /-(db|database|postgres)(-[a-z0-9]{4})?$/;
const PLATFORM_RE = /-(py|dotnet10|dotnet|node|go|ai)$/;
// Render 4-char random hash: must contain a digit (e.g. "na9a", "u982") — avoids stripping real words like "rent"
const HASH_RE = /-[a-z]*\d[a-z0-9]{0,3}$/;

function nameToSlug(name: string): string {
  let s = name;
  // Multi-pass to handle compound suffixes like "-scraper-py"
  for (let i = 0; i < 3; i++) {
    const prev = s;
    s = s.replace(SUFFIX_RE, '').replace(DB_RE, '').replace(PLATFORM_RE, '');
    if (s === prev) break;
  }
  // Strip Render hash suffixes (exactly 4 chars after hyphen, contains digit)
  s = s.replace(HASH_RE, (m) => m.length === 5 ? '' : m);
  return s;
}

export function groupIntoProjects(
  services: RenderService[],
  databases: RenderDatabase[],
): Project[] {
  const map = new Map<string, Project>();

  function getOrCreate(slug: string): Project {
    if (!map.has(slug)) {
      map.set(slug, { slug, services: [], databases: [], active: false });
    }
    return map.get(slug)!;
  }

  for (const svc of services) {
    const slug = nameToSlug(svc.name);
    getOrCreate(slug).services.push(svc);
  }

  for (const db of databases) {
    const slug = nameToSlug(db.name);
    // Try to match to an existing project by prefix if no exact match
    // e.g. "consultant-db" → "consultant", but service is "247-consultant-ai" → "247-consultant"
    if (!map.has(slug)) {
      const fuzzy = [...map.keys()].find(k => k.includes(slug) || slug.includes(k));
      if (fuzzy) {
        map.get(fuzzy)!.databases.push(db);
        continue;
      }
    }
    getOrCreate(slug).databases.push(db);
  }

  // Mark active if any service/db is not suspended
  for (const project of map.values()) {
    const anyServiceActive = project.services.some(s => s.status !== 'suspended');
    const anyDbActive = project.databases.some(d => d.status === 'available');
    project.active = anyServiceActive || anyDbActive;
  }

  // Sort: active projects first, then alphabetical
  return [...map.values()].sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    return a.slug.localeCompare(b.slug);
  });
}
