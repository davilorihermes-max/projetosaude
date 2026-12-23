// src/lib/extendedMetadata.ts
import { prisma } from './prisma.js';

const PATIENTS_META_KEY = 'patients_extended_metadata';
const PROFESSIONALS_META_KEY = 'professionals_extended_metadata';
const SECRETARY_DELEGATIONS_KEY = 'secretary_delegations_metadata';

export interface PatientExtendedMeta {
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
}

export interface ProfessionalExtendedMeta {
  phone?: string;
  baseAddress?: string;
  profession?: string;
  specialties?: string[];
  color?: string;
  avatar?: string;
}

export async function getPatientsExtendedMap(): Promise<Record<string, PatientExtendedMeta>> {
  try {
    const config = await prisma.scalePlannerConfig.findUnique({
      where: { key: PATIENTS_META_KEY }
    });
    if (config && config.value) {
      const parsed = JSON.parse(config.value);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {}
  return {};
}

export async function upsertPatientExtendedMeta(
  patientId: string,
  meta: Partial<PatientExtendedMeta>
): Promise<PatientExtendedMeta> {
  const map = await getPatientsExtendedMap();
  const prev = map[patientId] || {};
  const cleanedMeta: Record<string, any> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (v !== undefined) {
      cleanedMeta[k] = v;
    }
  }
  const merged = { ...prev, ...cleanedMeta };
  map[patientId] = merged;

  try {
    await prisma.scalePlannerConfig.upsert({
      where: { key: PATIENTS_META_KEY },
      create: { key: PATIENTS_META_KEY, value: JSON.stringify(map) },
      update: { value: JSON.stringify(map) }
    });
  } catch {}

  return merged;
}

export async function getProfessionalsExtendedMap(): Promise<Record<string, ProfessionalExtendedMeta>> {
  try {
    const config = await prisma.scalePlannerConfig.findUnique({
      where: { key: PROFESSIONALS_META_KEY }
    });
    if (config && config.value) {
      const parsed = JSON.parse(config.value);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {}
  return {};
}

export async function upsertProfessionalExtendedMeta(
  professionalId: string,
  meta: Partial<ProfessionalExtendedMeta>
): Promise<ProfessionalExtendedMeta> {
  const map = await getProfessionalsExtendedMap();
  const prev = map[professionalId] || {};
  const cleanedMeta: Record<string, any> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (v !== undefined) {
      cleanedMeta[k] = v;
    }
  }
  const merged = { ...prev, ...cleanedMeta };
  map[professionalId] = merged;

  try {
    await prisma.scalePlannerConfig.upsert({
      where: { key: PROFESSIONALS_META_KEY },
      create: { key: PROFESSIONALS_META_KEY, value: JSON.stringify(map) },
      update: { value: JSON.stringify(map) }
    });
  } catch {}

  return merged;
}

export async function getSecretaryDelegationsMap(): Promise<Record<string, string[]>> {
  try {
    const config = await prisma.scalePlannerConfig.findUnique({
      where: { key: SECRETARY_DELEGATIONS_KEY }
    });
    if (config && config.value) {
      const parsed = JSON.parse(config.value);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const result: Record<string, string[]> = {};
        for (const [userId, ids] of Object.entries(parsed)) {
          if (Array.isArray(ids)) {
            result[userId] = Array.from(
              new Set(ids.map((id) => String(id).trim()).filter(Boolean))
            );
          }
        }
        return result;
      }
    }
  } catch {}
  return {};
}

export async function upsertSecretaryDelegation(
  userId: string,
  professionalIds: string[]
): Promise<string[]> {
  const cleanUserId = String(userId || '').trim();
  const cleanedIds = Array.from(
    new Set((professionalIds || []).map((id) => String(id).trim()).filter(Boolean))
  );
  const map = await getSecretaryDelegationsMap();
  map[cleanUserId] = cleanedIds;

  await prisma.scalePlannerConfig.upsert({
    where: { key: SECRETARY_DELEGATIONS_KEY },
    create: { key: SECRETARY_DELEGATIONS_KEY, value: JSON.stringify(map) },
    update: { value: JSON.stringify(map) }
  });

  return cleanedIds;
}
