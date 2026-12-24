import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const CONFIG_PATH = path.join(ROOT_DIR, 'scripts', 'staging-simulation', 'config.mjs');
const TRACE_PATH = path.join(ROOT_DIR, 'docs', 'staging-simulation', 'trace.json');
const REPORT_PATH = path.join(ROOT_DIR, 'docs', 'RELATORIO_SIMULACAO_STAGING.md');

const EXPECTED_STAGING_URL = 'https://projetosaude-gamma.vercel.app';
const FORBIDDEN_PROD_HOST = 'omnihomecare.vercel.app';
const EXPECTED_SIM_PREFIX = '[SIM-E2E]';
const EXPECTED_PERSONA_IDS = ['gestor', 'fisio_escala', 'fisio_avulso', 'secretaria'] as const;
const EXPECTED_STAGE_IDS = [
  'login',
  'escala_gestor',
  'atendimento_avulso',
  'rotina_diaria',
  'fechamento_financeiro'
] as const;

const VALID_OUTCOMES = new Set(['SUCESSO', 'ERRO', 'BLOQUEIO']);
const VALID_SEVERITIES = new Set(['Crítico', 'Alto', 'Médio', 'Baixo']);
const REGISTER_NAME_REGEX = /^[a-zA-ZÀ-ÿ\s.'-]+$/;

const REQUIRED_REPORT_HEADINGS = [
  '## 1. Resumo Executivo e Escopo Auditado',
  '## 2. Matriz de Execução por Persona e Etapa',
  '## 3. Diário Detalhado por Persona',
  '## 4. Catálogo de Bugs Funcionais e Bloqueios',
  '## 5. Propostas Concretas de Melhoria de UX, Clareza e Agilidade',
  '## 6. Guia de Auditoria Independente e Higiene de Dados'
] as const;

interface DeterministicUser {
  name: string;
  email: string;
  password: string;
  role?: string;
}

interface SimulationConfigModule {
  STAGING_URL: string;
  SIM_PREFIX: string;
  PERSONA_IDS: string[];
  STAGE_IDS: string[];
  DETERMINISTIC_USERS: Record<string, DeterministicUser> | DeterministicUser[];
}

interface TraceHttpError {
  url: string;
  status: number;
  method: string;
}

interface TraceStep {
  stepId: string;
  persona: string;
  stage: string;
  title: string;
  action: string;
  expected: string;
  observed: string;
  outcome: string;
  durationMs: number;
  url: string;
  httpErrors: TraceHttpError[];
  consoleErrors: string[];
  screenshot: string;
  timestamp: string;
}

interface TraceBug {
  id: string;
  severity: string;
  persona: string;
  stage: string;
  title: string;
  stepsToReproduce: string[];
  expected: string;
  observed: string;
  impact: string;
  rootCause?: string;
  evidenceStepIds: string[];
}

interface TraceUxFriction {
  id: string;
  persona: string;
  stage: string;
  friction: string;
  proposal: string;
  justification: string;
  evidenceStepIds: string[];
}

interface TraceCleanup {
  deletedPatients: string[];
  deletedAppointments: string[];
  deletedProfessionals: string[];
  restoredCloudStateKeys: string[];
  reusedDeterministicUsers: string[];
  errors: unknown[];
}

interface SimulationTrace {
  stagingUrl: string;
  bundleHash: string;
  startedAt: string;
  finishedAt: string;
  personas: string[];
  stages: string[];
  steps: TraceStep[];
  bugs: TraceBug[];
  uxFrictions: TraceUxFriction[];
  cleanup: TraceCleanup;
}

function isStrongPassword(password: string): boolean {
  return (
    typeof password === 'string' &&
    password.length >= 8 &&
    /[A-Z]/.test(password) &&
    /[a-z]/.test(password) &&
    /[0-9]/.test(password) &&
    /[^A-Za-z0-9]/.test(password)
  );
}

function isValidRegisterName(name: string): boolean {
  if (typeof name !== 'string') return false;
  const trimmed = name.trim();
  if (trimmed.length < 5) return false;
  if (!REGISTER_NAME_REGEX.test(trimmed)) return false;
  if (trimmed.includes('[') || trimmed.includes(']') || /[0-9]/.test(trimmed)) return false;
  const words = trimmed.split(/\s+/).filter((w) => w.length >= 2);
  return words.length >= 2;
}

function isValidIsoTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || value.trim().length === 0) return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed);
}

function readTraceFile(): SimulationTrace {
  expect(fs.existsSync(TRACE_PATH), `Missing trace file at ${TRACE_PATH}`).toBe(true);
  const raw = fs.readFileSync(TRACE_PATH, 'utf-8');
  expect(raw.trim().length).toBeGreaterThan(0);
  return JSON.parse(raw) as SimulationTrace;
}

function readReportFile(): string {
  expect(fs.existsSync(REPORT_PATH), `Missing report file at ${REPORT_PATH}`).toBe(true);
  const content = fs.readFileSync(REPORT_PATH, 'utf-8');
  expect(content.trim().length).toBeGreaterThan(0);
  return content;
}

describe('Staging Simulation Audit Suite (Contract-First)', () => {
  describe('1. Configuration Safety (scripts/staging-simulation/config.mjs)', () => {
    let config: SimulationConfigModule;

    beforeAll(async () => {
      expect(fs.existsSync(CONFIG_PATH), `Missing config module at ${CONFIG_PATH}`).toBe(true);
      config = (await import(pathToFileURL(CONFIG_PATH).href)) as SimulationConfigModule;
    });

    it('enforces STAGING_URL strictly to projetosaude-gamma.vercel.app and never production', () => {
      expect(config.STAGING_URL).toBe(EXPECTED_STAGING_URL);
      expect(config.STAGING_URL).not.toContain(FORBIDDEN_PROD_HOST);
    });

    it('defines canonical SIM_PREFIX, PERSONA_IDS, and STAGE_IDS', () => {
      expect(config.SIM_PREFIX).toBe(EXPECTED_SIM_PREFIX);

      expect(Array.isArray(config.PERSONA_IDS)).toBe(true);
      for (const personaId of EXPECTED_PERSONA_IDS) {
        expect(config.PERSONA_IDS).toContain(personaId);
      }

      expect(Array.isArray(config.STAGE_IDS)).toBe(true);
      for (const stageId of EXPECTED_STAGE_IDS) {
        expect(config.STAGE_IDS).toContain(stageId);
      }
    });

    it('defines deterministic users with RegisterSchema-compliant names and strong passwords', () => {
      expect(config.DETERMINISTIC_USERS).toBeDefined();
      const users: DeterministicUser[] = Array.isArray(config.DETERMINISTIC_USERS)
        ? config.DETERMINISTIC_USERS
        : Object.values(config.DETERMINISTIC_USERS);

      expect(users.length).toBeGreaterThanOrEqual(2);

      for (const user of users) {
        expect(typeof user.email).toBe('string');
        expect(user.email).toMatch(/^[^\s@]+@[^\s@]+\.[^\s@]+$/);
        expect(user.email).not.toContain(FORBIDDEN_PROD_HOST);

        expect(
          isValidRegisterName(user.name),
          `Deterministic user name "${user.name}" must match ${REGISTER_NAME_REGEX} without digits or brackets`
        ).toBe(true);

        expect(
          isStrongPassword(user.password),
          `Deterministic user "${user.email}" password must be >=8 chars with upper, lower, digit, and special char`
        ).toBe(true);
      }

      const roles = users.map((u) => u.role).filter((r): r is string => typeof r === 'string');
      expect(roles).toContain('ADMIN');
      expect(roles).toContain('SECRETARY');
    });
  });

  describe('2. Trace Schema & Evidence Integrity (docs/staging-simulation/trace.json)', () => {
    let trace: SimulationTrace;

    beforeAll(() => {
      trace = readTraceFile();
    });

    it('contains all required top-level fields and targets only staging URL', () => {
      const requiredKeys: Array<keyof SimulationTrace> = [
        'stagingUrl',
        'bundleHash',
        'startedAt',
        'finishedAt',
        'personas',
        'stages',
        'steps',
        'bugs',
        'uxFrictions',
        'cleanup'
      ];

      for (const key of requiredKeys) {
        expect(trace).toHaveProperty(key);
      }

      expect(trace.stagingUrl).toBe(EXPECTED_STAGING_URL);
      expect(trace.stagingUrl).not.toContain(FORBIDDEN_PROD_HOST);
      expect(typeof trace.bundleHash).toBe('string');
      expect(trace.bundleHash).toMatch(/^assets\/index-[A-Za-z0-9_-]+\.js$/);

      expect(isValidIsoTimestamp(trace.startedAt)).toBe(true);
      expect(isValidIsoTimestamp(trace.finishedAt)).toBe(true);
      expect(Date.parse(trace.finishedAt)).toBeGreaterThanOrEqual(Date.parse(trace.startedAt));

      for (const personaId of EXPECTED_PERSONA_IDS) {
        expect(trace.personas).toContain(personaId);
      }
      for (const stageId of EXPECTED_STAGE_IDS) {
        expect(trace.stages).toContain(stageId);
      }
    });

    it('records valid steps for every persona and stage with non-empty screenshots on disk', () => {
      expect(Array.isArray(trace.steps)).toBe(true);
      expect(trace.steps.length).toBeGreaterThan(0);

      const seenStepIds = new Set<string>();
      const personasCovered = new Set<string>();
      const stagesCovered = new Set<string>();

      for (const step of trace.steps) {
        expect(typeof step.stepId).toBe('string');
        expect(step.stepId.trim().length).toBeGreaterThan(0);
        expect(seenStepIds.has(step.stepId), `Duplicate stepId: ${step.stepId}`).toBe(false);
        seenStepIds.add(step.stepId);

        expect(EXPECTED_PERSONA_IDS as readonly string[]).toContain(step.persona);
        expect(EXPECTED_STAGE_IDS as readonly string[]).toContain(step.stage);
        personasCovered.add(step.persona);
        stagesCovered.add(step.stage);

        expect(typeof step.title).toBe('string');
        expect(step.title.trim().length).toBeGreaterThan(0);
        expect(typeof step.action).toBe('string');
        expect(step.action.trim().length).toBeGreaterThan(0);
        expect(typeof step.expected).toBe('string');
        expect(step.expected.trim().length).toBeGreaterThan(0);
        expect(typeof step.observed).toBe('string');
        expect(step.observed.trim().length).toBeGreaterThan(0);

        expect(VALID_OUTCOMES.has(step.outcome), `Invalid outcome "${step.outcome}" in ${step.stepId}`).toBe(
          true
        );

        expect(typeof step.durationMs).toBe('number');
        expect(Number.isFinite(step.durationMs)).toBe(true);
        expect(step.durationMs).toBeGreaterThanOrEqual(0);

        expect(typeof step.url).toBe('string');
        expect(step.url).not.toContain(FORBIDDEN_PROD_HOST);
        expect(step.url.startsWith(EXPECTED_STAGING_URL)).toBe(true);

        expect(Array.isArray(step.httpErrors)).toBe(true);
        expect(Array.isArray(step.consoleErrors)).toBe(true);
        expect(isValidIsoTimestamp(step.timestamp)).toBe(true);

        expect(typeof step.screenshot).toBe('string');
        expect(step.screenshot.trim().length).toBeGreaterThan(0);
        const screenshotAbsPath = path.isAbsolute(step.screenshot)
          ? step.screenshot
          : path.resolve(ROOT_DIR, step.screenshot);
        expect(
          fs.existsSync(screenshotAbsPath),
          `Missing screenshot for ${step.stepId}: ${step.screenshot}`
        ).toBe(true);
        const stat = fs.statSync(screenshotAbsPath);
        expect(stat.size, `Empty screenshot file for ${step.stepId}: ${step.screenshot}`).toBeGreaterThan(0);
      }

      for (const personaId of EXPECTED_PERSONA_IDS) {
        expect(personasCovered.has(personaId), `No steps recorded for persona ${personaId}`).toBe(true);
      }
      for (const stageId of EXPECTED_STAGE_IDS) {
        expect(stagesCovered.has(stageId), `No steps recorded for stage ${stageId}`).toBe(true);
      }
      for (const personaId of EXPECTED_PERSONA_IDS) {
        for (const stageId of EXPECTED_STAGE_IDS) {
          const matchingSteps = trace.steps.filter(
            (s) => s.persona === personaId && s.stage === stageId
          );
          expect(
            matchingSteps.length,
            `Missing step coverage for matrix cell (${personaId}, ${stageId})`
          ).toBeGreaterThan(0);
        }
      }
    });

    it('proves fisio_escala covers both manager-created scale and self-created avulso appointments coexisting in agenda/route and financial settlement', () => {
      const fisioEscalaSteps = trace.steps.filter((s) => s.persona === 'fisio_escala');
      expect(fisioEscalaSteps.length).toBeGreaterThanOrEqual(3);

      const stagesForFisioEscala = new Set(fisioEscalaSteps.map((s) => s.stage));
      expect(stagesForFisioEscala.has('atendimento_avulso')).toBe(true);
      expect(stagesForFisioEscala.has('rotina_diaria')).toBe(true);
      expect(stagesForFisioEscala.has('fechamento_financeiro')).toBe(true);

      const serializeSteps = (steps: TraceStep[]): string =>
        steps
          .map((s) => `${s.title} ${s.action} ${s.expected} ${s.observed}`)
          .join(' ')
          .toLowerCase();

      const routeAndAgendaText = serializeSteps(
        fisioEscalaSteps.filter((s) => s.stage === 'atendimento_avulso' || s.stage === 'rotina_diaria')
      );
      expect(routeAndAgendaText).toMatch(/escala/);
      expect(routeAndAgendaText).toMatch(/avuls[oa]/);

      const financialText = serializeSteps(
        fisioEscalaSteps.filter((s) => s.stage === 'fechamento_financeiro')
      );
      expect(financialText).toMatch(/escala/);
      expect(financialText).toMatch(/avuls[oa]/);
    });

    it('validates every bug in bugs[] with reproducible steps, impact, and valid evidenceStepIds', () => {
      expect(Array.isArray(trace.bugs)).toBe(true);
      expect(trace.bugs.length).toBeGreaterThan(0);

      const validStepIds = new Set(trace.steps.map((s) => s.stepId));
      const seenBugIds = new Set<string>();

      for (const bug of trace.bugs) {
        expect(typeof bug.id).toBe('string');
        expect(bug.id).toMatch(/^BUG-\d+$/);
        expect(seenBugIds.has(bug.id), `Duplicate bug id: ${bug.id}`).toBe(false);
        seenBugIds.add(bug.id);

        expect(VALID_SEVERITIES.has(bug.severity), `Invalid severity "${bug.severity}" on ${bug.id}`).toBe(
          true
        );
        expect(EXPECTED_PERSONA_IDS as readonly string[]).toContain(bug.persona);
        expect(EXPECTED_STAGE_IDS as readonly string[]).toContain(bug.stage);

        expect(typeof bug.title).toBe('string');
        expect(bug.title.trim().length).toBeGreaterThan(0);

        expect(Array.isArray(bug.stepsToReproduce)).toBe(true);
        expect(bug.stepsToReproduce.length).toBeGreaterThan(0);
        for (const stepText of bug.stepsToReproduce) {
          expect(typeof stepText).toBe('string');
          expect(stepText.trim().length).toBeGreaterThan(0);
        }

        expect(typeof bug.expected).toBe('string');
        expect(bug.expected.trim().length).toBeGreaterThan(0);
        expect(typeof bug.observed).toBe('string');
        expect(bug.observed.trim().length).toBeGreaterThan(0);
        expect(typeof bug.impact).toBe('string');
        expect(bug.impact.trim().length).toBeGreaterThan(0);

        expect(Array.isArray(bug.evidenceStepIds)).toBe(true);
        expect(bug.evidenceStepIds.length).toBeGreaterThan(0);
        for (const stepId of bug.evidenceStepIds) {
          expect(validStepIds.has(stepId), `${bug.id} references unknown stepId "${stepId}"`).toBe(true);
        }
      }
    });

    it('validates every UX friction in uxFrictions[] with proposal, justification, and valid evidenceStepIds', () => {
      expect(Array.isArray(trace.uxFrictions)).toBe(true);
      expect(trace.uxFrictions.length).toBeGreaterThan(0);

      const validStepIds = new Set(trace.steps.map((s) => s.stepId));
      const seenUxIds = new Set<string>();

      for (const ux of trace.uxFrictions) {
        expect(typeof ux.id).toBe('string');
        expect(ux.id).toMatch(/^UX-\d+$/);
        expect(seenUxIds.has(ux.id), `Duplicate uxFriction id: ${ux.id}`).toBe(false);
        seenUxIds.add(ux.id);

        expect(EXPECTED_PERSONA_IDS as readonly string[]).toContain(ux.persona);
        expect(EXPECTED_STAGE_IDS as readonly string[]).toContain(ux.stage);

        expect(typeof ux.friction).toBe('string');
        expect(ux.friction.trim().length).toBeGreaterThan(0);
        expect(typeof ux.proposal).toBe('string');
        expect(ux.proposal.trim().length).toBeGreaterThan(0);
        expect(typeof ux.justification).toBe('string');
        expect(ux.justification.trim().length).toBeGreaterThan(0);

        expect(Array.isArray(ux.evidenceStepIds)).toBe(true);
        expect(ux.evidenceStepIds.length).toBeGreaterThan(0);
        for (const stepId of ux.evidenceStepIds) {
          expect(validStepIds.has(stepId), `${ux.id} references unknown stepId "${stepId}"`).toBe(true);
        }
      }
    });

    it('contains complete non-trivial cleanup metadata with zero cleanup errors', () => {
      expect(trace.cleanup).toBeDefined();
      expect(Array.isArray(trace.cleanup.deletedPatients)).toBe(true);
      expect(trace.cleanup.deletedPatients.length).toBeGreaterThan(0);
      expect(Array.isArray(trace.cleanup.deletedAppointments)).toBe(true);
      expect(trace.cleanup.deletedAppointments.length).toBeGreaterThan(0);
      expect(Array.isArray(trace.cleanup.deletedProfessionals)).toBe(true);
      expect(trace.cleanup.deletedProfessionals.length).toBeGreaterThan(0);
      expect(Array.isArray(trace.cleanup.restoredCloudStateKeys)).toBe(true);
      expect(trace.cleanup.restoredCloudStateKeys.length).toBeGreaterThan(0);
      expect(Array.isArray(trace.cleanup.reusedDeterministicUsers)).toBe(true);
      expect(trace.cleanup.reusedDeterministicUsers.length).toBeGreaterThan(0);
      expect(Array.isArray(trace.cleanup.errors)).toBe(true);
      expect(trace.cleanup.errors).toHaveLength(0);
    });
  });

  describe('3. Report Completeness & Consistency (docs/RELATORIO_SIMULACAO_STAGING.md)', () => {
    let report: string;
    let trace: SimulationTrace;

    beforeAll(() => {
      report = readReportFile();
      trace = readTraceFile();
    });

    it('contains all 6 required section headings from SPEC.md §4.2', () => {
      for (const heading of REQUIRED_REPORT_HEADINGS) {
        expect(report, `Missing required heading: "${heading}"`).toContain(heading);
      }
    });

    it('mentions all 4 personas, all 5 stages, staging URL, and trace bundleHash', () => {
      expect(report).toContain(EXPECTED_STAGING_URL);
      expect(report).toContain(trace.bundleHash);

      for (const personaId of EXPECTED_PERSONA_IDS) {
        expect(report, `Report missing persona "${personaId}"`).toContain(personaId);
      }
      for (const stageId of EXPECTED_STAGE_IDS) {
        expect(report, `Report missing stage "${stageId}"`).toContain(stageId);
      }
    });

    it('documents every BUG-* and UX-* ID present in trace.json with required structured fields', () => {
      const requiredBugLabels = [
        'Severidade',
        'Persona',
        'Etapa',
        'Passos para Reproduzir',
        'Resultado Esperado',
        'Resultado Obtido',
        'Impacto'
      ];
      const bugSectionMatch = report.match(
        /## 4\. Catálogo de Bugs Funcionais e Bloqueios([\s\S]*?)## 5\. Propostas Concretas de Melhoria/
      );
      expect(bugSectionMatch, 'Could not isolate Section 4 (Bugs) in report').not.toBeNull();
      const bugSection = bugSectionMatch![1];

      for (const bug of trace.bugs) {
        expect(report, `Report missing bug ID "${bug.id}"`).toContain(bug.id);
        const entryRegex = new RegExp(`###\\s+\`${bug.id}\`[\\s\\S]*?(?=\\n###\\s+\`BUG-|$)`);
        const entryMatch = bugSection.match(entryRegex);
        expect(entryMatch, `Could not isolate structured section for ${bug.id}`).not.toBeNull();
        const entryBody = entryMatch![0];
        for (const label of requiredBugLabels) {
          expect(entryBody, `${bug.id} missing structured field "${label}"`).toContain(label);
        }
      }

      const uxSectionMatch = report.match(
        /## 5\. Propostas Concretas de Melhoria de UX, Clareza e Agilidade([\s\S]*?)## 6\. Guia de Auditoria Independente/
      );
      expect(uxSectionMatch, 'Could not isolate Section 5 (UX) in report').not.toBeNull();
      const uxSection = uxSectionMatch![1];

      for (const ux of trace.uxFrictions) {
        expect(report, `Report missing UX ID "${ux.id}"`).toContain(ux.id);
        const entryRegex = new RegExp(`###\\s+\`${ux.id}\`[\\s\\S]*?(?=\\n###\\s+\`UX-|$)`);
        const entryMatch = uxSection.match(entryRegex);
        expect(entryMatch, `Could not isolate structured section for ${ux.id}`).not.toBeNull();
        const entryBody = entryMatch![0];
        expect(
          entryBody,
          `${ux.id} missing structured field "Atrito Observado" or "Ponto de Atrito"`
        ).toMatch(/Ponto de Atrito|Atrito Observado/);
        expect(entryBody, `${ux.id} missing structured field "Proposta"`).toContain('Proposta');
        expect(entryBody, `${ux.id} missing structured field "Justificativa"`).toContain('Justificativa');
      }
    });

    it('does not reference production URL omnihomecare.vercel.app as an executed target', () => {
      const lines = report.split(/\r?\n/);
      const prodLines = lines.filter((line) => line.includes(FORBIDDEN_PROD_HOST));
      for (const line of prodLines) {
        expect(
          line,
          `Production host ${FORBIDDEN_PROD_HOST} must only appear in explicit prohibition notes, not as an executed target: "${line}"`
        ).toMatch(/nunca|jamais|proibid|sem\s+(?:nunca\s+)?apontar|não\s+(?:executar|apontar|tocar|usar|alterad)|evitar|intocad/i);
      }
    });
  });
});
