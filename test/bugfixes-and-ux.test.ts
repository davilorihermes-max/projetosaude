import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  isSecretaryUser,
  isTherapistRestrictedUser,
  canAccessClinicalRecords,
  isOperationalManagerUser
} from '../src/lib/patientAccess.js';
// @ts-expect-error -- JS helper module without declaration file
import { isScaleAppointment, getAppointmentOrigin } from '../src/lib/appointmentOrigin.js';
import { parseClinicalVoiceNote } from '../src/services/clinicalVoiceParser.js';

const ROOT_DIR = path.resolve(process.cwd());
const readSource = (relativePath: string) =>
  fs.readFileSync(path.join(ROOT_DIR, relativePath), 'utf8');

describe('BUG-01 / UX-05 - Controle de acesso SECRETARY em patientAccess.ts', () => {
  it('classifica SECRETARY corretamente sem restringir como terapeuta e bloqueando prontuário clínico', () => {
    const secretary = { id: 'sec-1', role: 'SECRETARY', email: 'sec@omnihome.med.br' };
    const secretaryLower = { id: 'sec-2', role: 'secretary' };
    const admin = { id: 'adm-1', role: 'ADMIN' };
    const professional = { id: 'pro-1', role: 'PROFESSIONAL' };

    expect(isSecretaryUser(secretary)).toBe(true);
    expect(isSecretaryUser(secretaryLower)).toBe(true);
    expect(isSecretaryUser(admin)).toBe(false);
    expect(isSecretaryUser(professional)).toBe(false);
    expect(isSecretaryUser(null)).toBe(false);

    expect(isTherapistRestrictedUser(secretary)).toBe(false);
    expect(isTherapistRestrictedUser(admin)).toBe(false);
    expect(isTherapistRestrictedUser(professional)).toBe(true);
    expect(isTherapistRestrictedUser(null)).toBe(false);

    expect(canAccessClinicalRecords(secretary)).toBe(false);
    expect(canAccessClinicalRecords(secretaryLower)).toBe(false);
    expect(canAccessClinicalRecords(admin)).toBe(true);
    expect(canAccessClinicalRecords(professional)).toBe(true);
    expect(canAccessClinicalRecords(null)).toBe(false);

    expect(isOperationalManagerUser(secretary)).toBe(true);
    expect(isOperationalManagerUser(admin)).toBe(true);
    expect(isOperationalManagerUser(professional)).toBe(false);
    expect(isOperationalManagerUser(null)).toBe(false);
  });
});

describe('UX-02 - Origem de atendimento (appointmentOrigin.js)', () => {
  it('identifica sessões originadas da Escala Clínica', () => {
    expect(isScaleAppointment({ id: 'apt-1', notes: '[ESCALA] Sessão recorrente' })).toBe(true);
    expect(getAppointmentOrigin({ id: 'apt-1', notes: '[ESCALA] Sessão recorrente' })).toBe('scale');

    expect(isScaleAppointment({ id: 'apt-plan-12345', notes: '' })).toBe(true);
    expect(getAppointmentOrigin({ id: 'apt-plan-12345' })).toBe('scale');

    expect(isScaleAppointment({ id: 'apt-2', notes: 'Plano Terapêutico: Fisioterapia Motora' })).toBe(true);
    expect(getAppointmentOrigin({ id: 'apt-2', notes: 'Plano Terapêutico: Fisioterapia Motora' })).toBe('scale');

    expect(isScaleAppointment({ id: 'apt-3', origin: 'scale' })).toBe(true);
    expect(getAppointmentOrigin({ id: 'apt-3', origin: 'scale' })).toBe('scale');

    expect(isScaleAppointment({ id: 'apt-4', isPlannedScale: true })).toBe(true);
    expect(getAppointmentOrigin({ id: 'apt-4', isPlannedScale: true })).toBe('scale');

    expect(isScaleAppointment({ id: 'apt-5', accessNotes: 'Gerada pela escala mensal automatizada' })).toBe(true);
  });

  it('identifica sessões avulsas e entradas nulas corretamente', () => {
    expect(isScaleAppointment({ id: 'apt-adhoc-1', notes: 'Atendimento particular urgente' })).toBe(false);
    expect(getAppointmentOrigin({ id: 'apt-adhoc-1', notes: 'Atendimento particular urgente' })).toBe('adhoc');

    expect(isScaleAppointment({ id: 'apt-99', origin: 'adhoc', isPlannedScale: false, notes: '' })).toBe(false);
    expect(getAppointmentOrigin({ id: 'apt-99', origin: 'adhoc' })).toBe('adhoc');

    expect(isScaleAppointment(null)).toBe(false);
    expect(getAppointmentOrigin(undefined)).toBe('adhoc');
  });
});

describe('BUG-05 - Parser SOAP de voz sem truncamento de palavras', () => {
  it('mantém a frase "no momento da abordagem inicial" intacta e usa word boundaries', () => {
    const parsed = parseClinicalVoiceNote(
      'Paciente Carlos estável, lúcido, sem dor, SpO2 97%, PA 120 por 80, FC 78, afebril. Realizado mobilização de membros e alongamento.',
      { patientName: 'Carlos' }
    );

    expect(parsed.subjective).toContain('no momento da abordagem inicial');
    expect(parsed.subjective).not.toContain('no ... omento');
    expect(parsed.subjective).not.toMatch(/\.\.\.\s*omento/);
    expect(parsed.vitals.oxygenSaturation).toBe(97);
    expect(parsed.vitals.bloodPressure).toBe('120/80');
    expect(parsed.vitals.heartRate).toBe(78);
    expect(parsed.vitals.temperature).toBe(36.5);
    expect(parsed.plan).toContain('mobilização');
    expect(parsed.plan).toContain('Alongamentos');

    const parserSrc = readSource('src/services/clinicalVoiceParser.ts');
    expect(parserSrc).toContain('\\b(?:saturacao|saturando|spo2)');
    expect(parserSrc).toContain('\\b(?:pa|pressao');
    expect(parserSrc).toContain('\\b(?:conduta|realizado|feito|plano|procedimentos?)');
  });

  it('extrai conduta explícita sem cortar palavras no meio', () => {
    const parsed = parseClinicalVoiceNote(
      'Paciente estável. Conduta: exercícios leves de respiração diafragmática em domicílio.'
    );
    expect(parsed.plan).toContain('exercícios leves de respiração diafragmática em domicílio');
  });
});

describe('Contratos estáticos/estruturais de BUG-02..BUG-08 e UX-01..UX-06', () => {
  it('BUG-03 & UX-04: LoginModal com atalhos reais, sem Doc@2026 e cadastro em 2 passos', () => {
    const loginModal = readSource('src/components/LoginModal.jsx');

    // BUG-03
    expect(loginModal).not.toContain('lucas.silveira@omnihome.med.br');
    expect(loginModal).toContain('gabriel.vasconcellos@omnihome.med.br');
    expect(loginModal).toContain('Dr. Gabriel Vasconcellos Silva');
    expect(loginModal).toContain('CREFITO-2/ES 14.820-F');
    expect(loginModal).toContain('Dr. Felipe Brandão Moura');
    expect(loginModal).toContain('CREFITO-2/ES 22.340-F');

    // UX-04
    expect(loginModal).not.toContain('Doc@2026');
    expect(loginModal).not.toContain("passwordToUse = 'DoctorPassword123!'");
    expect(loginModal).toContain('Passo {registerStep} de 2');
    expect(loginModal).toContain('getPasswordChecks');
    expect(loginModal).toContain('Continuar para Endereço (Opcional)');
    expect(loginModal).toContain('Concluir Cadastro Agora');
  });

  it('BUG-04: MonthlyScalePlannerView e MonthlyFinancialSettlementView sem mês/ano 2026-10 hardcoded', () => {
    const planner = readSource('src/components/MonthlyScalePlannerView.jsx');
    const finance = readSource('src/components/MonthlyFinancialSettlementView.jsx');

    expect(planner).not.toContain("'2026-10'");
    expect(planner).not.toContain('"2026-10"');

    expect(finance).not.toContain('useState(10)');
    expect(finance).not.toContain('useState(2026)');
    expect(finance).not.toContain("'2026-10-01'");
    expect(finance).toContain('new Date().getFullYear()');
    expect(finance).toContain('new Date().getMonth() + 1');
  });

  it('BUG-07: MonthlyScalePlannerView evita duplo commit com syncToAgenda: false e guarda isCommitting', () => {
    const planner = readSource('src/components/MonthlyScalePlannerView.jsx');

    expect(planner).toContain('syncToAgenda: false');
    expect(planner).toContain('isCommitting');
    expect(planner).toContain('handleSaveScaleExplicitly({ syncToAgenda: false })');
  });

  it('BUG-08: NewAppointmentModal envia _persistedInCloud: true e App.jsx evita duplo POST', () => {
    const newAptModal = readSource('src/components/NewAppointmentModal.jsx');
    const appJsx = readSource('src/App.jsx');

    expect(newAptModal).toContain('_persistedInCloud: true');
    expect(newAptModal).toContain('updateDetails: true');
    expect(newAptModal).toContain('Remarcar Atendimento');

    expect(appJsx).toContain('if (newApt._persistedInCloud)');
  });

  it('BUG-02: NewPatientModal exibe erro e não fecha; App.jsx só atualiza estado após res.ok', () => {
    const newPatientModal = readSource('src/components/NewPatientModal.jsx');
    const appJsx = readSource('src/App.jsx');

    expect(newPatientModal).toContain('submitError');
    expect(newPatientModal).toContain('result.success === false');
    expect(newPatientModal).toContain('setSaving');

    const savePatientIdx = appJsx.indexOf('const handleSavePatient = async');
    expect(savePatientIdx).toBeGreaterThan(-1);
    const savePatientBlock = appJsx.slice(savePatientIdx, savePatientIdx + 3600);
    const postIdx = savePatientBlock.indexOf('/api/scheduler/patients');
    const notOkIdx = savePatientBlock.indexOf('if (!res.ok)');
    const setPatientsIdx = savePatientBlock.indexOf('setPatients(');
    expect(postIdx).toBeGreaterThan(-1);
    expect(notOkIdx).toBeGreaterThan(postIdx);
    expect(setPatientsIdx).toBeGreaterThan(notOkIdx);
  });

  it('BUG-05: clinicalEvolutionsStore, endpoints GET/POST /evolutions e sincronização em App.jsx', () => {
    const store = readSource('src/lib/clinicalEvolutionsStore.ts');
    const schedulerRoutes = readSource('src/routes/scheduler.routes.ts');
    const appJsx = readSource('src/App.jsx');

    expect(store).toContain('listClinicalEvolutions');
    expect(store).toContain('saveClinicalEvolution');
    expect(store).toContain('clinical_evolutions_store');

    expect(schedulerRoutes).toMatch(/app\.get[\s\S]{0,120}'\/evolutions'/);
    expect(schedulerRoutes).toMatch(/app\.post[\s\S]{0,120}'\/evolutions'/);
    expect(schedulerRoutes).toContain('access.isSecretary');

    expect(appJsx).toContain('/api/scheduler/evolutions');
    expect(appJsx).toContain('canAccessClinicalRecords');
  });

  it('BUG-06: auth.routes.ts bloqueia role privilegiada (403), PUT /profile e /professionals exigem auth/ADMIN', () => {
    const authRoutes = readSource('src/routes/auth.routes.ts');
    const schedulerRoutes = readSource('src/routes/scheduler.routes.ts');

    // POST /register bloqueia role != PROFESSIONAL para não-ADMIN com 403
    expect(authRoutes).toContain("normalizedRole !== 'PROFESSIONAL' && !isAdminCaller");
    expect(authRoutes).toContain('return reply.status(403)');

    // PUT /profile exige authenticate
    expect(authRoutes).toMatch(/app\.put[\s\S]{0,120}'\/profile'[\s\S]{0,120}preHandler:\s*\[authenticate\]/);
    expect(authRoutes).not.toContain('firstProf');

    // /professionals exige authenticate / requireRole('ADMIN')
    expect(schedulerRoutes).toContain("app.get('/professionals', { preHandler: [authenticate] }");
    expect(schedulerRoutes).toMatch(/'\/professionals',\s*\{\s*preHandler:\s*\[authenticate,\s*requireRole\('ADMIN'\)\]/);
    expect(schedulerRoutes).toMatch(/'\/professionals\/:id',\s*\{\s*preHandler:\s*\[authenticate,\s*requireRole\('ADMIN',\s*'PROFESSIONAL'\)\]/);
    expect(schedulerRoutes).toMatch(/'\/professionals\/:id',\s*\{\s*preHandler:\s*\[authenticate,\s*requireRole\('ADMIN'\)\]/);
  });

  it('UX-01: MonthlyScalePlannerView possui modo Escala Rápida (3 Passos)', () => {
    const planner = readSource('src/components/MonthlyScalePlannerView.jsx');
    expect(planner).toContain('Escala Rápida (3 Passos)');
    expect(planner).toContain('Opções Avançadas (Completo)');
  });

  it('UX-02: Dashboard, ScheduleView e MobileAppView exibem selos Escala Clínica / Avulso e botão Remarcar', () => {
    for (const file of [
      'src/components/Dashboard.jsx',
      'src/components/ScheduleView.jsx',
      'src/components/MobileAppView.jsx'
    ]) {
      const content = readSource(file);
      expect(content).toContain('getAppointmentOrigin');
      expect(content).toContain('Escala Clínica');
      expect(content).toContain('Avulso');
      expect(content).toContain('Remarcar');
    }
  });

  it('UX-03: MonthlyFinancialSettlementView possui banner de sessões sem check-in', () => {
    const finance = readSource('src/components/MonthlyFinancialSettlementView.jsx');
    expect(finance).toContain('unchecked-sessions-banner');
    expect(finance).toContain('uncheckedScheduledCount');
    expect(finance).toContain('Conferir e incluir na prévia');
  });

  it('UX-05: Header e Sidebar exibem modo Secretária Operacional', () => {
    const header = readSource('src/components/Header.jsx');
    const sidebar = readSource('src/components/Sidebar.jsx');
    expect(header).toContain('Operando em nome de:');
    expect(sidebar).toContain('Secretária Operacional');
  });

  it('UX-06: VoiceEvolutionModal possui formatProfessionalHeading e banner de microfone indisponível', () => {
    const voiceModal = readSource('src/components/VoiceEvolutionModal.jsx');
    expect(voiceModal).toContain('export function formatProfessionalHeading');
    expect(voiceModal).toContain('Microfone indisponível');
    expect(voiceModal).toContain('saveError');
  });
});
