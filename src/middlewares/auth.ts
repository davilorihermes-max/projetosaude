// src/middlewares/auth.ts
import { FastifyRequest, FastifyReply } from 'fastify';
import { prisma } from '../lib/prisma.js';
import { isSuperAdminEmail } from '../lib/patientAccess.js';

export interface JwtPayload {
  userId: string;
  role: string;
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: JwtPayload;
    user: JwtPayload;
  }
}

/**
 * Middleware para validar o token JWT
 */
export async function authenticate(request: FastifyRequest, reply: FastifyReply) {
  try {
    await request.jwtVerify();
  } catch (err) {
    return reply.status(401).send({
      statusCode: 401,
      error: 'Unauthorized',
      message: 'Token de autenticação inválido ou ausente'
    });
  }
}

/**
 * Middleware opcional: se houver header Authorization, valida o JWT estritamente (401 se inválido/expirado);
 * caso não haja header Authorization, permite a passagem para rotas híbridas.
 */
export async function authenticateOptional(request: FastifyRequest, reply: FastifyReply) {
  if (!request.headers.authorization) {
    return;
  }
  try {
    await request.jwtVerify();
  } catch {
    return reply.status(401).send({
      statusCode: 401,
      error: 'Unauthorized',
      message: 'Token de autenticação inválido ou expirado'
    });
  }
}

/**
 * Middleware guard para autorização baseada em roles
 * Ex: requireRole('ADMIN'), requireRole('PROFESSIONAL')
 */
export function requireRole(...allowedRoles: string[]) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    // Garante que o usuário foi autenticado antes de checar a role
    if (!request.user || !request.user.role) {
      return reply.status(401).send({
        statusCode: 401,
        error: 'Unauthorized',
        message: 'Usuário não autenticado'
      });
    }

    const hasRole = allowedRoles.includes(request.user.role);
    if (!hasRole) {
      return reply.status(403).send({
        statusCode: 403,
        error: 'Forbidden',
        message: `Acesso negado. Requer perfil: ${allowedRoles.join(' ou ')}`
      });
    }
  };
}

/**
 * Middleware guard exclusivo do Módulo Administrador Master (Sergio Hermesmeyer).
 * Valida o e-mail real diretamente no banco para evitar spoofing de token ou cache antigo.
 */
export async function requireSuperAdmin(request: FastifyRequest, reply: FastifyReply) {
  if (!request.user?.userId) {
    return reply.status(401).send({
      statusCode: 401,
      error: 'Unauthorized',
      message: 'Usuário não autenticado'
    });
  }

  const dbUser = await prisma.user.findUnique({
    where: { id: request.user.userId },
    select: { id: true, email: true, role: true }
  });

  if (!dbUser || !isSuperAdminEmail(dbUser.email)) {
    return reply.status(403).send({
      statusCode: 403,
      error: 'Forbidden',
      message: 'Acesso restrito ao Módulo Administrador Master (Sergio Hermesmeyer).'
    });
  }
}
