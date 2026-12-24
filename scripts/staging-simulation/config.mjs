import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const ROOT_DIR = path.resolve(__dirname, '../..');
export const STAGING_URL = 'https://projetosaude-gamma.vercel.app';
export const FORBIDDEN_PRODUCTION_HOSTS = ['omnihomecare.vercel.app'];

if (FORBIDDEN_PRODUCTION_HOSTS.some((host) => STAGING_URL.includes(host))) {
  throw new Error(`CRITICAL SAFETY VIOLATION: STAGING_URL must never point to production (${STAGING_URL})`);
}

export const SIM_PREFIX = '[SIM-E2E]';

export const PERSONA_IDS = ['gestor', 'fisio_escala', 'fisio_avulso', 'secretaria'];

export const STAGE_IDS = [
  'login',
  'escala_gestor',
  'atendimento_avulso',
  'rotina_diaria',
  'fechamento_financeiro'
];

export const DETERMINISTIC_USERS = {
  gestor: {
    name: 'Simulador Gestor Escala',
    email: 'sim.e2e.gestor@omnihome.med.br',
    password: 'Simulador@2026!',
    role: 'ADMIN'
  },
  secretaria: {
    name: 'Simulador Secretaria Operacional',
    email: 'sim.e2e.secretaria@omnihome.med.br',
    password: 'Simulador@2026!',
    role: 'SECRETARY'
  }
};

export const SEED_ACCOUNTS = {
  fisio_escala: {
    name: 'Dr. Gabriel Vasconcellos Silva',
    email: 'gabriel.vasconcellos@omnihome.med.br',
    password: 'DoctorPassword123!',
    role: 'PROFESSIONAL'
  },
  broken_quick_login: {
    name: 'Dr. Lucas Silveira',
    email: 'lucas.silveira@omnihome.med.br',
    password: 'DoctorPassword123!'
  },
  mismatched_quick_login: {
    name: 'Dr. Felipe Brandão Moura',
    email: 'felipe.brandao@omnihome.med.br',
    password: 'DoctorPassword123!'
  }
};

export const TRACE_OUTPUT_PATH = path.join(ROOT_DIR, 'docs', 'staging-simulation', 'trace.json');
export const SCREENSHOTS_DIR = path.join(ROOT_DIR, 'docs', 'staging-simulation', 'screenshots');
export const REPORT_OUTPUT_PATH = path.join(ROOT_DIR, 'docs', 'RELATORIO_SIMULACAO_STAGING.md');

export function assertStagingTargetUrl(url) {
  if (!url || typeof url !== 'string') {
    throw new Error('URL inválida na simulação.');
  }
  for (const forbidden of FORBIDDEN_PRODUCTION_HOSTS) {
    if (url.toLowerCase().includes(forbidden)) {
      throw new Error(`ABORTADO: Tentativa bloqueada de acessar domínio de produção (${url}).`);
    }
  }
  if (!url.startsWith(STAGING_URL)) {
    throw new Error(`ABORTADO: URL fora do escopo de staging (${url}).`);
  }
}

export function detectBrowserExecutable() {
  const candidates = [
    process.env.PUPPETEER_EXECUTABLE_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(
    'Nenhum executável Chrome/Edge encontrado. Defina PUPPETEER_EXECUTABLE_PATH ou instale o Google Chrome.'
  );
}
