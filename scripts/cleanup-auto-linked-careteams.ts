// scripts/cleanup-auto-linked-careteams.ts
// Remove bulk auto-linked CareTeamMember rows created by legacy registration/creation code
// while preserving PRIMARY_CARE links, appointments, fixed_appointments, and manual Care Team edits.
import { PrismaClient } from '@prisma/client';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const envLocalPath = path.resolve(rootDir, '.env.local');
const envPath = path.resolve(rootDir, '.env');

if (fs.existsSync(envLocalPath)) {
  dotenv.config({ path: envLocalPath, override: true });
}
dotenv.config({ path: envPath });

const prisma = new PrismaClient();
const AUTO_LINK_WINDOW_MS = 15_000;

async function main() {
  const apply = process.argv.includes('--apply');
  console.log(`Mode: ${apply ? 'APPLY' : 'DRY-RUN'}`);

  const [careTeams, appointments, fixedConfig, validProfs, validPats] = await Promise.all([
    prisma.careTeamMember.findMany({
      include: {
        professional: { select: { createdAt: true } },
        patient: { select: { createdAt: true } }
      }
    }),
    prisma.appointment.findMany({
      where: { status: { not: 'CANCELLED' } },
      select: { professionalId: true, patientId: true }
    }),
    prisma.scalePlannerConfig.findUnique({ where: { key: 'fixed_appointments' } }),
    prisma.professional.findMany({ select: { id: true } }),
    prisma.patient.findMany({ select: { id: true } })
  ]);

  const validProfIds = new Set(validProfs.map((p) => p.id));
  const validPatIds = new Set(validPats.map((p) => p.id));

  const aptPairSet = new Set(appointments.map((a) => `${a.professionalId}::${a.patientId}`));

  const fixedPairSet = new Set<string>();
  if (fixedConfig?.value) {
    try {
      const parsed = JSON.parse(fixedConfig.value);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (
            item?.professionalId &&
            item?.patientId &&
            validProfIds.has(String(item.professionalId)) &&
            validPatIds.has(String(item.patientId))
          ) {
            fixedPairSet.add(`${item.professionalId}::${item.patientId}`);
          }
        }
      }
    } catch {}
  }

  const existingCtKeySet = new Set(careTeams.map((ct) => `${ct.professionalId}::${ct.patientId}`));
  const pairsToEnsure: Array<{ professionalId: string; patientId: string }> = [];

  for (const key of new Set([...aptPairSet, ...fixedPairSet])) {
    if (!existingCtKeySet.has(key)) {
      const [professionalId, patientId] = key.split('::');
      if (validProfIds.has(professionalId) && validPatIds.has(patientId)) {
        pairsToEnsure.push({ professionalId, patientId });
      }
    }
  }

  const idsToDelete: string[] = [];
  let keptPrimary = 0;
  let keptAppointment = 0;
  let keptFixed = 0;
  let keptManual = 0;

  for (const ct of careTeams) {
    const key = `${ct.professionalId}::${ct.patientId}`;
    if (ct.role === 'PRIMARY_CARE') {
      keptPrimary++;
      continue;
    }
    if (aptPairSet.has(key)) {
      keptAppointment++;
      continue;
    }
    if (fixedPairSet.has(key)) {
      keptFixed++;
      continue;
    }

    const diffProfMs = Math.abs(ct.createdAt.getTime() - ct.professional.createdAt.getTime());
    const diffPatMs = Math.abs(ct.createdAt.getTime() - ct.patient.createdAt.getTime());

    if (diffProfMs < AUTO_LINK_WINDOW_MS || diffPatMs < AUTO_LINK_WINDOW_MS) {
      idsToDelete.push(ct.id);
    } else {
      keptManual++;
    }
  }

  console.log(
    JSON.stringify(
      {
        totalBefore: careTeams.length,
        keptPrimary,
        keptAppointment,
        keptFixed,
        keptManual,
        autoLinkedToRemove: idsToDelete.length,
        missingAppointmentOrFixedToCreate: pairsToEnsure.length
      },
      null,
      2
    )
  );

  if (!apply) {
    console.log('Dry run complete. Re-run with --apply to commit changes.');
    return;
  }

  if (idsToDelete.length > 0) {
    const deleted = await prisma.careTeamMember.deleteMany({
      where: { id: { in: idsToDelete } }
    });
    console.log(`Deleted ${deleted.count} bulk auto-linked CareTeamMember rows.`);
  }

  if (pairsToEnsure.length > 0) {
    const created = await prisma.careTeamMember.createMany({
      data: pairsToEnsure.map((pair) => ({
        professionalId: pair.professionalId,
        patientId: pair.patientId,
        role: 'PRIMARY_CARE',
        active: true
      })),
      skipDuplicates: true
    });
    console.log(`Ensured ${created.count} CareTeamMember rows for existing appointments/fixed schedules.`);
  }

  const totalAfter = await prisma.careTeamMember.count({ where: { active: true } });
  console.log(`Active CareTeamMember rows after cleanup: ${totalAfter}`);
}

main()
  .catch((err) => {
    console.error('Cleanup error:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
