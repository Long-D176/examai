import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

export type Role = 'TECHNICIAN' | 'LECTURER' | 'STUDENT';
export type Route = { method: string; path: string; roles: Role[] | 'AUTH' | 'PUBLIC' | 'OWNER_SITE'; file: string };
export const API = 'http://127.0.0.1:3007';
export const PUBLIC = new Set(['POST /auth/login', 'GET /health/live', 'GET /health/ready']);
export const ID = '00000000-0000-4000-8000-00000000abcd';

/** The specification is the code's own @Controller/@Roles declarations; every declared route is exercised. */
export function declaredRoutes(): Route[] {
  const dir = path.join(process.cwd(), 'apps/api/src/modules');
  const routes: Route[] = [];
  for (const mod of readdirSync(dir)) for (const file of readdirSync(path.join(dir, mod)).filter(f => f.endsWith('.controller.ts'))) {
    const lines = readFileSync(path.join(dir, mod, file), 'utf8').split(/\r?\n/);
    let prefixes: string[] = [''];
    let classRoles: Role[] | null = null;
    let inClassHeader = false;
    const roles = (text: string) => [...text.matchAll(/@Roles\(([^)]*)\)/g)].flatMap(m => m[1].match(/'(\w+)'/g)!.map(x => x.slice(1, -1) as Role));
    const paths = (arg: string) => { const list = arg.match(/'([^']*)'/g)?.map(x => x.slice(1, -1)) ?? []; return list.length ? list : ['']; };
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const ctrl = /@Controller\(([^)]*)\)/.exec(line);
      if (ctrl) { prefixes = paths(ctrl[1]); classRoles = null; inClassHeader = true; continue; }
      if (inClassHeader) { if (/export class/.test(line)) { inClassHeader = false; continue; } const r = roles(line); if (r.length) classRoles = r; continue; }
      const route = /@(Get|Post|Put|Patch|Delete)\(([^)]*)\)/.exec(line);
      if (!route) continue;
      let methodRoles = roles(line);
      let guarded = /AuthGuard/.test(line);
      for (let j = i + 1; j < lines.length && /^\s*@/.test(lines[j]); j++) { methodRoles = methodRoles.concat(roles(lines[j])); guarded ||= /AuthGuard/.test(lines[j]); }
      for (const base of prefixes) for (const sub of paths(route[2])) {
        const full = '/' + [base, sub].filter(Boolean).join('/');
        const method = route[1].toUpperCase();
        const key = `${method} ${full}`;
        // Module owner dùng OwnerGuard + phiên audience OWNER riêng: không tác nhân nào của app chính được 2xx.
        if (mod === 'owner') { routes.push({ method, path: full, file, roles: 'OWNER_SITE' }); continue; }
        routes.push({ method, path: full, file, roles: PUBLIC.has(key) ? 'PUBLIC' : methodRoles.length ? methodRoles : classRoles ?? (guarded || file === 'auth.controller.ts' ? 'AUTH' : 'PUBLIC') });
      }
    }
  }
  return routes;
}

