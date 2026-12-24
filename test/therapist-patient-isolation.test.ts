// test/therapist-patient-isolation.test.ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { FastifyInstance } from 'fastify';
import bcrypt from 'bcryptjs';
import { buildServer } from '../src/main.js';
import { prisma } from '../src/lib/prisma.js';
import {
  isAdminUser,
  isTherapistRestrictedUser,
  resolveUserProfessionalId,
  filterPatientsForProfessional,
  filterAppointmentsForProfessional,
  filterEvolutionsForPatients,
  filterMonthlyScaleStateForProfessional
} from '../src/lib/patientAccess.js';

describe('Therapist Patient Isolation - Unit Helpers', () => {
  it('identifies ADMIN vs restricted therapist users accurately', () => {
    expect(isAdminUser({ role: 'ADMIN' })).toBe(true);
    expect(isAdminUser({ role: 'PROFESSIONAL' })).toBe(false);
    expect(isAdminUser(null)).toBe(false);

    expect(isTherapistRestrictedUser({ role: 'PROFESSIONAL' })).toBe(true);
    expect(isTherapistRestrictedUser({ role: 'ADMIN' })).toBe(false);
    expect(isTherapistRestrictedUser(null)).toBe(false);
  });

  it('resolves professional ID from user object or doctors list', () => {
    expect(resolveUserProfessionalId({ professional: { id: 'prof-1' } })).toBe('prof-1');
    expect(resolveUserProfessionalId({ professionalId: 'prof-2' })).toBe('prof-2');
    expect(
      resolveUserProfessionalId(
        { id: 'user-3', email: 'dr3@test.com' },
        [{ id: 'prof-3', userId: 'user-3', email: 'dr3@test.com' }]
      )
    ).toBe('prof-3');
    expect(resolveUserProfessionalId(null, [])).toBeNull();
  });

  it('filters patients strictly to Care Team members and non-cancelled appointments', () => {
    const patients = [
      { id: 'p-1', careTeamMembers: [{ professionalId: 'prof-a', active: true }] },
      { id: 'p-2', careTeamMembers: [{ professionalId: 'prof-b', active: true }] },
      { id: 'p-3', careTeamMembers: [{ professionalId: 'prof-a', active: false }] },
      { id: 'p-4', careTeamProfessionalIds: [] },
      { id: 'p-5', careTeamProfessionalIds: [] }
    ];
    const appointments = [
      { patientId: 'p-4', doctorId: 'prof-a', status: 'scheduled' },
      { patientId: 'p-5', doctorId: 'prof-a', status: 'cancelled' },
      { patientId: 'p-2', doctorId: 'prof-b', status: 'completed' }
    ];

    const visibleForA = filterPatientsForProfessional('prof-a', patients, appointments);
    expect(visibleForA.map((p) => p.id)).toEqual(['p-1', 'p-4']);

    const visibleForB = filterPatientsForProfessional('prof-b', patients, appointments);
    expect(visibleForB.map((p) => p.id)).toEqual(['p-2']);

    expect(filterPatientsForProfessional(null, patients, appointments)).toEqual([]);
    expect(filterPatientsForProfessional('all', patients, appointments)).toEqual([]);
  });

  it('filters appointments, evolutions, and monthly scale state to a single therapist', () => {
    const appointments = [
      { id: 'a1', patientId: 'p-1', doctorId: 'prof-a', status: 'scheduled' },
      { id: 'a2', patientId: 'p-2', doctorId: 'prof-b', status: 'scheduled' }
    ];
    expect(filterAppointmentsForProfessional('prof-a', appointments).map((a) => a.id)).toEqual(['a1']);

    const evolutions = [
      { id: 'e1', patientId: 'p-1' },
      { id: 'e2', patientId: 'p-2' }
    ];
    expect(filterEvolutionsForPatients(new Set(['p-1']), evolutions).map((e) => e.id)).toEqual(['e1']);

    const filteredScale = filterMonthlyScaleStateForProfessional(
      {
        selectedMonth: '2026-10',
        patientsWithDemands: [{ patientId: 'p-1' }, { patientId: 'p-2' }],
        careTeams: [
          { patientId: 'p-1', professionalIds: ['prof-a'] },
          { patientId: 'p-2', professionalIds: ['prof-b'] }
        ],
        fixedAppointments: [
          { id: 'f1', patientId: 'p-1', professionalId: 'prof-a' },
          { id: 'f2', patientId: 'p-2', professionalId: 'prof-b' }
        ],
        scaleResult: {
          plannedSessions: [
            { id: 's1', patientId: 'p-1', professionalId: 'prof-a' },
            { id: 's2', patientId: 'p-2', professionalId: 'prof-b' }
          ],
          bottlenecks: [{ patientId: 'p-1' }, { patientId: 'p-2' }],
          patientCoverages: [{ patientId: 'p-1' }, { patientId: 'p-2' }]
        }
      },
      'prof-a',
      new Set(['p-1'])
    );

    expect(filteredScale?.patientsWithDemands).toHaveLength(1);
    expect(filteredScale?.patientsWithDemands[0].patientId).toBe('p-1');
    expect(filteredScale?.fixedAppointments).toHaveLength(1);
    expect(filteredScale?.scaleResult?.plannedSessions).toHaveLength(1);
    expect(filteredScale?.scaleResult?.plannedSessions[0].id).toBe('s1');
  });
});

describe('Therapist Patient Isolation - HTTP API & DB Integration', () => {
  let server: FastifyInstance;
  const ts = Date.now();
  const createdUserEmails: string[] = [];
  const createdPatientIds: string[] = [];
  const createdAppointmentIds: string[] = [];

  let adminToken: string;
  let therapistAToken: string;
  let therapistBToken: string;

  let profAId: string;
  let profBId: string;

  let patient1Id: string; // Only Therapist A
  let patient2Id: string; // Only Therapist B
  let patient3Id: string; // Shared between A and B
  let aptAId: string;
  let aptBId: string;

  beforeAll(async () => {
    server = buildServer();
    await server.ready();

    const passHash = await bcrypt.hash('IsolationTest123!', 10);

    const adminEmail = `iso.admin.${ts}@omnisaude.com.br`;
    const profAEmail = `iso.therapist.a.${ts}@omnisaude.com.br`;
    const profBEmail = `iso.therapist.b.${ts}@omnisaude.com.br`;
    createdUserEmails.push(adminEmail, profAEmail, profBEmail);

    const adminUser = await prisma.user.create({
      data: {
        name: 'Admin Isolamento',
        email: adminEmail,
        passwordHash: passHash,
        role: 'ADMIN'
      }
    });

    const userA = await prisma.user.create({
      data: {
        name: 'Terapeuta Alfa Teste',
        email: profAEmail,
        passwordHash: passHash,
        role: 'PROFESSIONAL',
        professional: {
          create: {
            crm: 'CREFITO-2/ES 10.001-F',
            specialty: 'Fisioterapia Motora',
            latitude: -20.3012,
            longitude: -40.2925
          }
        }
      },
      include: { professional: true }
    });
    profAId = userA.professional!.id;

    const userB = await prisma.user.create({
      data: {
        name: 'Terapeuta Beta Teste',
        email: profBEmail,
        passwordHash: passHash,
        role: 'PROFESSIONAL',
        professional: {
          create: {
            crm: 'CREFITO-2/ES 10.002-F',
            specialty: 'Fisioterapia Respiratória',
            latitude: -20.3155,
            longitude: -40.2915
          }
        }
      },
      include: { professional: true }
    });
    profBId = userB.professional!.id;

    const randSuffix = String(ts).slice(-3);
    const p1 = await prisma.patient.create({
      data: {
        name: 'Paciente Exclusivo Alfa',
        cpf: `701.${randSuffix}.101-11`,
        latitude: -20.302,
        longitude: -40.293,
        address: 'Rua Alfa, 10 - Vitória - ES',
        careTeamMembers: {
          create: { professionalId: profAId, role: 'PRIMARY_CARE', active: true }
        }
      }
    });
    patient1Id = p1.id;

    const p2 = await prisma.patient.create({
      data: {
        name: 'Paciente Exclusivo Beta',
        cpf: `702.${randSuffix}.202-22`,
        latitude: -20.316,
        longitude: -40.292,
        address: 'Rua Beta, 20 - Vitória - ES',
        careTeamMembers: {
          create: { professionalId: profBId, role: 'PRIMARY_CARE', active: true }
        }
      }
    });
    patient2Id = p2.id;

    const p3 = await prisma.patient.create({
      data: {
        name: 'Paciente Compartilhado Alfa Beta',
        cpf: `703.${randSuffix}.303-33`,
        latitude: -20.31,
        longitude: -40.295,
        address: 'Rua Compartilhada, 30 - Vitória - ES',
        careTeamMembers: {
          create: [
            { professionalId: profAId, role: 'PRIMARY_CARE', active: true },
            { professionalId: profBId, role: 'SPECIALIST', active: true }
          ]
        }
      }
    });
    patient3Id = p3.id;
    createdPatientIds.push(patient1Id, patient2Id, patient3Id);

    const aptA = await prisma.appointment.create({
      data: {
        professionalId: profAId,
        patientId: patient1Id,
        scheduledTime: new Date('2026-11-10T09:00:00.000Z'),
        durationMinutes: 45,
        status: 'SCHEDULED'
      }
    });
    aptAId = aptA.id;

    const aptB = await prisma.appointment.create({
      data: {
        professionalId: profBId,
        patientId: patient2Id,
        scheduledTime: new Date('2026-11-10T10:00:00.000Z'),
        durationMinutes: 45,
        status: 'SCHEDULED'
      }
    });
    aptBId = aptB.id;
    createdAppointmentIds.push(aptAId, aptBId);

    adminToken = server.jwt.sign({ userId: adminUser.id, role: 'ADMIN' }, { expiresIn: '1h' });
    therapistAToken = server.jwt.sign({ userId: userA.id, role: 'PROFESSIONAL' }, { expiresIn: '1h' });
    therapistBToken = server.jwt.sign({ userId: userB.id, role: 'PROFESSIONAL' }, { expiresIn: '1h' });
  }, 20000);

  afterAll(async () => {
    await prisma.appointment.deleteMany({
      where: {
        OR: [
          { id: { in: createdAppointmentIds } },
          { patientId: { in: createdPatientIds } },
          { professional: { user: { email: { in: createdUserEmails } } } }
        ]
      }
    });
    await prisma.careTeamMember.deleteMany({
      where: {
        OR: [
          { patientId: { in: createdPatientIds } },
          { professional: { user: { email: { in: createdUserEmails } } } }
        ]
      }
    });
    await prisma.contextualPrice.deleteMany({
      where: {
        professional: { user: { email: { in: createdUserEmails } } }
      }
    });
    await prisma.patient.deleteMany({ where: { id: { in: createdPatientIds } } });
    await prisma.professional.deleteMany({
      where: { user: { email: { in: createdUserEmails } } }
    });
    await prisma.user.deleteMany({ where: { email: { in: createdUserEmails } } });
    await server.close();
  }, 20000);

  it('blocks unauthenticated access to patient and schedule endpoints (401)', async () => {
    const endpoints = [
      { method: 'GET' as const, url: '/api/scheduler/patients' },
      { method: 'GET' as const, url: '/api/scheduler/appointments' },
      { method: 'GET' as const, url: '/api/scheduler/schedule' },
      { method: 'GET' as const, url: '/api/scheduler/fixed-appointments' },
      { method: 'GET' as const, url: '/api/scheduler/cloud-state/monthly_scale_state' },
      { method: 'GET' as const, url: '/api/scheduler/cloud-state/patients_extended_metadata' },
      { method: 'GET' as const, url: `/api/scheduler/cloud-state/pricing_rules_${profAId}` },
      { method: 'POST' as const, url: '/api/scheduler/professionals' }
    ];

    for (const ep of endpoints) {
      const res = await server.inject({ method: ep.method, url: ep.url });
      expect(res.statusCode).toBe(401);
    }
  });

  it('returns ONLY Therapist A patients on GET /api/scheduler/patients (even if querying profBId)', async () => {
    const res = await server.inject({
      method: 'GET',
      url: `/api/scheduler/patients?professionalId=${profBId}`,
      headers: { Authorization: `Bearer ${therapistAToken}` }
    });

    expect(res.statusCode).toBe(200);
    const ids = res.json().patients.map((p: any) => p.id);
    expect(ids).toContain(patient1Id);
    expect(ids).toContain(patient3Id);
    expect(ids).not.toContain(patient2Id);
  });

  it('returns ONLY Therapist B patients on GET /api/scheduler/patients', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/api/scheduler/patients',
      headers: { Authorization: `Bearer ${therapistBToken}` }
    });

    expect(res.statusCode).toBe(200);
    const ids = res.json().patients.map((p: any) => p.id);
    expect(ids).toContain(patient2Id);
    expect(ids).toContain(patient3Id);
    expect(ids).not.toContain(patient1Id);
  });

  it('allows ADMIN to view all clinic patients', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/api/scheduler/patients',
      headers: { Authorization: `Bearer ${adminToken}` }
    });

    expect(res.statusCode).toBe(200);
    const ids = res.json().patients.map((p: any) => p.id);
    expect(ids).toContain(patient1Id);
    expect(ids).toContain(patient2Id);
    expect(ids).toContain(patient3Id);
  });

  it('scopes GET /appointments and GET /schedule strictly to the authenticated therapist', async () => {
    const aptRes = await server.inject({
      method: 'GET',
      url: `/api/scheduler/appointments?professionalId=${profBId}`,
      headers: { Authorization: `Bearer ${therapistAToken}` }
    });
    expect(aptRes.statusCode).toBe(200);
    const aptIds = aptRes.json().appointments.map((a: any) => a.id);
    expect(aptIds).toContain(aptAId);
    expect(aptIds).not.toContain(aptBId);

    const schedRes = await server.inject({
      method: 'GET',
      url: `/api/scheduler/schedule?professionalId=${profBId}`,
      headers: { Authorization: `Bearer ${therapistAToken}` }
    });
    expect(schedRes.statusCode).toBe(200);
    const schedIds = schedRes.json().appointments.map((a: any) => a.id);
    expect(schedIds).toContain(aptAId);
    expect(schedIds).not.toContain(aptBId);
  });

  it('forbids Therapist A from editing/deleting Therapist B patients, appointments, or cloud financial keys', async () => {
    const editRes = await server.inject({
      method: 'POST',
      url: '/api/scheduler/patients',
      headers: { Authorization: `Bearer ${therapistAToken}` },
      payload: {
        id: patient2Id,
        name: 'Tentativa Invasao Beta'
      }
    });
    expect(editRes.statusCode).toBe(403);

    const deletePatRes = await server.inject({
      method: 'DELETE',
      url: `/api/scheduler/patients/${patient2Id}`,
      headers: { Authorization: `Bearer ${therapistAToken}` }
    });
    expect(deletePatRes.statusCode).toBe(403);

    const evalRes = await server.inject({
      method: 'POST',
      url: '/api/scheduler/evaluate',
      headers: { Authorization: `Bearer ${therapistAToken}` },
      payload: {
        professionalId: profBId,
        patientId: patient2Id,
        proposedTime: '2026-11-11T14:00:00.000Z'
      }
    });
    expect(evalRes.statusCode).toBe(403);

    const patchAptRes = await server.inject({
      method: 'PATCH',
      url: `/api/scheduler/appointments/${aptBId}/status`,
      headers: { Authorization: `Bearer ${therapistAToken}` },
      payload: { status: 'COMPLETED' }
    });
    expect(patchAptRes.statusCode).toBe(403);

    const delAptRes = await server.inject({
      method: 'DELETE',
      url: `/api/scheduler/appointments/${aptBId}`,
      headers: { Authorization: `Bearer ${therapistAToken}` }
    });
    expect(delAptRes.statusCode).toBe(403);

    const otherPricingState = await server.inject({
      method: 'GET',
      url: `/api/scheduler/cloud-state/pricing_rules_${profBId}`,
      headers: { Authorization: `Bearer ${therapistAToken}` }
    });
    expect(otherPricingState.statusCode).toBe(403);

    const rawMetaRes = await server.inject({
      method: 'GET',
      url: '/api/scheduler/cloud-state/patients_extended_metadata',
      headers: { Authorization: `Bearer ${therapistAToken}` }
    });
    expect(rawMetaRes.statusCode).toBe(403);
  });

  it('does NOT auto-link newly registered or created therapists to existing patients', async () => {
    const newRegEmail = `iso.newreg.${ts}@omnisaude.com.br`;
    const newDirectEmail = `iso.newdirect.${ts}@omnisaude.com.br`;
    createdUserEmails.push(newRegEmail, newDirectEmail);

    const regRes = await server.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        name: 'Terapeuta Recem Chegado',
        email: newRegEmail,
        password: 'DoctorPassword123!',
        profession: 'Fisioterapia',
        councilNumber: 'CREFITO-2/ES 77.777-F',
        linkToCareTeams: true
      }
    });
    expect(regRes.statusCode).toBe(201);
    const newRegToken = regRes.json().token;

    const regPatientsRes = await server.inject({
      method: 'GET',
      url: '/api/scheduler/patients',
      headers: { Authorization: `Bearer ${newRegToken}` }
    });
    expect(regPatientsRes.statusCode).toBe(200);
    expect(regPatientsRes.json().patients).toHaveLength(0);

    const createProfRes = await server.inject({
      method: 'POST',
      url: '/api/scheduler/professionals',
      headers: { Authorization: `Bearer ${adminToken}` },
      payload: {
        name: 'Terapeuta Direto Novo',
        email: newDirectEmail,
        password: 'DoctorPassword123!',
        profession: 'Fisioterapia'
      }
    });
    expect(createProfRes.statusCode).toBe(201);

    const loginDirect = await server.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: newDirectEmail, password: 'DoctorPassword123!' }
    });
    expect(loginDirect.statusCode).toBe(200);

    const directPatientsRes = await server.inject({
      method: 'GET',
      url: '/api/scheduler/patients',
      headers: { Authorization: `Bearer ${loginDirect.json().token}` }
    });
    expect(directPatientsRes.statusCode).toBe(200);
    expect(directPatientsRes.json().patients).toHaveLength(0);
  }, 20000);

  it('links a newly created patient by Therapist A ONLY to Therapist A (not Therapist B)', async () => {
    const createRes = await server.inject({
      method: 'POST',
      url: '/api/scheduler/patients',
      headers: { Authorization: `Bearer ${therapistAToken}` },
      payload: {
        name: 'Novo Paciente Exclusivo Alfa',
        address: 'Rua Nova Alfa, 50 - Vitória - ES'
      }
    });
    expect(createRes.statusCode).toBe(201);
    const createdPatId = createRes.json().patient.id;
    createdPatientIds.push(createdPatId);

    const listA = await server.inject({
      method: 'GET',
      url: '/api/scheduler/patients',
      headers: { Authorization: `Bearer ${therapistAToken}` }
    });
    expect(listA.json().patients.map((p: any) => p.id)).toContain(createdPatId);

    const listB = await server.inject({
      method: 'GET',
      url: '/api/scheduler/patients',
      headers: { Authorization: `Bearer ${therapistBToken}` }
    });
    expect(listB.json().patients.map((p: any) => p.id)).not.toContain(createdPatId);
  });
});
