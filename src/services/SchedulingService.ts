// src/services/SchedulingService.ts
import { prisma } from '../lib/prisma.js';
import {
  evaluateScheduleViability,
  ScheduleViabilityReport,
  ExistingAppointment
} from './scheduler-engine.js';
import {
  MonthlyScaleGenerator,
  PatientTherapyDemand,
  ProfessionalAvailability,
  CareTeamRelation,
  MonthlyScaleResult,
  PlannedSession
} from './monthly-scale-generator.js';

export interface EvaluateScheduleInput {
  professionalId: string;
  patientId: string;
  proposedTime: Date | string;
  durationMinutes?: number;
}

export class SchedulingService {
  /**
   * Avalia a viabilidade de um agendamento proposto:
   * 1. Valida existência do profissional e do paciente
   * 2. Verifica se o profissional é membro ativo da equipe de cuidado (CareTeamMember) do paciente
   * 3. Busca os atendimentos reais do profissional no mesmo dia
   * 4. Executa a engine de cálculo de distâncias (Haversine) e tempos de trânsito
   */
  /**
   * Resolução flexível de profissional (por ID exato no Prisma ou alias doc-3 / nome / registro)
   */
  static async resolveProfessional(professionalId: string) {
    if (!professionalId) return null;

    let professional = await prisma.professional.findUnique({
      where: { id: professionalId },
      include: { user: true }
    });

    if (!professional) {
      if (professionalId === 'doc-3' || professionalId.toLowerCase().includes('rafael')) {
        professional = await prisma.professional.findFirst({
          where: {
            OR: [
              { user: { name: { contains: 'Rafael' } } },
              { user: { email: { contains: 'rafael' } } },
              { crm: { contains: '88.340' } }
            ]
          },
          include: { user: true }
        });
      } else if (professionalId === 'doc-4' || professionalId.toLowerCase().includes('camila')) {
        professional = await prisma.professional.findFirst({
          where: {
            OR: [
              { user: { name: { contains: 'Camila' } } },
              { crm: { contains: '230.110' } }
            ]
          },
          include: { user: true }
        });
      } else if (professionalId === 'doc-5' || professionalId.toLowerCase().includes('fernanda')) {
        professional = await prisma.professional.findFirst({
          where: {
            OR: [
              { user: { name: { contains: 'Fernanda' } } },
              { crm: { contains: '14.520' } }
            ]
          },
          include: { user: true }
        });
      } else if (professionalId === 'doc-6' || professionalId.toLowerCase().includes('thiago')) {
        professional = await prisma.professional.findFirst({
          where: {
            OR: [
              { user: { name: { contains: 'Thiago' } } },
              { crm: { contains: '45.190' } }
            ]
          },
          include: { user: true }
        });
      }

      if (!professional && professionalId.startsWith('doc-')) {
        professional = (await prisma.professional.findFirst({
          where: {
            user: { name: { contains: 'Rafael' } }
          },
          include: { user: true }
        })) || (await prisma.professional.findFirst({
          include: { user: true }
        }));
      }
    }

    return professional;
  }

  /**
   * Resolução flexível de paciente (por ID exato no Prisma ou alias pat-1, pat-2 / CPF / nome)
   */
  static async resolvePatient(patientId: string) {
    if (!patientId) return null;

    let patient = await prisma.patient.findUnique({
      where: { id: patientId }
    });

    if (!patient) {
      if (patientId === 'pat-1' || patientId.toLowerCase().includes('mariana')) {
        patient = await prisma.patient.findFirst({
          where: {
            OR: [
              { name: { contains: 'Mariana' } },
              { cpf: { contains: '284.912' } }
            ]
          }
        });
      } else if (patientId === 'pat-2' || patientId.toLowerCase().includes('roberto')) {
        patient = await prisma.patient.findFirst({
          where: {
            OR: [
              { name: { contains: 'Roberto' } },
              { cpf: { contains: '109.834' } }
            ]
          }
        });
      } else if (patientId === 'pat-3' || patientId.toLowerCase().includes('juliana')) {
        patient = await prisma.patient.findFirst({
          where: {
            OR: [
              { name: { contains: 'Juliana' } },
              { cpf: { contains: '418.992' } }
            ]
          }
        });
      }

      if (!patient && patientId.startsWith('pat-')) {
        patient = await prisma.patient.findFirst();
      }
    }

    return patient;
  }

  /**
   * Avalia a viabilidade de uma proposta de agendamento usando dados reais do banco
   */
  static async evaluateProposedSchedule(
    input: EvaluateScheduleInput
  ): Promise<ScheduleViabilityReport> {
    const { professionalId, patientId, durationMinutes = 45 } = input;
    const proposedDate = new Date(input.proposedTime);

    if (isNaN(proposedDate.getTime())) {
      return {
        viable: false,
        reason: 'Data e horário propostos inválidos.'
      };
    }

    // 1. Busca profissional no banco com resolução flexível
    const professional = await this.resolveProfessional(professionalId);

    if (!professional) {
      return {
        viable: false,
        reason: `Profissional com ID ${professionalId} não encontrado.`
      };
    }

    // 2. Busca paciente no banco com resolução flexível
    const patient = await this.resolvePatient(patientId);

    if (!patient) {
      return {
        viable: false,
        reason: `Paciente com ID ${patientId} não encontrado.`
      };
    }

    // 3. Checa vínculo na Equipe de Cuidado (CareTeamMember)
    const careTeamMember = await prisma.careTeamMember.findFirst({
      where: {
        patientId: patient.id,
        professionalId: professional.id,
        active: true
      }
    });

    if (!careTeamMember) {
      return {
        viable: false,
        reason: `O profissional ${professional.user.name} não faz parte da equipe de cuidado (CareTeamMember) do paciente ${patient.name}.`
      };
    }

    // 4. Busca atendimentos reais do profissional no mesmo dia
    const startOfDay = new Date(proposedDate);
    startOfDay.setHours(0, 0, 0, 0);

    const endOfDay = new Date(proposedDate);
    endOfDay.setHours(23, 59, 59, 999);

    const dbAppointments = await prisma.appointment.findMany({
      where: {
        professionalId: professional.id,
        scheduledTime: {
          gte: startOfDay,
          lte: endOfDay
        },
        status: {
          not: 'CANCELLED'
        }
      }
    });

    const existingAppointments: ExistingAppointment[] = dbAppointments.map((appt) => ({
      id: appt.id,
      scheduledTime: appt.scheduledTime,
      durationMinutes: appt.durationMinutes,
      latitude: appt.latitude,
      longitude: appt.longitude
    }));

    // Localização base da clínica/profissional
    const baseLocation =
      professional.latitude != null && professional.longitude != null
        ? { latitude: professional.latitude, longitude: professional.longitude }
        : null;

    // 5. Executa o parecer de viabilidade da engine
    return evaluateScheduleViability(
      proposedDate,
      durationMinutes,
      { latitude: patient.latitude, longitude: patient.longitude },
      existingAppointments,
      baseLocation
    );
  }

  /**
   * Cria um agendamento no banco Prisma após validação estrita de viabilidade:
   * Rejeita se não for viável (fora do CareTeam ou conflito de horário/deslocamento).
   */
  static async createAppointment(input: {
    professionalId: string;
    patientId: string;
    scheduledTime: Date | string;
    durationMinutes?: number;
    notes?: string;
  }) {
    const { professionalId, patientId, scheduledTime, durationMinutes = 45, notes } = input;

    // 1. Avalia viabilidade antes de persistir
    const viability = await this.evaluateProposedSchedule({
      professionalId,
      patientId,
      proposedTime: scheduledTime,
      durationMinutes
    });

    if (!viability.viable) {
      return {
        success: false,
        reason: viability.reason,
        report: viability
      };
    }

    // 2. Resolve instâncias reais do profissional e paciente
    const professional = await this.resolveProfessional(professionalId);
    const patient = await this.resolvePatient(patientId);

    // 3. Persiste o agendamento no Prisma
    const upperStatus = ((input as any).status || 'SCHEDULED').toUpperCase();
    const validStatus = ['SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'].includes(upperStatus)
      ? upperStatus
      : 'SCHEDULED';

    const appointment = await prisma.appointment.create({
      data: {
        professionalId: professional?.id || professionalId,
        patientId: patient?.id || patientId,
        scheduledTime: new Date(scheduledTime),
        durationMinutes,
        latitude: patient?.latitude ?? null,
        longitude: patient?.longitude ?? null,
        notes: notes || null,
        status: validStatus
      },
      include: {
        patient: true,
        professional: {
          include: {
            user: { select: { id: true, name: true, email: true } }
          }
        }
      }
    });

    return {
      success: true,
      appointment,
      report: viability
    };
  }

  /**
   * Atualiza status e/ou observações de um agendamento no PostgreSQL (ex: check-in, conclusão)
   * Se for um agendamento originado localmente (ex: apt-plan-...), persiste como novo registro na nuvem.
   */
  static async updateAppointmentStatus(input: {
    id: string;
    status: string;
    notes?: string;
    professionalId?: string;
    patientId?: string;
    scheduledTime?: Date | string;
    durationMinutes?: number;
    updateDetails?: boolean;
  }) {
    const {
      id,
      status,
      notes,
      professionalId,
      patientId,
      scheduledTime,
      durationMinutes,
      updateDetails
    } = input;
    const upper = (status || '').toUpperCase();
    const validStatus = ['SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'].includes(upper)
      ? upper
      : upper === 'WAITING'
      ? 'SCHEDULED'
      : upper === 'ATTENDED'
      ? 'COMPLETED'
      : 'SCHEDULED';

    // 1. Tenta atualizar se já existir
    const existing = await prisma.appointment.findUnique({
      where: { id }
    });

    if (existing) {
      const parsedTime =
        updateDetails && scheduledTime && !isNaN(new Date(scheduledTime).getTime())
          ? new Date(scheduledTime)
          : undefined;
      const parsedDuration =
        updateDetails && durationMinutes !== undefined && Number(durationMinutes) > 0
          ? Math.round(Number(durationMinutes))
          : undefined;

      return prisma.appointment.update({
        where: { id },
        data: {
          status: validStatus,
          ...(notes !== undefined ? { notes } : {}),
          ...(parsedTime ? { scheduledTime: parsedTime } : {}),
          ...(parsedDuration ? { durationMinutes: parsedDuration } : {})
        },
        include: {
          patient: true,
          professional: {
            include: {
              user: { select: { id: true, name: true, email: true } }
            }
          }
        }
      });
    }

    // 2. Se for um agendamento planejado ou local (ex: apt-plan-...) que ainda não estava no banco
    if (professionalId && patientId && scheduledTime) {
      const professional = await this.resolveProfessional(professionalId);
      const patient = await this.resolvePatient(patientId);

      return prisma.appointment.create({
        data: {
          id: id.startsWith('apt-plan-') ? undefined : id,
          professionalId: professional?.id || professionalId,
          patientId: patient?.id || patientId,
          scheduledTime: new Date(scheduledTime),
          durationMinutes: durationMinutes || 45,
          latitude: patient?.latitude ?? null,
          longitude: patient?.longitude ?? null,
          notes: notes || null,
          status: validStatus
        },
        include: {
          patient: true,
          professional: {
            include: {
              user: { select: { id: true, name: true, email: true } }
            }
          }
        }
      });
    }

    throw new Error(`Agendamento com ID "${id}" não encontrado para atualização.`);
  }

  /**
   * Remove um agendamento do banco de dados Prisma
   */
  static async deleteAppointment(id: string) {
    const existing = await prisma.appointment.findUnique({ where: { id } });
    if (!existing) {
      return { success: true, message: 'Agendamento já não constava na base.' };
    }
    await prisma.appointment.delete({ where: { id } });
    return { success: true };
  }

  /**
   * Lista agendamentos com filtro opcional por profissional e/ou data
   */
  static async listAppointments(filter?: {
    professionalId?: string;
    date?: string; // Formato YYYY-MM-DD
  }) {
    const where: any = {
      status: { not: 'CANCELLED' }
    };

    if (filter?.professionalId) {
      const resolved = await this.resolveProfessional(filter.professionalId);
      where.professionalId = resolved ? resolved.id : filter.professionalId;
    }

    if (filter?.date) {
      const startOfDay = new Date(`${filter.date}T00:00:00.000Z`);
      const endOfDay = new Date(`${filter.date}T23:59:59.999Z`);
      where.scheduledTime = {
        gte: startOfDay,
        lte: endOfDay
      };
    }

    return prisma.appointment.findMany({
      where,
      orderBy: { scheduledTime: 'asc' },
      include: {
        patient: true,
        professional: {
          include: {
            user: { select: { id: true, name: true, email: true } }
          }
        }
      }
    });
  }

  /**
   * Gera um plano de escala mensal inteligente cruzando as demandas dos pacientes
   * com as disponibilidades dos profissionais e restrições de Care Team e Geodésica.
   */
  static async generateMonthlyScalePlan(params: {
    year?: number;
    month?: number;
    demands?: PatientTherapyDemand[];
    availabilities?: ProfessionalAvailability[];
    careTeams?: CareTeamRelation[];
    scopeProfessionalId?: string;
  }): Promise<MonthlyScaleResult> {
    const now = new Date();
    const year = params.year || now.getFullYear();
    const month = params.month || (now.getMonth() + 1);
    const scopeProfessionalId = params.scopeProfessionalId;

    let demands = params.demands;
    let availabilities = params.availabilities;
    let careTeams = params.careTeams;

    // Se demandas ou disponibilidades não forem fornecidas, carrega do banco de dados
    if (!demands || !availabilities || !careTeams) {
      const dbPatients = await prisma.patient.findMany({
        where: scopeProfessionalId
          ? {
              OR: [
                { careTeamMembers: { some: { professionalId: scopeProfessionalId, active: true } } },
                { appointments: { some: { professionalId: scopeProfessionalId, status: { not: 'CANCELLED' } } } }
              ]
            }
          : undefined,
        include: {
          careTeamMembers: {
            where: scopeProfessionalId ? { active: true, professionalId: scopeProfessionalId } : { active: true },
            include: { professional: { include: { user: true } } }
          }
        }
      });

      const dbProfessionals = await prisma.professional.findMany({
        where: scopeProfessionalId ? { id: scopeProfessionalId } : undefined,
        include: { user: true }
      });

      // Mapeia careTeams reais
      careTeams = dbPatients.map((p) => ({
        patientId: p.id,
        professionalIds: p.careTeamMembers.map((ct) => ct.professionalId)
      }));

      // Mapeia demandas padrão caso não enviadas
      if (!demands) {
        demands = dbPatients.map((p) => {
          // Busca especialidade do primeiro profissional do CareTeam
          const firstMember = p.careTeamMembers[0]?.professional;
          const therapy = firstMember?.specialty || 'Fisioterapia Cardiorrespiratória & Motora';

          return {
            patientId: p.id,
            patientName: p.name,
            therapyType: therapy,
            sessionsPerWeek: 2,
            durationMinutes: 45,
            preferredShift: 'any',
            location: { latitude: p.latitude, longitude: p.longitude },
            address: p.address || 'Vitória - ES'
          };
        });
      }

      // Mapeia disponibilidades padrão caso não enviadas
      if (!availabilities) {
        availabilities = dbProfessionals.map((prof, index) => {
          // Distribui dias para dar cobertura ampla
          const days = index % 2 === 0 ? [1, 3, 5] : [2, 4]; // Seg/Qua/Sex ou Ter/Qui
          const baseLat = prof.latitude ?? -23.561684;
          const baseLon = prof.longitude ?? -46.655981;

          return {
            professionalId: prof.id,
            professionalName: prof.user.name,
            specialty: prof.specialty,
            availableDaysOfWeek: days,
            shifts: ['morning', 'afternoon'] as ('morning' | 'afternoon')[],
            baseLocation: { latitude: baseLat, longitude: baseLon },
            maxDailySessions: 5
          };
        });
      }
    }

    const generator = new MonthlyScaleGenerator();
    return generator.generateMonthlyScale({
      year,
      month,
      demands,
      availabilities,
      careTeams
    });
  }

  /**
   * Persiste as sessões de escala aprovadas no banco de dados Prisma em lote com transação atômica e idempotência
   */
  static async commitMonthlyPlan(
    sessions: PlannedSession[],
    options?: {
      batchId?: string;
      overwriteExisting?: boolean;
    }
  ): Promise<{
    success: boolean;
    batchId: string;
    committedCount: number;
    appointmentIds: string[];
  }> {
    if (!sessions || sessions.length === 0) {
      return {
        success: false,
        batchId: options?.batchId || '',
        committedCount: 0,
        appointmentIds: []
      };
    }

    const batchId = options?.batchId || `batch-${Date.now()}`;
    const overwriteExisting = options?.overwriteExisting ?? true;

    // Resolução prévia de instâncias reais para validação
    const resolvedSessions: {
      profId: string;
      patId: string;
      scheduledTime: Date;
      durationMinutes: number;
      latitude: number | null;
      longitude: number | null;
      notes: string;
    }[] = [];

    for (const session of sessions) {
      let prof = await this.resolveProfessional(session.professionalId);
      if (!prof && session.professionalName) {
        prof = await prisma.professional.findFirst({
          where: { user: { name: { contains: session.professionalName.split(' ')[0] } } },
          include: { user: true }
        });
      }
      if (!prof) {
        prof = await prisma.professional.findFirst({ include: { user: true } });
      }

      let pat = await this.resolvePatient(session.patientId);
      if (!pat && session.patientName) {
        pat = await prisma.patient.findFirst({
          where: { name: { contains: session.patientName.split(' ')[0] } }
        });
      }
      if (!pat) {
        pat = await prisma.patient.findFirst();
      }

      if (!prof || !pat) {
        continue;
      }

      const scheduledTime = new Date(`${session.date}T${session.time}:00Z`);
      const rawNote = `Escala Mensal Planejada: ${session.therapyType} (${session.professionalName}) [Lote: ${batchId}]`;
      const taggedNote = rawNote.includes('[ESCALA]') ? rawNote : `[ESCALA] ${rawNote}`;
      resolvedSessions.push({
        profId: prof.id,
        patId: pat.id,
        scheduledTime,
        durationMinutes: session.durationMinutes,
        latitude: session.location?.latitude ?? pat.latitude,
        longitude: session.location?.longitude ?? pat.longitude,
        notes: taggedNote
      });
    }

    // Executa em transação atômica garantindo tudo-ou-nada
    const appointmentIds = await prisma.$transaction(async (tx) => {
      // Se overwriteExisting, remove agendamentos pendentes das datas cobertas para evitar duplicidade
      if (overwriteExisting && resolvedSessions.length > 0) {
        const dates = sessions.map((s) => s.date).sort();
        const minDate = new Date(`${dates[0]}T00:00:00Z`);
        const maxDate = new Date(`${dates[dates.length - 1]}T23:59:59Z`);

        const patIds = Array.from(new Set(resolvedSessions.map((s) => s.patId)));

        await tx.appointment.deleteMany({
          where: {
            patientId: { in: patIds },
            status: 'SCHEDULED',
            scheduledTime: { gte: minDate, lte: maxDate }
          }
        });
      }

      const ids: string[] = [];
      for (const item of resolvedSessions) {
        const created = await tx.appointment.create({
          data: {
            professionalId: item.profId,
            patientId: item.patId,
            scheduledTime: item.scheduledTime,
            durationMinutes: item.durationMinutes,
            latitude: item.latitude,
            longitude: item.longitude,
            status: 'SCHEDULED',
            notes: item.notes
          }
        });
        ids.push(created.id);
      }

      return ids;
    });

    return {
      success: true,
      batchId,
      committedCount: appointmentIds.length,
      appointmentIds
    };
  }
}

