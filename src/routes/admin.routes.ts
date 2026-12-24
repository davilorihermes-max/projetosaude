// src/routes/admin.routes.ts
import { FastifyInstance, FastifyPluginAsync, FastifyRequest } from 'fastify';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { authenticate, requireSuperAdmin } from '../middlewares/auth.js';
import { isSuperAdminEmail } from '../lib/patientAccess.js';
import {
  getPatientsExtendedMap,
  getProfessionalsExtendedMap,
  getSecretaryDelegationsMap,
  upsertProfessionalExtendedMeta,
  upsertSecretaryDelegation,
  ProfessionalExtendedMeta
} from '../lib/extendedMetadata.js';
import { listClinicalEvolutions } from '../lib/clinicalEvolutionsStore.js';
import { appendAdminAuditLog, listAdminAuditLogs } from '../lib/adminAuditStore.js';

const SCALE_ORIGIN_REGEX = /\[ESCALA\]|Plano Terapêutico:|Escala Mensal/i;
const SECRETARY_DELEGATIONS_KEY = 'secretary_delegations_metadata';
const ALLOWED_ROLES = ['ADMIN', 'PROFESSIONAL', 'SECRETARY'] as const;
const ALLOWED_APPOINTMENT_STATUSES = ['SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'] as const;

const StrongPasswordSchema = z
  .string()
  .min(8, 'A senha deve conter no mínimo 8 caracteres')
  .regex(/[A-Z]/, 'A senha deve conter pelo menos uma letra maiúscula')
  .regex(/[a-z]/, 'A senha deve conter pelo menos uma letra minúscula')
  .regex(/[0-9]/, 'A senha deve conter pelo menos um número')
  .regex(/[^A-Za-z0-9]/, 'A senha deve conter pelo menos um símbolo especial');

const RoleSchema = z
  .string()
  .transform((val) => val.trim().toUpperCase())
  .refine((val): val is (typeof ALLOWED_ROLES)[number] => (ALLOWED_ROLES as readonly string[]).includes(val), {
    message: 'Perfil inválido. Use ADMIN, PROFESSIONAL ou SECRETARY.'
  });

const CreateUserSchema = z.object({
  name: z.string().trim().min(2, 'Nome é obrigatório (mínimo 2 caracteres).'),
  email: z.string().trim().toLowerCase().email('E-mail inválido.'),
  password: StrongPasswordSchema,
  role: RoleSchema,
  crm: z.string().trim().optional(),
  specialty: z.string().trim().optional(),
  phone: z.string().trim().optional(),
  baseAddress: z.string().trim().optional(),
  latitude: z.number().finite().nullable().optional(),
  longitude: z.number().finite().nullable().optional(),
  delegatedProfessionalIds: z.array(z.string()).nullable().optional()
});

const UpdateUserSchema = z.object({
  name: z.string().trim().min(2, 'Nome deve ter no mínimo 2 caracteres.').optional(),
  email: z.string().trim().toLowerCase().email('E-mail inválido.').optional(),
  role: RoleSchema.optional(),
  crm: z.string().trim().optional(),
  specialty: z.string().trim().optional(),
  phone: z.string().trim().optional(),
  baseAddress: z.string().trim().optional(),
  latitude: z.number().finite().nullable().optional(),
  longitude: z.number().finite().nullable().optional(),
  delegatedProfessionalIds: z.array(z.string()).nullable().optional()
});

const ResetPasswordSchema = z.object({
  password: StrongPasswordSchema
});

const UpdatePatientSchema = z.object({
  name: z.string().trim().min(2, 'Nome do paciente deve ter no mínimo 2 caracteres.').optional(),
  cpf: z.string().trim().min(1, 'CPF inválido.').optional(),
  email: z.string().trim().email('E-mail do paciente inválido.').nullable().optional().or(z.literal('')),
  phone: z.string().trim().nullable().optional(),
  address: z.string().trim().nullable().optional(),
  latitude: z.number().finite().optional(),
  longitude: z.number().finite().optional(),
  careTeamProfessionalIds: z.array(z.string()).optional()
});

const UpdateAppointmentSchema = z.object({
  status: z
    .string()
    .transform((val) => val.trim().toUpperCase())
    .refine(
      (val) => (ALLOWED_APPOINTMENT_STATUSES as readonly string[]).includes(val),
      { message: 'Status inválido. Use SCHEDULED, IN_PROGRESS, COMPLETED ou CANCELLED.' }
    )
    .optional(),
  scheduledTime: z.string().trim().optional(),
  durationMinutes: z.number().int().min(5, 'Duração mínima de 5 minutos.').max(480, 'Duração máxima de 480 minutos.').optional(),
  professionalId: z.string().trim().min(1, 'Profissional inválido.').optional(),
  notes: z.string().nullable().optional()
});

const USER_SAFE_SELECT = {
  id: true,
  name: true,
  email: true,
  role: true,
  createdAt: true,
  updatedAt: true,
  professional: {
    select: {
      id: true,
      crm: true,
      specialty: true,
      latitude: true,
      longitude: true,
      createdAt: true,
      updatedAt: true
    }
  }
} as const;

type SafeUserRow = {
  id: string;
  name: string;
  email: string;
  role: string;
  createdAt: Date;
  updatedAt: Date;
  professional: {
    id: string;
    crm: string;
    specialty: string;
    latitude: number | null;
    longitude: number | null;
    createdAt: Date;
    updatedAt: Date;
  } | null;
};

async function getActorEmail(request: FastifyRequest): Promise<string> {
  if (!request.user?.userId) return 'unknown';
  const actor = await prisma.user.findUnique({
    where: { id: request.user.userId },
    select: { email: true }
  });
  return actor?.email || request.user.userId;
}

async function clearSecretaryDelegation(userId: string): Promise<void> {
  const delegationsMap = await getSecretaryDelegationsMap();
  if (!Object.prototype.hasOwnProperty.call(delegationsMap, userId)) {
    return;
  }
  delete delegationsMap[userId];
  await prisma.scalePlannerConfig.upsert({
    where: { key: SECRETARY_DELEGATIONS_KEY },
    create: { key: SECRETARY_DELEGATIONS_KEY, value: JSON.stringify(delegationsMap) },
    update: { value: JSON.stringify(delegationsMap) }
  });
}

function formatAdminUser(
  user: SafeUserRow,
  profMetaMap: Record<string, ProfessionalExtendedMeta>,
  delegationsMap: Record<string, string[]>
) {
  const profMeta = user.professional?.id ? profMetaMap[user.professional.id] || {} : {};
  const roleUpper = (user.role || '').toUpperCase();
  const isSecretary = roleUpper === 'SECRETARY';
  const delegatedProfessionalIds = isSecretary
    ? Object.prototype.hasOwnProperty.call(delegationsMap, user.id)
      ? delegationsMap[user.id]
      : null
    : null;

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: roleUpper,
    isSuperAdmin: isSuperAdminEmail(user.email),
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    professionalId: user.professional?.id || null,
    crm: user.professional?.crm || '',
    specialty: user.professional?.specialty || '',
    latitude: user.professional?.latitude ?? null,
    longitude: user.professional?.longitude ?? null,
    phone: profMeta.phone || '',
    baseAddress: profMeta.baseAddress || '',
    professional: user.professional
      ? {
          ...user.professional,
          phone: profMeta.phone || '',
          baseAddress: profMeta.baseAddress || ''
        }
      : null,
    delegatedProfessionalIds
  };
}

function getAppointmentOrigin(notes?: string | null): 'scale' | 'adhoc' {
  return SCALE_ORIGIN_REGEX.test(notes || '') ? 'scale' : 'adhoc';
}

function isSimText(value?: string | null): boolean {
  return (value || '').toLowerCase().includes('[sim-e2e]');
}

function isSimEmail(email?: string | null): boolean {
  return (email || '').trim().toLowerCase().startsWith('sim.e2e.');
}

export const adminRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {
  const adminGuard = { preHandler: [authenticate, requireSuperAdmin] };

  /**
   * GET /api/admin/overview
   * Contagens reais do sistema + alertas de higiene cadastral
   */
  app.get('/overview', adminGuard, async (_request, reply) => {
    const [
      users,
      patients,
      careTeamLinks,
      appointments,
      evolutions,
      settlements
    ] = await Promise.all([
      prisma.user.findMany({
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          professional: {
            select: {
              id: true,
              crm: true,
              specialty: true,
              latitude: true,
              longitude: true
            }
          }
        }
      }),
      prisma.patient.findMany({
        select: {
          id: true,
          name: true,
          email: true,
          cpf: true,
          careTeamMembers: {
            where: { active: true },
            select: { professionalId: true }
          }
        }
      }),
      prisma.careTeamMember.count({ where: { active: true } }),
      prisma.appointment.findMany({
        select: { status: true }
      }),
      listClinicalEvolutions(),
      prisma.financialSettlement.count()
    ]);

    let admins = 0;
    let professionals = 0;
    let secretaries = 0;
    const usersWithoutProfessional: Array<{ id: string; name: string; email: string; role: string }> = [];
    const professionalsWithoutCoords: Array<{
      id: string;
      userId: string;
      name: string;
      email: string;
      crm: string;
    }> = [];

    for (const u of users) {
      const roleUpper = (u.role || '').toUpperCase();
      if (roleUpper === 'ADMIN') admins += 1;
      else if (roleUpper === 'PROFESSIONAL') professionals += 1;
      else if (roleUpper === 'SECRETARY') secretaries += 1;

      if (roleUpper === 'PROFESSIONAL' && !u.professional) {
        usersWithoutProfessional.push({
          id: u.id,
          name: u.name,
          email: u.email,
          role: roleUpper
        });
      }

      if (
        u.professional &&
        (u.professional.latitude === null ||
          u.professional.latitude === undefined ||
          u.professional.longitude === null ||
          u.professional.longitude === undefined)
      ) {
        professionalsWithoutCoords.push({
          id: u.professional.id,
          userId: u.id,
          name: u.name,
          email: u.email,
          crm: u.professional.crm
        });
      }
    }

    const appointmentsByStatus: Record<string, number> = {};
    for (const apt of appointments) {
      const st = (apt.status || 'UNKNOWN').toUpperCase();
      appointmentsByStatus[st] = (appointmentsByStatus[st] || 0) + 1;
    }

    const orphanPatients = patients
      .filter((p) => p.careTeamMembers.length === 0)
      .map((p) => ({
        id: p.id,
        name: p.name,
        email: p.email,
        cpf: p.cpf
      }));

    return reply.send({
      counts: {
        users: users.length,
        admins,
        professionals,
        secretaries,
        patients: patients.length,
        careTeamLinks,
        appointments: appointments.length,
        appointmentsByStatus,
        evolutions: evolutions.length,
        settlements
      },
      alerts: {
        orphanPatients,
        usersWithoutProfessional,
        professionalsWithoutCoords
      }
    });
  });

  /**
   * GET /api/admin/users
   * Lista todas as contas com metadados estendidos e delegações (sem passwordHash)
   */
  app.get('/users', adminGuard, async (_request, reply) => {
    const [users, profMetaMap, delegationsMap] = await Promise.all([
      prisma.user.findMany({
        select: USER_SAFE_SELECT,
        orderBy: [{ createdAt: 'asc' }]
      }),
      getProfessionalsExtendedMap(),
      getSecretaryDelegationsMap()
    ]);

    return reply.send({
      users: users.map((u) => formatAdminUser(u, profMetaMap, delegationsMap))
    });
  });

  /**
   * POST /api/admin/users
   * Cria conta com qualquer role (ADMIN, PROFESSIONAL, SECRETARY) e registra auditoria
   */
  app.post('/users', adminGuard, async (request, reply) => {
    const parsed = CreateUserSchema.safeParse(request.body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      return reply.status(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: firstIssue?.message || 'Dados inválidos para criação de conta.'
      });
    }

    const {
      name,
      email,
      password,
      role,
      crm,
      specialty,
      phone,
      baseAddress,
      latitude,
      longitude,
      delegatedProfessionalIds
    } = parsed.data;

    const existing = await prisma.user.findUnique({
      where: { email },
      select: { id: true }
    });
    if (existing) {
      return reply.status(409).send({
        statusCode: 409,
        error: 'Conflict',
        message: 'Já existe uma conta cadastrada com este e-mail.'
      });
    }

    const passwordHash = await bcrypt.hash(password, 10);

    const created = await prisma.user.create({
      data: {
        name,
        email,
        passwordHash,
        role,
        ...(role === 'PROFESSIONAL'
          ? {
              professional: {
                create: {
                  crm: crm || 'Registro Pendente',
                  specialty: specialty || 'Atendimento Multidisciplinar',
                  latitude: latitude ?? -20.3012,
                  longitude: longitude ?? -40.2925
                }
              }
            }
          : {})
      },
      select: USER_SAFE_SELECT
    });

    if (created.professional?.id && (phone !== undefined || baseAddress !== undefined)) {
      await upsertProfessionalExtendedMeta(created.professional.id, {
        ...(phone !== undefined ? { phone } : {}),
        ...(baseAddress !== undefined ? { baseAddress } : {})
      });
    }

    if (role === 'SECRETARY' && Array.isArray(delegatedProfessionalIds)) {
      await upsertSecretaryDelegation(created.id, delegatedProfessionalIds);
    }

    const actorEmail = await getActorEmail(request);
    await appendAdminAuditLog({
      actorEmail,
      action: 'USER_CREATED',
      targetType: 'USER',
      targetId: created.id,
      summary: `Conta criada: ${created.name} <${created.email}> (${created.role}).`
    });

    const [profMetaMap, delegationsMap] = await Promise.all([
      getProfessionalsExtendedMap(),
      getSecretaryDelegationsMap()
    ]);

    return reply.status(201).send({
      user: formatAdminUser(created, profMetaMap, delegationsMap)
    });
  });

  /**
   * PATCH /api/admin/users/:id
   * Edita conta, metadados profissionais e delegações de secretária
   */
  app.patch<{ Params: { id: string } }>('/users/:id', adminGuard, async (request, reply) => {
    const { id } = request.params;
    const existing = await prisma.user.findUnique({
      where: { id },
      select: USER_SAFE_SELECT
    });

    if (!existing) {
      return reply.status(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: 'Usuário não encontrado.'
      });
    }

    const parsed = UpdateUserSchema.safeParse(request.body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      return reply.status(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: firstIssue?.message || 'Dados inválidos para atualização de conta.'
      });
    }

    const {
      name,
      email,
      role,
      crm,
      specialty,
      phone,
      baseAddress,
      latitude,
      longitude,
      delegatedProfessionalIds
    } = parsed.data;

    const nextRole = role || (existing.role || '').toUpperCase();
    const isTargetSuperAdmin = isSuperAdminEmail(existing.email);

    if ((isTargetSuperAdmin || existing.id === request.user.userId) && nextRole !== 'ADMIN') {
      return reply.status(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Não é permitido rebaixar o perfil do próprio Administrador Master.'
      });
    }

    if (isTargetSuperAdmin && email && email !== existing.email.toLowerCase()) {
      return reply.status(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Não é permitido alterar o e-mail do Administrador Master.'
      });
    }

    if (email && email !== existing.email.toLowerCase()) {
      const emailTaken = await prisma.user.findUnique({
        where: { email },
        select: { id: true }
      });
      if (emailTaken && emailTaken.id !== existing.id) {
        return reply.status(409).send({
          statusCode: 409,
          error: 'Conflict',
          message: 'Já existe outra conta utilizando este e-mail.'
        });
      }
    }

    await prisma.user.update({
      where: { id: existing.id },
      data: {
        ...(name !== undefined ? { name } : {}),
        ...(email !== undefined ? { email } : {}),
        ...(role !== undefined ? { role: nextRole } : {})
      }
    });

    let activeProfessionalId = existing.professional?.id || null;

    if (existing.professional) {
      if (
        crm !== undefined ||
        specialty !== undefined ||
        latitude !== undefined ||
        longitude !== undefined
      ) {
        await prisma.professional.update({
          where: { id: existing.professional.id },
          data: {
            ...(crm !== undefined ? { crm: crm || existing.professional.crm } : {}),
            ...(specialty !== undefined ? { specialty: specialty || existing.professional.specialty } : {}),
            ...(latitude !== undefined ? { latitude } : {}),
            ...(longitude !== undefined ? { longitude } : {})
          }
        });
      }
    } else if (nextRole === 'PROFESSIONAL') {
      const createdProf = await prisma.professional.create({
        data: {
          userId: existing.id,
          crm: crm || 'Registro Pendente',
          specialty: specialty || 'Atendimento Multidisciplinar',
          latitude: latitude ?? -20.3012,
          longitude: longitude ?? -40.2925
        },
        select: { id: true }
      });
      activeProfessionalId = createdProf.id;
    }

    if (activeProfessionalId && (phone !== undefined || baseAddress !== undefined)) {
      await upsertProfessionalExtendedMeta(activeProfessionalId, {
        ...(phone !== undefined ? { phone } : {}),
        ...(baseAddress !== undefined ? { baseAddress } : {})
      });
    }

    if (nextRole === 'SECRETARY' && delegatedProfessionalIds !== undefined) {
      if (delegatedProfessionalIds === null) {
        await clearSecretaryDelegation(existing.id);
      } else {
        await upsertSecretaryDelegation(existing.id, delegatedProfessionalIds);
      }
    } else if (role !== undefined && nextRole !== 'SECRETARY') {
      await clearSecretaryDelegation(existing.id);
    }

    const updated = await prisma.user.findUnique({
      where: { id: existing.id },
      select: USER_SAFE_SELECT
    });

    if (!updated) {
      return reply.status(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: 'Usuário não encontrado após atualização.'
      });
    }

    const actorEmail = await getActorEmail(request);
    await appendAdminAuditLog({
      actorEmail,
      action: 'USER_UPDATED',
      targetType: 'USER',
      targetId: updated.id,
      summary: `Conta atualizada: ${updated.name} <${updated.email}> (${updated.role}).`
    });

    const [profMetaMap, delegationsMap] = await Promise.all([
      getProfessionalsExtendedMap(),
      getSecretaryDelegationsMap()
    ]);

    return reply.send({
      user: formatAdminUser(updated, profMetaMap, delegationsMap)
    });
  });

  /**
   * POST /api/admin/users/:id/reset-password
   * Redefine senha com validação forte sem nunca registrar a senha em logs
   */
  app.post<{ Params: { id: string } }>('/users/:id/reset-password', adminGuard, async (request, reply) => {
    const { id } = request.params;
    const existing = await prisma.user.findUnique({
      where: { id },
      select: { id: true, name: true, email: true }
    });

    if (!existing) {
      return reply.status(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: 'Usuário não encontrado.'
      });
    }

    const parsed = ResetPasswordSchema.safeParse(request.body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      return reply.status(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: firstIssue?.message || 'Senha não atende aos requisitos de segurança.'
      });
    }

    const passwordHash = await bcrypt.hash(parsed.data.password, 10);
    await prisma.user.update({
      where: { id: existing.id },
      data: { passwordHash }
    });

    const actorEmail = await getActorEmail(request);
    await appendAdminAuditLog({
      actorEmail,
      action: 'USER_PASSWORD_RESET',
      targetType: 'USER',
      targetId: existing.id,
      summary: `Senha redefinida para a conta ${existing.name} <${existing.email}>.`
    });

    return reply.send({
      success: true,
      message: 'Senha redefinida com sucesso.'
    });
  });

  /**
   * DELETE /api/admin/users/:id
   * Exclui conta bloqueando auto-exclusão ou remoção do Super Admin
   */
  app.delete<{ Params: { id: string } }>('/users/:id', adminGuard, async (request, reply) => {
    const { id } = request.params;
    const existing = await prisma.user.findUnique({
      where: { id },
      select: { id: true, name: true, email: true, role: true }
    });

    if (!existing) {
      return reply.status(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: 'Usuário não encontrado.'
      });
    }

    if (existing.id === request.user.userId || isSuperAdminEmail(existing.email)) {
      return reply.status(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Não é permitido excluir a conta do Administrador Master.'
      });
    }

    await prisma.user.delete({ where: { id: existing.id } });
    await clearSecretaryDelegation(existing.id);

    const actorEmail = await getActorEmail(request);
    await appendAdminAuditLog({
      actorEmail,
      action: 'USER_DELETED',
      targetType: 'USER',
      targetId: existing.id,
      summary: `Conta excluída: ${existing.name} <${existing.email}> (${existing.role}).`
    });

    return reply.send({
      success: true,
      deletedId: existing.id
    });
  });

  /**
   * GET /api/admin/patients
   * Lista pacientes com Care Team ativo, total de agendamentos e metadados estendidos
   */
  app.get('/patients', adminGuard, async (_request, reply) => {
    const [patients, patientsMetaMap] = await Promise.all([
      prisma.patient.findMany({
        include: {
          careTeamMembers: {
            where: { active: true },
            select: { professionalId: true }
          },
          _count: {
            select: { appointments: true }
          }
        },
        orderBy: [{ name: 'asc' }]
      }),
      getPatientsExtendedMap()
    ]);

    return reply.send({
      patients: patients.map((p) => {
        const meta = patientsMetaMap[p.id] || {};
        return {
          id: p.id,
          name: p.name,
          cpf: p.cpf,
          email: p.email,
          phone: p.phone,
          address: p.address,
          latitude: p.latitude,
          longitude: p.longitude,
          createdAt: p.createdAt,
          updatedAt: p.updatedAt,
          careTeamProfessionalIds: p.careTeamMembers.map((m) => m.professionalId),
          appointmentsCount: p._count.appointments,
          extendedMeta: meta
        };
      })
    });
  });

  /**
   * PATCH /api/admin/patients/:id
   * Atualiza cadastro do paciente e sincroniza o Care Team autorizado
   */
  app.patch<{ Params: { id: string } }>('/patients/:id', adminGuard, async (request, reply) => {
    const { id } = request.params;
    const existing = await prisma.patient.findUnique({
      where: { id },
      select: { id: true, name: true, cpf: true }
    });

    if (!existing) {
      return reply.status(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: 'Paciente não encontrado.'
      });
    }

    const parsed = UpdatePatientSchema.safeParse(request.body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      return reply.status(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: firstIssue?.message || 'Dados inválidos para atualização do paciente.'
      });
    }

    const {
      name,
      cpf,
      email,
      phone,
      address,
      latitude,
      longitude,
      careTeamProfessionalIds
    } = parsed.data;

    if (cpf && cpf !== existing.cpf) {
      const cpfTaken = await prisma.patient.findUnique({
        where: { cpf },
        select: { id: true }
      });
      if (cpfTaken && cpfTaken.id !== existing.id) {
        return reply.status(409).send({
          statusCode: 409,
          error: 'Conflict',
          message: 'Já existe outro paciente cadastrado com este CPF.'
        });
      }
    }

    if (careTeamProfessionalIds !== undefined) {
      const uniqueIds = Array.from(
        new Set(careTeamProfessionalIds.map((pid) => pid.trim()).filter(Boolean))
      );

      if (uniqueIds.length > 0) {
        const foundPros = await prisma.professional.findMany({
          where: { id: { in: uniqueIds } },
          select: { id: true }
        });
        const foundSet = new Set(foundPros.map((p) => p.id));
        const missing = uniqueIds.filter((pid) => !foundSet.has(pid));
        if (missing.length > 0) {
          return reply.status(400).send({
            statusCode: 400,
            error: 'Bad Request',
            message: `Profissionais inválidos para o Care Team: ${missing.join(', ')}.`
          });
        }
      }

      if (uniqueIds.length === 0) {
        await prisma.careTeamMember.deleteMany({
          where: { patientId: existing.id }
        });
      } else {
        await prisma.careTeamMember.deleteMany({
          where: {
            patientId: existing.id,
            professionalId: { notIn: uniqueIds }
          }
        });
        for (const proId of uniqueIds) {
          await prisma.careTeamMember.upsert({
            where: {
              patientId_professionalId: {
                patientId: existing.id,
                professionalId: proId
              }
            },
            create: {
              patientId: existing.id,
              professionalId: proId,
              role: 'PRIMARY_CARE',
              active: true
            },
            update: {
              active: true
            }
          });
        }
      }
    }

    const updated = await prisma.patient.update({
      where: { id: existing.id },
      data: {
        ...(name !== undefined ? { name } : {}),
        ...(cpf !== undefined ? { cpf } : {}),
        ...(email !== undefined ? { email: email === '' ? null : email } : {}),
        ...(phone !== undefined ? { phone } : {}),
        ...(address !== undefined ? { address } : {}),
        ...(latitude !== undefined ? { latitude } : {}),
        ...(longitude !== undefined ? { longitude } : {})
      },
      include: {
        careTeamMembers: {
          where: { active: true },
          select: { professionalId: true }
        },
        _count: {
          select: { appointments: true }
        }
      }
    });

    const meta = (await getPatientsExtendedMap())[updated.id] || {};
    const actorEmail = await getActorEmail(request);
    await appendAdminAuditLog({
      actorEmail,
      action: 'PATIENT_UPDATED',
      targetType: 'PATIENT',
      targetId: updated.id,
      summary: `Paciente atualizado: ${updated.name} (Care Team: ${updated.careTeamMembers.length} profissional(is)).`
    });

    return reply.send({
      patient: {
        id: updated.id,
        name: updated.name,
        cpf: updated.cpf,
        email: updated.email,
        phone: updated.phone,
        address: updated.address,
        latitude: updated.latitude,
        longitude: updated.longitude,
        createdAt: updated.createdAt,
        updatedAt: updated.updatedAt,
        careTeamProfessionalIds: updated.careTeamMembers.map((m) => m.professionalId),
        appointmentsCount: updated._count.appointments,
        extendedMeta: meta
      }
    });
  });

  /**
   * DELETE /api/admin/patients/:id
   * Exclui paciente e registra auditoria
   */
  app.delete<{ Params: { id: string } }>('/patients/:id', adminGuard, async (request, reply) => {
    const { id } = request.params;
    const existing = await prisma.patient.findUnique({
      where: { id },
      select: { id: true, name: true }
    });

    if (!existing) {
      return reply.status(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: 'Paciente não encontrado.'
      });
    }

    await prisma.patient.delete({ where: { id: existing.id } });

    const actorEmail = await getActorEmail(request);
    await appendAdminAuditLog({
      actorEmail,
      action: 'PATIENT_DELETED',
      targetType: 'PATIENT',
      targetId: existing.id,
      summary: `Paciente excluído: ${existing.name}.`
    });

    return reply.send({
      success: true,
      deletedId: existing.id
    });
  });

  /**
   * GET /api/admin/appointments
   * Lista agendamentos com filtros opcionais e identificação de origem (scale | adhoc)
   */
  app.get<{
    Querystring: {
      status?: string;
      professionalId?: string;
      patientId?: string;
      limit?: string;
    };
  }>('/appointments', adminGuard, async (request, reply) => {
    const { status, professionalId, patientId, limit } = request.query || {};
    const parsedLimit = Number(limit);
    const take = Number.isFinite(parsedLimit)
      ? Math.max(1, Math.min(500, Math.floor(parsedLimit)))
      : 200;

    const where: {
      status?: string;
      professionalId?: string;
      patientId?: string;
    } = {};

    if (status && status.trim() && status.trim().toUpperCase() !== 'ALL') {
      where.status = status.trim().toUpperCase();
    }
    if (professionalId && professionalId.trim() && professionalId.trim() !== 'all') {
      where.professionalId = professionalId.trim();
    }
    if (patientId && patientId.trim() && patientId.trim() !== 'all') {
      where.patientId = patientId.trim();
    }

    const appointments = await prisma.appointment.findMany({
      where,
      include: {
        patient: { select: { id: true, name: true } },
        professional: {
          include: {
            user: { select: { id: true, name: true } }
          }
        }
      },
      orderBy: [{ scheduledTime: 'desc' }],
      take
    });

    return reply.send({
      appointments: appointments.map((apt) => ({
        id: apt.id,
        patientId: apt.patientId,
        patientName: apt.patient?.name || '',
        professionalId: apt.professionalId,
        professionalName: apt.professional?.user?.name || '',
        scheduledTime: apt.scheduledTime,
        durationMinutes: apt.durationMinutes,
        status: apt.status,
        latitude: apt.latitude,
        longitude: apt.longitude,
        notes: apt.notes,
        origin: getAppointmentOrigin(apt.notes),
        createdAt: apt.createdAt,
        updatedAt: apt.updatedAt
      }))
    });
  });

  /**
   * PATCH /api/admin/appointments/:id
   * Atualiza status, data/hora, duração, profissional e observações do agendamento
   */
  app.patch<{ Params: { id: string } }>('/appointments/:id', adminGuard, async (request, reply) => {
    const { id } = request.params;
    const existing = await prisma.appointment.findUnique({
      where: { id },
      select: { id: true, patientId: true, professionalId: true }
    });

    if (!existing) {
      return reply.status(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: 'Agendamento não encontrado.'
      });
    }

    const parsed = UpdateAppointmentSchema.safeParse(request.body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      return reply.status(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: firstIssue?.message || 'Dados inválidos para atualização do agendamento.'
      });
    }

    const { status, scheduledTime, durationMinutes, professionalId, notes } = parsed.data;

    let parsedScheduledTime: Date | undefined;
    if (scheduledTime !== undefined) {
      parsedScheduledTime = new Date(scheduledTime);
      if (Number.isNaN(parsedScheduledTime.getTime())) {
        return reply.status(400).send({
          statusCode: 400,
          error: 'Bad Request',
          message: 'Data/hora do agendamento inválida.'
        });
      }
    }

    if (professionalId !== undefined) {
      const proExists = await prisma.professional.findUnique({
        where: { id: professionalId },
        select: { id: true }
      });
      if (!proExists) {
        return reply.status(404).send({
          statusCode: 404,
          error: 'Not Found',
          message: 'Profissional selecionado não encontrado.'
        });
      }
    }

    const updated = await prisma.appointment.update({
      where: { id: existing.id },
      data: {
        ...(status !== undefined ? { status } : {}),
        ...(parsedScheduledTime !== undefined ? { scheduledTime: parsedScheduledTime } : {}),
        ...(durationMinutes !== undefined ? { durationMinutes } : {}),
        ...(professionalId !== undefined ? { professionalId } : {}),
        ...(notes !== undefined ? { notes } : {})
      },
      include: {
        patient: { select: { id: true, name: true } },
        professional: {
          include: {
            user: { select: { id: true, name: true } }
          }
        }
      }
    });

    const actorEmail = await getActorEmail(request);
    await appendAdminAuditLog({
      actorEmail,
      action: 'APPOINTMENT_UPDATED',
      targetType: 'APPOINTMENT',
      targetId: updated.id,
      summary: `Agendamento atualizado: ${updated.patient?.name || updated.patientId} (${updated.status}).`
    });

    return reply.send({
      appointment: {
        id: updated.id,
        patientId: updated.patientId,
        patientName: updated.patient?.name || '',
        professionalId: updated.professionalId,
        professionalName: updated.professional?.user?.name || '',
        scheduledTime: updated.scheduledTime,
        durationMinutes: updated.durationMinutes,
        status: updated.status,
        latitude: updated.latitude,
        longitude: updated.longitude,
        notes: updated.notes,
        origin: getAppointmentOrigin(updated.notes),
        createdAt: updated.createdAt,
        updatedAt: updated.updatedAt
      }
    });
  });

  /**
   * DELETE /api/admin/appointments/:id
   * Exclui agendamento e registra auditoria
   */
  app.delete<{ Params: { id: string } }>('/appointments/:id', adminGuard, async (request, reply) => {
    const { id } = request.params;
    const existing = await prisma.appointment.findUnique({
      where: { id },
      include: { patient: { select: { name: true } } }
    });

    if (!existing) {
      return reply.status(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: 'Agendamento não encontrado.'
      });
    }

    await prisma.appointment.delete({ where: { id: existing.id } });

    const actorEmail = await getActorEmail(request);
    await appendAdminAuditLog({
      actorEmail,
      action: 'APPOINTMENT_DELETED',
      targetType: 'APPOINTMENT',
      targetId: existing.id,
      summary: `Agendamento excluído: ${existing.patient?.name || existing.patientId}.`
    });

    return reply.send({
      success: true,
      deletedId: existing.id
    });
  });

  /**
   * GET /api/admin/audit-logs
   * Retorna trilha de auditoria administrativa e metadados (sem valores brutos) de ScalePlannerConfig
   */
  app.get<{ Querystring: { limit?: string } }>('/audit-logs', adminGuard, async (request, reply) => {
    const parsedLimit = Number(request.query?.limit);
    const limit = Number.isFinite(parsedLimit) ? parsedLimit : 100;

    const [logs, configs] = await Promise.all([
      listAdminAuditLogs(limit),
      prisma.scalePlannerConfig.findMany({
        select: { key: true, value: true, updatedAt: true },
        orderBy: [{ updatedAt: 'desc' }]
      })
    ]);

    const configKeys = configs.map((cfg) => ({
      key: cfg.key,
      updatedAt: cfg.updatedAt,
      sizeBytes: Buffer.byteLength(cfg.value || '', 'utf8')
    }));

    return reply.send({ logs, configKeys });
  });

  /**
   * POST /api/admin/maintenance/cleanup-sim
   * Remove registros sintéticos residuais ([SIM-E2E] / sim.e2e.*) preservando o Super Admin
   */
  app.post('/maintenance/cleanup-sim', adminGuard, async (request, reply) => {
    const [allAppointments, allPatients, allUsers] = await Promise.all([
      prisma.appointment.findMany({
        select: { id: true, notes: true }
      }),
      prisma.patient.findMany({
        select: { id: true, name: true, email: true }
      }),
      prisma.user.findMany({
        select: { id: true, name: true, email: true }
      })
    ]);

    const simAppointmentIds = allAppointments
      .filter((apt) => isSimText(apt.notes))
      .map((apt) => apt.id);

    const simPatientIds = allPatients
      .filter((pat) => isSimText(pat.name) || isSimEmail(pat.email))
      .map((pat) => pat.id);

    const simUserIds = allUsers
      .filter(
        (u) =>
          (isSimText(u.name) || isSimEmail(u.email)) &&
          !isSuperAdminEmail(u.email) &&
          u.id !== request.user.userId
      )
      .map((u) => u.id);

    let removedAppointments = 0;
    if (simAppointmentIds.length > 0) {
      const res = await prisma.appointment.deleteMany({
        where: { id: { in: simAppointmentIds } }
      });
      removedAppointments = res.count;
    }

    let removedPatients = 0;
    if (simPatientIds.length > 0) {
      const res = await prisma.patient.deleteMany({
        where: { id: { in: simPatientIds } }
      });
      removedPatients = res.count;
    }

    let removedUsers = 0;
    if (simUserIds.length > 0) {
      const res = await prisma.user.deleteMany({
        where: { id: { in: simUserIds } }
      });
      removedUsers = res.count;
    }

    const totalRemoved = removedAppointments + removedPatients + removedUsers;
    const actorEmail = await getActorEmail(request);
    await appendAdminAuditLog({
      actorEmail,
      action: 'MAINTENANCE_CLEANUP_SIM',
      targetType: 'SYSTEM',
      targetId: null,
      summary: `Limpeza [SIM-E2E]: ${removedAppointments} agendamento(s), ${removedPatients} paciente(s) e ${removedUsers} conta(s) removidos.`
    });

    return reply.send({
      success: true,
      removed: {
        appointments: removedAppointments,
        patients: removedPatients,
        users: removedUsers
      },
      totalRemoved
    });
  });
};
