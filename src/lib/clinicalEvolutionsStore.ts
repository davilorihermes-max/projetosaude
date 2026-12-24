// src/lib/clinicalEvolutionsStore.ts
import { prisma } from './prisma.js';

const CLINICAL_EVOLUTIONS_KEY = 'clinical_evolutions_store';

export interface ClinicalEvolutionRecord {
  id: string;
  patientId: string;
  patientName?: string;
  professionalId?: string | null;
  professionalName?: string;
  appointmentId?: string | null;
  date?: string;
  time?: string;
  timestamp?: string;
  createdAt: string;
  rawTranscription?: string;
  subjective?: string;
  objective?: string;
  assessment?: string;
  plan?: string;
  summarizedConduct?: string;
  content?: string;
  vitals?: Record<string, any>;
  detectedKeywords?: string[];
  source?: string;
  [key: string]: any;
}

export async function listClinicalEvolutions(): Promise<ClinicalEvolutionRecord[]> {
  try {
    const config = await prisma.scalePlannerConfig.findUnique({
      where: { key: CLINICAL_EVOLUTIONS_KEY }
    });
    if (config && config.value) {
      const parsed = JSON.parse(config.value);
      if (Array.isArray(parsed)) {
        return parsed as ClinicalEvolutionRecord[];
      }
    }
  } catch {}
  return [];
}

export async function saveClinicalEvolution(
  evo: Partial<ClinicalEvolutionRecord> & { patientId: string }
): Promise<ClinicalEvolutionRecord> {
  const existing = await listClinicalEvolutions();
  const nowIso = new Date().toISOString();
  const recordId =
    typeof evo.id === 'string' && evo.id.trim().length > 0
      ? evo.id.trim()
      : `evo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const existingIndex = existing.findIndex((item) => item && item.id === recordId);
  const previous = existingIndex >= 0 ? existing[existingIndex] : undefined;

  const savedRecord: ClinicalEvolutionRecord = {
    ...(previous || {}),
    ...evo,
    id: recordId,
    patientId: String(evo.patientId).trim(),
    createdAt: evo.createdAt || previous?.createdAt || nowIso
  };

  let nextList: ClinicalEvolutionRecord[];
  if (existingIndex >= 0) {
    nextList = existing.map((item, idx) => (idx === existingIndex ? savedRecord : item));
  } else {
    nextList = [savedRecord, ...existing];
  }

  await prisma.scalePlannerConfig.upsert({
    where: { key: CLINICAL_EVOLUTIONS_KEY },
    create: { key: CLINICAL_EVOLUTIONS_KEY, value: JSON.stringify(nextList) },
    update: { value: JSON.stringify(nextList) }
  });

  return savedRecord;
}
