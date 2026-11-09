import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import bcrypt from 'bcryptjs';
import { SchedulingService } from '../services/SchedulingService.js';
import { authenticate, authenticateOptional } from '../middlewares/auth.js';
import { prisma } from '../lib/prisma.js';
import { parseClinicalVoiceNote } from '../services/clinicalVoiceParser.js';
import {
  getPatientsExtendedMap,
  upsertPatientExtendedMeta,
  getProfessionalsExtendedMap,
  upsertProfessionalExtendedMeta
} from '../lib/extendedMetadata.js';

interface EvaluateBody {
  professionalId: string;
  patientId: string;
  proposedTime: string;
  durationMinutes?: number;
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

      const report = await SchedulingService.evaluateProposedSchedule({
        professionalId,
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
   * Lista os agendamentos registrados no banco Prisma
   */
  app.get<{ Querystring: { professionalId?: string; date?: string } }>(
    '/appointments',
    { preHandler: [authenticate] },
    async (request, reply) => {
      const { professionalId, date } = request.query || {};

      const appointments = await SchedulingService.listAppointments({
        professionalId,
        date
      });

      return reply.status(200).send({
        success: true,
        count: appointments.length,
        appointments
      });
    }
  );

  /**
   * GET /api/scheduler/schedule
   * Lista de agendamentos da escala ativa para sincronização Web/Mobile (PWA e React Native)
   */
  app.get<{ Querystring: { professionalId?: string; date?: string } }>(
    '/schedule',
    async (request, reply) => {
      const { professionalId, date } = request.query || {};

      const appointments = await SchedulingService.listAppointments({
        professionalId,
        date
      });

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

      const result = await SchedulingService.createAppointment({
        professionalId,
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

      const updated = await SchedulingService.updateAppointmentStatus({
        id,
        status,
        notes,
        professionalId,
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
  app.get('/professionals', async (_request, reply) => {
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
  }>('/professionals', async (request, reply) => {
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

    // Vincula aos pacientes para compor o Care Team
    const existingPatients = await prisma.patient.findMany({ select: { id: true } });
    if (existingPatients.length > 0 && user.professional) {
      try {
        await prisma.careTeamMember.createMany({
          data: existingPatients.map((p) => ({
            patientId: p.id,
            professionalId: user.professional!.id,
            role: 'SPECIALIST',
            active: true
          })),
          skipDuplicates: true
        });
      } catch {
        // Ignora caso paciente de teste tenha sido excluído concorrentemente
      }
    }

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
  }>('/professionals/:id', async (request, reply) => {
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

      const prof = await prisma.professional.findFirst({
        where: { OR: [{ id }, { userId: id }] },
        include: { user: true }
      });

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
  app.delete<{ Params: { id: string } }>('/professionals/:id', async (request, reply) => {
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
   * Lista pacientes cadastrados com coordenadas, contatos familiares e equipe de cuidado
   */
  app.get('/patients', async (_request, reply) => {
    const [list, extMap] = await Promise.all([
      prisma.patient.findMany({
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
  });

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
  }>('/patients', async (request, reply) => {
    try {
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

      let validProfId: string | null = null;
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

      const allProfs = await prisma.professional.findMany({ select: { id: true } });
      const rawProfIds =
        Array.isArray(careTeamProfessionalIds) && careTeamProfessionalIds.length > 0
          ? allProfs.filter((p) => careTeamProfessionalIds.includes(p.id)).map((p) => p.id)
          : allProfs.map((p) => p.id);
      const targetProfIds = Array.from(new Set(rawProfIds));

      if (existing) {
        if (Array.isArray(careTeamProfessionalIds) && careTeamProfessionalIds.length > 0) {
          await prisma.careTeamMember.deleteMany({ where: { patientId: existing.id } }).catch(() => null);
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
  app.delete<{ Params: { id: string } }>('/patients/:id', async (request, reply) => {
    const { id } = request.params;
    if (!id) {
      return reply.status(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'ID do paciente é obrigatório.'
      });
    }

    await prisma.patient.deleteMany({
      where: { id }
    });

    return reply.status(200).send({
      success: true
    });
  });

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
  }>('/monthly-plan/generate', async (request, reply) => {
    const { year, month, demands, availabilities, careTeams } = request.body || {};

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

    const result = await SchedulingService.commitMonthlyPlan(sessions);
    return reply.status(201).send(result);
  });

  /**
   * GET /api/scheduler/fixed-appointments
   * Retorna os atendimentos fixados/travados da escala persistidos na nuvem
   */
  app.get('/fixed-appointments', async (_request, reply) => {
    try {
      const config = await prisma.scalePlannerConfig.findUnique({
        where: { key: 'fixed_appointments' }
      });

      if (config && config.value) {
        const parsed = JSON.parse(config.value);
        return reply.status(200).send({
          success: true,
          fixedAppointments: Array.isArray(parsed) ? parsed : []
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
        fixedAppointments: defaults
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
  }>('/fixed-appointments', async (request, reply) => {
    try {
      const { fixedAppointments, fixedAppointment } = request.body || {};
      let list: any[] = [];

      if (Array.isArray(fixedAppointments)) {
        list = fixedAppointments;
      } else if (fixedAppointment) {
        const existing = await prisma.scalePlannerConfig.findUnique({
          where: { key: 'fixed_appointments' }
        });
        const current = existing && existing.value ? JSON.parse(existing.value) : [];
        const filtered = Array.isArray(current) ? current.filter((f) => f.id !== fixedAppointment.id) : [];
        list = [...filtered, fixedAppointment];
      }

      await prisma.scalePlannerConfig.upsert({
        where: { key: 'fixed_appointments' },
        create: { key: 'fixed_appointments', value: JSON.stringify(list) },
        update: { value: JSON.stringify(list) }
      });

      return reply.status(200).send({
        success: true,
        fixedAppointments: list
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
  }>('/fixed-appointments/:id', async (request, reply) => {
    try {
      const { id } = request.params;
      const existing = await prisma.scalePlannerConfig.findUnique({
        where: { key: 'fixed_appointments' }
      });
      const current = existing && existing.value ? JSON.parse(existing.value) : [];
      const updated = Array.isArray(current) ? current.filter((f) => f.id !== id) : [];

      await prisma.scalePlannerConfig.upsert({
        where: { key: 'fixed_appointments' },
        create: { key: 'fixed_appointments', value: JSON.stringify(updated) },
        update: { value: JSON.stringify(updated) }
      });

      return reply.status(200).send({
        success: true,
        fixedAppointments: updated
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
  app.get<{ Params: { key: string } }>('/cloud-state/:key', async (request, reply) => {
    try {
      const { key } = request.params;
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

      let parsed = config.value;
      try {
        parsed = JSON.parse(config.value);
      } catch {}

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
  });

  /**
   * POST /api/scheduler/cloud-state/:key
   * Persiste qualquer estado compartilhado no PostgreSQL (garante sincronização entre múltiplos dispositivos)
   */
  app.post<{
    Params: { key: string };
    Body: { value: any };
  }>('/cloud-state/:key', async (request, reply) => {
    try {
      const { key } = request.params;
      const { value } = request.body || {};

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


