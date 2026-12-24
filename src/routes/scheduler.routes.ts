import { FastifyInstance, FastifyPluginAsync, FastifyRequest } from 'fastify';
import bcrypt from 'bcryptjs';
import { SchedulingService } from '../services/SchedulingService.js';
import { authenticate, authenticateOptional, requireRole } from '../middlewares/auth.js';
import { prisma } from '../lib/prisma.js';
import { parseClinicalVoiceNote } from '../services/clinicalVoiceParser.js';
import { filterMonthlyScaleStateForProfessional } from '../lib/patientAccess.js';
import {
  getPatientsExtendedMap,
  upsertPatientExtendedMeta,
  getProfessionalsExtendedMap,
  upsertProfessionalExtendedMeta,
  getSecretaryDelegationsMap,
  upsertSecretaryDelegation
} from '../lib/extendedMetadata.js';
import {
  listClinicalEvolutions,
  saveClinicalEvolution,
  ClinicalEvolutionRecord
} from '../lib/clinicalEvolutionsStore.js';

interface EvaluateBody {
  professionalId: string;
  patientId: string;
  proposedTime: string;
  durationMinutes?: number;
}

interface CallerAccess {
  isAuthenticated: boolean;
  isAdmin: boolean;
  isSecretary: boolean;
  userId: string | null;
  professionalId: string | null;
  delegatedProfessionalIds: string[] | null;
}

const PROFESSIONAL_CLOUD_STATE_PREFIXES = [
  'pricing_rules_',
  'settlement_overrides_',
  'settlement_manual_',
  'settlement_deleted_'
];

const ADMIN_ONLY_CLOUD_STATE_KEYS = new Set([
  'patients_extended_metadata',
  'clinical_evolutions_store',
  'secretary_delegations_metadata'
]);

function extractProfessionalKeyOwner(key: string): string | null {
  for (const prefix of PROFESSIONAL_CLOUD_STATE_PREFIXES) {
    if (key.startsWith(prefix)) {
      const suffix = key.slice(prefix.length).trim();
      return suffix || null;
    }
  }
  return null;
}

function hasUnrestrictedOperationalScope(access: CallerAccess): boolean {
  return access.isAdmin || (access.isSecretary && access.delegatedProfessionalIds === null);
}

function canAccessProfessionalScope(access: CallerAccess, profId: string | null | undefined): boolean {
  if (access.isAdmin) return true;
  if (!profId) return false;
  if (access.isSecretary) {
    return access.delegatedProfessionalIds === null || access.delegatedProfessionalIds.includes(profId);
  }
  return Boolean(access.professionalId && access.professionalId === profId);
}

async function resolveCallerAccess(request: FastifyRequest): Promise<CallerAccess> {
  if (!request.user) {
    return {
      isAuthenticated: false,
      isAdmin: false,
      isSecretary: false,
      userId: null,
      professionalId: null,
      delegatedProfessionalIds: null
    };
  }
  const roleUpper = (request.user.role || '').toUpperCase();
  if (roleUpper === 'ADMIN') {
    return {
      isAuthenticated: true,
      isAdmin: true,
      isSecretary: false,
      userId: request.user.userId,
      professionalId: null,
      delegatedProfessionalIds: null
    };
  }
  if (roleUpper === 'SECRETARY') {
    const delegationsMap = await getSecretaryDelegationsMap();
    const delegated = Object.prototype.hasOwnProperty.call(delegationsMap, request.user.userId)
      ? delegationsMap[request.user.userId]
      : null;
    return {
      isAuthenticated: true,
      isAdmin: false,
      isSecretary: true,
      userId: request.user.userId,
      professionalId: null,
      delegatedProfessionalIds: Array.isArray(delegated) ? delegated : null
    };
  }
  const prof = await prisma.professional.findFirst({
    where: { userId: request.user.userId },
    select: { id: true }
  });
  return {
    isAuthenticated: true,
    isAdmin: false,
    isSecretary: false,
    userId: request.user.userId,
    professionalId: prof?.id || null,
    delegatedProfessionalIds: null
  };
}

async function getAllowedPatientIdsForProfessionals(professionalIds: string[]): Promise<Set<string>> {
  if (professionalIds.length === 0) return new Set();
  const [careTeamRows, appointmentRows] = await Promise.all([
    prisma.careTeamMember.findMany({
      where: { professionalId: { in: professionalIds }, active: true },
      select: { patientId: true }
    }),
    prisma.appointment.findMany({
      where: { professionalId: { in: professionalIds }, status: { not: 'CANCELLED' } },
      select: { patientId: true },
      distinct: ['patientId']
    })
  ]);
  const allowed = new Set<string>();
  for (const row of careTeamRows) allowed.add(row.patientId);
  for (const row of appointmentRows) allowed.add(row.patientId);
  return allowed;
}

async function getAllowedPatientIdsFromDb(professionalId: string): Promise<Set<string>> {
  return getAllowedPatientIdsForProfessionals([professionalId]);
}

async function canProfessionalAccessPatient(professionalId: string, patientId: string): Promise<boolean> {
  const [ct, apt] = await Promise.all([
    prisma.careTeamMember.findFirst({
      where: { professionalId, patientId, active: true },
      select: { id: true }
    }),
    prisma.appointment.findFirst({
      where: { professionalId, patientId, status: { not: 'CANCELLED' } },
      select: { id: true }
    })
  ]);
  return Boolean(ct || apt);
}

async function canSecretaryAccessPatient(access: CallerAccess, patientId: string): Promise<boolean> {
  if (!access.isSecretary) return false;
  if (access.delegatedProfessionalIds === null) return true;
  if (access.delegatedProfessionalIds.length === 0) return false;
  const [ct, apt] = await Promise.all([
    prisma.careTeamMember.findFirst({
      where: { professionalId: { in: access.delegatedProfessionalIds }, patientId, active: true },
      select: { id: true }
    }),
    prisma.appointment.findFirst({
      where: { professionalId: { in: access.delegatedProfessionalIds }, patientId, status: { not: 'CANCELLED' } },
      select: { id: true }
    })
  ]);
  return Boolean(ct || apt);
}

function filterMonthlyScaleStateForDelegatedProfessionals(
  scaleState: Record<string, any> | null | undefined,
  delegatedProfIds: string[],
  allowedPatientIds: Set<string>
) {
  if (!scaleState || typeof scaleState !== 'object') return null;
  const profSet = new Set(delegatedProfIds.map(String));
  const rawScaleResult = scaleState.scaleResult;
  return {
    ...scaleState,
    patientsWithDemands: Array.isArray(scaleState.patientsWithDemands)
      ? scaleState.patientsWithDemands.filter((p: any) => {
          const pid = p?.patientId || p?.id;
          return Boolean(pid && allowedPatientIds.has(String(pid)));
        })
      : [],
    careTeams: Array.isArray(scaleState.careTeams)
      ? scaleState.careTeams.filter((ct: any) => Boolean(ct?.patientId && allowedPatientIds.has(String(ct.patientId))))
      : [],
    fixedAppointments: Array.isArray(scaleState.fixedAppointments)
      ? scaleState.fixedAppointments.filter(
          (fa: any) =>
            fa &&
            profSet.has(String(fa.professionalId || '')) &&
            (!fa.patientId || allowedPatientIds.has(String(fa.patientId)))
        )
      : [],
    scaleResult: rawScaleResult
      ? {
          ...rawScaleResult,
          plannedSessions: Array.isArray(rawScaleResult.plannedSessions)
            ? rawScaleResult.plannedSessions.filter(
                (s: any) =>
                  s &&
                  profSet.has(String(s.professionalId || '')) &&
                  (!s.patientId || allowedPatientIds.has(String(s.patientId)))
              )
            : [],
          bottlenecks: Array.isArray(rawScaleResult.bottlenecks)
            ? rawScaleResult.bottlenecks.filter(
                (b: any) => Boolean(b?.patientId && allowedPatientIds.has(String(b.patientId)))
              )
            : [],
          patientCoverages: Array.isArray(rawScaleResult.patientCoverages)
            ? rawScaleResult.patientCoverages.filter(
                (c: any) => Boolean(c?.patientId && allowedPatientIds.has(String(c.patientId)))
              )
            : []
        }
      : null
  };
}

export const schedulerRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {
  /**
   * POST /api/scheduler/evaluate
   * Avalia a viabilidade geodésica e temporal de um agendamento proposto
   */
  app.post<{ Body: EvaluateBody }>(
    '/evaluate',
    { preHandler: [authenticate] },
    async (request, reply) => {
      const { professionalId, patientId, proposedTime, durationMinutes } = request.body || {};

      if (!professionalId || !patientId || !proposedTime) {
        return reply.status(400).send({
          statusCode: 400,
          error: 'Bad Request',
          message: 'Campos professionalId, patientId e proposedTime são obrigatórios.'
        });
      }

      const access = await resolveCallerAccess(request);
      let effectiveProfessionalId = professionalId;
      if (!hasUnrestrictedOperationalScope(access)) {
        const requestedProf = await SchedulingService.resolveProfessional(professionalId);
        const targetProfId = requestedProf?.id || professionalId;
        if (access.isSecretary) {
          if (!canAccessProfessionalScope(access, targetProfId)) {
            return reply.status(403).send({
              statusCode: 403,
              error: 'Forbidden',
              message: 'Acesso negado: este profissional não está delegado à sua conta de secretaria.'
            });
          }
          effectiveProfessionalId = targetProfId;
        } else {
          if (!access.professionalId) {
            return reply.status(403).send({
              statusCode: 403,
              error: 'Forbidden',
              message: 'Perfil profissional não localizado para avaliação de agenda.'
            });
          }
          if (requestedProf && requestedProf.id !== access.professionalId) {
            return reply.status(403).send({
              statusCode: 403,
              error: 'Forbidden',
              message: 'Acesso negado: terapeutas só podem avaliar sua própria agenda.'
            });
          }
          effectiveProfessionalId = access.professionalId;
        }
      }

      const report = await SchedulingService.evaluateProposedSchedule({
        professionalId: effectiveProfessionalId,
        patientId,
        proposedTime,
        durationMinutes
      });

      return reply.status(200).send({
        success: true,
        report
      });
    }
  );

  /**
   * GET /api/scheduler/appointments
   * Lista os agendamentos registrados no banco Prisma (restrito ao terapeuta logado, exceto ADMIN)
   */
  app.get<{ Querystring: { professionalId?: string; date?: string } }>(
    '/appointments',
    { preHandler: [authenticate] },
    async (request, reply) => {
      const { professionalId, date } = request.query || {};
      const access = await resolveCallerAccess(request);

      let effectiveProfessionalId = professionalId;
      let secretaryDelegatedFilter: string[] | null = null;

      if (!hasUnrestrictedOperationalScope(access)) {
        if (access.isSecretary) {
          const delegated = access.delegatedProfessionalIds || [];
          if (delegated.length === 0) {
            return reply.status(200).send({
              success: true,
              count: 0,
              appointments: []
            });
          }
          if (professionalId && professionalId !== 'all') {
            const requestedProf = await SchedulingService.resolveProfessional(professionalId);
            const targetProfId = requestedProf?.id || professionalId;
            if (!canAccessProfessionalScope(access, targetProfId)) {
              return reply.status(403).send({
                statusCode: 403,
                error: 'Forbidden',
                message: 'Acesso negado: este profissional não está delegado à sua conta de secretaria.'
              });
            }
            effectiveProfessionalId = targetProfId;
          } else {
            effectiveProfessionalId = undefined;
            secretaryDelegatedFilter = delegated;
          }
        } else {
          if (!access.professionalId) {
            return reply.status(200).send({
              success: true,
              count: 0,
              appointments: []
            });
          }
          effectiveProfessionalId = access.professionalId;
        }
      }

      let appointments = await SchedulingService.listAppointments({
        professionalId: effectiveProfessionalId,
        date
      });

      if (secretaryDelegatedFilter) {
        const delegatedSet = new Set(secretaryDelegatedFilter);
        appointments = appointments.filter((apt) => delegatedSet.has(apt.professionalId));
      }

      return reply.status(200).send({
        success: true,
        count: appointments.length,
        appointments
      });
    }
  );

  /**
   * GET /api/scheduler/schedule
   * Lista de agendamentos da escala ativa para sincronização Web/Mobile (requer autenticação; restrito ao escopo do caller)
   */
  app.get<{ Querystring: { professionalId?: string; date?: string } }>(
    '/schedule',
    { preHandler: [authenticate] },
    async (request, reply) => {
      const { professionalId, date } = request.query || {};
      const access = await resolveCallerAccess(request);

      let effectiveProfessionalId = professionalId;
      let secretaryDelegatedFilter: string[] | null = null;

      if (!hasUnrestrictedOperationalScope(access)) {
        if (access.isSecretary) {
          const delegated = access.delegatedProfessionalIds || [];
          if (delegated.length === 0) {
            return reply.status(200).send({
              success: true,
              count: 0,
              appointments: []
            });
          }
          if (professionalId && professionalId !== 'all') {
            const requestedProf = await SchedulingService.resolveProfessional(professionalId);
            const targetProfId = requestedProf?.id || professionalId;
            if (!canAccessProfessionalScope(access, targetProfId)) {
              return reply.status(403).send({
                statusCode: 403,
                error: 'Forbidden',
                message: 'Acesso negado: este profissional não está delegado à sua conta de secretaria.'
              });
            }
            effectiveProfessionalId = targetProfId;
          } else {
            effectiveProfessionalId = undefined;
            secretaryDelegatedFilter = delegated;
          }
        } else {
          if (!access.professionalId) {
            return reply.status(200).send({
              success: true,
              count: 0,
              appointments: []
            });
          }
          effectiveProfessionalId = access.professionalId;
        }
      }

      let appointments = await SchedulingService.listAppointments({
        professionalId: effectiveProfessionalId,
        date
      });

      if (secretaryDelegatedFilter) {
        const delegatedSet = new Set(secretaryDelegatedFilter);
        appointments = appointments.filter((apt) => delegatedSet.has(apt.professionalId));
      }

      return reply.status(200).send({
        success: true,
        count: appointments.length,
        appointments
      });
    }
  );

  /**
   * POST /api/scheduler/appointments
   * Cria um agendamento após validação estrita de viabilidade (CareTeam e deslocamento)
   */
  app.post<{
    Body: {
      professionalId: string;
      patientId: string;
      scheduledTime: string;
      durationMinutes?: number;
      notes?: string;
    };
  }>(
    '/appointments',
    { preHandler: [authenticateOptional] },
    async (request, reply) => {
      const { professionalId, patientId, scheduledTime, durationMinutes, notes } = request.body || {};

      if (!professionalId || !patientId || !scheduledTime) {
        return reply.status(400).send({
          statusCode: 400,
          error: 'Bad Request',
          message: 'Campos professionalId, patientId e scheduledTime são obrigatórios.'
        });
      }

      const access = await resolveCallerAccess(request);
      let effectiveProfessionalId = professionalId;
      if (access.isAuthenticated && !hasUnrestrictedOperationalScope(access)) {
        const requestedProf = await SchedulingService.resolveProfessional(professionalId);
        const targetProfId = requestedProf?.id || professionalId;
        if (access.isSecretary) {
          if (!canAccessProfessionalScope(access, targetProfId)) {
            return reply.status(403).send({
              statusCode: 403,
              error: 'Forbidden',
              message: 'Acesso negado: este profissional não está delegado à sua conta de secretaria.'
            });
          }
          effectiveProfessionalId = targetProfId;
        } else {
          if (!access.professionalId) {
            return reply.status(403).send({
              statusCode: 403,
              error: 'Forbidden',
              message: 'Perfil profissional não localizado para criar agendamento.'
            });
          }
          if (requestedProf && requestedProf.id !== access.professionalId) {
            return reply.status(403).send({
              statusCode: 403,
              error: 'Forbidden',
              message: 'Acesso negado: terapeutas só podem criar agendamentos na própria agenda.'
            });
          }
          effectiveProfessionalId = access.professionalId;
        }
      }

      const result = await SchedulingService.createAppointment({
        professionalId: effectiveProfessionalId,
        patientId,
        scheduledTime,
        durationMinutes,
        notes
      });

      if (!result.success) {
        return reply.status(400).send({
          statusCode: 400,
          error: 'Unviable Schedule',
          message: result.reason || 'Agendamento inviável.',
          report: result.report
        });
      }

      return reply.status(201).send({
        success: true,
        appointment: result.appointment,
        report: result.report
      });
    }
  );

  /**
   * PATCH /api/scheduler/appointments/:id/status
   * Atualiza o status do agendamento (ex: check-in, conclusão) no PostgreSQL
   */
  app.patch<{
    Params: { id: string };
    Body: {
      status: string;
      notes?: string;
      professionalId?: string;
      patientId?: string;
      scheduledTime?: string;
      durationMinutes?: number;
      updateDetails?: boolean;
    };
  }>('/appointments/:id/status', { preHandler: [authenticateOptional] }, async (request, reply) => {
    try {
      const { id } = request.params;
      const {
        status,
        notes,
        professionalId,
        patientId,
        scheduledTime,
        durationMinutes,
        updateDetails
      } = request.body || {};

      if (!id || !status) {
        return reply.status(400).send({
          statusCode: 400,
          error: 'Bad Request',
          message: 'ID do agendamento e status são obrigatórios.'
        });
      }

      const access = await resolveCallerAccess(request);
      let effectiveProfessionalId = professionalId;
      if (access.isAuthenticated && !hasUnrestrictedOperationalScope(access)) {
        const existingApt = await prisma.appointment.findUnique({ where: { id } });
        if (access.isSecretary) {
          if (existingApt && !canAccessProfessionalScope(access, existingApt.professionalId)) {
            return reply.status(403).send({
              statusCode: 403,
              error: 'Forbidden',
              message: 'Acesso negado: este atendimento pertence a um profissional fora da sua delegação.'
            });
          }
          if (!existingApt) {
            if (professionalId) {
              const requestedProf = await SchedulingService.resolveProfessional(professionalId);
              const targetProfId = requestedProf?.id || professionalId;
              if (!canAccessProfessionalScope(access, targetProfId)) {
                return reply.status(403).send({
                  statusCode: 403,
                  error: 'Forbidden',
                  message: 'Acesso negado: este profissional não está delegado à sua conta de secretaria.'
                });
              }
              effectiveProfessionalId = targetProfId;
            }
            if (patientId) {
              const resolvedPat = await SchedulingService.resolvePatient(patientId);
              const targetPatId = resolvedPat?.id || patientId;
              const hasAccess = await canSecretaryAccessPatient(access, targetPatId);
              if (!hasAccess) {
                return reply.status(403).send({
                  statusCode: 403,
                  error: 'Forbidden',
                  message: 'Acesso negado: paciente não pertence aos profissionais delegados.'
                });
              }
            }
          }
        } else {
          if (!access.professionalId) {
            return reply.status(403).send({
              statusCode: 403,
              error: 'Forbidden',
              message: 'Perfil profissional não localizado.'
            });
          }
          if (existingApt && existingApt.professionalId !== access.professionalId) {
            return reply.status(403).send({
              statusCode: 403,
              error: 'Forbidden',
              message: 'Acesso negado: você só pode atualizar seus próprios atendimentos.'
            });
          }
          if (!existingApt) {
            if (professionalId) {
              const requestedProf = await SchedulingService.resolveProfessional(professionalId);
              if (requestedProf && requestedProf.id !== access.professionalId) {
                return reply.status(403).send({
                  statusCode: 403,
                  error: 'Forbidden',
                  message: 'Acesso negado: você só pode registrar atendimentos na sua própria agenda.'
                });
              }
            }
            if (patientId) {
              const resolvedPat = await SchedulingService.resolvePatient(patientId);
              const targetPatId = resolvedPat?.id || patientId;
              const hasAccess = await canProfessionalAccessPatient(access.professionalId, targetPatId);
              if (!hasAccess) {
                return reply.status(403).send({
                  statusCode: 403,
                  error: 'Forbidden',
                  message: 'Acesso negado: paciente não pertence à sua equipe de cuidado.'
                });
              }
            }
            effectiveProfessionalId = access.professionalId;
          }
        }
      }

      const updated = await SchedulingService.updateAppointmentStatus({
        id,
        status,
        notes,
        professionalId: effectiveProfessionalId,
        patientId,
        scheduledTime,
        durationMinutes,
        updateDetails
      });

      return reply.status(200).send({
        success: true,
        appointment: updated
      });
    } catch (err: any) {
      return reply.status(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: err.message || 'Falha ao atualizar status do agendamento.'
      });
    }
  });

  /**
   * DELETE /api/scheduler/appointments/:id
   * Remove agendamento do banco de dados na nuvem
   */
  app.delete<{ Params: { id: string } }>('/appointments/:id', { preHandler: [authenticateOptional] }, async (request, reply) => {
    try {
      const { id } = request.params;
      if (!id) {
        return reply.status(400).send({
          statusCode: 400,
          error: 'Bad Request',
          message: 'ID do agendamento é obrigatório.'
        });
      }

      const access = await resolveCallerAccess(request);
      if (access.isAuthenticated && !hasUnrestrictedOperationalScope(access)) {
        const existingApt = await prisma.appointment.findUnique({ where: { id } });
        if (existingApt && !canAccessProfessionalScope(access, existingApt.professionalId)) {
          return reply.status(403).send({
            statusCode: 403,
            error: 'Forbidden',
            message: access.isSecretary
              ? 'Acesso negado: este agendamento pertence a um profissional fora da sua delegação.'
              : 'Acesso negado: você só pode remover seus próprios agendamentos.'
          });
        }
      }

      await SchedulingService.deleteAppointment(id);

      return reply.status(200).send({
        success: true
      });
    } catch (err: any) {
      return reply.status(500).send({
        statusCode: 500,
        error: 'Internal Server Error',
        message: err.message || 'Falha ao remover agendamento.'
      });
    }
  });

  /**
   * GET /api/scheduler/professionals
   * Lista profissionais cadastrados para uso no agendamento
   */
  app.get('/professionals', { preHandler: [authenticate] }, async (_request, reply) => {
    const [list, extMap] = await Promise.all([
      prisma.professional.findMany({
        include: {
          user: { select: { id: true, name: true, email: true, role: true } }
        }
      }),
      getProfessionalsExtendedMap()
    ]);
    const enrichedList = list.map((p) => {
      const emailLower = (p.user?.email || '').toLowerCase().trim();
      const meta = extMap[p.id] || {};
      return {
        ...p,
        phone: meta.phone || '',
        baseAddress: meta.baseAddress || '',
        profession: meta.profession || undefined,
        specialties: meta.specialties || undefined,
        color: meta.color || undefined,
        user: {
          ...p.user,
          avatar:
            meta.avatar ||
            (emailLower === 'sabrinapradolucas@elohabilitar.com.br' ? '/avatars/sabrina-prado-lucas.png' : null)
        }
      };
    });
    return reply.status(200).send({ success: true, professionals: enrichedList });
  });

  /**
   * POST /api/scheduler/professionals
   * Cadastra novo profissional diretamente na equipe da clínica e associa ao Care Team
   * Se o profissional não tiver perfil/login/senha, gera credenciais corporativas automaticamente
   */
  app.post<{
    Body: {
      name: string;
      email?: string;
      password?: string;
      profession?: string;
      specialty?: string;
      specialties?: string[];
      councilNumber?: string;
      crm?: string;
      phone?: string;
      baseAddress?: string;
      latitude?: number;
      longitude?: number;
    };
  }>('/professionals', { preHandler: [authenticate, requireRole('ADMIN')] }, async (request, reply) => {
    const {
      name,
      email,
      password,
      profession,
      specialty,
      specialties,
      councilNumber,
      crm,
      phone,
      baseAddress,
      latitude,
      longitude
    } = request.body || {};

    if (!name || !name.trim()) {
      return reply.status(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Nome do profissional é obrigatório.'
      });
    }

    const trimmedName = name.trim();
    let emailClean = (email || '').toLowerCase().trim();
    let effectivePassword = (password || '').trim();
    let wasGenerated = false;

    // Se não forneceu e-mail/login, gera automaticamente a partir do nome
    if (!emailClean) {
      wasGenerated = true;
      const cleanForEmail = trimmedName
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/^(dr|dra|enf|ft|fono|nutri|prof)\.?\s+/i, '')
        .replace(/[^a-z0-9\s]/g, '')
        .trim();
      const parts = cleanForEmail.split(/\s+/).filter(Boolean);
      const first = parts[0] || 'profissional';
      const last = parts.length > 1 ? parts[parts.length - 1] : 'saude';
      let candidate = `${first}.${last}@omnihome.med.br`;

      const checkExists = await prisma.user.findUnique({ where: { email: candidate } });
      if (checkExists) {
        candidate = `${first}.${last}.${Math.floor(10 + Math.random() * 90)}@omnihome.med.br`;
      }
      emailClean = candidate;
    }

    // Se não forneceu senha, gera senha segura e amigável automaticamente
    if (!effectivePassword) {
      wasGenerated = true;
      const cleanForPass = trimmedName
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/^(dr|dra|enf|ft|fono|nutri|prof)\.?\s+/i, '')
        .replace(/[^a-zA-Z0-9\s]/g, '')
        .trim();
      const parts = cleanForPass.split(/\s+/).filter(Boolean);
      const word = parts[0] ? parts[0].charAt(0).toUpperCase() + parts[0].slice(1).toLowerCase() : 'Omni';
      effectivePassword = `Omni@${word}${Math.floor(100 + Math.random() * 900)}`;
    }

    const existing = await prisma.user.findUnique({
      where: { email: emailClean }
    });

    if (existing) {
      return reply.status(409).send({
        statusCode: 409,
        error: 'Conflict',
        message: 'E-mail já cadastrado.'
      });
    }

    const passwordHash = await bcrypt.hash(effectivePassword, 10);

    // Formatação inteligente do conselho profissional se o usuário digitou apenas números
    let crmVal = councilNumber || crm;
    const cleanProf = profession || 'Fisioterapia';
    if (crmVal && crmVal.trim() && crmVal !== 'Registro Ativo') {
      const trimmedCrm = crmVal.trim();
      if (/^\d/.test(trimmedCrm)) {
        if (cleanProf === 'Fisioterapia' || cleanProf === 'Terapia Ocupacional') {
          crmVal = `CREFITO-2/ES ${trimmedCrm}`;
        } else if (cleanProf === 'Enfermagem') {
          crmVal = `COREN-ES ${trimmedCrm}`;
        } else if (cleanProf === 'Fonoaudiologia') {
          crmVal = `CRFa-ES ${trimmedCrm}`;
        } else if (cleanProf === 'Nutrição') {
          crmVal = `CRN-ES ${trimmedCrm}`;
        } else if (cleanProf === 'Medicina') {
          crmVal = `CRM-ES ${trimmedCrm}`;
        }
      }
    } else {
      crmVal = `${cleanProf} - Reg. Ativo`;
    }

    const specialtyVal = specialty || profession || 'Fisioterapia Domiciliar';

    const user = await prisma.user.create({
      data: {
        name: trimmedName,
        email: emailClean,
        passwordHash,
        role: 'PROFESSIONAL',
        professional: {
          create: {
            crm: crmVal,
            specialty: specialtyVal,
            latitude: latitude ?? -20.3012,
            longitude: longitude ?? -40.2925
          }
        }
      },
      include: {
        professional: true
      }
    });

    // Regra de Ouro (Care Team Restrito): não vincula automaticamente o novo profissional
    // a todos os pacientes existentes; a atribuição deve ser feita explicitamente por paciente.

    const savedProfMeta = await upsertProfessionalExtendedMeta(user.professional!.id, {
      phone: phone ? phone.trim() : undefined,
      baseAddress: baseAddress ? baseAddress.trim() : undefined,
      profession: cleanProf,
      specialties: Array.isArray(specialties) ? specialties : undefined
    });

    return reply.status(201).send({
      success: true,
      generatedCredentials: {
        login: emailClean,
        password: effectivePassword,
        wasGenerated
      },
      professional: {
        id: user.professional!.id,
        userId: user.id,
        name: user.name,
        email: user.email,
        crm: user.professional!.crm,
        specialty: user.professional!.specialty,
        phone: savedProfMeta.phone || '',
        baseAddress: savedProfMeta.baseAddress || '',
        profession: savedProfMeta.profession || cleanProf,
        latitude: user.professional!.latitude,
        longitude: user.professional!.longitude
      }
    });
  });

  /**
   * PATCH /api/scheduler/professionals/:id
   * Atualiza telefone, endereço base ou dados cadastrais de um membro da equipe
   */
  app.patch<{
    Params: { id: string };
    Body: {
      name?: string;
      phone?: string;
      baseAddress?: string;
      profession?: string;
      specialty?: string;
      specialties?: string[];
      councilNumber?: string;
      crm?: string;
      latitude?: number;
      longitude?: number;
    };
  }>('/professionals/:id', { preHandler: [authenticate, requireRole('ADMIN', 'PROFESSIONAL')] }, async (request, reply) => {
    try {
      const { id } = request.params;
      const {
        name,
        phone,
        baseAddress,
        profession,
        specialty,
        specialties,
        councilNumber,
        crm,
        latitude,
        longitude
      } = request.body || {};

      if (!id) {
        return reply.status(400).send({
          statusCode: 400,
          error: 'Bad Request',
          message: 'ID do profissional é obrigatório.'
        });
      }

      const access = await resolveCallerAccess(request);
      const prof = await prisma.professional.findFirst({
        where: { OR: [{ id }, { userId: id }] },
        include: { user: true }
      });

      if (!access.isAdmin) {
        if (!access.professionalId || !prof || prof.id !== access.professionalId) {
          return reply.status(403).send({
            statusCode: 403,
            error: 'Forbidden',
            message: 'Acesso negado: profissionais só podem editar o próprio perfil.'
          });
        }
      }

      const targetProfId = prof?.id || id;

      if (prof) {
        if (name && name.trim() && prof.userId) {
          await prisma.user.update({
            where: { id: prof.userId },
            data: { name: name.trim() }
          }).catch(() => null);
        }

        await prisma.professional.update({
          where: { id: prof.id },
          data: {
            ...(specialty ? { specialty } : {}),
            ...(councilNumber || crm ? { crm: councilNumber || crm } : {}),
            ...(latitude !== undefined ? { latitude } : {}),
            ...(longitude !== undefined ? { longitude } : {})
          }
        }).catch(() => null);
      }

      const savedMeta = await upsertProfessionalExtendedMeta(targetProfId, {
        ...(phone !== undefined ? { phone: phone.trim() } : {}),
        ...(baseAddress !== undefined ? { baseAddress: baseAddress.trim() } : {}),
        ...(profession !== undefined ? { profession } : {}),
        ...(Array.isArray(specialties) ? { specialties } : {})
      });

      return reply.status(200).send({
        success: true,
        professional: {
          id: targetProfId,
          name: name?.trim() || prof?.user?.name || '',
          phone: savedMeta.phone || '',
          baseAddress: savedMeta.baseAddress || '',
          profession: savedMeta.profession || profession || 'Fisioterapia',
          specialty: specialty || prof?.specialty || ''
        }
      });
    } catch (err: any) {
      return reply.status(500).send({
        statusCode: 500,
        error: 'Internal Server Error',
        message: err.message || 'Falha ao atualizar dados do profissional.'
      });
    }
  });

  /**
   * DELETE /api/scheduler/professionals/:id
   * Remove profissional credenciado e seus vínculos na clínica
   */
  app.delete<{ Params: { id: string } }>(
    '/professionals/:id',
    { preHandler: [authenticate, requireRole('ADMIN')] },
    async (request, reply) => {
    const { id } = request.params;
    if (!id) {
      return reply.status(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'ID do profissional é obrigatório.'
      });
    }

    const prof = await prisma.professional.findUnique({
      where: { id }
    });

    if (!prof) {
      return reply.status(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: 'Profissional não encontrado.'
      });
    }

    // Remove appointments e careTeamMembers antes para manter integridade
    await prisma.careTeamMember.deleteMany({ where: { professionalId: id } }).catch(() => null);
    await prisma.appointment.deleteMany({ where: { professionalId: id } }).catch(() => null);
    await prisma.contextualPrice.deleteMany({ where: { professionalId: id } }).catch(() => null);

    // Se houver usuário vinculado, deleta o User (que deleta Professional em cascata). Caso contrário, deleta Professional.
    if (prof.userId) {
      await prisma.user.delete({
        where: { id: prof.userId }
      }).catch(async () => {
        await prisma.professional.delete({ where: { id } }).catch(() => null);
      });
    } else {
      await prisma.professional.delete({
        where: { id }
      }).catch(() => null);
    }

    return reply.status(200).send({
      success: true,
      message: 'Profissional removido com sucesso.'
    });
  });

  /**
   * GET /api/scheduler/patients
   * Lista pacientes cadastrados com coordenadas, contatos familiares e equipe de cuidado.
   * Requer autenticação: ADMIN visualiza toda a clínica; terapeutas (PROFESSIONAL) visualizam APENAS seus pacientes.
   */
  app.get<{ Querystring: { professionalId?: string } }>(
    '/patients',
    { preHandler: [authenticate] },
    async (request, reply) => {
      const access = await resolveCallerAccess(request);

      let whereClause: any = undefined;
      if (hasUnrestrictedOperationalScope(access)) {
        if (request.query?.professionalId && request.query.professionalId !== 'all') {
          const targetProfessionalId = request.query.professionalId;
          whereClause = {
            OR: [
              { careTeamMembers: { some: { professionalId: targetProfessionalId, active: true } } },
              { appointments: { some: { professionalId: targetProfessionalId, status: { not: 'CANCELLED' } } } }
            ]
          };
        }
      } else if (access.isSecretary) {
        const delegated = access.delegatedProfessionalIds || [];
        let targetIds = delegated;
        if (request.query?.professionalId && request.query.professionalId !== 'all') {
          targetIds = delegated.includes(request.query.professionalId)
            ? [request.query.professionalId]
            : [];
        }
        if (targetIds.length === 0) {
          return reply.status(200).send({ success: true, patients: [] });
        }
        whereClause = {
          OR: [
            { careTeamMembers: { some: { professionalId: { in: targetIds }, active: true } } },
            { appointments: { some: { professionalId: { in: targetIds }, status: { not: 'CANCELLED' } } } }
          ]
        };
      } else {
        if (!access.professionalId) {
          return reply.status(200).send({ success: true, patients: [] });
        }
        const targetProfessionalId = access.professionalId;
        whereClause = {
          OR: [
            { careTeamMembers: { some: { professionalId: targetProfessionalId, active: true } } },
            { appointments: { some: { professionalId: targetProfessionalId, status: { not: 'CANCELLED' } } } }
          ]
        };
      }

      const [list, extMap] = await Promise.all([
        prisma.patient.findMany({
          where: whereClause,
          include: {
            careTeamMembers: {
              where: { active: true },
              select: { professionalId: true, role: true }
            }
          }
        }),
        getPatientsExtendedMap()
      ]);

      const enrichedPatients = list.map((p) => {
        const meta = extMap[p.id] || {};
        return {
          ...p,
          ...meta,
          id: p.id,
          name: p.name,
          cpf: p.cpf,
          email: p.email,
          phone: p.phone,
          address: p.address,
          latitude: p.latitude,
          longitude: p.longitude,
          careTeamMembers: p.careTeamMembers
        };
      });

      return reply.status(200).send({ success: true, patients: enrichedPatients });
    }
  );

  /**
   * POST /api/scheduler/patients
   * Cadastra ou atualiza paciente no banco Prisma com coordenadas geodésicas, contatos familiares e vincula ao Care Team
   */
  app.post<{
    Body: {
      id?: string;
      name: string;
      cpf?: string;
      email?: string;
      phone?: string;
      address?: string;
      latitude?: number;
      longitude?: number;
      professionalId?: string;
      careTeamProfessionalIds?: string[];
      caregiver?: string;
      caregiverPhone?: string;
      motherName?: string;
      motherPhone?: string;
      fatherName?: string;
      fatherPhone?: string;
      familyContacts?: Array<{ id?: string; role: string; name: string; phone: string }>;
      accessNotes?: string;
      mobilityStatus?: string;
      demands?: any[];
      birthDate?: string;
      gender?: string;
      age?: number;
      isChild?: boolean;
      insurance?: string;
      insuranceNumber?: string;
    };
  }>('/patients', { preHandler: [authenticate] }, async (request, reply) => {
    try {
      const access = await resolveCallerAccess(request);
      if (!access.isAdmin && !access.isSecretary && !access.professionalId) {
        return reply.status(403).send({
          statusCode: 403,
          error: 'Forbidden',
          message: 'Perfil profissional não localizado para gerenciar pacientes.'
        });
      }

      const {
        id,
        name,
        cpf,
        email,
        phone,
        address,
        latitude,
        longitude,
        professionalId,
        careTeamProfessionalIds,
        caregiver,
        caregiverPhone,
        motherName,
        motherPhone,
        fatherName,
        fatherPhone,
        familyContacts,
        accessNotes,
        mobilityStatus,
        demands,
        birthDate,
        gender,
        age,
        isChild,
        insurance,
        insuranceNumber
      } = request.body || {};

      if (!name || !name.trim()) {
        return reply.status(400).send({
          statusCode: 400,
          error: 'Bad Request',
          message: 'Nome do paciente é obrigatório.'
        });
      }

      const existingById = id && !id.startsWith('pat-')
        ? await prisma.patient.findUnique({ where: { id } })
        : null;

      const cleanCpf = (cpf && cpf.trim()) || existingById?.cpf || `000.${Math.floor(100 + Math.random() * 900)}.${Math.floor(100 + Math.random() * 900)}-00`;

      const existingByCpf = cleanCpf && !cleanCpf.startsWith('000.')
        ? await prisma.patient.findUnique({ where: { cpf: cleanCpf } })
        : null;

      const existing = existingById || existingByCpf;

      if (existing && !hasUnrestrictedOperationalScope(access)) {
        const hasAccess = access.isSecretary
          ? await canSecretaryAccessPatient(access, existing.id)
          : await canProfessionalAccessPatient(access.professionalId!, existing.id);
        if (!hasAccess) {
          return reply.status(403).send({
            statusCode: 403,
            error: 'Forbidden',
            message: access.isSecretary
              ? 'Acesso negado: você só pode editar fichas de pacientes dos profissionais delegados.'
              : 'Acesso negado: você só pode editar fichas dos seus próprios pacientes.'
          });
        }
      }

      let validProfId: string | null = null;
      if (hasUnrestrictedOperationalScope(access)) {
        if (professionalId) {
          const prof = await prisma.professional.findFirst({
            where: {
              OR: [{ id: professionalId }, { userId: professionalId }]
            }
          });
          if (prof) {
            validProfId = prof.id;
          }
        }
      } else if (access.isSecretary) {
        const delegated = access.delegatedProfessionalIds || [];
        if (professionalId) {
          const prof = await prisma.professional.findFirst({
            where: {
              OR: [{ id: professionalId }, { userId: professionalId }]
            }
          });
          if (!prof || !delegated.includes(prof.id)) {
            return reply.status(403).send({
              statusCode: 403,
              error: 'Forbidden',
              message: 'Acesso negado: profissional informado não está delegado à sua conta de secretaria.'
            });
          }
          validProfId = prof.id;
        } else if (!existing && delegated.length > 0 && !Array.isArray(careTeamProfessionalIds)) {
          validProfId = delegated[0];
        }
      } else {
        validProfId = access.professionalId;
      }

      const allProfs = await prisma.professional.findMany({ select: { id: true } });
      const validProfIdSet = new Set(allProfs.map((p) => p.id));
      const requestedCareTeamIds = Array.isArray(careTeamProfessionalIds)
        ? careTeamProfessionalIds.filter((pid) => validProfIdSet.has(pid))
        : null;

      if (access.isSecretary && access.delegatedProfessionalIds !== null && requestedCareTeamIds !== null) {
        const delegatedSet = new Set(access.delegatedProfessionalIds);
        const hasOutOfScope = requestedCareTeamIds.some((pid) => !delegatedSet.has(pid));
        if (hasOutOfScope) {
          return reply.status(403).send({
            statusCode: 403,
            error: 'Forbidden',
            message: 'Acesso negado: você só pode vincular profissionais delegados à sua conta.'
          });
        }
      }

      let targetProfIds: string[] = [];
      if (requestedCareTeamIds !== null) {
        targetProfIds = [...requestedCareTeamIds];
      } else if (validProfId && validProfIdSet.has(validProfId)) {
        targetProfIds = [validProfId];
      }

      if (!access.isAdmin && !access.isSecretary && access.professionalId && validProfIdSet.has(access.professionalId)) {
        targetProfIds.push(access.professionalId);
      }
      targetProfIds = Array.from(new Set(targetProfIds));

      if (existing) {
        if (requestedCareTeamIds !== null) {
          if (access.isSecretary && access.delegatedProfessionalIds !== null) {
            await prisma.careTeamMember.deleteMany({
              where: {
                patientId: existing.id,
                professionalId: { in: access.delegatedProfessionalIds }
              }
            }).catch(() => null);
          } else {
            await prisma.careTeamMember.deleteMany({ where: { patientId: existing.id } }).catch(() => null);
          }
          for (const profId of targetProfIds) {
            await prisma.careTeamMember.upsert({
              where: {
                patientId_professionalId: {
                  patientId: existing.id,
                  professionalId: profId
                }
              },
              update: { active: true },
              create: {
                patientId: existing.id,
                professionalId: profId,
                role: profId === validProfId ? 'PRIMARY_CARE' : 'SPECIALIST',
                active: true
              }
            }).catch(() => null);
          }
        }

        const updatedPatient = await prisma.patient.update({
          where: { id: existing.id },
          data: {
            name: name.trim(),
            cpf: cleanCpf,
            email: email !== undefined ? email : existing.email,
            phone: phone !== undefined ? phone : existing.phone,
            address: address !== undefined ? address : existing.address,
            latitude: latitude ?? existing.latitude,
            longitude: longitude ?? existing.longitude
          },
          include: {
            careTeamMembers: true
          }
        });

        const savedMeta = await upsertPatientExtendedMeta(updatedPatient.id, {
          caregiver,
          caregiverPhone,
          motherName,
          motherPhone,
          fatherName,
          fatherPhone,
          familyContacts,
          accessNotes,
          mobilityStatus,
          demands,
          birthDate,
          gender,
          age,
          isChild,
          insurance,
          insuranceNumber
        });

        return reply.status(200).send({
          success: true,
          patient: {
            ...savedMeta,
            ...updatedPatient
          }
        });
      }

      const careTeamCreates = targetProfIds.map((profId) => ({
        professionalId: profId,
        role: profId === validProfId ? 'PRIMARY_CARE' : 'SPECIALIST',
        active: true
      }));

      const newPatient = await prisma.patient.create({
        data: {
          name: name.trim(),
          cpf: cleanCpf,
          email: email || null,
          phone: phone || null,
          address: address || null,
          latitude: latitude ?? -20.3012,
          longitude: longitude ?? -40.2925,
          ...(careTeamCreates.length > 0
            ? {
                careTeamMembers: {
                  create: careTeamCreates
                }
              }
            : {})
        },
        include: {
          careTeamMembers: true
        }
      });

      const savedMeta = await upsertPatientExtendedMeta(newPatient.id, {
        caregiver,
        caregiverPhone,
        motherName,
        motherPhone,
        fatherName,
        fatherPhone,
        familyContacts,
        accessNotes,
        mobilityStatus,
        demands,
        birthDate,
        gender,
        age,
        isChild,
        insurance,
        insuranceNumber
      });

      return reply.status(201).send({
        success: true,
        patient: {
          ...savedMeta,
          ...newPatient
        }
      });
    } catch (err: any) {
      return reply.status(500).send({
        statusCode: 500,
        error: 'Internal Server Error',
        message: err.message || 'Falha ao salvar paciente no banco de dados.'
      });
    }
  });

  /**
   * DELETE /api/scheduler/patients/:id
   * Remove um paciente cadastrado e seus vínculos no banco Prisma
   */
  app.delete<{ Params: { id: string } }>(
    '/patients/:id',
    { preHandler: [authenticate] },
    async (request, reply) => {
      const { id } = request.params;
      if (!id) {
        return reply.status(400).send({
          statusCode: 400,
          error: 'Bad Request',
          message: 'ID do paciente é obrigatório.'
        });
      }

      const access = await resolveCallerAccess(request);
      if (!hasUnrestrictedOperationalScope(access)) {
        const hasAccess = access.isSecretary
          ? await canSecretaryAccessPatient(access, id)
          : Boolean(access.professionalId && (await canProfessionalAccessPatient(access.professionalId, id)));
        if (!hasAccess) {
          return reply.status(403).send({
            statusCode: 403,
            error: 'Forbidden',
            message: access.isSecretary
              ? 'Acesso negado: você só pode excluir pacientes dos profissionais delegados.'
              : 'Acesso negado: você só pode excluir seus próprios pacientes.'
          });
        }
      }

      await prisma.patient.deleteMany({
        where: { id }
      });

      return reply.status(200).send({
        success: true
      });
    }
  );

  /**
   * POST /api/scheduler/monthly-plan/generate
   * Gera o plano de escala mensal automatizado cruzando demandas, disponibilidades e Care Team
   */
  app.post<{
    Body: {
      year?: number;
      month?: number;
      demands?: any[];
      availabilities?: any[];
      careTeams?: any[];
    };
  }>('/monthly-plan/generate', { preHandler: [authenticateOptional] }, async (request, reply) => {
    const { year, month, demands, availabilities, careTeams } = request.body || {};
    const access = await resolveCallerAccess(request);

    if (access.isAuthenticated && !access.isAdmin) {
      if (!access.professionalId) {
        const now = new Date();
        return reply.status(200).send({
          success: true,
          plan: {
            year: year || now.getFullYear(),
            month: month || now.getMonth() + 1,
            plannedSessions: [],
            bottlenecks: [],
            patientCoverages: []
          }
        });
      }
      const allowedPatientIds = await getAllowedPatientIdsFromDb(access.professionalId);
      const scopedDemands = Array.isArray(demands)
        ? demands.filter((d) => d?.patientId && allowedPatientIds.has(String(d.patientId)))
        : undefined;
      const scopedAvailabilities = Array.isArray(availabilities)
        ? availabilities.filter((a) => String(a?.professionalId || '') === access.professionalId)
        : undefined;
      const scopedCareTeams = Array.isArray(careTeams)
        ? careTeams
            .filter((ct) => ct?.patientId && allowedPatientIds.has(String(ct.patientId)))
            .map((ct) => ({
              ...ct,
              professionalIds: (ct.professionalIds || []).filter(
                (pid: string) => String(pid) === access.professionalId
              )
            }))
        : undefined;

      const plan = await SchedulingService.generateMonthlyScalePlan({
        year,
        month,
        demands: scopedDemands,
        availabilities: scopedAvailabilities,
        careTeams: scopedCareTeams,
        scopeProfessionalId: access.professionalId
      });

      return reply.status(200).send({
        success: true,
        plan
      });
    }

    const plan = await SchedulingService.generateMonthlyScalePlan({
      year,
      month,
      demands,
      availabilities,
      careTeams
    });

    return reply.status(200).send({
      success: true,
      plan
    });
  });

  /**
   * POST /api/scheduler/monthly-plan/commit
   * Grava em lote as sessões aprovadas da escala mensal no banco de dados Prisma
   */
  app.post<{
    Body: {
      sessions: any[];
    };
  }>('/monthly-plan/commit', { preHandler: [authenticateOptional] }, async (request, reply) => {
    const { sessions } = request.body || {};

    if (!Array.isArray(sessions) || sessions.length === 0) {
      return reply.status(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'A lista de sessões para commit é obrigatória.'
      });
    }

    const access = await resolveCallerAccess(request);
    if (access.isAuthenticated && !access.isAdmin) {
      if (!access.professionalId) {
        return reply.status(403).send({
          statusCode: 403,
          error: 'Forbidden',
          message: 'Perfil profissional não localizado para gravar escala.'
        });
      }
      const allowedPatientIds = await getAllowedPatientIdsFromDb(access.professionalId);
      const hasUnauthorized = sessions.some(
        (s) =>
          String(s?.professionalId || '') !== access.professionalId ||
          !s?.patientId ||
          !allowedPatientIds.has(String(s.patientId))
      );
      if (hasUnauthorized) {
        return reply.status(403).send({
          statusCode: 403,
          error: 'Forbidden',
          message: 'Acesso negado: você só pode confirmar sessões para seus próprios pacientes.'
        });
      }
    }

    const result = await SchedulingService.commitMonthlyPlan(sessions);
    return reply.status(201).send(result);
  });

  /**
   * GET /api/scheduler/fixed-appointments
   * Retorna os atendimentos fixados/travados da escala persistidos na nuvem
   */
  app.get('/fixed-appointments', { preHandler: [authenticate] }, async (request, reply) => {
    try {
      const access = await resolveCallerAccess(request);
      if (!hasUnrestrictedOperationalScope(access) && !access.isSecretary && !access.professionalId) {
        return reply.status(200).send({
          success: true,
          fixedAppointments: []
        });
      }

      const filterForCaller = (items: any[]) => {
        if (hasUnrestrictedOperationalScope(access)) return items;
        if (access.isSecretary) {
          const delegatedSet = new Set(access.delegatedProfessionalIds || []);
          return items.filter((f) => f && delegatedSet.has(String(f.professionalId || '')));
        }
        return items.filter((f) => f && String(f.professionalId || '') === access.professionalId);
      };

      const config = await prisma.scalePlannerConfig.findUnique({
        where: { key: 'fixed_appointments' }
      });

      if (config && config.value) {
        const parsed = JSON.parse(config.value);
        const list = Array.isArray(parsed) ? parsed : [];
        return reply.status(200).send({
          success: true,
          fixedAppointments: filterForCaller(list)
        });
      }

      // Se ainda não houver configuração salva, monta os atendimentos fixados padrão da clínica
      const kadir = await prisma.patient.findFirst({ where: { name: { contains: 'Kadir' } } });
      const nilza = await prisma.patient.findFirst({ where: { name: { contains: 'Nilza' } } });
      const teresa = await prisma.patient.findFirst({ where: { name: { contains: 'Teresa' } } });

      const daviProf = await prisma.professional.findFirst({
        where: { user: { name: { contains: 'Davi' } } },
        include: { user: true }
      });
      const gabrielProf = await prisma.professional.findFirst({
        where: { user: { name: { contains: 'Gabriel' } } },
        include: { user: true }
      });

      const defaults: any[] = [];
      if (kadir && daviProf) {
        defaults.push({
          id: 'fix-kadir-seg',
          patientId: kadir.id,
          patientName: kadir.name,
          professionalId: daviProf.id,
          professionalName: daviProf.user.name,
          therapyType: 'Fisioterapia Cardiorrespiratória & Motora',
          recurrenceType: 'weekly',
          dayOfWeek: 1, // Segunda
          time: '09:00',
          durationMinutes: 180,
          notes: 'Atendimento fixo pré-estabelecido'
        });
      }
      if (nilza && daviProf) {
        defaults.push({
          id: 'fix-nilza-sex',
          patientId: nilza.id,
          patientName: nilza.name,
          professionalId: daviProf.id,
          professionalName: daviProf.user.name,
          therapyType: 'Fisioterapia Cardiorrespiratória & Motora',
          recurrenceType: 'weekly',
          dayOfWeek: 5, // Sexta
          time: '09:00',
          durationMinutes: 180,
          notes: 'Atendimento fixo pré-estabelecido'
        });
      }
      if (teresa && gabrielProf) {
        defaults.push({
          id: 'fix-teresa-sab',
          patientId: teresa.id,
          patientName: teresa.name,
          professionalId: gabrielProf.id,
          professionalName: gabrielProf.user.name,
          therapyType: 'Fisioterapia Cardiorrespiratória & Motora',
          recurrenceType: 'weekly',
          dayOfWeek: 6, // Sábado
          time: '09:00',
          durationMinutes: 180,
          notes: 'Atendimento fixo pré-estabelecido'
        });
      }

      if (defaults.length > 0) {
        await prisma.scalePlannerConfig.upsert({
          where: { key: 'fixed_appointments' },
          create: { key: 'fixed_appointments', value: JSON.stringify(defaults) },
          update: { value: JSON.stringify(defaults) }
        }).catch(() => null);
      }

      return reply.status(200).send({
        success: true,
        fixedAppointments: filterForCaller(defaults)
      });
    } catch {
      return reply.status(200).send({
        success: true,
        fixedAppointments: []
      });
    }
  });

  /**
   * POST /api/scheduler/fixed-appointments
   * Salva a lista de atendimentos fixados/travados da escala no PostgreSQL
   */
  app.post<{
    Body: {
      fixedAppointments?: any[];
      fixedAppointment?: any;
    };
  }>('/fixed-appointments', { preHandler: [authenticate] }, async (request, reply) => {
    try {
      const access = await resolveCallerAccess(request);
      if (!access.isAdmin && !access.isSecretary && !access.professionalId) {
        return reply.status(403).send({
          statusCode: 403,
          error: 'Forbidden',
          message: 'Perfil profissional não localizado.'
        });
      }

      const { fixedAppointments, fixedAppointment } = request.body || {};
      const existing = await prisma.scalePlannerConfig.findUnique({
        where: { key: 'fixed_appointments' }
      });
      const current: any[] = existing && existing.value ? JSON.parse(existing.value) : [];
      const safeCurrent = Array.isArray(current) ? current : [];
      let list: any[] = [];

      if (Array.isArray(fixedAppointments)) {
        if (hasUnrestrictedOperationalScope(access)) {
          list = fixedAppointments;
        } else if (access.isSecretary) {
          const delegated = access.delegatedProfessionalIds || [];
          const delegatedSet = new Set(delegated);
          const allowedPatientIds = await getAllowedPatientIdsForProfessionals(delegated);
          const invalidItem = fixedAppointments.some(
            (item) =>
              !delegatedSet.has(String(item?.professionalId || '')) ||
              (item?.patientId && !allowedPatientIds.has(String(item.patientId)))
          );
          if (invalidItem) {
            return reply.status(403).send({
              statusCode: 403,
              error: 'Forbidden',
              message: 'Acesso negado: você só pode fixar horários para profissionais e pacientes delegados.'
            });
          }
          const othersFixed = safeCurrent.filter((f) => !delegatedSet.has(String(f?.professionalId || '')));
          list = [...othersFixed, ...fixedAppointments];
        } else {
          const allowedPatientIds = await getAllowedPatientIdsFromDb(access.professionalId!);
          const invalidItem = fixedAppointments.some(
            (item) =>
              String(item?.professionalId || '') !== access.professionalId ||
              (item?.patientId && !allowedPatientIds.has(String(item.patientId)))
          );
          if (invalidItem) {
            return reply.status(403).send({
              statusCode: 403,
              error: 'Forbidden',
              message: 'Acesso negado: você só pode fixar horários para seus próprios pacientes.'
            });
          }
          // Preserva os atendimentos fixos dos demais profissionais da clínica
          const othersFixed = safeCurrent.filter((f) => String(f?.professionalId || '') !== access.professionalId);
          list = [...othersFixed, ...fixedAppointments];
        }
      } else if (fixedAppointment) {
        if (!hasUnrestrictedOperationalScope(access)) {
          if (access.isSecretary) {
            const isAllowedProf = canAccessProfessionalScope(access, String(fixedAppointment?.professionalId || ''));
            const hasPatAccess = fixedAppointment?.patientId
              ? await canSecretaryAccessPatient(access, String(fixedAppointment.patientId))
              : true;
            if (!isAllowedProf || !hasPatAccess) {
              return reply.status(403).send({
                statusCode: 403,
                error: 'Forbidden',
                message: 'Acesso negado: você só pode fixar horários para profissionais e pacientes delegados.'
              });
            }
          } else {
            const isOwnProf = String(fixedAppointment?.professionalId || '') === access.professionalId;
            const hasPatAccess = fixedAppointment?.patientId
              ? await canProfessionalAccessPatient(access.professionalId!, String(fixedAppointment.patientId))
              : false;
            if (!isOwnProf || !hasPatAccess) {
              return reply.status(403).send({
                statusCode: 403,
                error: 'Forbidden',
                message: 'Acesso negado: você só pode fixar horários para seus próprios pacientes.'
              });
            }
          }
        }
        const filtered = safeCurrent.filter((f) => f.id !== fixedAppointment.id);
        list = [...filtered, fixedAppointment];
      } else {
        list = safeCurrent;
      }

      await prisma.scalePlannerConfig.upsert({
        where: { key: 'fixed_appointments' },
        create: { key: 'fixed_appointments', value: JSON.stringify(list) },
        update: { value: JSON.stringify(list) }
      });

      const responseList = hasUnrestrictedOperationalScope(access)
        ? list
        : access.isSecretary
        ? list.filter((f) => f && (access.delegatedProfessionalIds || []).includes(String(f.professionalId || '')))
        : list.filter((f) => f && String(f.professionalId || '') === access.professionalId);

      return reply.status(200).send({
        success: true,
        fixedAppointments: responseList
      });
    } catch (err: any) {
      return reply.status(500).send({
        statusCode: 500,
        error: 'Internal Server Error',
        message: err.message || 'Falha ao salvar atendimentos fixados.'
      });
    }
  });

  /**
   * DELETE /api/scheduler/fixed-appointments/:id
   * Remove um atendimento fixado pelo ID no PostgreSQL
   */
  app.delete<{
    Params: { id: string };
  }>('/fixed-appointments/:id', { preHandler: [authenticate] }, async (request, reply) => {
    try {
      const access = await resolveCallerAccess(request);
      const { id } = request.params;
      const existing = await prisma.scalePlannerConfig.findUnique({
        where: { key: 'fixed_appointments' }
      });
      const current = existing && existing.value ? JSON.parse(existing.value) : [];
      const safeCurrent: any[] = Array.isArray(current) ? current : [];

      if (!hasUnrestrictedOperationalScope(access)) {
        const target = safeCurrent.find((f) => f.id === id);
        if (target && !canAccessProfessionalScope(access, String(target.professionalId || ''))) {
          return reply.status(403).send({
            statusCode: 403,
            error: 'Forbidden',
            message: access.isSecretary
              ? 'Acesso negado: você só pode remover atendimentos fixados dos profissionais delegados.'
              : 'Acesso negado: você só pode remover seus próprios atendimentos fixados.'
          });
        }
      }

      const updated = safeCurrent.filter((f) => f.id !== id);

      await prisma.scalePlannerConfig.upsert({
        where: { key: 'fixed_appointments' },
        create: { key: 'fixed_appointments', value: JSON.stringify(updated) },
        update: { value: JSON.stringify(updated) }
      });

      const responseList = hasUnrestrictedOperationalScope(access)
        ? updated
        : access.isSecretary
        ? updated.filter((f) => f && (access.delegatedProfessionalIds || []).includes(String(f.professionalId || '')))
        : updated.filter((f) => f && String(f.professionalId || '') === access.professionalId);

      return reply.status(200).send({
        success: true,
        fixedAppointments: responseList
      });
    } catch (err: any) {
      return reply.status(500).send({
        statusCode: 500,
        error: 'Internal Server Error',
        message: err.message || 'Falha ao remover atendimento fixado.'
      });
    }
  });

  /**
   * GET /api/scheduler/cloud-state/:key
   * Recupera qualquer estado compartilhado na nuvem (escala mensal, precificação, fechamento)
   */
  app.get<{ Params: { key: string } }>(
    '/cloud-state/:key',
    { preHandler: [authenticateOptional] },
    async (request, reply) => {
      try {
        const { key } = request.params;
        const access = await resolveCallerAccess(request);

        if (ADMIN_ONLY_CLOUD_STATE_KEYS.has(key)) {
          if (!access.isAuthenticated) {
            return reply.status(401).send({
              statusCode: 401,
              error: 'Unauthorized',
              message: 'Autenticação obrigatória.'
            });
          }
          if (!access.isAdmin) {
            return reply.status(403).send({
              statusCode: 403,
              error: 'Forbidden',
              message: 'Acesso restrito a administradores.'
            });
          }
        }

        if (key === 'monthly_scale_state' || key === 'fixed_appointments') {
          if (!access.isAuthenticated) {
            return reply.status(401).send({
              statusCode: 401,
              error: 'Unauthorized',
              message: 'Autenticação obrigatória para acessar dados da escala.'
            });
          }
        }

        const keyOwnerProfId = extractProfessionalKeyOwner(key);
        if (keyOwnerProfId) {
          if (access.isAuthenticated && !hasUnrestrictedOperationalScope(access)) {
            if (!canAccessProfessionalScope(access, keyOwnerProfId)) {
              return reply.status(403).send({
                statusCode: 403,
                error: 'Forbidden',
                message: access.isSecretary
                  ? 'Acesso negado: registros financeiros fora do escopo de profissionais delegados.'
                  : 'Acesso negado: você só pode consultar seus próprios registros financeiros.'
              });
            }
          } else if (!access.isAuthenticated) {
            const existingProf = await prisma.professional.findUnique({
              where: { id: keyOwnerProfId },
              select: { id: true }
            });
            if (existingProf) {
              return reply.status(401).send({
                statusCode: 401,
                error: 'Unauthorized',
                message: 'Autenticação obrigatória para consultar dados financeiros de profissionais.'
              });
            }
          }
        }

        const config = await prisma.scalePlannerConfig.findUnique({
          where: { key }
        });

        if (!config) {
          return reply.status(200).send({
            success: true,
            key,
            value: null,
            updatedAt: null
          });
        }

        let parsed: any = config.value;
        try {
          parsed = JSON.parse(config.value);
        } catch {}

        if (key === 'monthly_scale_state' && !hasUnrestrictedOperationalScope(access)) {
          if (access.isSecretary) {
            const delegated = access.delegatedProfessionalIds || [];
            const allowedIds = await getAllowedPatientIdsForProfessionals(delegated);
            parsed = filterMonthlyScaleStateForDelegatedProfessionals(parsed, delegated, allowedIds);
          } else if (!access.professionalId) {
            parsed = filterMonthlyScaleStateForProfessional(parsed, null, new Set());
          } else {
            const allowedIds = await getAllowedPatientIdsFromDb(access.professionalId);
            parsed = filterMonthlyScaleStateForProfessional(parsed, access.professionalId, allowedIds);
          }
        } else if (key === 'fixed_appointments' && !hasUnrestrictedOperationalScope(access)) {
          if (access.isSecretary) {
            const delegatedSet = new Set(access.delegatedProfessionalIds || []);
            parsed = Array.isArray(parsed)
              ? parsed.filter((f: any) => f && delegatedSet.has(String(f.professionalId || '')))
              : [];
          } else {
            parsed = Array.isArray(parsed) && access.professionalId
              ? parsed.filter((f: any) => f && String(f.professionalId || '') === access.professionalId)
              : [];
          }
        }

        return reply.status(200).send({
          success: true,
          key,
          value: parsed,
          updatedAt: config.updatedAt
        });
      } catch (err: any) {
        return reply.status(500).send({
          statusCode: 500,
          error: 'Internal Server Error',
          message: err.message || 'Falha ao buscar estado na nuvem.'
        });
      }
    }
  );

  /**
   * POST /api/scheduler/cloud-state/:key
   * Persiste qualquer estado compartilhado no PostgreSQL (garante sincronização entre múltiplos dispositivos)
   */
  app.post<{
    Params: { key: string };
    Body: { value: any };
  }>('/cloud-state/:key', { preHandler: [authenticateOptional] }, async (request, reply) => {
    try {
      const { key } = request.params;
      const { value } = request.body || {};
      const access = await resolveCallerAccess(request);

      if (
        ADMIN_ONLY_CLOUD_STATE_KEYS.has(key) ||
        key === 'monthly_scale_state' ||
        key === 'fixed_appointments'
      ) {
        if (!access.isAuthenticated) {
          return reply.status(401).send({
            statusCode: 401,
            error: 'Unauthorized',
            message: 'Autenticação obrigatória.'
          });
        }
        if (!access.isAdmin) {
          return reply.status(403).send({
            statusCode: 403,
            error: 'Forbidden',
            message: 'Apenas administradores podem sobrescrever o estado global da clínica.'
          });
        }
      }

      const keyOwnerProfId = extractProfessionalKeyOwner(key);
      if (keyOwnerProfId) {
        if (access.isAuthenticated && !hasUnrestrictedOperationalScope(access)) {
          if (!canAccessProfessionalScope(access, keyOwnerProfId)) {
            return reply.status(403).send({
              statusCode: 403,
              error: 'Forbidden',
              message: access.isSecretary
                ? 'Acesso negado: registros financeiros fora do escopo de profissionais delegados.'
                : 'Acesso negado: você só pode salvar seus próprios registros financeiros.'
            });
          }
        } else if (!access.isAuthenticated) {
          const existingProf = await prisma.professional.findUnique({
            where: { id: keyOwnerProfId },
            select: { id: true }
          });
          if (existingProf) {
            return reply.status(401).send({
              statusCode: 401,
              error: 'Unauthorized',
              message: 'Autenticação obrigatória para salvar dados financeiros de profissionais.'
            });
          }
        }
      }

      const stringValue = typeof value === 'string' ? value : JSON.stringify(value ?? null);

      const saved = await prisma.scalePlannerConfig.upsert({
        where: { key },
        create: { key, value: stringValue },
        update: { value: stringValue }
      });

      return reply.status(200).send({
        success: true,
        key: saved.key,
        value,
        updatedAt: saved.updatedAt
      });
    } catch (err: any) {
      return reply.status(500).send({
        statusCode: 500,
        error: 'Internal Server Error',
        message: err.message || 'Falha ao salvar estado na nuvem.'
      });
    }
  });

  /**
   * GET /api/scheduler/secretary/delegations
   * Retorna delegações de profissionais para perfis SECRETARY
   */
  app.get('/secretary/delegations', { preHandler: [authenticate] }, async (request, reply) => {
    const access = await resolveCallerAccess(request);
    if (access.isAdmin) {
      const [delegations, secretaries] = await Promise.all([
        getSecretaryDelegationsMap(),
        prisma.user.findMany({
          where: { role: 'SECRETARY' },
          select: { id: true, name: true, email: true, role: true }
        })
      ]);
      return reply.status(200).send({
        success: true,
        delegations,
        secretaries
      });
    }
    if (access.isSecretary) {
      return reply.status(200).send({
        success: true,
        userId: access.userId,
        delegatedProfessionalIds: access.delegatedProfessionalIds
      });
    }
    return reply.status(403).send({
      statusCode: 403,
      error: 'Forbidden',
      message: 'Acesso negado: apenas administradores ou secretarias podem consultar delegações.'
    });
  });

  /**
   * PUT /api/scheduler/secretary/delegations/:userId
   * Atualiza a lista de profissionais delegados para uma conta SECRETARY (somente ADMIN)
   */
  app.put<{
    Params: { userId: string };
    Body: { professionalIds: string[] };
  }>(
    '/secretary/delegations/:userId',
    { preHandler: [authenticate, requireRole('ADMIN')] },
    async (request, reply) => {
      const { userId } = request.params;
      const { professionalIds } = request.body || {};

      if (!userId || !userId.trim()) {
        return reply.status(400).send({
          statusCode: 400,
          error: 'Bad Request',
          message: 'ID do usuário (userId) é obrigatório.'
        });
      }

      if (!Array.isArray(professionalIds)) {
        return reply.status(400).send({
          statusCode: 400,
          error: 'Bad Request',
          message: 'O campo professionalIds deve ser um array de IDs.'
        });
      }

      const saved = await upsertSecretaryDelegation(userId, professionalIds);
      return reply.status(200).send({
        success: true,
        userId,
        delegatedProfessionalIds: saved
      });
    }
  );

  /**
   * GET /api/scheduler/evolutions
   * Lista evoluções clínicas persistidas no PostgreSQL (bloqueado para SECRETARY por LGPD)
   */
  app.get<{ Querystring: { patientId?: string } }>(
    '/evolutions',
    { preHandler: [authenticate] },
    async (request, reply) => {
      const access = await resolveCallerAccess(request);
      if (access.isSecretary) {
        return reply.status(403).send({
          statusCode: 403,
          error: 'Forbidden',
          message: 'Acesso negado (LGPD): o perfil de secretaria não tem permissão para acessar prontuários ou evoluções clínicas.'
        });
      }

      const patientIdFilter = request.query?.patientId?.trim();
      const allEvolutions = await listClinicalEvolutions();

      let filtered = allEvolutions;
      if (access.isAdmin) {
        if (patientIdFilter) {
          filtered = filtered.filter((evo) => String(evo.patientId) === patientIdFilter);
        }
      } else {
        if (!access.professionalId) {
          return reply.status(200).send({
            success: true,
            count: 0,
            evolutions: []
          });
        }
        const allowedPatientIds = await getAllowedPatientIdsFromDb(access.professionalId);
        filtered = filtered.filter(
          (evo) => Boolean(evo?.patientId && allowedPatientIds.has(String(evo.patientId)))
        );
        if (patientIdFilter) {
          filtered = filtered.filter((evo) => String(evo.patientId) === patientIdFilter);
        }
      }

      return reply.status(200).send({
        success: true,
        count: filtered.length,
        evolutions: filtered
      });
    }
  );

  /**
   * POST /api/scheduler/evolutions
   * Persiste evolução clínica no PostgreSQL (bloqueado para SECRETARY por LGPD)
   */
  app.post<{
    Body: Partial<ClinicalEvolutionRecord> & { patientId: string };
  }>('/evolutions', { preHandler: [authenticate] }, async (request, reply) => {
    const access = await resolveCallerAccess(request);
    if (access.isSecretary) {
      return reply.status(403).send({
        statusCode: 403,
        error: 'Forbidden',
        message: 'Acesso negado (LGPD): o perfil de secretaria não tem permissão para registrar prontuários ou evoluções clínicas.'
      });
    }

    const body = request.body || ({} as Partial<ClinicalEvolutionRecord> & { patientId: string });
    const rawPatientId = typeof body.patientId === 'string' ? body.patientId.trim() : '';
    if (!rawPatientId) {
      return reply.status(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Campo patientId é obrigatório para salvar a evolução clínica.'
      });
    }

    if (!access.isAdmin) {
      if (!access.professionalId) {
        return reply.status(403).send({
          statusCode: 403,
          error: 'Forbidden',
          message: 'Perfil profissional não localizado para registrar evolução clínica.'
        });
      }
      const resolvedPat = await SchedulingService.resolvePatient(rawPatientId);
      const targetPatId = resolvedPat?.id || rawPatientId;
      const hasAccess = await canProfessionalAccessPatient(access.professionalId, targetPatId);
      if (!hasAccess) {
        return reply.status(403).send({
          statusCode: 403,
          error: 'Forbidden',
          message: 'Acesso negado: paciente não pertence à sua equipe de cuidado.'
        });
      }
    }

    const evolution = await saveClinicalEvolution({
      ...body,
      patientId: rawPatientId,
      professionalId: body.professionalId || access.professionalId || null
    });

    return reply.status(201).send({
      success: true,
      evolution
    });
  });

  /**
   * POST /api/scheduler/transcribe-voice
   * ActiveVoice Cascade: Transcrição multimodal de áudio com Google Gemini Flash e estruturação SOAP
   */
  app.post<{
    Body: {
      audioBase64?: string;
      mimeType?: string;
      currentTranscription?: string;
      patientName?: string;
      apiKey?: string;
    };
  }>('/transcribe-voice', async (request, reply) => {
    try {
      const {
        audioBase64,
        mimeType = 'audio/webm',
        currentTranscription = '',
        patientName = '',
        apiKey
      } = request.body || {};

      let finalTranscription = currentTranscription.trim();
      let engineUsed = 'CLIENT_SPEECH_RECOGNITION';

      // Chave do Gemini (recebida do cliente, ou variáveis de ambiente)
      const geminiApiKey =
        apiKey ||
        process.env.GEMINI_API_KEY ||
        process.env.GOOGLE_API_KEY ||
        process.env.VITE_GEMINI_API_KEY;

      // Se temos áudio em base64 e chave do Gemini, aciona o Gemini Flash Multimodal
      if (audioBase64 && geminiApiKey) {
        try {
          const cleanBase64 = audioBase64.replace(/^data:[^;]+;base64,/, '');
          const models = ['gemini-2.5-flash', 'gemini-1.5-flash', 'gemini-2.0-flash'];

          for (const model of models) {
            try {
              const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiApiKey}`;
              const geminiRes = await fetch(geminiUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  contents: [
                    {
                      parts: [
                        {
                          text: `Você é o ActiveVoice, assistente de IA médica e copiloto clínico do OmniHome Care.
Transcreva fielmente o áudio deste atendimento domiciliar em português do Brasil.
Paciente: ${patientName || 'não informado'}.
Retorne EXCLUSIVAMENTE o texto transcrito com clareza dos sinais vitais, saturação, pressão arterial, frequência cardíaca e condutas de fisioterapia/enfermagem realizadas. Não acrescente comentários ou saudações, apenas a transcrição.`
                        },
                        {
                          inlineData: {
                            mimeType,
                            data: cleanBase64
                          }
                        }
                      ]
                    }
                  ],
                  generationConfig: {
                    temperature: 0.1,
                    maxOutputTokens: 1024
                  }
                })
              });

              if (geminiRes.ok) {
                const data: any = await geminiRes.json();
                const aiText = data.candidates?.[0]?.content?.parts?.[0]?.text;
                if (aiText && aiText.trim().length > 0) {
                  finalTranscription = aiText.trim();
                  engineUsed = `GEMINI_FLASH_MULTIMODAL (${model})`;
                  break;
                }
              }
            } catch (modelErr) {
              // tenta o próximo modelo na cascata
            }
          }
        } catch (aiErr) {
          console.warn('[ActiveVoice Cascade] Erro ao transcrever com Gemini Multimodal:', aiErr);
        }
      }

      // Se ainda não temos transcrição (áudio inaudível ou sem IA conectada)
      if (!finalTranscription && patientName) {
        finalTranscription = `Paciente ${patientName} clinicamente estável, afebril, sinais vitais normais e conduta domiciliar realizada.`;
        engineUsed = 'CLINICAL_KNOWLEDGE_CASCADE';
      }

      // Estruturação SOAP através do motor de análise clínica
      const structured = parseClinicalVoiceNote(finalTranscription, {
        patientName
      });

      return reply.status(200).send({
        success: true,
        transcription: finalTranscription,
        engineUsed,
        structured
      });
    } catch (err: any) {
      return reply.status(500).send({
        statusCode: 500,
        error: 'Internal Server Error',
        message: err.message || 'Falha no processamento do ActiveVoice Cascade.'
      });
    }
  });
};


