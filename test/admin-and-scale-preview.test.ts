import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  SUPER_ADMIN_EMAILS,
  isSuperAdminEmail,
  isSuperAdminUser,
  isAdminUser
} from '../src/lib/patientAccess.js';

const ROOT_DIR = path.resolve(process.cwd());
const readSource = (relativePath: string) =>
  fs.readFileSync(path.join(ROOT_DIR, relativePath), 'utf8');

describe('Super Admin helpers em src/lib/patientAccess.ts', () => {
  it('define SUPER_ADMIN_EMAILS contendo sergio.hermesmeyer@yahoo.com', () => {
    expect(SUPER_ADMIN_EMAILS).toContain('sergio.hermesmeyer@yahoo.com');
  });

  it('valida isSuperAdminEmail de forma case-insensitive e rejeita outros e-mails', () => {
    expect(isSuperAdminEmail('sergio.hermesmeyer@yahoo.com')).toBe(true);
    expect(isSuperAdminEmail('SERGIO.HERMESMEYER@YAHOO.COM')).toBe(true);
    expect(isSuperAdminEmail('  Sergio.Hermesmeyer@Yahoo.Com  ')).toBe(true);

    expect(isSuperAdminEmail('admin.outro@omnihome.med.br')).toBe(false);
    expect(isSuperAdminEmail('gabriel.vasconcellos@omnihome.med.br')).toBe(false);
    expect(isSuperAdminEmail('davilorihermes@gmail.com')).toBe(false);
    expect(isSuperAdminEmail('')).toBe(false);
    expect(isSuperAdminEmail(null)).toBe(false);
    expect(isSuperAdminEmail(undefined)).toBe(false);
  });

  it('valida isSuperAdminUser apenas para Sergio ou flag isSuperAdmin: true', () => {
    expect(
      isSuperAdminUser({ id: 'u-1', email: 'sergio.hermesmeyer@yahoo.com', role: 'PROFESSIONAL' })
    ).toBe(true);
    expect(
      isSuperAdminUser({ id: 'u-2', email: 'SERGIO.HERMESMEYER@YAHOO.COM', role: 'ADMIN' })
    ).toBe(true);
    expect(
      isSuperAdminUser({ id: 'u-3', email: 'qualquer@omnihome.med.br', role: 'ADMIN', isSuperAdmin: true })
    ).toBe(true);

    expect(
      isSuperAdminUser({ id: 'u-4', email: 'admin.outro@omnihome.med.br', role: 'ADMIN' })
    ).toBe(false);
    expect(
      isSuperAdminUser({ id: 'u-5', email: 'gabriel.vasconcellos@omnihome.med.br', role: 'PROFESSIONAL' })
    ).toBe(false);
    expect(
      isSuperAdminUser({ id: 'u-6', email: 'secretaria@omnihome.med.br', role: 'SECRETARY' })
    ).toBe(false);
    expect(isSuperAdminUser(null)).toBe(false);
    expect(isSuperAdminUser(undefined)).toBe(false);
  });

  it('valida isAdminUser para role ADMIN e para Sergio mesmo com role PROFESSIONAL', () => {
    expect(isAdminUser({ id: 'a-1', role: 'ADMIN', email: 'outro@omnihome.med.br' })).toBe(true);
    expect(isAdminUser({ id: 'a-2', role: 'admin', email: 'outro@omnihome.med.br' })).toBe(true);
    expect(isAdminUser({ id: 's-1', role: 'PROFESSIONAL', email: 'sergio.hermesmeyer@yahoo.com' })).toBe(true);
    expect(isAdminUser({ id: 's-2', role: 'SECRETARY', email: 'SERGIO.HERMESMEYER@YAHOO.COM' })).toBe(true);

    expect(isAdminUser({ id: 'p-1', role: 'PROFESSIONAL', email: 'gabriel.vasconcellos@omnihome.med.br' })).toBe(false);
    expect(isAdminUser({ id: 'sec-1', role: 'SECRETARY', email: 'sec@omnihome.med.br' })).toBe(false);
    expect(isAdminUser(null)).toBe(false);
  });
});

describe('Contratos de segurança do Módulo Administrador no backend', () => {
  it('requireSuperAdmin consulta o e-mail real no banco com isSuperAdminEmail e retorna 403', () => {
    const authMw = readSource('src/middlewares/auth.ts');

    expect(authMw).toMatch(/export\s+async\s+function\s+requireSuperAdmin\b/);
    expect(authMw).toContain('prisma.user.findUnique');
    expect(authMw).toContain('isSuperAdminEmail(dbUser.email)');
    expect(authMw).toContain('status(403)');
  });

  it('todas as rotas em src/routes/admin.routes.ts usam [authenticate, requireSuperAdmin]', () => {
    const adminRoutesSrc = readSource('src/routes/admin.routes.ts');

    expect(adminRoutesSrc).toMatch(
      /const\s+adminGuard\s*=\s*\{\s*preHandler:\s*\[\s*authenticate\s*,\s*requireSuperAdmin\s*\]\s*\}/
    );

    const routeMatches = Array.from(
      adminRoutesSrc.matchAll(/app\.(?:get|post|patch|put|delete)\s*(?:<[\s\S]*?>)?\s*\(([^,]+),\s*([^,]+),/g)
    );
    expect(routeMatches.length).toBeGreaterThanOrEqual(14);
    for (const match of routeMatches) {
      const routePath = match[1].trim();
      const guardRef = match[2].trim();
      expect(guardRef, `Rota ${routePath} deve usar adminGuard`).toBe('adminGuard');
    }
  });

  it('bloqueia auto-exclusão, exclusão e rebaixamento do Super Admin em admin.routes.ts', () => {
    const adminRoutesSrc = readSource('src/routes/admin.routes.ts');

    expect(adminRoutesSrc).toMatch(
      /if\s*\(\s*\(isTargetSuperAdmin\s*\|\|\s*existing\.id\s*===\s*request\.user\.userId\)\s*&&\s*nextRole\s*!==\s*'ADMIN'\s*\)/
    );
    expect(adminRoutesSrc).toMatch(
      /if\s*\(\s*existing\.id\s*===\s*request\.user\.userId\s*\|\|\s*isSuperAdminEmail\(existing\.email\)\s*\)/
    );
    expect(adminRoutesSrc).toContain('Não é permitido rebaixar o perfil do próprio Administrador Master.');
    expect(adminRoutesSrc).toContain('Não é permitido excluir a conta do Administrador Master.');
  });

  it('registra adminRoutes com prefixo /api/admin em src/main.ts', () => {
    const mainSrc = readSource('src/main.ts');

    expect(mainSrc).toMatch(/import\s*\{\s*adminRoutes\s*\}\s*from\s*['"]\.\/routes\/admin\.routes\.js['"]/);
    expect(mainSrc).toMatch(/server\.register\(\s*adminRoutes\s*,\s*\{\s*prefix:\s*['"]\/api\/admin['"]\s*\}\s*\)/);
  });

  it('prisma/seed.ts promove sergio.hermesmeyer@yahoo.com para role ADMIN no upsert', () => {
    const seedSrc = readSource('prisma/seed.ts');

    expect(seedSrc).toMatch(
      /email:\s*'sergio\.hermesmeyer@yahoo\.com'[\s\S]{0,120}update:\s*\{\s*role:\s*'ADMIN'\s*\}[\s\S]{0,200}role:\s*'ADMIN'/
    );
  });

  it('auth.routes.ts promove Super Admin no login e /me e retorna isSuperAdmin', () => {
    const authRoutesSrc = readSource('src/routes/auth.routes.ts');

    const autoPromoteOccurrences = authRoutesSrc.match(
      /if\s*\(\s*isSuperAdmin\s*&&\s*user\.role\s*!==\s*'ADMIN'\s*\)[\s\S]{0,180}data:\s*\{\s*role:\s*'ADMIN'\s*\}/g
    );
    expect(autoPromoteOccurrences?.length).toBeGreaterThanOrEqual(2);

    const loginBlock = authRoutesSrc.slice(
      authRoutesSrc.indexOf("'/login'"),
      authRoutesSrc.indexOf("'/register'")
    );
    const meBlock = authRoutesSrc.slice(
      authRoutesSrc.indexOf("'/me'"),
      authRoutesSrc.indexOf("'/profile'")
    );

    expect(loginBlock).toContain('isSuperAdmin');
    expect(loginBlock).toContain('role: effectiveRole');
    expect(meBlock).toContain('isSuperAdmin');
    expect(meBlock).toContain('role: effectiveRole');
  });
});

describe('Correção da prévia do Planejador Mensal (CSS e JSX)', () => {
  it('.quick-day-group possui flex-shrink: 0 e não usa overflow: hidden para cortar sessões', () => {
    const plannerCss = readSource('src/components/MonthlyScalePlannerView.css');
    const ruleMatch = plannerCss.match(/\.quick-day-group\s*\{([^}]*)\}/);

    expect(ruleMatch).not.toBeNull();
    const ruleBody = ruleMatch?.[1] || '';
    expect(ruleBody).toMatch(/flex-shrink:\s*0\s*;/);
    expect(ruleBody).not.toMatch(/overflow\s*:\s*hidden/i);
  });

  it('usa filteredDates derivado de filteredSessions e oferece botão "Mostrar todas as sessões"', () => {
    const plannerJsx = readSource('src/components/MonthlyScalePlannerView.jsx');

    expect(plannerJsx).toMatch(/const\s+sessionsByDate\s*=\s*useMemo\([\s\S]*?filteredSessions\.forEach/);
    expect(plannerJsx).toMatch(/const\s+filteredDates\s*=\s*useMemo\([\s\S]*?sessionsByDate\.keys\(\)/);
    expect(plannerJsx).toContain('filteredDates.length === 0');
    expect(plannerJsx).toContain('Mostrar todas as sessões');
    expect(plannerJsx).toContain('onClick={handleResetSessionFilters}');
  });

  it('handleGoToQuickStep dispara runGeneration automaticamente ao entrar no passo 2 sem sessões no mês corrente', () => {
    const plannerJsx = readSource('src/components/MonthlyScalePlannerView.jsx');
    const fnMatch = plannerJsx.match(/const\s+handleGoToQuickStep\s*=\s*\(step\)\s*=>\s*\{([\s\S]*?)\n  \};/);

    expect(fnMatch).not.toBeNull();
    const fnBody = fnMatch?.[1] || '';
    expect(fnBody).toContain('step === 2');
    expect(fnBody).toContain('!hasSessionsForMonth(scaleResult, selectedMonth)');
    expect(fnBody).toContain('runGeneration(');
  });
});

describe('Controle de acesso da UI em Sidebar.jsx e App.jsx', () => {
  it('Sidebar.jsx exibe Módulo Administrador com badge Master estritamente quando isSuperAdmin', () => {
    const sidebarSrc = readSource('src/components/Sidebar.jsx');

    expect(sidebarSrc).toMatch(
      /\.\.\.\(isSuperAdmin\s*\?\s*\[\{\s*id:\s*'admin',\s*label:\s*'Módulo Administrador',\s*icon:\s*ShieldCheck,\s*badge:\s*'Master'\s*\}\]\s*:\s*\[\]\)/
    );
  });

  it('App.jsx usa isSuperAdminUser(currentUser) e redireciona activeTab admin quando !isSuperAdmin', () => {
    const appSrc = readSource('src/App.jsx');

    expect(appSrc).toContain('const isSuperAdmin = isSuperAdminUser(currentUser);');
    expect(appSrc).toMatch(
      /if\s*\(\s*activeTab\s*===\s*'admin'\s*&&\s*!isSuperAdmin\s*\)\s*\{\s*setActiveTab\('dashboard'\);\s*\}/
    );
    expect(appSrc).toMatch(/activeTab\s*===\s*'admin'\s*&&\s*isSuperAdmin/);
    expect(appSrc).toContain('isSuperAdmin={isSuperAdmin}');
  });
});
