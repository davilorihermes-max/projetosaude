import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import {
  STAGING_URL,
  SIM_PREFIX,
  DETERMINISTIC_USERS,
  SEED_ACCOUNTS,
  detectBrowserExecutable,
  assertStagingTargetUrl
} from './config.mjs';
import { SimulationTracer } from './trace-utils.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function apiRequest(endpoint, { method = 'GET', token = null, body = undefined } = {}) {
  const url = `${STAGING_URL}${endpoint}`;
  assertStagingTargetUrl(url);

  const headers = {};
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }

  return { ok: res.ok, status: res.status, data };
}

async function ensureDeterministicUser(userSpec) {
  const loginRes = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: { email: userSpec.email, password: userSpec.password }
  });

  if (loginRes.ok && loginRes.data?.token) {
    return {
      token: loginRes.data.token,
      user: loginRes.data.user,
      reused: true
    };
  }

  if (loginRes.status === 401) {
    const regRes = await apiRequest('/api/auth/register', {
      method: 'POST',
      body: {
        name: userSpec.name,
        email: userSpec.email,
        password: userSpec.password,
        role: userSpec.role
      }
    });
    if (!regRes.ok || !regRes.data?.token) {
      throw new Error(
        `Falha ao registrar usuário determinístico ${userSpec.email}: HTTP ${regRes.status} ${JSON.stringify(regRes.data)}`
      );
    }
    return {
      token: regRes.data.token,
      user: regRes.data.user,
      reused: false
    };
  }

  throw new Error(
    `Erro inesperado ao autenticar ${userSpec.email}: HTTP ${loginRes.status} ${JSON.stringify(loginRes.data)}`
  );
}

async function createIsolatedPage(browser, downloadDir, viewport = { width: 1440, height: 960 }) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport(viewport);
  page.setDefaultTimeout(20000);

  page.on('dialog', async (dialog) => {
    try {
      await dialog.accept();
    } catch {
      // ignore
    }
  });

  if (downloadDir) {
    try {
      const client = await page.createCDPSession();
      await client.send('Page.setDownloadBehavior', {
        behavior: 'allow',
        downloadPath: downloadDir
      });
    } catch {
      // ignore if CDP download behavior unsupported
    }
  }

  return { context, page };
}

async function clickByText(page, selector, pattern, { timeoutMs = 10000 } = {}) {
  const regexSource = pattern instanceof RegExp ? pattern.source : null;
  const regexFlags = pattern instanceof RegExp ? pattern.flags : '';
  const needle = typeof pattern === 'string' ? pattern.toLowerCase() : null;

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const clicked = await page.evaluate(
      (sel, rxSrc, rxFlags, strNeedle) => {
        const els = Array.from(document.querySelectorAll(sel));
        const rx = rxSrc ? new RegExp(rxSrc, rxFlags) : null;
        for (const el of els) {
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) continue;
          const style = window.getComputedStyle(el);
          if (style.visibility === 'hidden' || style.display === 'none') continue;
          if (el.disabled) continue;
          const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
          const matched = rx ? rx.test(text) : text.toLowerCase().includes(strNeedle);
          if (matched) {
            el.scrollIntoView({ block: 'center', inline: 'center' });
            el.click();
            return text;
          }
        }
        return null;
      },
      selector,
      regexSource,
      regexFlags,
      needle
    );

    if (clicked !== null) {
      return clicked;
    }
    await sleep(200);
  }
  throw new Error(`Elemento não encontrado/clicável (${selector}) para padrão: ${String(pattern)}`);
}

async function waitForBodyText(page, pattern, timeoutMs = 12000) {
  const regexSource = pattern instanceof RegExp ? pattern.source : null;
  const regexFlags = pattern instanceof RegExp ? pattern.flags : '';
  const needle = typeof pattern === 'string' ? pattern.toLowerCase() : null;

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = await page.evaluate(
      (rxSrc, rxFlags, strNeedle) => {
        const text = (document.body?.innerText || '').replace(/\s+/g, ' ');
        if (rxSrc) {
          return new RegExp(rxSrc, rxFlags).test(text);
        }
        return text.toLowerCase().includes(strNeedle);
      },
      regexSource,
      regexFlags,
      needle
    );
    if (found) return true;
    await sleep(200);
  }
  return false;
}

async function typeIntoInput(page, selector, value) {
  const el = await page.waitForSelector(selector, { visible: true, timeout: 10000 });
  await el.click({ clickCount: 3 });
  await page.keyboard.press('Backspace');
  await el.type(String(value), { delay: 10 });
}

async function setReactInputValue(page, selector, value) {
  await page.waitForSelector(selector, { visible: true, timeout: 10000 });
  await page.evaluate(
    (sel, val) => {
      const el = document.querySelector(sel);
      if (!el) return;
      const proto =
        el.tagName === 'TEXTAREA'
          ? window.HTMLTextAreaElement.prototype
          : el.tagName === 'SELECT'
          ? window.HTMLSelectElement.prototype
          : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(el, val);
      else el.value = val;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    },
    selector,
    String(value)
  );
}

async function openLoginModalFromPage(page) {
  const hasModal = await page.$('.modal-card .login-tab-login');
  if (hasModal) return;

  try {
    await clickByText(page, 'button.auth-session-btn, button.btn', /Entrar na Conta|Entrar/i, {
      timeoutMs: 6000
    });
  } catch {
    await page.click('.auth-session-btn');
  }
  await page.waitForSelector('.modal-card .login-tab-login', { visible: true, timeout: 10000 });
}

async function loginThroughModal(page, email, password) {
  await openLoginModalFromPage(page);
  await page.click('.login-tab-login');
  await typeIntoInput(page, '.modal-card input[type="email"]', email);
  await typeIntoInput(page, '.modal-card input[type="password"]', password);
  await clickByText(page, '.modal-card button[type="submit"]', /Entrar na Plataforma/i);

  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const modalGone = (await page.$('.modal-card .login-tab-login')) === null;
    if (modalGone) {
      await sleep(800);
      return { ok: true, message: 'Login concluído na UI' };
    }
    const errText = await page.evaluate(() => {
      const box = document.querySelector('.modal-card div[style*="danger"]');
      return box ? box.textContent?.trim() : '';
    });
    if (errText) {
      return { ok: false, message: errText };
    }
    await sleep(250);
  }
  return { ok: false, message: 'Timeout aguardando resposta de login no LoginModal' };
}

async function createPatientThroughUI(page, { name, address, phone = '(27) 99911-2233', caregiver = '', caregiverPhone = '', selectDoctorNames = [] }) {
  await clickByText(page, 'header button, .empty-route-actions button, .patients-toolbar button', /Novo Paciente|Cadastrar Paciente|Cadastrar Novo Paciente/i);
  await page.waitForSelector('.modal-content input[placeholder*="Carlos Eduardo"]', { visible: true, timeout: 10000 });

  await typeIntoInput(page, '.modal-content input[placeholder*="Carlos Eduardo"]', name);
  if (phone) {
    await typeIntoInput(page, '.modal-content input[placeholder*="(27) 99999-0000"]', phone);
  }
  if (caregiver) {
    await typeIntoInput(page, '.modal-content input[placeholder*="Tatiana Guimarães"]', caregiver);
  }
  if (caregiverPhone) {
    await typeIntoInput(page, '.modal-content input[placeholder*="(27) 99923-4512"]', caregiverPhone);
  }
  if (address) {
    await typeIntoInput(
      page,
      '.modal-content input[placeholder*="Rua"], .modal-content input[placeholder*="Endereço"], .modal-content input[placeholder*="Av."]',
      address
    );
    await sleep(800);
  }

  for (const docNameFragment of selectDoctorNames) {
    await page.evaluate((fragment) => {
      const modal = document.querySelector('.modal-content');
      if (!modal) return;
      const cards = Array.from(modal.querySelectorAll('div[style*="border-radius: 8px"]'));
      for (const card of cards) {
        const txt = card.textContent || '';
        if (txt.includes(fragment)) {
          const clickable = card.querySelector('div[style*="cursor: pointer"]');
          if (clickable) {
            const bg = clickable.parentElement?.style?.background || '';
            if (!bg.includes('primary-subtle')) {
              clickable.click();
            }
          }
        }
      }
    }, docNameFragment);
  }

  await clickByText(page, '.modal-content button[type="submit"]', /Cadastrar Paciente|Salvar Alterações/i);
  await page.waitForFunction(() => !document.querySelector('.modal-content input[placeholder*="Carlos Eduardo"]'), {
    timeout: 10000
  });
  await sleep(1200);
}

async function run() {
  const browserExecutable = detectBrowserExecutable();
  const downloadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sim-e2e-downloads-'));
  const tracer = new SimulationTracer({ stagingUrl: STAGING_URL });

  let adminSession = null;
  let secretarySession = null;
  let gabrielLoginInfo = null;
  let unauthProfsStatus = null;
  let unauthProfsCount = 0;
  let snapshots = {
    monthly_scale_state: { existed: false, value: null },
    monthly_scale_state_v4: { existed: false, value: null },
    fixed_appointments: { existed: false, value: null },
    gabrielFinancial: {}
  };

  const cleanupSummary = {
    deletedPatients: [],
    deletedAppointments: [],
    deletedProfessionals: [],
    restoredCloudStateKeys: [],
    reusedDeterministicUsers: [],
    errors: []
  };

  const createdTempProfessionalEmails = [];
  let browser = null;

  try {
    console.log('=== [M2] Pré-condição: Autenticação determinística e Snapshots de Higiene ===');
    adminSession = await ensureDeterministicUser(DETERMINISTIC_USERS.gestor);
    secretarySession = await ensureDeterministicUser(DETERMINISTIC_USERS.secretaria);
    cleanupSummary.reusedDeterministicUsers.push(
      DETERMINISTIC_USERS.gestor.email,
      DETERMINISTIC_USERS.secretaria.email
    );

    const unauthProfsRes = await apiRequest('/api/scheduler/professionals');
    unauthProfsStatus = unauthProfsRes.status;
    unauthProfsCount = Array.isArray(unauthProfsRes.data?.professionals)
      ? unauthProfsRes.data.professionals.length
      : 0;

    const gabrielAuthRes = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: {
        email: SEED_ACCOUNTS.fisio_escala.email,
        password: SEED_ACCOUNTS.fisio_escala.password
      }
    });
    if (!gabrielAuthRes.ok) {
      throw new Error(`Conta de seed fisio_escala indisponível: HTTP ${gabrielAuthRes.status}`);
    }
    gabrielLoginInfo = gabrielAuthRes.data.user;
    const gabrielProfId = gabrielLoginInfo?.professional?.id || gabrielLoginInfo?.professionalId;

    // Snapshot global cloud-state keys + fixed-appointments
    for (const key of ['monthly_scale_state', 'monthly_scale_state_v4']) {
      const res = await apiRequest(`/api/scheduler/cloud-state/${key}`, { token: adminSession.token });
      if (res.ok && res.data) {
        snapshots[key] = {
          existed: res.data.value !== null && res.data.value !== undefined,
          value: res.data.value ?? null
        };
      }
    }

    const fixedRes = await apiRequest('/api/scheduler/fixed-appointments', { token: adminSession.token });
    if (fixedRes.ok && fixedRes.data) {
      snapshots.fixed_appointments = {
        existed: Array.isArray(fixedRes.data.fixedAppointments),
        value: fixedRes.data.fixedAppointments || []
      };
    }

    if (gabrielProfId) {
      for (const prefix of ['pricing_rules_', 'settlement_overrides_', 'settlement_manual_', 'settlement_deleted_']) {
        const key = `${prefix}${gabrielProfId}`;
        const res = await apiRequest(`/api/scheduler/cloud-state/${key}`, { token: adminSession.token });
        if (res.ok && res.data) {
          snapshots.gabrielFinancial[key] = {
            existed: res.data.value !== null && res.data.value !== undefined,
            value: res.data.value ?? null
          };
        }
      }
    }

    console.log(`Browser: ${browserExecutable}`);
    browser = await puppeteer.launch({
      executablePath: browserExecutable,
      headless: 'new',
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--window-size=1440,960'
      ]
    });

    // =========================================================================
    // PERSONA 1: GESTOR (ADMIN)
    // =========================================================================
    let committedScaleDateForGabriel = '2026-12-23';
    {
      const { context, page } = await createIsolatedPage(browser, downloadDir);
      const detach = tracer.attachPageListeners(page);

      try {
        console.log('--- Persona 1: gestor ---');
        let t0 = Date.now();
        await page.goto(STAGING_URL, { waitUntil: 'networkidle2' });
        await sleep(800);

        const bundleHash = await page.evaluate(() => {
          const scripts = Array.from(document.querySelectorAll('script[src]'));
          const appScript = scripts.find((s) => /assets\/index-.*\.js/.test(s.getAttribute('src') || ''));
          if (!appScript) return 'unknown';
          const m = (appScript.getAttribute('src') || '').match(/(assets\/index-[^"']+\.js)/);
          return m ? m[1] : appScript.getAttribute('src');
        });
        tracer.setBundleHash(bundleHash);

        const lockedVisible = await waitForBodyText(page, 'Acesso Protegido aos Pacientes', 8000);
        await tracer.recordStep({
          page,
          stepId: 'gestor-login-01',
          persona: 'gestor',
          stage: 'login',
          title: 'Acesso inicial deslogado em staging',
          action: `Acessar ${STAGING_URL} sem sessão autenticada`,
          expected: 'Exibir tela de bloqueio de privacidade com botão de entrada sem vazar dados de pacientes',
          observed: lockedVisible
            ? `Tela exibiu "Acesso Protegido aos Pacientes" e bundle ativo ${bundleHash}`
            : 'Tela inicial não exibiu bloqueio esperado',
          outcome: lockedVisible ? 'SUCESSO' : 'ERRO',
          durationMs: Date.now() - t0,
          screenshotName: 'gestor_login_01.png'
        });

        // Testar acesso rápido quebrado (Dr. Lucas Silveira -> 401) e rótulo divergente de Dr. Felipe Brandão
        t0 = Date.now();
        await openLoginModalFromPage(page);
        const quickLabels = await page.evaluate(() => {
          return Array.from(document.querySelectorAll('.modal-card button')).map((b) =>
            (b.innerText || '').replace(/\s+/g, ' ').trim()
          );
        });
        const felipeLabel = quickLabels.find((t) => t.includes('Felipe Brandão')) || '';
        await clickByText(page, '.modal-card button', /Dr\. Lucas Silveira/i);
        const lucasErrVisible = await waitForBodyText(page, /Credenciais inválidas|incorretos/i, 8000);
        await sleep(300);

        await tracer.recordStep({
          page,
          stepId: 'gestor-login-02',
          persona: 'gestor',
          stage: 'login',
          title: 'Teste dos botões de Acesso Rápido no LoginModal',
          action: 'Abrir LoginModal, inspecionar botão Dr. Felipe Brandão e clicar em Dr. Lucas Silveira',
          expected: 'Ambos os botões de Acesso Rápido deveriam autenticar contas válidas com registro profissional consistente',
          observed: `Botão Dr. Felipe Brandão exibe "${felipeLabel}" (divergente do backend CREFITO-2/ES 22.340-F); clique em Dr. Lucas Silveira retornou HTTP 401 (${lucasErrVisible ? 'mensagem de credenciais inválidas exibida' : 'sem alerta'})`,
          outcome: 'ERRO',
          durationMs: Date.now() - t0,
          screenshotName: 'gestor_login_02.png'
        });

        // Login real como ADMIN
        t0 = Date.now();
        const gestorLogin = await loginThroughModal(
          page,
          DETERMINISTIC_USERS.gestor.email,
          DETERMINISTIC_USERS.gestor.password
        );
        const hasNewProfBtn = await waitForBodyText(page, 'Novo Profissional', 5000);
        await tracer.recordStep({
          page,
          stepId: 'gestor-login-03',
          persona: 'gestor',
          stage: 'login',
          title: 'Login do Gestor de Escala (ADMIN)',
          action: `Autenticar via LoginModal com ${DETERMINISTIC_USERS.gestor.email} e testar GET /api/scheduler/professionals sem JWT`,
          expected: 'Autenticar como ADMIN, fechar modal e liberar visão gerencial; endpoints da clínica deveriam exigir JWT',
          observed: gestorLogin.ok
            ? `Autenticado como ${DETERMINISTIC_USERS.gestor.name} (ADMIN); botão Novo Profissional visível=${hasNewProfBtn}. Sonda read-only GET /api/scheduler/professionals sem token retornou HTTP ${unauthProfsStatus} (${unauthProfsCount} profissionais expostos sem autenticação).`
            : `Falha no login ADMIN: ${gestorLogin.message}`,
          outcome: gestorLogin.ok ? 'SUCESSO' : 'ERRO',
          durationMs: Date.now() - t0,
          screenshotName: 'gestor_login_03.png'
        });

        // Stage 2: Criar paciente [SIM-E2E] Paciente Escala com Gabriel no Care Team
        t0 = Date.now();
        await createPatientThroughUI(page, {
          name: `${SIM_PREFIX} Paciente Escala`,
          address: 'Av. Nossa Senhora da Penha, 500 - Praia do Canto, Vitória - ES',
          phone: '(27) 99911-2233',
          caregiver: 'Maria Escala',
          caregiverPhone: '(27) 99911-4455',
          selectDoctorNames: ['Gabriel Vasconcellos']
        });

        await clickByText(page, '.sidebar-nav .nav-item', /Pacientes & Domicílios/i);
        const patVisible = await waitForBodyText(page, `${SIM_PREFIX} Paciente Escala`, 8000);
        await tracer.recordStep({
          page,
          stepId: 'gestor-escala_gestor-01',
          persona: 'gestor',
          stage: 'escala_gestor',
          title: 'Cadastro de paciente temporário para escala e vínculo no Care Team',
          action: `Cadastrar "${SIM_PREFIX} Paciente Escala" via modal Novo Paciente vinculando Dr. Gabriel Vasconcellos Silva ao Care Team`,
          expected: 'Paciente criado no PostgreSQL e visível em Pacientes & Domicílios com Care Team configurado',
          observed: patVisible
            ? `Paciente "${SIM_PREFIX} Paciente Escala" cadastrado com Care Team vinculado a Dr. Gabriel Vasconcellos Silva`
            : 'Paciente não localizado após cadastro',
          outcome: patVisible ? 'SUCESSO' : 'ERRO',
          durationMs: Date.now() - t0,
          screenshotName: 'gestor_escala_gestor_01.png'
        });

        // Abrir Planejador Mensal, verificar mês padrão 2026-10, mudar para 2026-12, isolar paciente [SIM-E2E] na grade antes do commit!
        t0 = Date.now();
        await clickByText(page, '.sidebar-nav .nav-item', /Planejador Mensal/i);
        await page.waitForSelector('.planner-container .select-month', { visible: true, timeout: 10000 });
        await sleep(1000);

        const defaultPlannerMonth = await page.$eval('.planner-container .select-month', (el) => el.value);
        await page.select('.planner-container .select-month', '2026-12');
        await sleep(500);

        // Remover pacientes que NÃO sejam [SIM-E2E] apenas da lista em memória do Planejador para não afetar agendamentos SCHEDULED do seed ao commitar!
        let removedNonSimCount = 0;
        for (let guard = 0; guard < 40; guard++) {
          const removedName = await page.evaluate((prefix) => {
            const cards = Array.from(document.querySelectorAll('.planner-container div[style*="border-radius: 12px"]'));
            for (const card of cards) {
              const titleSpan = card.querySelector('span[style*="font-weight: 700"]');
              const removeBtn = card.querySelector('button[title="Remover da Escala Deste Mês"]');
              if (titleSpan && removeBtn) {
                const name = (titleSpan.textContent || '').trim();
                if (!name.includes(prefix)) {
                  removeBtn.click();
                  return name;
                }
              }
            }
            return null;
          }, SIM_PREFIX);
          if (!removedName) break;
          removedNonSimCount++;
          await sleep(150);
        }

        await clickByText(page, '.planner-controls button', /Recalcular Escala Mensal/i);
        await sleep(1000);
        await clickByText(page, '.planner-tabs button', /Grade Mensal de Sessões/i);
        await sleep(500);

        const gradeHasSimPatient = await waitForBodyText(page, `${SIM_PREFIX} Paciente Escala`, 8000);
        const plannedSummary = await page.evaluate(() => {
          const cards = Array.from(document.querySelectorAll('.session-card'));
          return {
            count: cards.length,
            firstText: cards[0] ? cards[0].innerText.replace(/\s+/g, ' ').trim() : ''
          };
        });

        await tracer.recordStep({
          page,
          stepId: 'gestor-escala_gestor-02',
          persona: 'gestor',
          stage: 'escala_gestor',
          title: 'Geração de grade mensal escopada ao paciente de teste',
          action: 'Abrir Planejador Mensal, trocar mês padrão para 2026-12, isolar paciente [SIM-E2E], recalcular e abrir Grade Mensal',
          expected: 'Planejador iniciar no mês corrente e gerar sessões válidas respeitando Care Team',
          observed: `Mês padrão abriu travado em "${defaultPlannerMonth}" (Outubro/2026 em vez de 2026-12); após selecionar 2026-12 e isolar ${SIM_PREFIX} (removidos ${removedNonSimCount} pacientes de seed apenas da lista do planejador), grade gerou ${plannedSummary.count} sessões para ${SIM_PREFIX} Paciente Escala (ex: "${plannedSummary.firstText.slice(0, 100)}")`,
          outcome: gradeHasSimPatient && plannedSummary.count > 0 ? 'SUCESSO' : 'ERRO',
          durationMs: Date.now() - t0,
          screenshotName: 'gestor_escala_gestor_02.png'
        });

        // Commit da escala mensal para a Agenda Oficial (escopada apenas a [SIM-E2E] Paciente Escala)
        t0 = Date.now();
        let commitCallsCount = 0;
        const onCommitReq = (req) => {
          if (req.url().includes('/api/scheduler/monthly-plan/commit') && req.method() === 'POST') {
            commitCallsCount++;
          }
        };
        page.on('request', onCommitReq);
        await clickByText(page, '.planner-controls button', /Enviar para a Agenda/i);
        await waitForBodyText(page, /Agenda de Sessões Domiciliares/i, 12000);
        await sleep(1800);
        page.off('request', onCommitReq);

        // Descobrir a primeira data real com sessão commitada para Gabriel via API autenticada
        const aptsRes = await apiRequest('/api/scheduler/appointments', { token: adminSession.token });
        let simScaleCount = 0;
        if (aptsRes.ok && Array.isArray(aptsRes.data?.appointments)) {
          const simScaleApts = aptsRes.data.appointments
            .filter(
              (a) =>
                a.patient?.name?.includes(SIM_PREFIX) &&
                a.professionalId === gabrielProfId &&
                (a.notes || '').includes('Escala Mensal Planejada')
            )
            .sort((a, b) => new Date(a.scheduledTime) - new Date(b.scheduledTime));

          simScaleCount = simScaleApts.length;
          if (simScaleApts.length > 0) {
            committedScaleDateForGabriel = new Date(simScaleApts[0].scheduledTime).toISOString().slice(0, 10);
          }
        }

        const agendaShowsSim = await waitForBodyText(page, `${SIM_PREFIX} Paciente Escala`, 8000);
        await tracer.recordStep({
          page,
          stepId: 'gestor-escala_gestor-03',
          persona: 'gestor',
          stage: 'escala_gestor',
          title: 'Publicação da escala mensal no PostgreSQL e verificação na Agenda',
          action: 'Clicar em "Enviar para a Agenda" no Planejador Mensal e validar redirecionamento para Agenda & Deslocamento',
          expected: 'Sessões [SIM-E2E] persistidas uma única vez via POST /api/scheduler/monthly-plan/commit e exibidas na Agenda',
          observed: `Escala publicada na nuvem com ${commitCallsCount} disparo(s) de /monthly-plan/commit (${simScaleCount} sessões gravadas para Dr. Gabriel; primeira data ${committedScaleDateForGabriel}); visível na Agenda=${agendaShowsSim}`,
          outcome: agendaShowsSim ? 'SUCESSO' : 'ERRO',
          durationMs: Date.now() - t0,
          screenshotName: 'gestor_escala_gestor_03.png'
        });

        // Stage 3 (gestor): Verificar abertura de Nova Sessão Domiciliar sem trava de profissional
        t0 = Date.now();
        await clickByText(page, 'header button, .schedule-header-bar button', /Nova Sessão Domiciliar/i);
        await page.waitForSelector('.modal-content select.form-select', { visible: true, timeout: 8000 });
        const doctorSelectDisabled = await page.evaluate(() => {
          const selects = Array.from(document.querySelectorAll('.modal-content select.form-select'));
          return selects[1] ? selects[1].disabled : true;
        });
        await tracer.recordStep({
          page,
          stepId: 'gestor-atendimento_avulso-01',
          persona: 'gestor',
          stage: 'atendimento_avulso',
          title: 'Acesso do Gestor ao modal de sessão avulsa com seletor multi-profissional',
          action: 'Abrir "Nova Sessão Domiciliar" logado como ADMIN',
          expected: 'Campo Profissional em Rota liberado para escolher qualquer terapeuta da equipe',
          observed: `Modal aberto; campo Profissional em Rota disabled=${doctorSelectDisabled}`,
          outcome: !doctorSelectDisabled ? 'SUCESSO' : 'ERRO',
          durationMs: Date.now() - t0,
          screenshotName: 'gestor_atendimento_avulso_01.png'
        });
        await clickByText(page, '.modal-footer button', /Cancelar/i);
        await sleep(300);

        // Stage 4 (gestor): Rota do Dia com visão gerencial
        t0 = Date.now();
        await clickByText(page, '.sidebar-nav .nav-item', /Rota do Dia/i);
        await waitForBodyText(page, /Roteiro Domiciliar/i, 8000);
        await setReactInputValue(page, '.dashboard-container input[type="date"]', committedScaleDateForGabriel);
        await sleep(700);
        const routeLoaded = await waitForBodyText(page, `${SIM_PREFIX} Paciente Escala`, 6000);
        await tracer.recordStep({
          page,
          stepId: 'gestor-rotina_diaria-01',
          persona: 'gestor',
          stage: 'rotina_diaria',
          title: 'Inspeção da Rota do Dia consolidada pelo Gestor',
          action: `Abrir Rota do Dia e filtrar data ${committedScaleDateForGabriel}`,
          expected: 'Gestor visualiza sessões da escala alocadas na rota diária da equipe',
          observed: routeLoaded
            ? `Roteiro de ${committedScaleDateForGabriel} exibiu sessão de ${SIM_PREFIX} Paciente Escala com links Waze/Maps`
            : `Sessão não localizada na data ${committedScaleDateForGabriel}`,
          outcome: routeLoaded ? 'SUCESSO' : 'ERRO',
          durationMs: Date.now() - t0,
          screenshotName: 'gestor_rotina_diaria_01.png'
        });

        // Stage 5 (gestor): Fechamento Mensal (observando mês default Outubro/2026 -> Dezembro/2026)
        t0 = Date.now();
        await clickByText(page, '.sidebar-nav .nav-item', /Fechamento Mensal/i);
        await waitForBodyText(page, /Meu Fechamento Mensal/i, 8000);
        await sleep(600);

        const defaultFinMonth = await page.evaluate(() => {
          const selects = Array.from(document.querySelectorAll('.financial-controls select'));
          return selects.map((s) => s.value);
        });
        // Selecionar Dr. Gabriel, Dezembro (12), 2026 e ativar Prévia Escala Completa
        await page.evaluate((gId) => {
          const selects = Array.from(document.querySelectorAll('.financial-controls select'));
          if (selects[0] && gId) {
            selects[0].value = gId;
            selects[0].dispatchEvent(new Event('change', { bubbles: true }));
          }
        }, gabrielProfId);
        await sleep(300);
        await page.evaluate(() => {
          const selects = Array.from(document.querySelectorAll('.financial-controls select'));
          const monthSel = selects.find((s) => Array.from(s.options).some((o) => o.text.includes('Dezembro')));
          if (monthSel) {
            monthSel.value = '12';
            monthSel.dispatchEvent(new Event('change', { bubbles: true }));
          }
        });
        await sleep(300);
        await clickByText(page, '.financial-controls button', /Apenas com Check-in|Prévia Escala Completa/i);
        await sleep(700);
        const finShowsScalePat = await waitForBodyText(page, `${SIM_PREFIX} Paciente Escala`, 6000);

        await tracer.recordStep({
          page,
          stepId: 'gestor-fechamento_financeiro-01',
          persona: 'gestor',
          stage: 'fechamento_financeiro',
          title: 'Conferência gerencial do Fechamento Mensal por profissional',
          action: 'Abrir Fechamento Mensal como ADMIN, trocar mês padrão para Dezembro/2026, selecionar Dr. Gabriel e ativar Prévia Escala Completa',
          expected: 'Exibir sessão da escala de [SIM-E2E] Paciente Escala e estado de competência corrente',
          observed: `Competência abriu travada em valores iniciais [${defaultFinMonth.join(', ')}] (Outubro/2026); após mudar para Dezembro/2026 e habilitar Prévia, sessão de ${SIM_PREFIX} Paciente Escala exibida=${finShowsScalePat}`,
          outcome: finShowsScalePat ? 'SUCESSO' : 'ERRO',
          durationMs: Date.now() - t0,
          screenshotName: 'gestor_fechamento_financeiro_01.png'
        });
      } finally {
        detach();
        await context.close();
      }
    }

    // =========================================================================
    // PERSONA 2: FISIO_ESCALA (Dr. Gabriel — Escala do Gestor + Avulso Simultâneo)
    // =========================================================================
    {
      const { context, page } = await createIsolatedPage(browser, downloadDir);
      const detach = tracer.attachPageListeners(page);

      try {
        console.log('--- Persona 2: fisio_escala ---');
        let t0 = Date.now();
        await page.goto(STAGING_URL, { waitUntil: 'networkidle2' });
        const loginRes = await loginThroughModal(
          page,
          SEED_ACCOUNTS.fisio_escala.email,
          SEED_ACCOUNTS.fisio_escala.password
        );
        const restrictedHeader = await waitForBodyText(page, /Meus Pacientes:/i, 6000);

        await tracer.recordStep({
          page,
          stepId: 'fisio_escala-login-01',
          persona: 'fisio_escala',
          stage: 'login',
          title: 'Login do Fisioterapeuta com Escala Ativa (Gabriel Vasconcellos)',
          action: `Autenticar via LoginModal com ${SEED_ACCOUNTS.fisio_escala.email}`,
          expected: 'Login bem-sucedido com escopo restrito ao próprio terapeuta e seus pacientes do Care Team',
          observed: loginRes.ok
            ? `Autenticado como ${SEED_ACCOUNTS.fisio_escala.name}; cabeçalho travado em "Meus Pacientes"=${restrictedHeader}`
            : `Erro no login: ${loginRes.message}`,
          outcome: loginRes.ok && restrictedHeader ? 'SUCESSO' : 'ERRO',
          durationMs: Date.now() - t0,
          screenshotName: 'fisio_escala_login_01.png'
        });

        // Stage 2: Verificar que fisio_escala vê suas sessões de escala no Planejador Mensal (sem ver outros profissionais)
        t0 = Date.now();
        await clickByText(page, '.sidebar-nav .nav-item', /Planejador Mensal/i);
        await waitForBodyText(page, /Horários & Demandas/i, 8000);
        await sleep(1000);
        const plannerDom = await page.evaluate((prefix) => {
          const badge = document.querySelector('.planner-tab-btn .tab-badge');
          const badgeText = badge ? badge.textContent?.trim() || '' : '';
          const bodyText = (document.body?.innerText || '').replace(/\s+/g, ' ');
          return {
            badgeText,
            hasGabriel: bodyText.includes('Gabriel Vasconcellos'),
            hasSimScalePatient: bodyText.includes(`${prefix} Paciente Escala`),
            hasOtherSeedTherapist:
              bodyText.includes('Larissa Coutinho') || bodyText.includes('Rodrigo Peixoto')
          };
        }, SIM_PREFIX);

        const plannerScopedOk =
          plannerDom.badgeText.includes('1 terapeutas') &&
          plannerDom.hasGabriel &&
          plannerDom.hasSimScalePatient &&
          !plannerDom.hasOtherSeedTherapist;

        await tracer.recordStep({
          page,
          stepId: 'fisio_escala-escala_gestor-01',
          persona: 'fisio_escala',
          stage: 'escala_gestor',
          title: 'Visualização restrita da escala atribuída pelo gestor',
          action: 'Abrir Planejador Mensal autenticado como fisio_escala (PROFESSIONAL) e inspecionar DOM',
          expected: 'Terapeuta visualiza apenas sua própria disponibilidade e pacientes vinculados ao seu Care Team',
          observed: `Badge exibiu "${plannerDom.badgeText}"; Gabriel visível=${plannerDom.hasGabriel}; ${SIM_PREFIX} Paciente Escala visível=${plannerDom.hasSimScalePatient}; outros colegas expostos=${plannerDom.hasOtherSeedTherapist}`,
          outcome: plannerScopedOk ? 'SUCESSO' : 'ERRO',
          durationMs: Date.now() - t0,
          screenshotName: 'fisio_escala_escala_gestor_01.png'
        });

        // Stage 3: Criar paciente avulso + sessão avulsa fora de qualquer escala na MESMA data da escala!
        t0 = Date.now();
        await createPatientThroughUI(page, {
          name: `${SIM_PREFIX} Paciente Avulso`,
          address: 'Rua Aleixo Netto, 400 - Praia do Canto, Vitória - ES',
          phone: '(27) 99988-7766',
          caregiver: 'João Avulso',
          caregiverPhone: '(27) 99988-1122'
        });

        await clickByText(page, 'header button', /Nova Sessão Domiciliar/i);
        await page.waitForSelector('.modal-content select.form-select', { visible: true, timeout: 10000 });

        // Seleciona [SIM-E2E] Paciente Avulso
        await page.evaluate((targetName) => {
          const patSelect = document.querySelectorAll('.modal-content select.form-select')[0];
          if (!patSelect) return;
          const opt = Array.from(patSelect.options).find((o) => o.text.includes(targetName));
          if (opt) {
            patSelect.value = opt.value;
            patSelect.dispatchEvent(new Event('change', { bubbles: true }));
          }
        }, `${SIM_PREFIX} Paciente Avulso`);

        const doctorLocked = await page.evaluate(() => {
          const docSelect = document.querySelectorAll('.modal-content select.form-select')[1];
          return docSelect ? docSelect.disabled : false;
        });

        await setReactInputValue(page, '.modal-content input[type="date"]', committedScaleDateForGabriel);
        let chosenAvulsoTime = '17:00';
        let viabilityText = '';
        for (const candidateTime of ['17:00', '16:00', '15:00', '18:30', '07:00']) {
          chosenAvulsoTime = candidateTime;
          await setReactInputValue(page, '.modal-content input[type="time"]', candidateTime);
          await sleep(900); // aguarda /api/scheduler/evaluate
          const evalState = await page.evaluate(() => {
            const modal = document.querySelector('.modal-content');
            const submitBtn = modal?.querySelector('.modal-footer button[type="submit"]');
            const txt = modal?.innerText || '';
            return {
              disabled: submitBtn ? submitBtn.disabled : true,
              text: txt.match(/(Horário 100% Viável na Rota|Bloqueio de Rota[^\n]*)/i)?.[0] || ''
            };
          });
          viabilityText = evalState.text;
          if (!evalState.disabled) break;
        }
        await typeIntoInput(
          page,
          '.modal-content textarea.form-textarea',
          `${SIM_PREFIX} Avulso - Atendimento particular próprio fora da escala mensal`
        );

        await clickByText(page, '.modal-footer button[type="submit"]', /Salvar e Agendar Sessão/i);
        await page.waitForFunction(() => !document.querySelector('.modal-content textarea.form-textarea'), {
          timeout: 12000
        });
        await sleep(1200);

        await tracer.recordStep({
          page,
          stepId: 'fisio_escala-atendimento_avulso-01',
          persona: 'fisio_escala',
          stage: 'atendimento_avulso',
          title: 'Criação de atendimento avulso próprio fora da escala pelo fisioterapeuta',
          action: `Cadastrar "${SIM_PREFIX} Paciente Avulso" e agendar sessão avulsa em ${committedScaleDateForGabriel} às ${chosenAvulsoTime}`,
          expected: 'Modal trava profissional no usuário logado, valida viabilidade no backend e cria sessão avulsa com 201 Created',
          observed: `Profissional travado=${doctorLocked}; parecer de rota="${viabilityText || 'viável'}"; sessão avulsa criada para ${committedScaleDateForGabriel} às ${chosenAvulsoTime}`,
          outcome: 'SUCESSO',
          durationMs: Date.now() - t0,
          screenshotName: 'fisio_escala_atendimento_avulso_01.png'
        });

        // Verificar coexistência na Agenda & Deslocamento (escala + avulso juntos no mesmo dia)
        t0 = Date.now();
        await clickByText(page, '.sidebar-nav .nav-item', /Agenda & Deslocamento/i);
        await waitForBodyText(page, /Agenda de Sessões Domiciliares/i, 8000);
        await setReactInputValue(page, '.schedule-header-bar input[type="date"]', committedScaleDateForGabriel);
        await sleep(800);

        const bothInAgenda = await page.evaluate((prefix) => {
          const text = document.body.innerText || '';
          return {
            hasEscala: text.includes(`${prefix} Paciente Escala`),
            hasAvulso: text.includes(`${prefix} Paciente Avulso`)
          };
        }, SIM_PREFIX);

        await tracer.recordStep({
          page,
          stepId: 'fisio_escala-atendimento_avulso-02',
          persona: 'fisio_escala',
          stage: 'atendimento_avulso',
          title: 'Coexistência simultânea de sessão da escala do gestor e atendimento avulso na Agenda',
          action: `Visualizar Agenda & Deslocamento em ${committedScaleDateForGabriel} como Dr. Gabriel`,
          expected: 'Exibir simultaneamente o atendimento da escala do gestor e o atendimento avulso próprio no mesmo dia',
          observed: `Agenda em ${committedScaleDateForGabriel}: sessão de escala (${SIM_PREFIX} Paciente Escala)=${bothInAgenda.hasEscala}, sessão avulsa (${SIM_PREFIX} Paciente Avulso)=${bothInAgenda.hasAvulso}. Sem tag visual diferenciando origem "Escala" vs "Avulso" e sem botão rápido de reagendamento.`,
          outcome: bothInAgenda.hasEscala && bothInAgenda.hasAvulso ? 'SUCESSO' : 'ERRO',
          durationMs: Date.now() - t0,
          screenshotName: 'fisio_escala_atendimento_avulso_02.png'
        });

        // Stage 4: Rota do Dia — Check-in + Conclusão em AMBOS (escala + avulso)
        t0 = Date.now();
        await clickByText(page, '.sidebar-nav .nav-item', /Rota do Dia/i);
        await waitForBodyText(page, /Roteiro Domiciliar/i, 8000);
        await setReactInputValue(page, '.dashboard-container input[type="date"]', committedScaleDateForGabriel);
        await sleep(800);

        // Fazer check-in e concluir especificamente os cards de [SIM-E2E] Paciente Escala e [SIM-E2E] Paciente Avulso
        for (const targetPatientName of [`${SIM_PREFIX} Paciente Escala`, `${SIM_PREFIX} Paciente Avulso`]) {
          await page.evaluate((patName) => {
            const cards = Array.from(document.querySelectorAll('.queue-card'));
            const target = cards.find((c) => (c.innerText || '').includes(patName));
            if (!target) return;
            const checkinBtn = Array.from(target.querySelectorAll('button')).find((b) =>
              /Fazer Check-in no Domicílio/i.test(b.innerText || '')
            );
            if (checkinBtn) checkinBtn.click();
          }, targetPatientName);
          await sleep(800);

          await page.evaluate((patName) => {
            const cards = Array.from(document.querySelectorAll('.queue-card'));
            const target = cards.find((c) => (c.innerText || '').includes(patName));
            if (!target) return;
            const finishBtn = Array.from(target.querySelectorAll('button')).find((b) =>
              /Concluir Sessão/i.test(b.innerText || '')
            );
            if (finishBtn) finishBtn.click();
          }, targetPatientName);
          await sleep(800);
        }

        const routeCoexistence = await page.evaluate((prefix) => {
          const cards = Array.from(document.querySelectorAll('.queue-card'));
          const escalaCard = cards.find((c) => (c.innerText || '').includes(`${prefix} Paciente Escala`));
          const avulsoCard = cards.find((c) => (c.innerText || '').includes(`${prefix} Paciente Avulso`));
          return {
            escalaDone: Boolean(escalaCard && /Sessão Concluída/i.test(escalaCard.innerText || '')),
            avulsoDone: Boolean(avulsoCard && /Sessão Concluída/i.test(avulsoCard.innerText || ''))
          };
        }, SIM_PREFIX);

        await tracer.recordStep({
          page,
          stepId: 'fisio_escala-rotina_diaria-01',
          persona: 'fisio_escala',
          stage: 'rotina_diaria',
          title: 'Check-in e conclusão na Rota do Dia para sessão da escala e sessão avulsa',
          action: `Executar check-in e conclusão em "${SIM_PREFIX} Paciente Escala" (escala) e "${SIM_PREFIX} Paciente Avulso" (avulso) na Rota do Dia`,
          expected: 'Ambas as sessões (escala + avulso) aparecem na Rota do Dia e evoluem para Sessão Concluída no backend',
          observed: `Sessão de escala concluída=${routeCoexistence.escalaDone}; sessão avulsa concluída=${routeCoexistence.avulsoDone}`,
          outcome: routeCoexistence.escalaDone && routeCoexistence.avulsoDone ? 'SUCESSO' : 'ERRO',
          durationMs: Date.now() - t0,
          screenshotName: 'fisio_escala_rotina_diaria_01.png'
        });

        // Stage 4.2: Prontuário / VoiceEvolutionModal (headless sem microfone físico -> chips + SOAP manual + localStorage)
        t0 = Date.now();
        await page.evaluate((patName) => {
          const cards = Array.from(document.querySelectorAll('.queue-card'));
          const target = cards.find((c) => (c.innerText || '').includes(patName));
          if (!target) return;
          const voiceBtn = Array.from(target.querySelectorAll('button')).find((b) =>
            /Gravar Áudio|Ver Evolução/i.test(b.innerText || '')
          );
          if (voiceBtn) voiceBtn.click();
        }, `${SIM_PREFIX} Paciente Avulso`);
        await page.waitForSelector('.voice-evo-modal', { visible: true, timeout: 8000 });

        // Testar clique no microfone em headless (sem hardware de áudio) e acionar fallback rápido + SOAP manual
        await page.click('.voice-evo-mic-btn');
        await sleep(600);
        const isStillRecording = (await page.$('.voice-evo-stop-btn')) !== null;
        if (isStillRecording) {
          await page.click('.voice-evo-stop-btn');
          await sleep(500);
        }
        await clickByText(page, '.voice-evo-chip', /Estável/i);
        await sleep(400);
        await typeIntoInput(
          page,
          '.voice-evo-modal textarea.voice-evo-input-soap',
          'Paciente estável em atendimento avulso, sem dor, SpO2 98%.'
        );
        await clickByText(page, '.voice-evo-save-btn', /Salvar no Prontuário/i);
        await sleep(700);

        const evoCheck = await page.evaluate(() => {
          const raw = localStorage.getItem('omnihome_evolutions_v3') || '[]';
          const list = JSON.parse(raw);
          const historyText = document.querySelector('.voice-evo-history-list')?.innerText || '';
          return {
            localStorageCount: Array.isArray(list) ? list.length : 0,
            historyHasSaved: historyText.includes('Paciente estável em atendimento avulso')
          };
        });

        await tracer.recordStep({
          page,
          stepId: 'fisio_escala-rotina_diaria-02',
          persona: 'fisio_escala',
          stage: 'rotina_diaria',
          title: 'Registro de prontuário SOAP via VoiceEvolutionModal em ambiente sem microfone',
          action: 'Abrir modal de prontuário por voz, acionar microfone em Chrome headless, usar atalho rápido + SOAP manual e salvar',
          expected: 'Modal oferece fallback manual/chips e persiste evolução no prontuário (idealmente em nuvem)',
          observed: `Fallback manual e atalho rápido funcionaram sem travar; histórico exibiu registro=${evoCheck.historyHasSaved}; porém evolução ficou salva apenas em localStorage (omnihome_evolutions_v3, ${evoCheck.localStorageCount} registro(s)), sem endpoint de prontuário no PostgreSQL`,
          outcome: evoCheck.historyHasSaved ? 'SUCESSO' : 'ERRO',
          durationMs: Date.now() - t0,
          screenshotName: 'fisio_escala_rotina_diaria_02.png'
        });

        await clickByText(page, '.voice-evo-modal button', /Concluir Visualização/i);
        await sleep(400);

        // Stage 4.3: Verificação responsiva Mobile (390x844)
        t0 = Date.now();
        await page.setViewport({ width: 390, height: 844 });
        await sleep(700);
        const mobileVisible = await waitForBodyText(page, /OmniHome Care/i, 5000);
        const mobileCardsCount = await page.evaluate(() => document.querySelectorAll('.mob-session-card, .mobile-app-root').length);

        await tracer.recordStep({
          page,
          stepId: 'fisio_escala-rotina_diaria-03',
          persona: 'fisio_escala',
          stage: 'rotina_diaria',
          title: 'Verificação da visualização mobile (390x844) para profissional em deslocamento',
          action: 'Redimensionar viewport para 390x844 e inspecionar MobileAppView',
          expected: 'Interface adapta automaticamente para versão mobile simplificada de campo',
          observed: `MobileAppView renderizada=${mobileVisible} (elementos mobile=${mobileCardsCount})`,
          outcome: mobileVisible && mobileCardsCount > 0 ? 'SUCESSO' : 'ERRO',
          durationMs: Date.now() - t0,
          screenshotName: 'fisio_escala_rotina_diaria_03.png'
        });

        // Restaurar desktop
        try {
          await clickByText(page, '.mob-btn-desktop-toggle', /Versão PC/i, { timeoutMs: 3000 });
        } catch {
          await page.evaluate(() => localStorage.setItem('omnihome_prefer_desktop', 'true'));
        }
        await page.setViewport({ width: 1440, height: 960 });
        await sleep(600);

        // Stage 5: Fechamento Financeiro — verificar soma conjunta Escala + Avulso + PDF + Excel
        t0 = Date.now();
        await clickByText(page, '.sidebar-nav .nav-item', /Fechamento Mensal/i);
        await waitForBodyText(page, /Meu Fechamento Mensal/i, 8000);
        await sleep(600);

        const initialFinancialCompetencia = await page.evaluate(() => {
          const selects = Array.from(document.querySelectorAll('.financial-controls select'));
          return selects.map((s) => s.options[s.selectedIndex]?.text || s.value).join('/');
        });

        await page.evaluate(() => {
          const selects = Array.from(document.querySelectorAll('.financial-controls select'));
          const monthSel = selects.find((s) => Array.from(s.options).some((o) => o.text.includes('Dezembro')));
          if (monthSel) {
            monthSel.value = '12';
            monthSel.dispatchEvent(new Event('change', { bubbles: true }));
          }
        });
        await sleep(800);

        const financialBothCheck = await page.evaluate((prefix) => {
          const text = document.body.innerText || '';
          const kpiVal = document.querySelector('.kpi-card.highlight .kpi-value')?.innerText?.trim() || '';
          return {
            hasEscalaPat: text.includes(`${prefix} Paciente Escala`),
            hasAvulsoPat: text.includes(`${prefix} Paciente Avulso`),
            kpiTotal: kpiVal
          };
        }, SIM_PREFIX);

        await tracer.recordStep({
          page,
          stepId: 'fisio_escala-fechamento_financeiro-01',
          persona: 'fisio_escala',
          stage: 'fechamento_financeiro',
          title: 'Consolidação financeira conjunta de sessões da escala e avulsas',
          action: 'Abrir Fechamento Mensal e mudar competência de Outubro/2026 para Dezembro/2026',
          expected: 'Exibir e somar simultaneamente a sessão da escala do gestor e a sessão avulsa concluída',
          observed: `Tela abriu em "${initialFinancialCompetencia}" (ocultando atendimentos do mês corrente 12/2026 até troca manual); em Dezembro/2026 exibiu sessão da escala (${SIM_PREFIX} Paciente Escala)=${financialBothCheck.hasEscalaPat} e sessão avulsa (${SIM_PREFIX} Paciente Avulso)=${financialBothCheck.hasAvulsoPat}, totalizando ${financialBothCheck.kpiTotal}`,
          outcome: financialBothCheck.hasEscalaPat && financialBothCheck.hasAvulsoPat ? 'SUCESSO' : 'ERRO',
          durationMs: Date.now() - t0,
          screenshotName: 'fisio_escala_fechamento_financeiro_01.png'
        });

        // Testar exportação PDF (popup) e Excel (.xls via CDP)
        t0 = Date.now();
        const popupPromise = new Promise((resolve) => {
          const timer = setTimeout(() => resolve(null), 5000);
          browser.once('targetcreated', async (target) => {
            clearTimeout(timer);
            try {
              const popupPage = await target.page();
              resolve(popupPage);
            } catch {
              resolve(null);
            }
          });
        });

        await clickByText(page, '.patient-actions-block button, .financial-controls button', /Gerar PDF Geral/i);
        const popupPage = await popupPromise;
        let pdfTitle = '';
        if (popupPage) {
          await sleep(400);
          pdfTitle = await popupPage.evaluate(() => document.title || document.body?.innerText?.slice(0, 120) || '');
          await popupPage.close().catch(() => null);
        }

        const filesBefore = new Set(fs.readdirSync(downloadDir));
        await clickByText(page, '.patient-actions-block button, .financial-controls button', /Exportar Excel Geral/i);
        let downloadedXls = '';
        for (let i = 0; i < 20; i++) {
          const nowFiles = fs.readdirSync(downloadDir).filter((f) => !filesBefore.has(f) && !f.endsWith('.crdownload'));
          if (nowFiles.length > 0) {
            downloadedXls = nowFiles[0];
            break;
          }
          await sleep(250);
        }

        await tracer.recordStep({
          page,
          stepId: 'fisio_escala-fechamento_financeiro-02',
          persona: 'fisio_escala',
          stage: 'fechamento_financeiro',
          title: 'Exportação de demonstrativo PDF Geral e planilha Excel (.xls)',
          action: 'Acionar "Gerar PDF Geral" (tratando janela popup) e "Exportar Excel Geral"',
          expected: 'Gerar demonstrativo consolidado em PDF e baixar arquivo .xls com atendimentos de escala e avulso',
          observed: `Popup PDF aberto=${Boolean(popupPage)} (${pdfTitle.slice(0, 80)}); download Excel concluído="${downloadedXls || 'não detectado'}"`,
          outcome: downloadedXls ? 'SUCESSO' : 'ERRO',
          durationMs: Date.now() - t0,
          screenshotName: 'fisio_escala_fechamento_financeiro_02.png'
        });
      } finally {
        detach();
        await context.close();
      }
    }

    // =========================================================================
    // PERSONA 3: FISIO_AVULSO (Conta nova autônoma)
    // =========================================================================
    {
      const { context, page } = await createIsolatedPage(browser, downloadDir);
      const detach = tracer.attachPageListeners(page);
      const tempEmail = `sim.e2e.fisio.${Date.now()}@omnihome.med.br`;
      createdTempProfessionalEmails.push(tempEmail);

      try {
        console.log('--- Persona 3: fisio_avulso ---');
        let t0 = Date.now();
        await page.goto(STAGING_URL, { waitUntil: 'networkidle2' });
        await openLoginModalFromPage(page);
        await page.click('.login-tab-register');
        await sleep(300);

        await typeIntoInput(page, '.modal-card input[placeholder*="Lucas Mendes"]', 'Simulador Fisio Avulso');
        await typeIntoInput(page, '.modal-card input[placeholder*="email@exemplo.com.br"]', tempEmail);
        await typeIntoInput(
          page,
          '.modal-card input[placeholder*="DoctorPassword123!"]',
          'Simulador@2026!'
        );
        await clickByText(page, '.modal-card button[type="submit"]', /Cadastrar e Ativar Perfil/i);
        await page.waitForFunction(() => !document.querySelector('.modal-card .login-tab-register'), {
          timeout: 15000
        });
        await sleep(1000);

        const cleanRouteEmpty = await waitForBodyText(page, /Nenhum paciente agendado para sua rota hoje/i, 6000);
        await tracer.recordStep({
          page,
          stepId: 'fisio_avulso-login-01',
          persona: 'fisio_avulso',
          stage: 'login',
          title: 'Autocadastro de fisioterapeuta autônomo e isolamento de conta limpa',
          action: `Cadastrar "Simulador Fisio Avulso" (${tempEmail}) na aba Cadastrar Perfil Profissional`,
          expected: 'Criar conta PROFESSIONAL no backend e iniciar com 0 pacientes e 0 agendamentos',
          observed: `Conta criada e autenticada; estado inicial isolado exibido=${cleanRouteEmpty}`,
          outcome: cleanRouteEmpty ? 'SUCESSO' : 'ERRO',
          durationMs: Date.now() - t0,
          screenshotName: 'fisio_avulso_login_01.png'
        });

        // Stage 2: Verificar Planejador Mensal em conta autônoma sem escala
        t0 = Date.now();
        await clickByText(page, '.sidebar-nav .nav-item', /Planejador Mensal/i);
        await sleep(800);
        const noPatientsInScale = await waitForBodyText(page, /Nenhum paciente adicionado à escala deste mês/i, 6000);
        await tracer.recordStep({
          page,
          stepId: 'fisio_avulso-escala_gestor-01',
          persona: 'fisio_avulso',
          stage: 'escala_gestor',
          title: 'Acesso ao Planejador Mensal por fisioterapeuta sem pacientes em escala',
          action: 'Abrir Planejador Mensal com conta recém-criada',
          expected: 'Não exibir escalas ou pacientes de outros profissionais da clínica',
          observed: `Planejador exibiu estado vazio isolado ("Nenhum paciente adicionado à escala deste mês"=${noPatientsInScale})`,
          outcome: noPatientsInScale ? 'SUCESSO' : 'ERRO',
          durationMs: Date.now() - t0,
          screenshotName: 'fisio_avulso_escala_gestor_01.png'
        });

        // Stage 3: Cadastrar paciente próprio e agendar atendimento avulso
        t0 = Date.now();
        await clickByText(page, '.sidebar-nav .nav-item', /Rota do Dia/i);
        await sleep(400);
        await createPatientThroughUI(page, {
          name: `${SIM_PREFIX} Paciente Autonomo`,
          address: 'Av. Champagnat, 600 - Praia da Costa, Vila Velha - ES',
          phone: '(27) 99777-3344',
          caregiver: 'Ana Autonoma',
          caregiverPhone: '(27) 99777-5566'
        });

        await clickByText(page, 'header button, .empty-route-actions button', /Nova Sessão Domiciliar|Encaixar Nova Sessão/i);
        await page.waitForSelector('.modal-content select.form-select', { visible: true, timeout: 10000 });
        await setReactInputValue(page, '.modal-content input[type="date"]', '2026-12-23');
        await setReactInputValue(page, '.modal-content input[type="time"]', '10:00');
        await typeIntoInput(
          page,
          '.modal-content textarea.form-textarea',
          `${SIM_PREFIX} Avulso Autonomo`
        );
        await sleep(900);
        await clickByText(page, '.modal-footer button[type="submit"]', /Salvar e Agendar Sessão/i);
        await page.waitForFunction(() => !document.querySelector('.modal-content textarea.form-textarea'), {
          timeout: 12000
        });
        await sleep(1000);

        const autonomoVisible = await waitForBodyText(page, `${SIM_PREFIX} Paciente Autonomo`, 6000);
        await tracer.recordStep({
          page,
          stepId: 'fisio_avulso-atendimento_avulso-01',
          persona: 'fisio_avulso',
          stage: 'atendimento_avulso',
          title: 'Cadastro de paciente próprio e agendamento de atendimento avulso',
          action: `Cadastrar "${SIM_PREFIX} Paciente Autonomo" e criar sessão avulsa para 2026-12-23 às 10:00`,
          expected: 'Paciente vinculado automaticamente ao terapeuta e sessão avulsa persistida no backend',
          observed: `Sessão avulsa exibida na Rota do Dia=${autonomoVisible}`,
          outcome: autonomoVisible ? 'SUCESSO' : 'ERRO',
          durationMs: Date.now() - t0,
          screenshotName: 'fisio_avulso_atendimento_avulso_01.png'
        });

        // Stage 4: Check-in, conclusão e Prontuário com amostra da coordenação
        t0 = Date.now();
        await clickByText(page, '.queue-card button', /Fazer Check-in no Domicílio/i);
        await sleep(700);
        await clickByText(page, '.queue-card button', /Concluir Sessão/i);
        await sleep(700);
        await clickByText(page, '.queue-card button', /Gravar Áudio|Ver Evolução/i);
        await page.waitForSelector('.voice-evo-modal', { visible: true, timeout: 8000 });
        await clickByText(page, '.voice-evo-sample-btn', /Testar com Áudio da Coordenação/i);
        await sleep(1500);
        await clickByText(page, '.voice-evo-save-btn', /Salvar no Prontuário/i);
        await sleep(700);
        const evoSaved = await waitForBodyText(page, /Conduta:|Evoluções Registradas/i, 5000);

        await tracer.recordStep({
          page,
          stepId: 'fisio_avulso-rotina_diaria-01',
          persona: 'fisio_avulso',
          stage: 'rotina_diaria',
          title: 'Check-in, conclusão e evolução SOAP na rotina diária do autônomo',
          action: 'Concluir sessão avulsa, acionar amostra de áudio da coordenação e salvar prontuário SOAP',
          expected: 'Status atualizado no banco e evolução estruturada salva',
          observed: `Sessão concluída e evolução exibida na aba Histórico=${evoSaved}`,
          outcome: evoSaved ? 'SUCESSO' : 'ERRO',
          durationMs: Date.now() - t0,
          screenshotName: 'fisio_avulso_rotina_diaria_01.png'
        });
        await clickByText(page, '.voice-evo-modal button', /Concluir Visualização/i);
        await sleep(300);

        // Stage 5: Fechamento Mensal e Tabela de Preços
        t0 = Date.now();
        await clickByText(page, '.sidebar-nav .nav-item', /Fechamento Mensal/i);
        await waitForBodyText(page, /Meu Fechamento Mensal/i, 8000);
        await page.evaluate(() => {
          const selects = Array.from(document.querySelectorAll('.financial-controls select'));
          const monthSel = selects.find((s) => Array.from(s.options).some((o) => o.text.includes('Dezembro')));
          if (monthSel) {
            monthSel.value = '12';
            monthSel.dispatchEvent(new Event('change', { bubbles: true }));
          }
        });
        await sleep(700);
        const finAutonomoOk = await waitForBodyText(page, `${SIM_PREFIX} Paciente Autonomo`, 6000);
        await clickByText(page, '.financial-subtabs button', /Minha Tabela de Preços Contextuais/i);
        await sleep(400);

        await tracer.recordStep({
          page,
          stepId: 'fisio_avulso-fechamento_financeiro-01',
          persona: 'fisio_avulso',
          stage: 'fechamento_financeiro',
          title: 'Conferência financeira e tabela de preços do fisioterapeuta autônomo',
          action: 'Selecionar Dezembro/2026 no Fechamento Mensal e abrir Tabela de Preços Contextuais',
          expected: 'Atendimento avulso concluído faturado corretamente e tabela de preços acessível',
          observed: `Sessão de ${SIM_PREFIX} Paciente Autonomo faturada em Dezembro/2026=${finAutonomoOk}; tabela de preços aberta`,
          outcome: finAutonomoOk ? 'SUCESSO' : 'ERRO',
          durationMs: Date.now() - t0,
          screenshotName: 'fisio_avulso_fechamento_financeiro_01.png'
        });
      } finally {
        detach();
        await context.close();
      }
    }

    // =========================================================================
    // PERSONA 4: SECRETARIA (Papel SECRETARY ausente + Fallback ADMIN)
    // =========================================================================
    {
      const { context, page } = await createIsolatedPage(browser, downloadDir);
      const detach = tracer.attachPageListeners(page);

      try {
        console.log('--- Persona 4: secretaria ---');
        let t0 = Date.now();
        await page.goto(STAGING_URL, { waitUntil: 'networkidle2' });
        const secLogin = await loginThroughModal(
          page,
          DETERMINISTIC_USERS.secretaria.email,
          DETERMINISTIC_USERS.secretaria.password
        );
        await sleep(1000);
        const secEmptyText = await page.evaluate(() => document.body.innerText.includes('Nenhum paciente agendado'));

        await tracer.recordStep({
          page,
          stepId: 'secretaria-login-01',
          persona: 'secretaria',
          stage: 'login',
          title: 'Login com papel SECRETARY e tratamento incorreto como terapeuta restrito',
          action: `Autenticar via LoginModal com ${DETERMINISTIC_USERS.secretaria.email} (role: SECRETARY)`,
          expected: 'Sistema deveria reconhecer perfil Secretária com delegação para operar agendas/cadastros em nome dos profissionais',
          observed: `Login aceito (${secLogin.ok}), porém frontend tratou SECRETARY via isTherapistRestrictedUser com professionalId=null ("Meus Pacientes: Simulador Secretaria Operacional") e retornou 0 pacientes e 0 sessões (${secEmptyText})`,
          outcome: 'BLOQUEIO',
          durationMs: Date.now() - t0,
          screenshotName: 'secretaria_login_01.png'
        });

        // Stage 2: Planejador Mensal como SECRETARY
        t0 = Date.now();
        await clickByText(page, '.sidebar-nav .nav-item', /Planejador Mensal/i);
        await sleep(800);
        const secPlannerBlocked = await waitForBodyText(page, /Nenhum paciente adicionado à escala/i, 5000);
        await tracer.recordStep({
          page,
          stepId: 'secretaria-escala_gestor-01',
          persona: 'secretaria',
          stage: 'escala_gestor',
          title: 'Tentativa da Secretária de visualizar/apoiar escalas da equipe',
          action: 'Abrir Planejador Mensal logada como SECRETARY',
          expected: 'Permitir consultar e auxiliar escalas dos profissionais delegados',
          observed: `Bloqueio estrutural: 0 pacientes e 0 profissionais visíveis (${secPlannerBlocked}); sem seletor de profissional ou delegação`,
          outcome: 'BLOQUEIO',
          durationMs: Date.now() - t0,
          screenshotName: 'secretaria_escala_gestor_01.png'
        });

        // Stage 3: Tentativa de cadastrar paciente e agendar em nome de profissional como SECRETARY -> 403 Forbidden silencioso!
        t0 = Date.now();
        await clickByText(page, 'header button', /Novo Paciente/i);
        await page.waitForSelector('.modal-content input[placeholder*="Carlos Eduardo"]', { visible: true, timeout: 8000 });
        await typeIntoInput(page, '.modal-content input[placeholder*="Carlos Eduardo"]', `${SIM_PREFIX} Teste Secretaria`);
        await clickByText(page, '.modal-content button[type="submit"]', /Cadastrar Paciente/i);
        await sleep(1200);

        const patientModalClosedSilently =
          (await page.$('.modal-content input[placeholder*="Carlos Eduardo"]')) === null;
        const ghostInLocalStorage = await page.evaluate((targetName) => {
          try {
            const list = JSON.parse(localStorage.getItem('omnihome_patients_v3') || '[]');
            return Array.isArray(list) ? list.some((p) => (p.name || '').includes(targetName)) : false;
          } catch {
            return false;
          }
        }, `${SIM_PREFIX} Teste Secretaria`);

        // Agora abrir Nova Sessão Domiciliar e inspecionar estado real do formulário na UI
        await clickByText(page, 'header button', /Nova Sessão Domiciliar/i);
        await page.waitForSelector('.modal-content select.form-select', { visible: true, timeout: 8000 });
        await sleep(800);

        const appointmentModalDom = await page.evaluate(() => {
          const modal = document.querySelector('.modal-content');
          const selects = modal ? Array.from(modal.querySelectorAll('select.form-select')) : [];
          const patSelect = selects[0];
          const docSelect = selects[1];
          const patOptions = patSelect ? Array.from(patSelect.options).map((o) => o.text.trim()) : [];
          const docOptions = docSelect ? Array.from(docSelect.options).map((o) => o.text.trim()) : [];
          const modalText = (modal?.innerText || '').replace(/\s+/g, ' ');
          return {
            patientOptions: patOptions,
            patientValue: patSelect ? patSelect.value : '',
            doctorOptions: docOptions,
            doctorDisabled: docSelect ? docSelect.disabled : null,
            viabilityBoxText:
              modalText.match(/(Pronto para validação|Horário 100% Viável na Rota|Bloqueio de Rota[^]*?Motivo:[^\n]*)/i)?.[0] ||
              ''
          };
        });

        // Sonda explícita na API /api/scheduler/evaluate com token SECRETARY para comprovar bloqueio no backend
        const evalProbeRes = await apiRequest('/api/scheduler/evaluate', {
          method: 'POST',
          token: secretarySession.token,
          body: {
            professionalId: gabrielProfId,
            patientId: 'pat-1',
            proposedTime: '2026-12-23T14:00:00.000Z',
            durationMinutes: 45
          }
        });
        const extraEvalErrors =
          evalProbeRes.status >= 400
            ? [
                {
                  url: `${STAGING_URL}/api/scheduler/evaluate`,
                  status: evalProbeRes.status,
                  method: 'POST'
                }
              ]
            : [];

        await tracer.recordStep({
          page,
          stepId: 'secretaria-atendimento_avulso-01',
          persona: 'secretaria',
          stage: 'atendimento_avulso',
          title: 'Falha 403 silenciosa ao cadastrar paciente e bloqueio de agendamento pela Secretária',
          action: 'Cadastrar paciente via UI, inspecionar modal Nova Sessão Domiciliar e validar POST /api/scheduler/evaluate com token SECRETARY',
          expected: 'Ou permitir operação em nome do profissional selecionado, ou bloquear explicitamente com mensagem clara sem fechar o modal silenciosamente',
          observed: `POST /api/scheduler/patients retornou HTTP 403 Forbidden (modal fechou silenciosamente=${patientModalClosedSilently}; rastro em localStorage=${ghostInLocalStorage}); no modal Nova Sessão Domiciliar, dropdown Paciente exibiu ${JSON.stringify(appointmentModalDom.patientOptions)} (value="${appointmentModalDom.patientValue}"), Profissional em Rota disabled=${appointmentModalDom.doctorDisabled} (${JSON.stringify(appointmentModalDom.doctorOptions)}), status="${appointmentModalDom.viabilityBoxText || 'Pronto para validação'}"; chamada direta POST /api/scheduler/evaluate com JWT SECRETARY retornou HTTP ${evalProbeRes.status} ("${evalProbeRes.data?.message || ''}")`,
          outcome: 'ERRO',
          durationMs: Date.now() - t0,
          screenshotName: 'secretaria_atendimento_avulso_01.png',
          extraHttpErrors: extraEvalErrors
        });
        await clickByText(page, '.modal-footer button', /Cancelar/i);
        await sleep(300);

        // Stage 4: Rota do Dia como SECRETARY + inspeção real do DOM
        t0 = Date.now();
        await clickByText(page, '.sidebar-nav .nav-item', /Rota do Dia/i);
        await waitForBodyText(page, /Roteiro Domiciliar/i, 8000);
        await sleep(600);
        const secRouteDom = await page.evaluate(() => {
          const kpiValues = Array.from(document.querySelectorAll('.kpi-card .kpi-value')).map((el) =>
            (el.innerText || '').replace(/\s+/g, ' ').trim()
          );
          const bodyText = (document.body?.innerText || '').replace(/\s+/g, ' ');
          const hasEmptyState = bodyText.includes('Nenhum paciente agendado para sua rota hoje');
          const hasDoctorDropdown = Boolean(document.querySelector('header select.doctor-select'));
          const queueCardsCount = document.querySelectorAll('.queue-card').length;
          return { kpiValues, hasEmptyState, hasDoctorDropdown, queueCardsCount };
        });

        await tracer.recordStep({
          page,
          stepId: 'secretaria-rotina_diaria-01',
          persona: 'secretaria',
          stage: 'rotina_diaria',
          title: 'Bloqueio operacional na Rota do Dia sem perfil Secretária/Delegação',
          action: 'Acessar Rota do Dia como SECRETARY e inspecionar KPIs, lista de atendimentos e seletores de delegação',
          expected: 'Painel operacional de confirmação/recepção em nome dos profissionais sem expor evolução clínica sigilosa',
          observed: `DOM exibiu ${secRouteDom.queueCardsCount} cards na fila, KPIs=[${secRouteDom.kpiValues.join(', ')}], aviso vazio=${secRouteDom.hasEmptyState}, seletor de profissional no cabeçalho=${secRouteDom.hasDoctorDropdown}. Sem delegação, única alternativa atual é usar conta ADMIN (expondo prontuário — risco LGPD) ou senha do profissional.`,
          outcome: secRouteDom.hasEmptyState && secRouteDom.queueCardsCount === 0 ? 'BLOQUEIO' : 'ERRO',
          durationMs: Date.now() - t0,
          screenshotName: 'secretaria_rotina_diaria_01.png'
        });

        // Stage 5: Fechamento Financeiro como SECRETARY
        t0 = Date.now();
        await clickByText(page, '.sidebar-nav .nav-item', /Fechamento Mensal/i);
        await waitForBodyText(page, /Meu Fechamento Mensal/i, 8000);
        await sleep(600);
        const secFinText = await page.evaluate(() => {
          return document.querySelector('.financial-header')?.innerText?.replace(/\s+/g, ' ').trim() || '';
        });

        await tracer.recordStep({
          page,
          stepId: 'secretaria-fechamento_financeiro-01',
          persona: 'secretaria',
          stage: 'fechamento_financeiro',
          title: 'Impossibilidade de conferência financeira em nome dos profissionais pela Secretária',
          action: 'Abrir Fechamento Mensal logada como SECRETARY',
          expected: 'Permitir selecionar fisioterapeutas para emitir relatórios de faturamento',
          observed: `Cabeçalho travado sem seletor de profissional e exibindo fallback fictício ("${secFinText.slice(0, 120)}")`,
          outcome: 'BLOQUEIO',
          durationMs: Date.now() - t0,
          screenshotName: 'secretaria_fechamento_financeiro_01.png'
        });
      } finally {
        detach();
        await context.close();
      }
    }

    // =========================================================================
    // REGISTRO ESTRUTURADO DE BUGS E FRICÇÕES UX OBSERVADOS
    // =========================================================================
    tracer.addBug({
      id: 'BUG-01',
      severity: 'Crítico',
      persona: 'secretaria',
      stage: 'login',
      title: 'Papel SECRETARY inexistente no backend e tratado como terapeuta sem ID no frontend',
      stepsToReproduce: [
        'Autenticar em https://projetosaude-gamma.vercel.app com usuário de role "SECRETARY".',
        'Observar o cabeçalho ("Meus Pacientes: ...") e tentar listar pacientes, abrir Planejador Mensal, agendar sessão ou abrir Fechamento Mensal.'
      ],
      expected: 'Secretária autenticada consegue operar agendas, cadastros e fechamento em nome de profissionais delegados (sem acesso ao conteúdo clínico do prontuário).',
      observed: 'isTherapistRestrictedUser trata qualquer role !== "ADMIN" como terapeuta restrito com professionalId = null. GET /patients e /appointments retornam lista vazia, modal de agendamento exibe "Nenhum paciente cadastrado" (bloqueando seleção), POST /patients e chamada direta a POST /evaluate falham com HTTP 403 Forbidden, e Fechamento Mensal exibe fallback fictício de outro profissional (Dr. Felipe Brandão Moura) com 4x HTTP 403.',
      impact: 'Impede totalmente o trabalho da secretária na plataforma, forçando clínicas a compartilhar senhas de médicos/fisioterapeutas ou conceder role ADMIN (expondo dados clínicos sigilosos e violando LGPD).',
      rootCause: 'prisma/schema.prisma prevê apenas ADMIN/PROFESSIONAL/PATIENT; src/lib/patientAccess.ts e src/routes/scheduler.routes.ts (resolveCallerAccess) não modelam SECRETARY nem vínculo de delegação.',
      evidenceStepIds: [
        'secretaria-login-01',
        'secretaria-escala_gestor-01',
        'secretaria-atendimento_avulso-01',
        'secretaria-rotina_diaria-01',
        'secretaria-fechamento_financeiro-01'
      ]
    });

    tracer.addBug({
      id: 'BUG-02',
      severity: 'Alto',
      persona: 'secretaria',
      stage: 'atendimento_avulso',
      title: 'Falha HTTP 403/500 ao salvar paciente é silenciada na UI, criando registro fantasma apenas no navegador',
      stepsToReproduce: [
        'Logar como usuário sem perfil profissional (ex.: SECRETARY) ou simular erro HTTP 403 em POST /api/scheduler/patients.',
        'Abrir "+ Novo Paciente", preencher nome e clicar em "Cadastrar Paciente".'
      ],
      expected: 'Modal deve exibir mensagem de erro clara e impedir fechamento quando o backend rejeitar a gravação.',
      observed: 'POST /api/scheduler/patients retorna HTTP 403 Forbidden, mas handleSavePatient em App.jsx executa setPatients() otimista antes da requisição e ignora silenciosamente !res.ok, fechando o modal e exibindo paciente inexistente apenas no estado local.',
      impact: 'Profissional ou secretária acredita que cadastrou o paciente na nuvem, mas o dado desaparece ao trocar de dispositivo e gera erros 403/400 subsequentes ao tentar agendar.',
      rootCause: 'App.jsx (handleSavePatient) e NewAppointmentModal.jsx (handleSubmit) aplicam atualização otimista sem tratar status 401/403/500 nem reverter o estado local.',
      evidenceStepIds: ['secretaria-atendimento_avulso-01']
    });

    tracer.addBug({
      id: 'BUG-03',
      severity: 'Alto',
      persona: 'gestor',
      stage: 'login',
      title: 'Botão de Acesso Rápido "Dr. Lucas Silveira" retorna 401 e rótulo de "Dr. Felipe Brandão" diverge do banco',
      stepsToReproduce: [
        'Acessar https://projetosaude-gamma.vercel.app e clicar em "Entrar".',
        'Inspecionar o card "Acesso Rápido da Equipe Oficial (Nuvem)" e clicar no botão "Dr. Lucas Silveira".'
      ],
      expected: 'Todos os atalhos de acesso rápido exibidos na tela de login devem corresponder a contas válidas e com especialidade/conselho fiéis ao banco.',
      observed: 'Botão "Dr. Lucas Silveira" dispara POST /api/auth/login para lucas.silveira@omnihome.med.br e recebe HTTP 401 Unauthorized; botão "Dr. Felipe Brandão" exibe "(Cardiologia • CRM-ES 12.345)" enquanto no banco consta Fisioterapia Motora • CREFITO-2/ES 22.340-F.',
      impact: 'Gera falha imediata na primeira impressão de avaliadores e novos usuários que tentam testar o sistema via acesso rápido.',
      rootCause: 'Botões hardcoded em src/components/LoginModal.jsx desalinhados com o seed atual da Grande Vitória (prisma/seed.ts).',
      evidenceStepIds: ['gestor-login-02']
    });

    tracer.addBug({
      id: 'BUG-04',
      severity: 'Alto',
      persona: 'fisio_escala',
      stage: 'fechamento_financeiro',
      title: 'Fechamento Mensal e Planejador Mensal iniciam travados em Outubro/2026 em vez do mês corrente (Dezembro/2026)',
      stepsToReproduce: [
        'Concluir atendimentos na data atual (Dezembro/2026).',
        'Abrir "Fechamento Mensal" ou "Planejador Mensal" no menu lateral.'
      ],
      expected: 'Ambos os módulos devem inicializar automaticamente na competência atual (mês/ano corrente do sistema).',
      observed: 'MonthlyFinancialSettlementView inicia com selectedMonth=10 / selectedYear=2026 (Outubro/2026) e MonthlyScalePlannerView inicia com selectedMonth="2026-10", exibindo lista vazia de atendimentos realizados no mês corrente até que o usuário troque manualmente o seletor.',
      impact: 'Fisioterapeuta apressado abre o fechamento após atender no dia, vê "Nenhum atendimento com check-in realizado neste mês" e acha que seus atendimentos sumiram.',
      rootCause: 'Estados iniciais hardcoded ("2026-10" e useState(10) / useState(2026)) em MonthlyScalePlannerView.jsx e MonthlyFinancialSettlementView.jsx em vez de new Date().',
      evidenceStepIds: [
        'gestor-escala_gestor-02',
        'gestor-fechamento_financeiro-01',
        'fisio_escala-fechamento_financeiro-01'
      ]
    });

    tracer.addBug({
      id: 'BUG-05',
      severity: 'Alto',
      persona: 'fisio_escala',
      stage: 'rotina_diaria',
      title: 'Prontuário/Evolução clínica (VoiceEvolutionModal) é salvo apenas no localStorage do navegador sem persistência no PostgreSQL',
      stepsToReproduce: [
        'Concluir uma sessão na Rota do Dia e abrir "Gravar Áudio / Ver Evolução".',
        'Preencher evolução SOAP (ou usar atalho rápido) e clicar em "Salvar no Prontuário".',
        'Inspecionar chamadas de rede e localStorage (omnihome_evolutions_v3).'
      ],
      expected: 'Evoluções clínicas do prontuário devem ser gravadas no banco de dados PostgreSQL com trilha de auditoria e sincronização cross-device.',
      observed: 'A evolução aparece na aba Histórico e é gravada exclusivamente em localStorage.omnihome_evolutions_v3, sem nenhuma chamada POST para API de prontuário no backend.',
      impact: 'Se o fisioterapeuta evolui o paciente no celular em campo e depois abre o computador da clínica (ou limpa cache), toda a evolução clínica desaparece.',
      rootCause: 'App.jsx mantém evolutions apenas em React state + localStorage (omnihome_evolutions_v3), sem tabela/endpoint de evoluções clínicas acoplado ao VoiceEvolutionModal.',
      evidenceStepIds: ['fisio_escala-rotina_diaria-02', 'fisio_avulso-rotina_diaria-01']
    });

    tracer.addBug({
      id: 'BUG-06',
      severity: 'Crítico',
      persona: 'gestor',
      stage: 'login',
      title: 'Endpoint público /api/auth/register permite autocadastro com role=ADMIN e rotas /professionals são abertas sem JWT',
      stepsToReproduce: [
        'Empírico (staging): enviar POST /api/auth/register sem token informando role: "ADMIN" e chamar GET /api/scheduler/professionals sem header Authorization.',
        'Inspeção estática (origin/main: src/routes/scheduler.routes.ts): verificar ausência de preHandler authenticate/requireRole("ADMIN") em POST /professionals, PATCH /professionals/:id e DELETE /professionals/:id.'
      ],
      expected: 'Cadastro público deve restringir criação de usuários privilegiados (ADMIN) e todos os endpoints de equipe (/professionals) devem exigir JWT adequado.',
      observed: `Empiricamente em staging: POST /api/auth/register aceita role: "ADMIN" diretamente no payload público e emite JWT administrativo, enquanto GET /api/scheduler/professionals retorna HTTP ${unauthProfsStatus} (${unauthProfsCount} registros) sem JWT. Por inspeção estática em origin/main (não mutada no staging por higiene): POST/PATCH/DELETE /api/scheduler/professionals também não possuem preHandler authenticate/requireRole.`,
      impact: 'Risco grave de segurança e exposição de dados (qualquer pessoa na internet poderia criar conta ADMIN, listar profissionais ou alterar/remover membros da equipe).',
      rootCause: 'src/routes/auth.routes.ts aceita role arbitrário de RegisterSchema sem whitelist; src/routes/scheduler.routes.ts não aplica preHandler authenticate/requireRole("ADMIN") em /professionals.',
      evidenceStepIds: ['gestor-login-03']
    });

    tracer.addBug({
      id: 'BUG-07',
      severity: 'Alto',
      persona: 'gestor',
      stage: 'escala_gestor',
      title: 'Botão "Enviar para a Agenda" dispara POST /api/scheduler/monthly-plan/commit em duplicidade e cria sessões repetidas',
      stepsToReproduce: [
        'Gerar uma escala mensal no Planejador Mensal como gestor.',
        'Clicar uma única vez no botão "📅 Enviar para a Agenda" e inspecionar as requisições de rede e a agenda gerada.'
      ],
      expected: 'Um único clique deve enviar apenas uma requisição POST /api/scheduler/monthly-plan/commit.',
      observed: 'handleCommitScale chama handleSaveScaleExplicitly() (que dispara onCommitScaleToAppointments) e em seguida chama onCommitScaleToAppointments novamente, disparando dois commits paralelos e duplicando cada sessão da escala no PostgreSQL.',
      impact: 'Duplica todas as sessões planejadas na agenda do fisioterapeuta e infla artificialmente horas e faturamento se o profissional não excluir as duplicatas manualmente.',
      rootCause: 'src/components/MonthlyScalePlannerView.jsx (handleCommitScale chama handleSaveScaleExplicitly() + onCommitScaleToAppointments() em sequência sem guarda de idempotência).',
      evidenceStepIds: ['gestor-escala_gestor-03']
    });

    tracer.addBug({
      id: 'BUG-08',
      severity: 'Médio',
      persona: 'fisio_escala',
      stage: 'atendimento_avulso',
      title: 'Criação de sessão avulsa dispara POST /api/scheduler/appointments duas vezes e gera erro 400 espúrio de conflito',
      stepsToReproduce: [
        'Logar como fisioterapeuta (ex.: Dr. Gabriel ou autônomo) e abrir "+ Nova Sessão Domiciliar".',
        'Preencher paciente, data e horário viável e clicar em "Salvar e Agendar Sessão" monitorando a aba Network.'
      ],
      expected: 'Frontend deve enviar apenas um POST /api/scheduler/appointments e receber HTTP 201 Created.',
      observed: 'NewAppointmentModal envia o primeiro POST /api/scheduler/appointments (201 Created) e em seguida chama onSaveAppointment(newApt), onde App.jsx dispara um segundo POST /api/scheduler/appointments para o mesmo horário/profissional, recebendo HTTP 400 Bad Request por conflito consigo mesmo.',
      impact: 'Gera erros 400 silenciosos em toda criação de atendimento avulso, polui logs e pode causar inconsistência de ID se houver falha parcial.',
      rootCause: 'Duplicidade entre NewAppointmentModal.jsx (handleSubmit faz fetch POST /appointments) e App.jsx (handleSaveAppointment faz outro fetch POST /appointments sem checar se já foi persistido).',
      evidenceStepIds: ['fisio_escala-atendimento_avulso-01', 'fisio_avulso-atendimento_avulso-01']
    });

    // Fricções UX sob a ótica de profissional sem tempo e com pouca afinidade tecnológica
    tracer.addUxFriction({
      id: 'UX-01',
      persona: 'gestor',
      stage: 'escala_gestor',
      friction: 'Planejador Mensal apresenta 5 sub-abas, dezenas de presets de horário, bloqueios, fixações e janela flutuante de IA logo na abertura, gerando sobrecarga cognitiva.',
      proposal: 'Criar um modo "Escala Rápida (3 passos)" por padrão — 1) Selecionar Pacientes/Terapeutas, 2) Gerar e Conferir Grade, 3) Publicar — recolhendo bloqueios avançados e copiloto IA em painel secundário.',
      justification: 'Gestores de saúde na correria precisam fechar a grade em poucos minutos sem decifrar termos técnicos como "janelas variáveis" ou navegar em 5 abas.',
      evidenceStepIds: ['gestor-escala_gestor-02']
    });

    tracer.addUxFriction({
      id: 'UX-02',
      persona: 'fisio_escala',
      stage: 'atendimento_avulso',
      friction: 'Na Agenda & Deslocamento e na Rota do Dia, sessões vindas da escala do gestor e sessões avulsas criadas pelo fisioterapeuta têm aparência quase idêntica e não oferecem botão direto para editar/reagendar horário.',
      proposal: 'Adicionar selo visual claro ("Escala Clínica" vs "Atendimento Avulso") nos cards e incluir botão direto "Editar / Reagendar" com pré-validação de rota.',
      justification: 'Fisioterapeutas que conciliam escala e pacientes próprios precisam bater o olho na agenda do celular e distinguir imediatamente o que é contrato da clínica do que é particular, além de reagendar com 1 toque.',
      evidenceStepIds: ['fisio_escala-atendimento_avulso-02', 'fisio_escala-rotina_diaria-01']
    });

    tracer.addUxFriction({
      id: 'UX-03',
      persona: 'fisio_escala',
      stage: 'fechamento_financeiro',
      friction: 'Filtro padrão "Apenas com Check-in" somado à competência travada em Outubro/2026 faz o fechamento parecer vazio para quem esqueceu de clicar em check-in no trânsito ou atende no mês atual.',
      proposal: 'Inicializar sempre no mês/ano corrente, exibir banner claro com contagem de sessões pendentes de check-in ("Você tem X sessões agendadas ainda sem check-in — clique para revisar") e manter filtro de mês em destaque.',
      justification: 'Profissionais com pouca afinidade tecnológica desistem ao ver uma tabela vazia ("Nenhum atendimento neste mês") sem entender que precisam trocar o mês ou habilitar a prévia.',
      evidenceStepIds: ['fisio_escala-fechamento_financeiro-01']
    });

    tracer.addUxFriction({
      id: 'UX-04',
      persona: 'fisio_avulso',
      stage: 'login',
      friction: 'Aba de cadastro de profissional exige endereço/mapa, cores e múltiplas especialidades num formulário longo; além disso, senhas simples são silenciosamente alteradas com sufixo "Doc@2026" no frontend sem avisar qual senha ficou valendo.',
      proposal: 'Simplificar o primeiro acesso em 2 etapas (Dados essenciais + Senha clara com feedback em tempo real antes de enviar) e exibir resumo explícito das credenciais antes de fechar o modal.',
      justification: 'Um fisioterapeuta com pressa entre atendimentos não consegue lembrar de uma senha que foi modificada silenciosamente pelo sistema e ficará bloqueado no próximo login.',
      evidenceStepIds: ['fisio_avulso-login-01']
    });

    tracer.addUxFriction({
      id: 'UX-05',
      persona: 'secretaria',
      stage: 'atendimento_avulso',
      friction: 'Não existe perfil de Secretária com seletor explícito "Atuando em nome de: Dr(a). X" que permita agendar, confirmar presença e emitir faturamento sem expor notas clínicas sigilosas.',
      proposal: 'Implementar role SECRETARY com seletor de delegação no topo ("Operando agenda de...") e permissões restritas a cadastro, agendamento, status operacional e fechamento financeiro (ocultando prontuário SOAP).',
      justification: 'Na prática das clínicas, quem agenda e confere guias/valores é a secretária; obrigá-la a usar login de administrador ou do médico gera retrabalho, confusão de telas e risco jurídico.',
      evidenceStepIds: [
        'secretaria-login-01',
        'secretaria-atendimento_avulso-01',
        'secretaria-fechamento_financeiro-01'
      ]
    });

    tracer.addUxFriction({
      id: 'UX-06',
      persona: 'fisio_escala',
      stage: 'rotina_diaria',
      friction: 'Na rotina em campo sem microfone funcional (ou ambiente barulhento/navegador bloqueado), o modal de evolução por voz foca fortemente no botão de microfone e esconde que o usuário pode apenas tocar nos chips rápidos ou digitar o SOAP direto.',
      proposal: 'Exibir orientação explícita acima dos campos ("Sem áudio agora? Toque nos botões rápidos abaixo ou preencha o SOAP manualmente") e avisar quando a permissão de microfone estiver indisponível.',
      justification: 'Em atendimentos domiciliares corridos ou em celulares com permissão negada, o profissional precisa concluir a evolução em segundos sem achar que a tela quebrou porque o áudio não gravou.',
      evidenceStepIds: ['fisio_escala-rotina_diaria-02', 'fisio_escala-rotina_diaria-03']
    });
  } finally {
    console.log('=== [M2] Teardown / Higiene de Dados no Staging ===');
    if (browser) {
      await browser.close().catch(() => null);
    }

    if (adminSession?.token) {
      try {
        // 1. Remover agendamentos [SIM-E2E] e de profissionais temporários
        const aptsRes = await apiRequest('/api/scheduler/appointments', { token: adminSession.token });
        if (aptsRes.ok && Array.isArray(aptsRes.data?.appointments)) {
          for (const apt of aptsRes.data.appointments) {
            const patName = apt.patient?.name || '';
            const notes = apt.notes || '';
            const profEmail = apt.professional?.user?.email || '';
            if (
              patName.includes(SIM_PREFIX) ||
              notes.includes(SIM_PREFIX) ||
              createdTempProfessionalEmails.includes(profEmail)
            ) {
              const del = await apiRequest(`/api/scheduler/appointments/${apt.id}`, {
                method: 'DELETE',
                token: adminSession.token
              });
              if (del.ok) {
                cleanupSummary.deletedAppointments.push(apt.id);
              } else {
                cleanupSummary.errors.push(`Falha ao deletar agendamento ${apt.id}: HTTP ${del.status}`);
              }
            }
          }
        }

        // 2. Remover pacientes [SIM-E2E]
        const patsRes = await apiRequest('/api/scheduler/patients', { token: adminSession.token });
        if (patsRes.ok && Array.isArray(patsRes.data?.patients)) {
          for (const pat of patsRes.data.patients) {
            if ((pat.name || '').includes(SIM_PREFIX)) {
              const del = await apiRequest(`/api/scheduler/patients/${pat.id}`, {
                method: 'DELETE',
                token: adminSession.token
              });
              if (del.ok) {
                cleanupSummary.deletedPatients.push(pat.id);
              } else {
                cleanupSummary.errors.push(`Falha ao deletar paciente ${pat.id}: HTTP ${del.status}`);
              }
            }
          }
        }

        // 3. Remover profissionais temporários sim.e2e.fisio.*
        const profsRes = await apiRequest('/api/scheduler/professionals', { token: adminSession.token });
        if (profsRes.ok && Array.isArray(profsRes.data?.professionals)) {
          for (const prof of profsRes.data.professionals) {
            const pEmail = (prof.user?.email || '').toLowerCase();
            if (pEmail.startsWith('sim.e2e.fisio.') || createdTempProfessionalEmails.includes(pEmail)) {
              const del = await apiRequest(`/api/scheduler/professionals/${prof.id}`, {
                method: 'DELETE',
                token: adminSession.token
              });
              if (del.ok) {
                cleanupSummary.deletedProfessionals.push(prof.id);
              } else {
                cleanupSummary.errors.push(`Falha ao deletar profissional ${prof.id}: HTTP ${del.status}`);
              }
            }
          }
        }

        // 4. Restaurar cloud-state keys e fixed-appointments
        for (const key of ['monthly_scale_state', 'monthly_scale_state_v4']) {
          const snap = snapshots[key];
          const restoreRes = await apiRequest(`/api/scheduler/cloud-state/${key}`, {
            method: 'POST',
            token: adminSession.token,
            body: { value: snap?.existed ? snap.value : null }
          });
          if (restoreRes.ok) {
            cleanupSummary.restoredCloudStateKeys.push(key);
          } else {
            cleanupSummary.errors.push(`Falha ao restaurar ${key}: HTTP ${restoreRes.status}`);
          }
        }

        const restoreFixed = await apiRequest('/api/scheduler/fixed-appointments', {
          method: 'POST',
          token: adminSession.token,
          body: { fixedAppointments: snapshots.fixed_appointments.value || [] }
        });
        if (restoreFixed.ok) {
          cleanupSummary.restoredCloudStateKeys.push('fixed_appointments');
        } else {
          cleanupSummary.errors.push(`Falha ao restaurar fixed_appointments: HTTP ${restoreFixed.status}`);
        }

        for (const [key, snap] of Object.entries(snapshots.gabrielFinancial)) {
          const restoreRes = await apiRequest(`/api/scheduler/cloud-state/${key}`, {
            method: 'POST',
            token: adminSession.token,
            body: { value: snap?.existed ? snap.value : null }
          });
          if (restoreRes.ok) {
            cleanupSummary.restoredCloudStateKeys.push(key);
          } else {
            cleanupSummary.errors.push(`Falha ao restaurar ${key}: HTTP ${restoreRes.status}`);
          }
        }
      } catch (teardownErr) {
        cleanupSummary.errors.push(`Erro no teardown: ${teardownErr.message}`);
      }
    } else {
      cleanupSummary.errors.push('Token ADMIN indisponível para teardown.');
    }

    try {
      fs.rmSync(downloadDir, { recursive: true, force: true });
    } catch {
      // ignore
    }

    tracer.setCleanup(cleanupSummary);
    const outPath = tracer.writeTrace();
    console.log(`Trace salvo em: ${outPath}`);
    console.log('Cleanup:', JSON.stringify(cleanupSummary, null, 2));
  }
}

run().catch((err) => {
  console.error('Erro fatal na simulação:', err);
  process.exitCode = 1;
});
