// src/routes/auth.routes.ts
import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import bcrypt from 'bcryptjs';
import { prisma } from '../lib/prisma.js';
import { authenticate, authenticateOptional, requireRole } from '../middlewares/auth.js';
import { RegisterSchema } from '../lib/validators.js';
import {
  getProfessionalsExtendedMap,
  upsertProfessionalExtendedMeta,
  getSecretaryDelegationsMap
} from '../lib/extendedMetadata.js';
import { isSuperAdminEmail } from '../lib/patientAccess.js';

interface LoginBody {
  email?: string;
  password?: string;
}

interface RegisterBody {
  name: string;
  email: string;
  password: string;
  role?: string;
  profession?: string;
  specialty?: string;
  councilNumber?: string;
  crm?: string;
  cpf?: string;
  phone?: string;
  latitude?: number;
  longitude?: number;
  linkToCareTeams?: boolean;
}

interface UpdateProfileBody {
  userId?: string;
  professionalId?: string;
  name?: string;
  specialty?: string;
  councilNumber?: string;
  crm?: string;
  phone?: string;
  baseAddress?: string;
  latitude?: number;
  longitude?: number;
}

export const authRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {
  /**
   * POST /api/auth/login
   * Valida credenciais com bcrypt e retorna JWT com userId e role
   */
  app.post<{ Body: LoginBody }>('/login', async (request, reply) => {
    const rawEmail = (request.body?.email || '').trim().toLowerCase();
    const rawPassword = request.body?.password;

    if (!rawEmail || !rawPassword) {
      return reply.status(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'E-mail e senha são obrigatórios.'
      });
    }

    // Validação estrita de formato de e-mail (não permite apenas "dr lucas" ou apelidos)
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(rawEmail)) {
      return reply.status(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'E-mail inválido. O login corporativo exige um e-mail válido (ex: lucas@omnisaude.com.br).'
      });
    }

    // 1. Busca estrita por e-mail no Prisma
    const user = await prisma.user.findUnique({
      where: { email: rawEmail },
      include: { professional: true }
    });

    if (!user) {
      return reply.status(401).send({
        statusCode: 401,
        error: 'Unauthorized',
        message: 'Credenciais inválidas: e-mail ou senha incorretos.'
      });
    }

    // 2. Validação estrita e segura de senha criptografada via bcrypt
    const isPasswordValid = await bcrypt.compare(rawPassword, user.passwordHash);

    if (!isPasswordValid) {
      return reply.status(401).send({
        statusCode: 401,
        error: 'Unauthorized',
        message: 'Credenciais inválidas: e-mail ou senha incorretos.'
      });
    }

    const isSuperAdmin = isSuperAdminEmail(user.email);
    let effectiveRole = user.role;
    if (isSuperAdmin && user.role !== 'ADMIN') {
      await prisma.user.update({
        where: { id: user.id },
        data: { role: 'ADMIN' }
      });
      effectiveRole = 'ADMIN';
    }

    // Geração do JWT contendo userId e role
    const token = app.jwt.sign(
      {
        userId: user.id,
        role: effectiveRole
      },
      { expiresIn: '7d' }
    );

    const emailLower = (user.email || '').toLowerCase().trim();
    const isSecretary = (effectiveRole || '').toUpperCase() === 'SECRETARY';
    let delegatedProfessionalIds: string[] | null | undefined;
    if (isSecretary) {
      const delegationsMap = await getSecretaryDelegationsMap();
      delegatedProfessionalIds = Object.prototype.hasOwnProperty.call(delegationsMap, user.id)
        ? delegationsMap[user.id]
        : null;
    }

    return reply.status(200).send({
      message: 'Login realizado com sucesso',
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: effectiveRole,
        isSuperAdmin,
        avatar: emailLower === 'sabrinapradolucas@elohabilitar.com.br' ? '/avatars/sabrina-prado-lucas.png' : null,
        professionalId: user.professional?.id || null,
        professional: user.professional || null,
        ...(isSecretary ? { delegatedProfessionalIds } : {})
      }
    });
  });

  /**
   * POST /api/auth/register
   * Cria novo usuário e perfil profissional integrado com senha criptografada via bcrypt e validação Zod
   */
  app.post<{ Body: RegisterBody }>(
    '/register',
    { preHandler: [authenticateOptional] },
    async (request, reply) => {
    const parseResult = RegisterSchema.safeParse(request.body);
    if (!parseResult.success) {
      const firstIssue = parseResult.error.issues[0];
      return reply.status(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: firstIssue.message,
        errors: parseResult.error.flatten().fieldErrors
      });
    }

    const {
      name,
      email,
      password,
      role,
      profession,
      specialty,
      councilNumber,
      crm,
      latitude,
      longitude
    } = parseResult.data;

    const normalizedRole = (role || 'PROFESSIONAL').trim().toUpperCase() || 'PROFESSIONAL';
    const isAdminCaller = (request.user?.role || '').toUpperCase() === 'ADMIN';
    if (normalizedRole !== 'PROFESSIONAL' && !isAdminCaller) {
      return reply.status(403).send({
        statusCode: 403,
        error: 'Forbidden',
        message: 'Apenas administradores podem criar contas com perfil privilegiado (ADMIN ou SECRETARY).'
      });
    }

    const existingUser = await prisma.user.findUnique({
      where: { email: email.toLowerCase().trim() }
    });

    if (existingUser) {
      return reply.status(409).send({
        statusCode: 409,
        error: 'Conflict',
        message: 'E-mail já cadastrado'
      });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const crmVal = councilNumber || crm || (profession ? `${profession} - Reg. Ativo` : 'CREFITO/SP 00.000');
    const specialtyVal = specialty || profession || 'Fisioterapia Domiciliar';

    const user = await prisma.user.create({
      data: {
        name,
        email: email.toLowerCase().trim(),
        passwordHash,
        role: normalizedRole,
        ...(normalizedRole === 'PROFESSIONAL'
          ? {
              professional: {
                create: {
                  crm: crmVal,
                  specialty: specialtyVal,
                  latitude: latitude ?? -23.585000,
                  longitude: longitude ?? -46.638000
                }
              }
            }
          : {})
      },
      include: {
        professional: true
      }
    });

    // Regra de Ouro (Care Team Restrito): novos profissionais não são vinculados automaticamente
    // a todos os pacientes da clínica; cada paciente deve ser atribuído explicitamente ao seu Care Team.

    const token = app.jwt.sign({ userId: user.id, role: user.role });

    return reply.status(201).send({
      message: 'Usuário e perfil profissional registrados com sucesso',
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        isSuperAdmin: isSuperAdminEmail(user.email),
        professionalId: user.professional?.id || null,
        professional: user.professional || null
      }
    });
  });

  /**
   * GET /api/auth/me
   * Rota protegida para consultar o usuário atual e perfil a partir do JWT
   */
  app.get('/me', { preHandler: [authenticate] }, async (request, reply) => {
    const user = await prisma.user.findUnique({
      where: { id: request.user.userId },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        createdAt: true,
        professional: {
          select: {
            id: true,
            crm: true,
            specialty: true,
            latitude: true,
            longitude: true,
            createdAt: true
          }
        }
      }
    });

    if (!user) {
      return reply.status(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: 'Usuário não encontrado'
      });
    }

    const isSuperAdmin = isSuperAdminEmail(user.email);
    let effectiveRole = user.role;
    if (isSuperAdmin && user.role !== 'ADMIN') {
      await prisma.user.update({
        where: { id: user.id },
        data: { role: 'ADMIN' }
      });
      effectiveRole = 'ADMIN';
    }

    const emailLower = (user.email || '').toLowerCase().trim();
    const profMeta = user.professional?.id
      ? (await getProfessionalsExtendedMap())[user.professional.id] || {}
      : {};
    const isSecretary = (effectiveRole || '').toUpperCase() === 'SECRETARY';
    let delegatedProfessionalIds: string[] | null | undefined;
    if (isSecretary) {
      const delegationsMap = await getSecretaryDelegationsMap();
      delegatedProfessionalIds = Object.prototype.hasOwnProperty.call(delegationsMap, user.id)
        ? delegationsMap[user.id]
        : null;
    }
    const enrichedUser = {
      ...user,
      role: effectiveRole,
      isSuperAdmin,
      phone: profMeta.phone || '',
      baseAddress: profMeta.baseAddress || '',
      avatar: profMeta.avatar || (emailLower === 'sabrinapradolucas@elohabilitar.com.br' ? '/avatars/sabrina-prado-lucas.png' : null),
      ...(isSecretary ? { delegatedProfessionalIds } : {})
    };
    return reply.send({ user: enrichedUser });
  });

  /**
   * PUT /api/auth/profile
   * Rota protegida para atualizar dados do perfil (nome, especialidade, conselho, telefone, coordenadas)
   */
  app.put<{ Body: UpdateProfileBody }>(
    '/profile',
    { preHandler: [authenticate] },
    async (request, reply) => {
      const { name, specialty, councilNumber, crm, phone, baseAddress, latitude, longitude, userId, professionalId } = request.body || {};

      const isAdminCaller = (request.user.role || '').toUpperCase() === 'ADMIN';
      let effectiveUserId = isAdminCaller ? (userId || request.user.userId) : request.user.userId;
      if (!effectiveUserId && professionalId && isAdminCaller) {
        const prof = await prisma.professional.findFirst({
          where: { OR: [{ id: professionalId }, { userId: professionalId }] }
        });
        if (prof) effectiveUserId = prof.userId;
      }

      if (!effectiveUserId) {
        return reply.status(404).send({
          statusCode: 404,
          error: 'Not Found',
          message: 'Usuário não encontrado para atualizar perfil.'
        });
      }

      if (name) {
        await prisma.user.update({
          where: { id: effectiveUserId },
          data: { name }
        });
      }

      const professional = await prisma.professional.findUnique({
        where: { userId: effectiveUserId }
      });

      if (professional) {
        await prisma.professional.update({
          where: { id: professional.id },
          data: {
            ...(specialty ? { specialty } : {}),
            ...(councilNumber || crm ? { crm: councilNumber || crm } : {}),
            ...(latitude !== undefined ? { latitude } : {}),
            ...(longitude !== undefined ? { longitude } : {})
          }
        });
      } else if (specialty || councilNumber || crm) {
        // Se ainda não existir perfil profissional para o usuário, cria sem vincular a pacientes de terceiros
        await prisma.professional.create({
          data: {
            userId: effectiveUserId,
            crm: councilNumber || crm || 'CREFITO/UF 00.000',
            specialty: specialty || 'Atendimento Multidisciplinar',
            latitude: latitude ?? -20.3012,
            longitude: longitude ?? -40.2925
          }
        });
      }

      const updatedUser = await prisma.user.findUnique({
        where: { id: effectiveUserId },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          professional: true
        }
      });

      if (!updatedUser) {
        return reply.status(404).send({
          statusCode: 404,
          error: 'Not Found',
          message: 'Usuário não encontrado após atualização.'
        });
      }

      const emailLower = (updatedUser.email || '').toLowerCase().trim();
      let savedMeta: any = {};
      if (updatedUser.professional?.id && (phone !== undefined || baseAddress !== undefined)) {
        savedMeta = await upsertProfessionalExtendedMeta(updatedUser.professional.id, {
          ...(phone !== undefined ? { phone: phone.trim() } : {}),
          ...(baseAddress !== undefined ? { baseAddress: baseAddress.trim() } : {})
        });
      } else if (updatedUser.professional?.id) {
        savedMeta = (await getProfessionalsExtendedMap())[updatedUser.professional.id] || {};
      }
      const enrichedUser = {
        ...updatedUser,
        phone: savedMeta.phone || '',
        baseAddress: savedMeta.baseAddress || '',
        professional: updatedUser.professional
          ? {
              ...updatedUser.professional,
              phone: savedMeta.phone || '',
              baseAddress: savedMeta.baseAddress || ''
            }
          : null,
        avatar: savedMeta.avatar || (emailLower === 'sabrinapradolucas@elohabilitar.com.br' ? '/avatars/sabrina-prado-lucas.png' : null)
      };
      return reply.status(200).send({
        message: 'Perfil atualizado com sucesso',
        user: enrichedUser
      });
    }
  );

  /**
   * Rotas de demonstração com guarda por Role (requireRole)
   */
  app.get(
    '/admin/dashboard',
    { preHandler: [authenticate, requireRole('ADMIN')] },
    async (request, reply) => {
      return reply.send({
        message: 'Bem-vindo ao painel administrativo!',
        authorizedRole: 'ADMIN',
        timestamp: new Date().toISOString()
      });
    }
  );

  app.get(
    '/professional/appointments',
    { preHandler: [authenticate, requireRole('PROFESSIONAL', 'ADMIN')] },
    async (request, reply) => {
      return reply.send({
        message: 'Acesso aos atendimentos concedido ao profissional de saúde.',
        userId: request.user.userId,
        timestamp: new Date().toISOString()
      });
    }
  );
};
