// src/lib/adminAuditStore.ts
import { prisma } from './prisma.js';

const ADMIN_AUDIT_LOG_KEY = 'admin_audit_log';
const MAX_AUDIT_LOGS = 200;

export interface AdminAuditLogRecord {
  id: string;
  timestamp: string;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string | null;
  summary: string;
}

export interface AppendAdminAuditLogInput {
  actorEmail: string;
  action: string;
  targetType: string;
  targetId?: string | null;
  summary: string;
}

async function readAllAuditLogs(): Promise<AdminAuditLogRecord[]> {
  try {
    const config = await prisma.scalePlannerConfig.findUnique({
      where: { key: ADMIN_AUDIT_LOG_KEY }
    });
    if (config && config.value) {
      const parsed = JSON.parse(config.value);
      if (Array.isArray(parsed)) {
        return parsed as AdminAuditLogRecord[];
      }
    }
  } catch {
    // Fallback para lista vazia se o JSON estiver corrompido ou indisponível
  }
  return [];
}

export async function listAdminAuditLogs(limit = 100): Promise<AdminAuditLogRecord[]> {
  const safeLimit = Number.isFinite(limit)
    ? Math.max(1, Math.min(MAX_AUDIT_LOGS, Math.floor(limit)))
    : 100;
  const logs = await readAllAuditLogs();
  return logs.slice(0, safeLimit);
}

export async function appendAdminAuditLog(
  input: AppendAdminAuditLogInput
): Promise<AdminAuditLogRecord> {
  const existing = await readAllAuditLogs();
  const record: AdminAuditLogRecord = {
    id: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: new Date().toISOString(),
    actorEmail: (input.actorEmail || 'system').trim(),
    action: (input.action || 'UNKNOWN').trim(),
    targetType: (input.targetType || 'SYSTEM').trim(),
    targetId: input.targetId ? String(input.targetId) : null,
    summary: String(input.summary || '').trim()
  };

  const nextLogs = [record, ...existing].slice(0, MAX_AUDIT_LOGS);

  await prisma.scalePlannerConfig.upsert({
    where: { key: ADMIN_AUDIT_LOG_KEY },
    create: { key: ADMIN_AUDIT_LOG_KEY, value: JSON.stringify(nextLogs) },
    update: { value: JSON.stringify(nextLogs) }
  });

  return record;
}
