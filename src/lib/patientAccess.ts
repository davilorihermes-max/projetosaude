// src/lib/patientAccess.ts

export const SUPER_ADMIN_EMAILS = ['sergio.hermesmeyer@yahoo.com'] as const;

export function isSuperAdminEmail(email?: string | null): boolean {
  const normalized = (email || '').trim().toLowerCase();
  if (!normalized) return false;

  if ((SUPER_ADMIN_EMAILS as readonly string[]).includes(normalized)) {
    return true;
  }

  if (typeof process !== 'undefined' && process?.env?.SUPER_ADMIN_EMAILS) {
    const extraEmails = process.env.SUPER_ADMIN_EMAILS.split(',')
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean);
    if (extraEmails.includes(normalized)) {
      return true;
    }
  }

  return false;
}

export interface AccessUserLike {
  id?: string | null;
  role?: string | null;
  email?: string | null;
  name?: string | null;
  isSuperAdmin?: boolean | null;
  professionalId?: string | null;
  professional?: { id?: string | null } | null;
}

export function isSuperAdminUser(user?: AccessUserLike | null): boolean {
  if (!user) return false;
  return isSuperAdminEmail(user.email) || Boolean((user as { isSuperAdmin?: unknown }).isSuperAdmin);
}

export interface AccessDoctorLike {
  id?: string | null;
  userId?: string | null;
  email?: string | null;
  name?: string | null;
}

export interface AccessCareTeamMemberLike {
  professionalId?: string | null;
  active?: boolean | null;
}

export interface AccessPatientLike {
  id?: string | null;
  patientId?: string | null;
  careTeamProfessionalIds?: Array<string | null | undefined> | null;
  careTeamMembers?: Array<AccessCareTeamMemberLike | string | null | undefined> | null;
}

export interface AccessAppointmentLike {
  patientId?: string | null;
  doctorId?: string | null;
  professionalId?: string | null;
  status?: string | null;
}

export interface AccessEvolutionLike {
  patientId?: string | null;
}

export function isAdminUser(user?: AccessUserLike | null): boolean {
  return (user?.role || '').toUpperCase() === 'ADMIN' || isSuperAdminUser(user);
}

export function isSecretaryUser(user?: AccessUserLike | null): boolean {
  return (user?.role || '').toUpperCase() === 'SECRETARY';
}

export function isOperationalManagerUser(user?: AccessUserLike | null): boolean {
  return isAdminUser(user) || isSecretaryUser(user);
}

export function canAccessClinicalRecords(user?: AccessUserLike | null): boolean {
  return Boolean(user && !isSecretaryUser(user));
}

export function isTherapistRestrictedUser(user?: AccessUserLike | null): boolean {
  return Boolean(user && !isAdminUser(user) && !isSecretaryUser(user));
}

export function resolveUserProfessionalId(
  user?: AccessUserLike | null,
  doctors: AccessDoctorLike[] = []
): string | null {
  if (!user) return null;

  const directId = user.professional?.id || user.professionalId;
  if (directId && directId !== 'all') {
    return String(directId);
  }

  const userEmail = (user.email || '').toLowerCase().trim();
  const matched = (doctors || []).find(
    (d) =>
      d &&
      d.id &&
      d.id !== 'all' &&
      ((d.userId && user.id && d.userId === user.id) ||
        (d.email && userEmail && d.email.toLowerCase().trim() === userEmail))
  );

  return matched?.id ? String(matched.id) : null;
}

export function getPatientCareTeamIds(patient?: AccessPatientLike | null): string[] {
  if (!patient) return [];
  const ids = new Set<string>();

  if (Array.isArray(patient.careTeamMembers)) {
    for (const member of patient.careTeamMembers) {
      if (!member) continue;
      if (typeof member === 'string') {
        ids.add(member);
      } else if (member.active !== false && member.professionalId) {
        ids.add(String(member.professionalId));
      }
    }
  }

  if (Array.isArray(patient.careTeamProfessionalIds)) {
    for (const pid of patient.careTeamProfessionalIds) {
      if (pid) ids.add(String(pid));
    }
  }

  return Array.from(ids);
}

export function isNonCancelledAppointmentForProfessional(
  apt: AccessAppointmentLike | null | undefined,
  professionalId: string
): boolean {
  if (!apt || !professionalId || professionalId === 'all') return false;
  const aptProfId = apt.doctorId || apt.professionalId;
  if (!aptProfId || String(aptProfId) !== String(professionalId)) return false;
  const status = (apt.status || '').toUpperCase();
  return status !== 'CANCELLED';
}

export function getAllowedPatientIdsForProfessional(
  professionalId: string | null | undefined,
  patients: AccessPatientLike[] = [],
  appointments: AccessAppointmentLike[] = []
): Set<string> {
  const allowed = new Set<string>();
  if (!professionalId || professionalId === 'all') {
    return allowed;
  }

  const targetId = String(professionalId);

  for (const patient of patients || []) {
    if (!patient) continue;
    const pid = patient.id || patient.patientId;
    if (!pid) continue;
    const teamIds = getPatientCareTeamIds(patient);
    if (teamIds.includes(targetId)) {
      allowed.add(String(pid));
    }
  }

  for (const apt of appointments || []) {
    if (isNonCancelledAppointmentForProfessional(apt, targetId) && apt?.patientId) {
      allowed.add(String(apt.patientId));
    }
  }

  return allowed;
}

export function isPatientAssignedToProfessional(
  patient: AccessPatientLike | null | undefined,
  professionalId: string | null | undefined,
  appointments: AccessAppointmentLike[] = []
): boolean {
  if (!patient || !professionalId || professionalId === 'all') return false;
  const pid = patient.id || patient.patientId;
  if (!pid) return false;
  const targetId = String(professionalId);

  if (getPatientCareTeamIds(patient).includes(targetId)) {
    return true;
  }

  return (appointments || []).some(
    (apt) =>
      apt?.patientId &&
      String(apt.patientId) === String(pid) &&
      isNonCancelledAppointmentForProfessional(apt, targetId)
  );
}

export function filterPatientsForProfessional<T extends AccessPatientLike>(
  professionalId: string | null | undefined,
  patients: T[] = [],
  appointments: AccessAppointmentLike[] = []
): T[] {
  if (!professionalId || professionalId === 'all') return [];
  const allowedIds = getAllowedPatientIdsForProfessional(professionalId, patients, appointments);
  return (patients || []).filter((p) => {
    const pid = p?.id || p?.patientId;
    return Boolean(pid && allowedIds.has(String(pid)));
  });
}

export function filterAppointmentsForProfessional<T extends AccessAppointmentLike>(
  professionalId: string | null | undefined,
  appointments: T[] = []
): T[] {
  if (!professionalId || professionalId === 'all') return [];
  const targetId = String(professionalId);
  return (appointments || []).filter((apt) => {
    if (!apt) return false;
    const aptProfId = apt.doctorId || apt.professionalId;
    return Boolean(aptProfId && String(aptProfId) === targetId);
  });
}

export function filterEvolutionsForPatients<T extends AccessEvolutionLike>(
  allowedPatientIds: Set<string>,
  evolutions: T[] = []
): T[] {
  if (!allowedPatientIds || allowedPatientIds.size === 0) return [];
  return (evolutions || []).filter(
    (evo) => Boolean(evo?.patientId && allowedPatientIds.has(String(evo.patientId)))
  );
}

export function filterMonthlyScaleStateForProfessional<T extends Record<string, any>>(
  scaleState: T | null | undefined,
  professionalId: string | null | undefined,
  allowedPatientIds: Set<string>
): T | null {
  if (!scaleState || typeof scaleState !== 'object') return null;
  if (!professionalId || professionalId === 'all') {
    return {
      ...scaleState,
      patientsWithDemands: [],
      careTeams: [],
      fixedAppointments: [],
      scaleResult: scaleState.scaleResult
        ? {
            ...scaleState.scaleResult,
            plannedSessions: [],
            bottlenecks: [],
            patientCoverages: []
          }
        : null
    };
  }

  const targetProfId = String(professionalId);
  const filteredPatientsWithDemands = Array.isArray(scaleState.patientsWithDemands)
    ? scaleState.patientsWithDemands.filter((p: any) => {
        const pid = p?.patientId || p?.id;
        return Boolean(pid && allowedPatientIds.has(String(pid)));
      })
    : [];

  const filteredCareTeams = Array.isArray(scaleState.careTeams)
    ? scaleState.careTeams.filter((ct: any) => Boolean(ct?.patientId && allowedPatientIds.has(String(ct.patientId))))
    : [];

  const filteredFixedAppointments = Array.isArray(scaleState.fixedAppointments)
    ? scaleState.fixedAppointments.filter(
        (fa: any) =>
          fa &&
          String(fa.professionalId || '') === targetProfId &&
          (!fa.patientId || allowedPatientIds.has(String(fa.patientId)))
      )
    : [];

  const rawScaleResult = scaleState.scaleResult;
  const filteredScaleResult = rawScaleResult
    ? {
        ...rawScaleResult,
        plannedSessions: Array.isArray(rawScaleResult.plannedSessions)
          ? rawScaleResult.plannedSessions.filter(
              (s: any) =>
                s &&
                String(s.professionalId || '') === targetProfId &&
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
    : null;

  return {
    ...scaleState,
    patientsWithDemands: filteredPatientsWithDemands,
    careTeams: filteredCareTeams,
    fixedAppointments: filteredFixedAppointments,
    scaleResult: filteredScaleResult
  };
}
