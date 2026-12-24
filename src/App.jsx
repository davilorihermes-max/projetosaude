// src/App.jsx
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Lock, KeyRound, UserPlus } from 'lucide-react';
import Sidebar from './components/Sidebar';
import Header from './components/Header';
import Dashboard from './components/Dashboard';
import ScheduleView from './components/ScheduleView';
import PatientsView from './components/PatientsView';
import ProfessionalsView from './components/ProfessionalsView';
import ClinicSettingsView from './components/ClinicSettingsView';
import AdminModuleView from './components/AdminModuleView';
import MonthlyScalePlannerView, {
  getPlannedAppointments,
  getInitialScaleSavedData,
  SCALE_STORAGE_KEY
} from './components/MonthlyScalePlannerView';
import MonthlyFinancialSettlementView from './components/MonthlyFinancialSettlementView';
import NewAppointmentModal from './components/NewAppointmentModal';
import NewPatientModal from './components/NewPatientModal';
import NewProfessionalModal from './components/NewProfessionalModal';
import NotificationsModal from './components/NotificationsModal';
import LoginModal from './components/LoginModal';
import ProfileModal from './components/ProfileModal';
import MobileAppView from './components/MobileAppView';
import VoiceEvolutionModal from './components/VoiceEvolutionModal';

import {
  DOCTORS,
  INITIAL_PATIENTS,
  INITIAL_APPOINTMENTS
} from './data/mockData';
import { API_BASE_URL } from './services/apiConfig';
import {
  isAdminUser,
  isSecretaryUser,
  canAccessClinicalRecords,
  isTherapistRestrictedUser,
  resolveUserProfessionalId,
  filterPatientsForProfessional,
  filterAppointmentsForProfessional,
  filterEvolutionsForPatients
} from './lib/patientAccess';
import { getAppointmentOrigin } from './lib/appointmentOrigin';

export default function App() {
  // Theme state
  const [darkMode, setDarkMode] = useState(() => {
    return localStorage.getItem('omnisaude_theme') === 'dark';
  });

  useEffect(() => {
    if (darkMode) {
      document.documentElement.setAttribute('data-theme', 'dark');
      localStorage.setItem('omnisaude_theme', 'dark');
    } else {
      document.documentElement.removeAttribute('data-theme');
      localStorage.setItem('omnisaude_theme', 'light');
    }
  }, [darkMode]);

  // Main navigation tab
  const [activeTab, setActiveTab] = useState('dashboard');
  const [cloudRefreshTrigger, setCloudRefreshTrigger] = useState(0);
  const refreshCoreDataFromCloud = useCallback(() => {
    setCloudRefreshTrigger((prev) => prev + 1);
  }, []);

  // Mobile-first simplified view mode (detects mobile screen or URL flag or user preference)
  const [forceDesktopMode, setForceDesktopMode] = useState(() => {
    return localStorage.getItem('omnihome_prefer_desktop') === 'true';
  });
  const [isMobileScreen, setIsMobileScreen] = useState(() => {
    if (typeof window === 'undefined') return false;
    const isSmall = window.innerWidth <= 768;
    const isMobileUA = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
    return isSmall || isMobileUA;
  });

  useEffect(() => {
    const handleResize = () => {
      const isSmall = window.innerWidth <= 768;
      const isMobileUA = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
      setIsMobileScreen(isSmall || isMobileUA);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Helper filters to prevent mock/test data contamination from old caches
  const isMockPatient = (p) => {
    if (!p) return true;
    const name = (p.name || '').toLowerCase().trim();
    const id = String(p.id || '');
    const cpf = String(p.cpf || '');
    const address = (p.address || '').toLowerCase();
    return (
      ['pat-1', 'pat-2', 'pat-3', 'cmvbhl9ni0000hi1iamswxf2z', 'cmvbioafs00006my8x76qrx83'].includes(id) ||
      ['123.456.789-00', '12345678901', '284.912.839-44', '910.283.746-11', '418.992.301-85'].includes(cpf) ||
      name.includes('mariana souza') ||
      name.includes('roberto carlos') ||
      name.includes('juliana mendes') ||
      (name === 'ana clara' && address.includes('xv de novembro')) ||
      (name === 'maria silva' && address.includes('rua das flores'))
    );
  };

  const isMockDoctor = (d) => {
    if (!d) return true;
    const name = (d.name || '').toLowerCase().trim();
    const id = String(d.id || '');
    return (
      ['doc-1', 'doc-2', 'doc-3', 'doc-4'].includes(id) ||
      name.includes('lucas silveira') ||
      name.includes('rafael fontes') ||
      name.includes('camila nogueira') ||
      name.includes('fernanda prado')
    );
  };

  // Active Authenticated User (JWT) - must exist together with valid JWT before showing real patient data
  const [currentUser, setCurrentUser] = useState(() => {
    const token = localStorage.getItem('omnihome_jwt');
    const saved = localStorage.getItem('omnihome_user_v3') || localStorage.getItem('omnihome_user');
    if (token && saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed) {
          const emailClean = (parsed.email || '').toLowerCase().trim();
          if (emailClean === 'sabrinapradolucas@elohabilitar.com.br' && !parsed.avatar) {
            parsed.avatar = '/avatars/sabrina-prado-lucas.png';
          }
          return parsed;
        }
      } catch {}
    }
    return null;
  });

  // Core Data States (never pre-populate patient data when logged out; always scope cached data for therapists)
  const [doctors, setDoctors] = useState(() => {
    const saved = localStorage.getItem('omnihome_doctors_v3');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const filtered = parsed.filter((d) => !isMockDoctor(d)).map((d) => {
            const emailClean = (d.email || '').toLowerCase().trim();
            if (emailClean === 'sabrinapradolucas@elohabilitar.com.br' && !d.avatar) {
              return { ...d, avatar: '/avatars/sabrina-prado-lucas.png' };
            }
            return d;
          });
          if (filtered.length > 0) return filtered;
        }
      } catch {}
    }
    return DOCTORS;
  });

  const [patients, setPatients] = useState(() => {
    const token = localStorage.getItem('omnihome_jwt');
    const savedUserRaw = localStorage.getItem('omnihome_user_v3') || localStorage.getItem('omnihome_user');
    if (!token || !savedUserRaw) return [];

    let savedUser = null;
    try {
      savedUser = JSON.parse(savedUserRaw);
    } catch {
      return [];
    }
    if (!savedUser) return [];

    const saved = localStorage.getItem('omnihome_patients_v3');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const cleaned = parsed.filter((p) => !isMockPatient(p));
          if (isTherapistRestrictedUser(savedUser)) {
            const savedDocs = (() => {
              try { return JSON.parse(localStorage.getItem('omnihome_doctors_v3') || '[]'); } catch { return []; }
            })();
            const savedApts = (() => {
              try { return JSON.parse(localStorage.getItem('omnihome_appointments_v3') || '[]'); } catch { return []; }
            })();
            const profId = resolveUserProfessionalId(savedUser, savedDocs);
            return filterPatientsForProfessional(profId, cleaned, savedApts);
          }
          return cleaned;
        }
      } catch {}
    }
    return [];
  });

  const [appointments, setAppointments] = useState(() => {
    const token = localStorage.getItem('omnihome_jwt');
    const savedUserRaw = localStorage.getItem('omnihome_user_v3') || localStorage.getItem('omnihome_user');
    if (!token || !savedUserRaw) return [];

    let savedUser = null;
    try {
      savedUser = JSON.parse(savedUserRaw);
    } catch {
      return [];
    }
    if (!savedUser) return [];

    let baseApts = [];
    const saved = localStorage.getItem('omnihome_appointments_v3');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          baseApts = parsed.filter(
            (a) =>
              !['pat-1', 'pat-2', 'pat-3', 'cmvbhl9ni0000hi1iamswxf2z', 'cmvbioafs00006my8x76qrx83'].includes(
                a.patientId
              )
          );
        }
      } catch {}
    }

    if (isTherapistRestrictedUser(savedUser)) {
      const savedDocs = (() => {
        try { return JSON.parse(localStorage.getItem('omnihome_doctors_v3') || '[]'); } catch { return []; }
      })();
      const profId = resolveUserProfessionalId(savedUser, savedDocs);
      return filterAppointmentsForProfessional(profId, baseApts);
    }

    return baseApts;
  });

  // Active Professional & Selected Patient
  const [selectedDoctorId, setSelectedDoctorId] = useState(() => {
    const token = localStorage.getItem('omnihome_jwt');
    const savedUser = localStorage.getItem('omnihome_user_v3') || localStorage.getItem('omnihome_user');
    if (token && savedUser) {
      try {
        const u = JSON.parse(savedUser);
        const savedDocs = localStorage.getItem('omnihome_doctors_v3');
        const docsList = savedDocs ? JSON.parse(savedDocs) : DOCTORS;
        const resolvedId = resolveUserProfessionalId(u, docsList);
        if (resolvedId) return resolvedId;
      } catch {}
    }
    return 'all';
  });
  const [activePatientId, setActivePatientId] = useState(patients[0]?.id || null);
  const [isLoginModalOpen, setIsLoginModalOpen] = useState(false);
  const [loginModalTab, setLoginModalTab] = useState('login');
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);

  // Search Query
  const [searchQuery, setSearchQuery] = useState('');

  // Modals state
  const [isAppointmentModalOpen, setIsAppointmentModalOpen] = useState(false);
  const [reschedulingAppointment, setReschedulingAppointment] = useState(null);
  const [modalInitialPatientId, setModalInitialPatientId] = useState(null);
  const [modalInitialTime, setModalInitialTime] = useState('09:00');
  const [modalInitialDate, setModalInitialDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [modalInitialDuration, setModalInitialDuration] = useState(45);
  const [scheduleActiveDate, setScheduleActiveDate] = useState(() => new Date().toISOString().slice(0, 10));

  // Voice Clinical Evolutions
  const [evolutions, setEvolutions] = useState(() => {
    const saved = localStorage.getItem('omnihome_evolutions_v3');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch {
        return [];
      }
    }
    return [];
  });
  const [isVoiceEvoModalOpen, setIsVoiceEvoModalOpen] = useState(false);
  const [voiceEvoInitialTab, setVoiceEvoInitialTab] = useState('record');
  const [voiceEvoPatient, setVoiceEvoPatient] = useState(null);
  const [voiceEvoAppointment, setVoiceEvoAppointment] = useState(null);

  useEffect(() => {
    const roleUpper = (currentUser?.role || '').toUpperCase();
    if (!currentUser || roleUpper === 'SECRETARY') return;
    localStorage.setItem('omnihome_evolutions_v3', JSON.stringify(evolutions));
  }, [evolutions, currentUser]);

  const [isPatientModalOpen, setIsPatientModalOpen] = useState(false);
  const [isProfessionalModalOpen, setIsProfessionalModalOpen] = useState(false);
  const [editingPatient, setEditingPatient] = useState(null);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);

  // Home Care Operational Notifications
  const [notifications, setNotifications] = useState([]);

  const clearPatientSessionCaches = () => {
    localStorage.removeItem('omnihome_patients_v3');
    localStorage.removeItem('omnihome_appointments_v3');
    localStorage.removeItem('omnihome_monthly_scale_state_v4');
    localStorage.removeItem('omnihome_fixed_appointments_v1');
  };

  // Sync to LocalStorage (filtered & only while authenticated)
  useEffect(() => {
    localStorage.setItem('omnihome_doctors_v3', JSON.stringify(doctors));
  }, [doctors]);

  useEffect(() => {
    if (!currentUser) {
      localStorage.removeItem('omnihome_patients_v3');
      return;
    }
    localStorage.setItem('omnihome_patients_v3', JSON.stringify(patients));
  }, [patients, currentUser]);

  useEffect(() => {
    if (!currentUser) {
      localStorage.removeItem('omnihome_appointments_v3');
      return;
    }
    localStorage.setItem('omnihome_appointments_v3', JSON.stringify(appointments));
  }, [appointments, currentUser]);

  // Keep activePatientId valid when patients change
  useEffect(() => {
    if (patients.length > 0) {
      if (!patients.some((p) => p.id === activePatientId)) {
        setActivePatientId(patients[0].id);
      }
    } else {
      setActivePatientId(null);
    }
  }, [patients, activePatientId]);

  // Verifica e sincroniza o perfil do usuário autenticado diretamente no backend em nuvem (GET /api/auth/me)
  useEffect(() => {
    localStorage.removeItem('omnihome_registered_users');
    const verifyCloudProfile = async () => {
      const token = localStorage.getItem('omnihome_jwt');
      if (!token) return;
      try {
        const res = await fetch(`${API_BASE_URL}/api/auth/me`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (res.ok) {
          const data = await res.json();
          if (data.user) {
            const emailClean = (data.user.email || '').toLowerCase().trim();
            const enriched = {
              ...data.user,
              avatar: data.user.avatar || (emailClean === 'sabrinapradolucas@elohabilitar.com.br' ? '/avatars/sabrina-prado-lucas.png' : null),
              professionalId: data.user.professional?.id || data.user.professionalId || null
            };
            setCurrentUser(enriched);
            localStorage.setItem('omnihome_user_v3', JSON.stringify(enriched));
            localStorage.setItem('omnihome_user', JSON.stringify(enriched));
          }
        } else if (res.status === 401 || res.status === 404) {
          setCurrentUser(null);
          setPatients([]);
          setAppointments([]);
          setSelectedDoctorId('all');
          localStorage.removeItem('omnihome_jwt');
          localStorage.removeItem('omnihome_user_v3');
          localStorage.removeItem('omnihome_user');
          clearPatientSessionCaches();
        }
      } catch (err) {
        console.warn('Verificação de perfil em nuvem ignorada:', err);
      }
    };
    verifyCloudProfile();
  }, []);

  // Sincroniza profissionais cadastrados no backend Fastify/Prisma (exige JWT)
  useEffect(() => {
    const token = localStorage.getItem('omnihome_jwt');
    if (!currentUser || !token) {
      return;
    }

    let isMounted = true;

    const fetchBackendProfessionals = async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/api/scheduler/professionals`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (res.status === 401 && isMounted) {
          return;
        }
        if (res.ok && isMounted) {
          const data = await res.json();
          if (data.professionals && Array.isArray(data.professionals)) {
            const mapped = data.professionals
              .filter((p) => !isMockDoctor(p.user))
              .map((p) => {
                const spec = (p.specialty || '').toLowerCase();
                const crm = (p.crm || '').toUpperCase();
                let profName = 'Fisioterapia';
                if (crm.startsWith('CRM') || spec.includes('cardio') || spec.includes('médic')) {
                  profName = 'Medicina';
                } else if (crm.startsWith('COREN') || spec.includes('enferm')) {
                  profName = 'Enfermagem';
                } else if (crm.startsWith('CRFA') || spec.includes('fono')) {
                  profName = 'Fonoaudiologia';
                } else if (crm.startsWith('CRN') || spec.includes('nutri')) {
                  profName = 'Nutrição';
                } else if (crm.startsWith('CREFITO') || spec.includes('fisio')) {
                  profName = 'Fisioterapia';
                } else if (p.profession) {
                  profName = p.profession;
                }

                const emailClean = (p.user?.email || '').toLowerCase().trim();
                const defaultAvatar = emailClean === 'sabrinapradolucas@elohabilitar.com.br' ? '/avatars/sabrina-prado-lucas.png' : null;

                return {
                  id: p.id,
                  userId: p.userId,
                  name: p.user?.name || 'Profissional',
                  email: p.user?.email || '',
                  phone: p.phone || '',
                  profession: profName,
                  specialty: p.specialty || 'Atendimento Multidisciplinar',
                  specialties: Array.isArray(p.specialties) ? p.specialties : undefined,
                  councilNumber: p.crm || 'Registro Ativo',
                  crm: p.crm || 'Registro Ativo',
                  avatar: p.user?.avatar || defaultAvatar,
                  color: '#0d9488',
                  baseAddress: p.baseAddress || 'Praia do Canto, Vitória - ES',
                  baseCoordinates: {
                    latitude: p.latitude ?? -20.301200,
                    longitude: p.longitude ?? -40.292500
                  }
                };
              });

            // Deduplica por email e id
            const uniqueDocs = [];
            const seen = new Set();
            for (const doc of mapped) {
              const key = doc.email ? doc.email.toLowerCase().trim() : doc.id;
              if (!seen.has(key)) {
                seen.add(key);
                uniqueDocs.push(doc);
              }
            }

            setDoctors((prev) => {
              const prevMap = new Map(prev.map((d) => [d.id, d]));
              const mergedDocs = uniqueDocs.map((doc) => {
                const old =
                  prevMap.get(doc.id) ||
                  prev.find((d) => d.email && d.email.toLowerCase() === doc.email?.toLowerCase()) ||
                  prev.find((d) => d.name && d.name.toLowerCase() === doc.name?.toLowerCase());
                return {
                  ...doc,
                  phone: doc.phone || old?.phone || '',
                  baseAddress: doc.baseAddress || old?.baseAddress || 'Praia do Canto, Vitória - ES',
                  avatar: doc.avatar || old?.avatar || null,
                  color: old?.color || doc.color
                };
              });

              const backendIds = new Set(mergedDocs.map((d) => d.id));
              const localWithoutAccount = prev.filter(
                (d) => d.hasAccount === false && !backendIds.has(d.id) && !isMockDoctor(d)
              );
              const combined = [...mergedDocs, ...localWithoutAccount];
              localStorage.setItem('omnihome_doctors_v3', JSON.stringify(combined));
              return combined;
            });
          }
        }
      } catch (err) {
        console.warn('Sincronização de profissionais com backend ignorada:', err);
      }
    };

    fetchBackendProfessionals();

    return () => {
      isMounted = false;
    };
  }, [currentUser, cloudRefreshTrigger]);

  // Sincroniza pacientes cadastrados no backend Fastify/Prisma (requer autenticação; terapeuta recebe APENAS seus pacientes)
  useEffect(() => {
    let isMounted = true;

    const fetchBackendPatients = async () => {
      const token = localStorage.getItem('omnihome_jwt');
      if (!currentUser || !token) {
        if (isMounted) {
          setPatients([]);
        }
        return;
      }

      try {
        const res = await fetch(`${API_BASE_URL}/api/scheduler/patients`, {
          headers: { Authorization: `Bearer ${token}` }
        });

        if (res.status === 401 && isMounted) {
          setCurrentUser(null);
          setPatients([]);
          setAppointments([]);
          setSelectedDoctorId('all');
          localStorage.removeItem('omnihome_jwt');
          localStorage.removeItem('omnihome_user_v3');
          localStorage.removeItem('omnihome_user');
          clearPatientSessionCaches();
          return;
        }

        if (res.ok && isMounted) {
          const data = await res.json();
          if (data.patients && Array.isArray(data.patients)) {
            let localById = {};
            try {
              const savedLocal = JSON.parse(localStorage.getItem('omnihome_patients_v3') || '[]');
              if (Array.isArray(savedLocal)) {
                for (const lp of savedLocal) {
                  if (lp && lp.id) localById[lp.id] = lp;
                }
              }
            } catch {}

            const mapped = data.patients
              .filter((p) => !isMockPatient(p))
              .map((p) => {
                const existing = localById[p.id] || {};
                const cleanPhone = p.phone && p.phone !== '(11) 98765-4321' ? p.phone : existing.phone && existing.phone !== '(11) 98765-4321' ? existing.phone : '';
                const cleanInsurance = existing.insurance && existing.insurance !== 'Unimed Pleno' ? existing.insurance : '';
                const cleanInsuranceNumber = existing.insuranceNumber && existing.insuranceNumber !== 'PLEN-001' ? existing.insuranceNumber : '';
                const cleanCaregiver =
                  p.caregiver && p.caregiver !== 'Cuidador(a) cadastrado'
                    ? p.caregiver
                    : existing.caregiver && existing.caregiver !== 'Cuidador(a) cadastrado'
                    ? existing.caregiver
                    : '';
                const cleanAccessNotes =
                  p.accessNotes && p.accessNotes !== 'Residência autorizada para atendimento domiciliar'
                    ? p.accessNotes
                    : existing.accessNotes && existing.accessNotes !== 'Residência autorizada para atendimento domiciliar'
                    ? existing.accessNotes
                    : '';
                const cleanMobility =
                  p.mobilityStatus && p.mobilityStatus !== 'Deambula sem auxílio'
                    ? p.mobilityStatus
                    : existing.mobilityStatus && existing.mobilityStatus !== 'Deambula sem auxílio'
                    ? existing.mobilityStatus
                    : '';

                const backendCareTeamIds = Array.isArray(p.careTeamMembers)
                  ? p.careTeamMembers.map((m) => m.professionalId).filter(Boolean)
                  : null;

                return {
                  id: p.id,
                  name: p.name,
                  cpf: p.cpf || existing.cpf || '',
                  birthDate: p.birthDate || (existing.birthDate && existing.birthDate !== '1990-01-01' ? existing.birthDate : ''),
                  age: p.age ?? (existing.age && existing.age !== 45 ? existing.age : null),
                  isChild: p.isChild ?? existing.isChild ?? false,
                  gender: p.gender || existing.gender || '',
                  phone: cleanPhone,
                  email: p.email || existing.email || '',
                  insurance: cleanInsurance,
                  insuranceNumber: cleanInsuranceNumber,
                  address: p.address || existing.address || '',
                  latitude: p.latitude ?? existing.latitude,
                  longitude: p.longitude ?? existing.longitude,
                  motherName: p.motherName || existing.motherName || '',
                  motherPhone: p.motherPhone || existing.motherPhone || '',
                  fatherName: p.fatherName || existing.fatherName || '',
                  fatherPhone: p.fatherPhone || existing.fatherPhone || '',
                  caregiver: cleanCaregiver,
                  caregiverPhone: p.caregiverPhone || existing.caregiverPhone || '',
                  familyContacts:
                    Array.isArray(p.familyContacts) && p.familyContacts.length > 0
                      ? p.familyContacts
                      : existing.familyContacts || [],
                  accessNotes: cleanAccessNotes,
                  mobilityStatus: cleanMobility,
                  avatar: null,
                  demands:
                    Array.isArray(p.demands) && p.demands.length > 0
                      ? p.demands
                      : existing.demands || [],
                  careTeamProfessionalIds:
                    backendCareTeamIds !== null
                      ? backendCareTeamIds
                      : (existing.careTeamProfessionalIds || []),
                  careTeamMembers: Array.isArray(p.careTeamMembers) ? p.careTeamMembers : (existing.careTeamMembers || [])
                };
              });

            const uniquePats = [];
            const seen = new Set();
            for (const pat of mapped) {
              const key = pat.cpf && pat.cpf !== '000.000.000-00' ? pat.cpf : pat.id;
              if (!seen.has(key)) {
                seen.add(key);
                uniquePats.push(pat);
              }
            }

            setPatients(uniquePats);
            localStorage.setItem('omnihome_patients_v3', JSON.stringify(uniquePats));
          }
        }
      } catch (err) {
        console.warn('Sincronização de pacientes com backend ignorada:', err);
      }
    };

    fetchBackendPatients();

    return () => {
      isMounted = false;
    };
  }, [currentUser, cloudRefreshTrigger]);

  // Controle de papel e escopo restrito do terapeuta / modo secretária / Super Admin exclusivo
  const isSuperAdmin =
    Boolean(currentUser?.isSuperAdmin) ||
    (currentUser?.email || '').toLowerCase().trim() === 'sergio.hermesmeyer@yahoo.com';
  const isAdmin = isAdminUser(currentUser) || isSuperAdmin;
  const isSecretary = isSecretaryUser(currentUser);
  const canAccessClinical = canAccessClinicalRecords(currentUser);
  const isTherapistRestricted = isTherapistRestrictedUser(currentUser);

  // Proteção de rota para o Módulo Administrador exclusivo
  useEffect(() => {
    if (activeTab === 'admin' && !isSuperAdmin) {
      setActiveTab('dashboard');
    }
  }, [activeTab, isSuperAdmin]);
  const loggedInProfessionalId = useMemo(
    () => resolveUserProfessionalId(currentUser, doctors),
    [currentUser, doctors]
  );

  // Lista de profissionais visíveis no seletor (respeita delegação da secretária quando configurada)
  const scopedDoctors = useMemo(() => {
    if (
      isSecretary &&
      Array.isArray(currentUser?.delegatedProfessionalIds) &&
      currentUser.delegatedProfessionalIds.length > 0
    ) {
      const allowedIds = new Set(currentUser.delegatedProfessionalIds.map(String));
      return doctors.filter((d) => allowedIds.has(String(d.id)));
    }
    return doctors;
  }, [doctors, isSecretary, currentUser]);

  // Sincroniza e hidrata evoluções clínicas persistidas no PostgreSQL (bloqueado para secretária por LGPD)
  useEffect(() => {
    if (!currentUser || !canAccessClinical) {
      return;
    }

    const token = localStorage.getItem('omnihome_jwt');
    if (!token) return;

    let isMounted = true;

    const fetchBackendEvolutions = async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/api/scheduler/evolutions`, {
          headers: { Authorization: `Bearer ${token}` }
        });

        if (res.status === 403 || res.status === 401) {
          return;
        }

        if (res.ok && isMounted) {
          const data = await res.json();
          if (Array.isArray(data.evolutions)) {
            setEvolutions(data.evolutions);
            localStorage.setItem('omnihome_evolutions_v3', JSON.stringify(data.evolutions));
          }
        }
      } catch (err) {
        console.warn('Sincronização de evoluções clínicas ignorada (mantendo cache local seguro):', err);
      }
    };

    fetchBackendEvolutions();

    return () => {
      isMounted = false;
    };
  }, [currentUser, canAccessClinical]);

  // Sincroniza agendamentos do backend Prisma (Cross-Device: requer autenticação e respeita escopo do terapeuta)
  useEffect(() => {
    let isMounted = true;

    const syncBackendAppointments = async () => {
      const token = localStorage.getItem('omnihome_jwt');
      if (!currentUser || !token) {
        if (isMounted) {
          setAppointments([]);
        }
        return;
      }

      try {
        const res = await fetch(`${API_BASE_URL}/api/scheduler/appointments`, {
          headers: { Authorization: `Bearer ${token}` }
        });

        if (res.status === 401 && isMounted) {
          setCurrentUser(null);
          setPatients([]);
          setAppointments([]);
          setSelectedDoctorId('all');
          localStorage.removeItem('omnihome_jwt');
          localStorage.removeItem('omnihome_user_v3');
          localStorage.removeItem('omnihome_user');
          clearPatientSessionCaches();
          return;
        }

        if (res.ok && isMounted) {
          const data = await res.json();
          if (data.appointments && Array.isArray(data.appointments)) {
            const mapped = data.appointments
              .filter((a) => !isMockPatient(a.patient))
              .map((a) => {
                const dateObj = new Date(a.scheduledTime);
                const dateStr = dateObj.toISOString().slice(0, 10);
                const timeStr = dateObj.toISOString().slice(11, 16);
                const doctorId = a.professionalId;

                const mappedApt = {
                  id: a.id,
                  patientId: a.patientId,
                  doctorId,
                  date: dateStr,
                  time: timeStr,
                  type: a.notes || 'Sessão Domiciliar',
                  durationMinutes: a.durationMinutes || 45,
                  address: a.patient?.address || 'Vitória - ES',
                  notes: a.notes || '',
                  status: a.status ? a.status.toLowerCase() : 'scheduled'
                };
                return {
                  ...mappedApt,
                  origin: getAppointmentOrigin(mappedApt)
                };
              });

            const scopedMapped = isTherapistRestricted
              ? filterAppointmentsForProfessional(loggedInProfessionalId, mapped)
              : mapped;

            setAppointments((prev) => {
              const backendIds = new Set(scopedMapped.map((m) => m.id));
              let localPlanned = prev.filter(
                (p) => String(p.id || '').startsWith('apt-plan-') && !backendIds.has(p.id)
              );
              if (isTherapistRestricted) {
                const allowedPatIds = new Set(patients.map((p) => String(p.id)));
                localPlanned = filterAppointmentsForProfessional(loggedInProfessionalId, localPlanned).filter(
                  (p) => !p.patientId || allowedPatIds.has(String(p.patientId))
                );
              } else if (localPlanned.length === 0 && patients.length > 0) {
                const recovered = getPlannedAppointments(patients, doctors);
                localPlanned = recovered.filter((p) => !backendIds.has(p.id));
              }
              const combined = [...scopedMapped, ...localPlanned];
              localStorage.setItem('omnihome_appointments_v3', JSON.stringify(combined));
              return combined;
            });
          }
        }
      } catch (err) {
        console.warn('Sincronização com backend ignorada:', err);
      }
    };

    syncBackendAppointments();

    const handleFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        syncBackendAppointments();
      }
    };

    window.addEventListener('focus', handleFocusOrVisible);
    document.addEventListener('visibilitychange', handleFocusOrVisible);
    const interval = setInterval(syncBackendAppointments, 25000);

    return () => {
      isMounted = false;
      window.removeEventListener('focus', handleFocusOrVisible);
      document.removeEventListener('visibilitychange', handleFocusOrVisible);
      clearInterval(interval);
    };
  }, [currentUser, isTherapistRestricted, loggedInProfessionalId, patients, doctors, cloudRefreshTrigger]);

  // Sincroniza e trava automaticamente o profissional selecionado para terapeutas (não-ADMIN)
  useEffect(() => {
    if (!currentUser) return;
    if (isTherapistRestricted) {
      if (loggedInProfessionalId && selectedDoctorId !== loggedInProfessionalId) {
        setSelectedDoctorId(loggedInProfessionalId);
      }
      return;
    }
    if (isSecretary) {
      if (
        selectedDoctorId !== 'all' &&
        !scopedDoctors.some((d) => String(d.id) === String(selectedDoctorId))
      ) {
        setSelectedDoctorId('all');
      }
      return;
    }
    if (loggedInProfessionalId && selectedDoctorId !== loggedInProfessionalId && selectedDoctorId !== 'all') {
      setSelectedDoctorId(loggedInProfessionalId);
    }
  }, [currentUser, isTherapistRestricted, isSecretary, scopedDoctors, loggedInProfessionalId, selectedDoctorId]);

  const effectiveSelectedDoctorId = isTherapistRestricted
    ? (loggedInProfessionalId || '')
    : selectedDoctorId;

  const handleSelectDoctorId = (nextId) => {
    if (isTherapistRestricted) {
      if (loggedInProfessionalId) {
        setSelectedDoctorId(loggedInProfessionalId);
      }
      return;
    }
    setSelectedDoctorId(nextId);
  };

  // Dados estritamente filtrados (defesa em profundidade no frontend além do filtro obrigatório no backend)
  const visibleAppointments = useMemo(() => {
    if (!currentUser) return [];
    if (isTherapistRestricted) {
      return filterAppointmentsForProfessional(loggedInProfessionalId, appointments);
    }
    return appointments;
  }, [currentUser, isTherapistRestricted, loggedInProfessionalId, appointments]);

  const visiblePatients = useMemo(() => {
    if (!currentUser) return [];
    if (isTherapistRestricted) {
      return filterPatientsForProfessional(loggedInProfessionalId, patients, visibleAppointments);
    }
    return patients;
  }, [currentUser, isTherapistRestricted, loggedInProfessionalId, patients, visibleAppointments]);

  const visiblePatientIdSet = useMemo(
    () => new Set(visiblePatients.map((p) => String(p.id))),
    [visiblePatients]
  );

  const visibleEvolutions = useMemo(() => {
    if (!currentUser || !canAccessClinical) return [];
    if (isTherapistRestricted) {
      return filterEvolutionsForPatients(visiblePatientIdSet, evolutions);
    }
    return evolutions;
  }, [currentUser, canAccessClinical, isTherapistRestricted, visiblePatientIdSet, evolutions]);

  // Active professional object (never null so child views never crash when doctors list is empty)
  const activeDoctor =
    effectiveSelectedDoctorId === 'all'
      ? { id: 'all', name: 'Toda a Equipe Multidisciplinar', profession: 'Central Operacional' }
      : (doctors.find((d) => d.id === effectiveSelectedDoctorId) ||
          (currentUser
            ? {
                id: loggedInProfessionalId || currentUser.professional?.id || currentUser.professionalId || '',
                name: currentUser.name || (isSecretary ? 'Secretária' : 'Profissional'),
                profession: isSecretary ? 'Secretária Operacional' : 'Fisioterapia',
                specialty: isSecretary ? 'Operação & Escalas' : (currentUser.professional?.specialty || 'Fisioterapia Motora'),
                councilNumber: currentUser.professional?.crm || 'Registro Ativo',
                crm: currentUser.professional?.crm || 'Registro Ativo',
                color: '#0d9488'
              }
            : { id: 'all', name: 'Toda a Equipe Multidisciplinar', profession: 'Central Operacional' }));

  // Profissional correspondente ao usuário logado (mesmo quando o filtro da agenda está em 'all')
  const currentUserDoctor =
    (currentUser &&
      doctors.find(
        (d) =>
          (loggedInProfessionalId && d.id === loggedInProfessionalId) ||
          (currentUser.professionalId && d.id === currentUser.professionalId) ||
          (currentUser.professional?.id && d.id === currentUser.professional.id) ||
          (d.userId && d.userId === currentUser.id) ||
          (d.email && currentUser.email && d.email.toLowerCase().trim() === currentUser.email.toLowerCase().trim())
      )) ||
    (activeDoctor && activeDoctor.id !== 'all' ? activeDoctor : null);

  // Actions
  const handleOpenNewProfessional = () => {
    setIsProfessionalModalOpen(true);
  };

  const handleSaveNewProfessional = (newDoctor, credentials) => {
    setDoctors((prev) => {
      const filtered = prev.filter((d) => d.id !== newDoctor.id && d.name !== newDoctor.name);
      const updated = [newDoctor, ...filtered];
      localStorage.setItem('omnihome_doctors_v3', JSON.stringify(updated));
      return updated;
    });

    setNotifications((prev) => [
      {
        id: `notif-${Date.now()}`,
        type: 'success',
        title: 'Novo Profissional Credenciado',
        description: `${newDoctor.name} (${newDoctor.profession || 'Especialista'}) cadastrado(a) com sucesso na nuvem. Acesso: ${credentials?.login || newDoctor.email}`,
        time: 'Agora'
      },
      ...prev
    ]);
  };

  const handleUpdateDoctorPhone = async (docId, newPhone) => {
    if (!docId) return;
    setDoctors((prev) => {
      const updated = prev.map((d) => (d.id === docId ? { ...d, phone: newPhone } : d));
      localStorage.setItem('omnihome_doctors_v3', JSON.stringify(updated));
      return updated;
    });

    try {
      const token = localStorage.getItem('omnihome_jwt');
      await fetch(`${API_BASE_URL}/api/scheduler/professionals/${docId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          phone: newPhone
        })
      });
    } catch (err) {
      console.warn('Atualização de telefone do profissional em nuvem em contingência:', err);
    }
  };

  const handleDeleteProfessional = async (docId) => {
    try {
      const token = localStorage.getItem('omnihome_jwt');
      const res = await fetch(`${API_BASE_URL}/api/scheduler/professionals/${docId}`, {
        method: 'DELETE',
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (res.ok) {
        setDoctors((prev) => {
          const updated = prev.filter((d) => d.id !== docId);
          localStorage.setItem('omnihome_doctors_v3', JSON.stringify(updated));
          return updated;
        });
        setNotifications((prev) => [
          {
            id: `notif-${Date.now()}`,
            type: 'info',
            title: 'Profissional Descredenciado',
            description: 'Profissional removido da equipe com sucesso no servidor em nuvem.',
            time: 'Agora'
          },
          ...prev
        ]);
      }
    } catch (err) {
      console.warn('Erro ao remover profissional na nuvem:', err);
    }
  };

  const handleRegisterProfessional = (newProfessional, user) => {
    setDoctors((prev) => {
      const filtered = prev.filter((d) => d.id !== newProfessional.id && d.name !== newProfessional.name);
      const updated = [newProfessional, ...filtered];
      localStorage.setItem('omnihome_doctors_v3', JSON.stringify(updated));
      return updated;
    });
    setPatients([]);
    setAppointments([]);
    clearPatientSessionCaches();
    setSelectedDoctorId(newProfessional.id);
    if (user) {
      setCurrentUser(user);
      localStorage.setItem('omnihome_user_v3', JSON.stringify(user));
    }
    setNotifications((prev) => [
      {
        id: `notif-${Date.now()}`,
        type: 'info',
        title: 'Novo Profissional Credenciado',
        description: `${newProfessional.name} (${newProfessional.profession}) cadastrado(a) com sucesso.`,
        time: 'Agora'
      },
      ...prev
    ]);
  };

  const handleUpdateProfile = (updatedDoctorData, updatedUserData) => {
    if (updatedDoctorData) {
      setDoctors((prev) => {
        const exists = prev.some((d) => d.id === updatedDoctorData.id);
        const updated = exists
          ? prev.map((d) => (d.id === updatedDoctorData.id ? { ...d, ...updatedDoctorData } : d))
          : [updatedDoctorData, ...prev];
        localStorage.setItem('omnihome_doctors_v3', JSON.stringify(updated));
        return updated;
      });
    }
    if (updatedUserData) {
      setCurrentUser((prev) => {
        const merged = { ...prev, ...updatedUserData };
        localStorage.setItem('omnihome_user_v3', JSON.stringify(merged));
        localStorage.setItem('omnihome_user', JSON.stringify(merged));
        return merged;
      });
    }
    setNotifications((prev) => [
      {
        id: `notif-${Date.now()}`,
        type: 'info',
        title: 'Perfil Atualizado',
        description: 'Seus dados e registro profissional foram atualizados.',
        time: 'Agora'
      },
      ...prev
    ]);
  };

  const handleLogout = () => {
    setCurrentUser(null);
    setPatients([]);
    setAppointments([]);
    setActivePatientId(null);
    setSelectedDoctorId('all');
    setReschedulingAppointment(null);
    setIsVoiceEvoModalOpen(false);
    setVoiceEvoPatient(null);
    setVoiceEvoAppointment(null);
    localStorage.removeItem('omnihome_jwt');
    localStorage.removeItem('omnihome_user_v3');
    localStorage.removeItem('omnihome_user');
    clearPatientSessionCaches();
    setNotifications((prev) => [
      {
        id: `notif-${Date.now()}`,
        type: 'alert',
        title: 'Sessão Encerrada',
        description: 'Você desconectou da conta com sucesso.',
        time: 'Agora'
      },
      ...prev
    ]);
  };

  // Actions com sincronização atômica em nuvem (Cross-Device)
  const handleUpdateAppointmentStatus = async (aptId, newStatus) => {
    const targetApt = appointments.find((a) => a.id === aptId);
    // 1. Atualização otimista imediata na UI local
    setAppointments((prev) =>
      prev.map((apt) => (apt.id === aptId ? { ...apt, status: newStatus } : apt))
    );

    // 2. Persistência no PostgreSQL na nuvem (garante que outro dispositivo veja a mudança)
    try {
      const token = localStorage.getItem('omnihome_jwt');
      const scheduledTime = targetApt?.date
        ? `${targetApt.date}T${targetApt.time || '09:00'}:00.000Z`
        : new Date().toISOString();

      const res = await fetch(`${API_BASE_URL}/api/scheduler/appointments/${aptId}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          status: newStatus,
          notes: targetApt?.notes,
          professionalId: targetApt?.doctorId,
          patientId: targetApt?.patientId,
          scheduledTime,
          durationMinutes: targetApt?.durationMinutes || 45
        })
      });

      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        if (data.appointment?.id && data.appointment.id !== aptId) {
          // Atualiza ID local temporário para o ID persistido na nuvem
          setAppointments((prev) =>
            prev.map((apt) => (apt.id === aptId ? { ...apt, id: data.appointment.id } : apt))
          );
        }
      }
    } catch (err) {
      console.warn('Persistência de status em nuvem em contingência:', err);
    }
  };

  const handleOpenPatientRecord = (patientId) => {
    if (!currentUser) {
      setLoginModalTab('login');
      setIsLoginModalOpen(true);
      return;
    }
    if (patientId) {
      if (isTherapistRestricted && !visiblePatientIdSet.has(String(patientId))) {
        return;
      }
      setActivePatientId(patientId);
    }
    setActiveTab('patients');
  };

  const handleOpenVoiceEvolution = (patientOrApt, tab = 'record') => {
    if (!patientOrApt || !currentUser || !canAccessClinical) return;
    setVoiceEvoInitialTab(tab || 'record');
    if (patientOrApt.patientId) {
      if (isTherapistRestricted && !visiblePatientIdSet.has(String(patientOrApt.patientId))) {
        return;
      }
      const p = visiblePatients.find((pat) => pat.id === patientOrApt.patientId);
      setVoiceEvoPatient(p || { id: patientOrApt.patientId, name: patientOrApt.patientName || 'Paciente' });
      setVoiceEvoAppointment(patientOrApt);
    } else {
      if (isTherapistRestricted && !visiblePatientIdSet.has(String(patientOrApt.id))) {
        return;
      }
      setVoiceEvoPatient(patientOrApt);
      const todayApt = visibleAppointments.find((a) => a.patientId === patientOrApt.id && a.date === todayStr);
      setVoiceEvoAppointment(todayApt || null);
    }
    setIsVoiceEvoModalOpen(true);
  };

  const handleSaveEvolution = async (newEvo) => {
    if (!canAccessClinical) {
      const msg = 'Perfil secretária não possui permissão para registrar evoluções clínicas (LGPD).';
      setNotifications((prev) => [
        {
          id: `notif-${Date.now()}`,
          type: 'alert',
          title: 'Acesso Restrito',
          description: msg,
          time: 'Agora'
        },
        ...prev
      ]);
      return { success: false, message: msg };
    }

    try {
      const token = localStorage.getItem('omnihome_jwt');
      const res = await fetch(`${API_BASE_URL}/api/scheduler/evolutions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify(newEvo)
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const errorMsg = data.message || `Falha ao salvar evolução clínica (HTTP ${res.status}).`;
        setNotifications((prev) => [
          {
            id: `notif-${Date.now()}`,
            type: 'alert',
            title: 'Erro ao Salvar Evolução',
            description: errorMsg,
            time: 'Agora'
          },
          ...prev
        ]);
        return { success: false, message: errorMsg };
      }

      const savedEvo = data.evolution || newEvo;
      setEvolutions((prev) => {
        const filtered = prev.filter((e) => e.id !== savedEvo.id);
        const updated = [savedEvo, ...filtered];
        localStorage.setItem('omnihome_evolutions_v3', JSON.stringify(updated));
        return updated;
      });

      if (savedEvo.appointmentId) {
        handleUpdateAppointmentStatus(savedEvo.appointmentId, 'completed');
      }

      setNotifications((prev) => [
        {
          id: `notif-${Date.now()}`,
          type: 'success',
          title: 'Evolução por Voz Registrada',
          description: `Evolução de ${savedEvo.patientName || 'Paciente'} salva com sucesso no servidor em nuvem.`,
          time: 'Agora'
        },
        ...prev
      ]);
      return { success: true, evolution: savedEvo };
    } catch (err) {
      const errorMsg = err?.message || 'Erro de conexão ao salvar evolução no servidor.';
      setNotifications((prev) => [
        {
          id: `notif-${Date.now()}`,
          type: 'alert',
          title: 'Erro de Conexão ao Salvar Evolução',
          description: errorMsg,
          time: 'Agora'
        },
        ...prev
      ]);
      return { success: false, message: errorMsg };
    }
  };

  const handleOpenNewAppointment = (patientId = null, time = '09:00', date = null, duration = 45, docId = null) => {
    if (!currentUser) {
      setLoginModalTab('login');
      setIsLoginModalOpen(true);
      return;
    }
    const defaultDate = date || new Date().toISOString().slice(0, 10);
    setReschedulingAppointment(null);
    setModalInitialPatientId(patientId);
    setModalInitialTime(time);
    setModalInitialDate(defaultDate);
    setModalInitialDuration(duration);
    if (!isTherapistRestricted && docId && docId !== 'all') {
      setSelectedDoctorId(docId);
    }
    setIsAppointmentModalOpen(true);
  };

  const handleOpenReschedule = (apt) => {
    if (!apt) return;
    if (!currentUser) {
      setLoginModalTab('login');
      setIsLoginModalOpen(true);
      return;
    }
    if (isTherapistRestricted && loggedInProfessionalId && String(apt.doctorId) !== String(loggedInProfessionalId)) {
      return;
    }
    setReschedulingAppointment(apt);
    setModalInitialPatientId(apt.patientId || null);
    setModalInitialTime(apt.time || '09:00');
    setModalInitialDate(apt.date || new Date().toISOString().slice(0, 10));
    setModalInitialDuration(apt.durationMinutes || 45);
    setIsAppointmentModalOpen(true);
  };

  const handleRescheduleSuccess = (updatedApt) => {
    if (!updatedApt) return;
    const normalized = {
      ...updatedApt,
      origin: updatedApt.origin || getAppointmentOrigin(updatedApt)
    };
    setAppointments((prev) => {
      const updated = prev.map((apt) => (apt.id === normalized.id ? { ...apt, ...normalized } : apt));
      localStorage.setItem('omnihome_appointments_v3', JSON.stringify(updated));
      return updated;
    });
    setReschedulingAppointment(null);
    setNotifications((prev) => [
      {
        id: `notif-${Date.now()}`,
        type: 'success',
        title: 'Atendimento Remarcado',
        description: `Sessão reagendada para ${normalized.date || ''} às ${normalized.time || ''}.`,
        time: 'Agora'
      },
      ...prev
    ]);
  };

  const handleSaveAppointment = async (newApt) => {
    if (!newApt) return;
    const origin = newApt.origin || getAppointmentOrigin(newApt);

    // Se o modal já persistiu o agendamento no PostgreSQL, evita duplo POST
    if (newApt._persistedInCloud) {
      const { _persistedInCloud: _ignored, ...cleanApt } = newApt;
      const aptToAdd = { ...cleanApt, origin };
      setAppointments((prev) => {
        const filtered = prev.filter((apt) => apt.id !== aptToAdd.id);
        const updated = [aptToAdd, ...filtered];
        localStorage.setItem('omnihome_appointments_v3', JSON.stringify(updated));
        return updated;
      });
      setNotifications((prev) => [
        {
          id: `notif-${Date.now()}`,
          type: 'success',
          title: 'Sessão Domiciliar Agendada',
          description: `Atendimento confirmado para ${aptToAdd.date || ''} às ${aptToAdd.time || ''}.`,
          time: 'Agora'
        },
        ...prev
      ]);
      return;
    }

    const aptWithOrigin = { ...newApt, origin };

    // 1. Atualização otimista imediata na UI local
    setAppointments((prev) => [aptWithOrigin, ...prev]);

    // 2. Persistência no PostgreSQL na nuvem
    try {
      const token = localStorage.getItem('omnihome_jwt');
      const scheduledTime = aptWithOrigin.date
        ? `${aptWithOrigin.date}T${aptWithOrigin.time || '09:00'}:00.000Z`
        : new Date().toISOString();

      const res = await fetch(`${API_BASE_URL}/api/scheduler/appointments`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          professionalId: aptWithOrigin.doctorId,
          patientId: aptWithOrigin.patientId,
          scheduledTime,
          durationMinutes: Number(aptWithOrigin.durationMinutes || 45),
          notes: aptWithOrigin.notes,
          status: aptWithOrigin.status ? aptWithOrigin.status.toUpperCase() : 'SCHEDULED'
        })
      });

      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        if (data.appointment?.id) {
          setAppointments((prev) =>
            prev.map((apt) => (apt.id === aptWithOrigin.id ? { ...apt, id: data.appointment.id } : apt))
          );
        }
      }
    } catch (err) {
      console.warn('Persistência de agendamento em nuvem em contingência:', err);
    }
  };

  const handleRegisterDoctorWithoutAccount = async (newDoctor) => {
    setDoctors((prev) => {
      const filtered = prev.filter((d) => d.id !== newDoctor.id);
      const updated = [newDoctor, ...filtered];
      localStorage.setItem('omnihome_doctors_v3', JSON.stringify(updated));
      return updated;
    });
    setNotifications((prev) => [
      {
        id: `notif-${Date.now()}`,
        type: 'info',
        title: 'Fisioterapeuta Cadastrado na Escala',
        description: `${newDoctor.name} (${newDoctor.specialty}) foi adicionado(a) na equipe em nuvem.`,
        time: 'Agora'
      },
      ...prev
    ]);

    try {
      const token = localStorage.getItem('omnihome_jwt');
      const generatedEmail =
        newDoctor.email ||
        `${newDoctor.name.toLowerCase().replace(/[^a-z0-9]/g, '.').replace(/\.+/g, '.')}.${Date.now()}@equipe.omnisaude.com.br`;
      const res = await fetch(`${API_BASE_URL}/api/scheduler/professionals`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          name: newDoctor.name,
          email: generatedEmail,
          phone: newDoctor.phone,
          baseAddress: newDoctor.baseAddress || 'Praia do Canto, Vitória - ES',
          profession: newDoctor.profession || 'Fisioterapia',
          specialty: newDoctor.specialty,
          councilNumber: newDoctor.councilNumber || newDoctor.crm || 'Registro Ativo',
          crm: newDoctor.crm || 'Registro Ativo',
          latitude: newDoctor.baseCoordinates?.latitude ?? -20.3012,
          longitude: newDoctor.baseCoordinates?.longitude ?? -40.2925
        })
      });
      if (res.ok) {
        const data = await res.json();
        if (data.professional?.id) {
          setDoctors((prev) => {
            const updated = prev.map((d) =>
              d.id === newDoctor.id ? { ...d, id: data.professional.id, userId: data.professional.userId } : d
            );
            localStorage.setItem('omnihome_doctors_v3', JSON.stringify(updated));
            return updated;
          });
        }
      }
    } catch (err) {
      console.warn('Persistência de profissional no backend em nuvem ignorada:', err);
    }
  };

  const handleSavePatient = async (savedPatient) => {
    const normalizedCareTeamIds = Array.from(
      new Set([
        ...(Array.isArray(savedPatient.careTeamProfessionalIds) ? savedPatient.careTeamProfessionalIds : []),
        ...(isTherapistRestricted && loggedInProfessionalId ? [loggedInProfessionalId] : [])
      ])
    );

    const patientToPersist = {
      ...savedPatient,
      careTeamProfessionalIds: normalizedCareTeamIds,
      careTeamMembers: normalizedCareTeamIds.map((profId) => ({
        professionalId: profId,
        role: profId === loggedInProfessionalId ? 'PRIMARY_CARE' : 'SPECIALIST',
        active: true
      }))
    };

    // Persiste no backend em nuvem ANTES de atualizar o estado local (evita paciente fantasma)
    try {
      const token = localStorage.getItem('omnihome_jwt');
      const res = await fetch(`${API_BASE_URL}/api/scheduler/patients`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          id: patientToPersist.id,
          name: patientToPersist.name,
          cpf: patientToPersist.cpf,
          email: patientToPersist.email,
          phone: patientToPersist.phone,
          address: patientToPersist.address,
          latitude: patientToPersist.latitude,
          longitude: patientToPersist.longitude,
          birthDate: patientToPersist.birthDate,
          age: patientToPersist.age,
          isChild: patientToPersist.isChild,
          gender: patientToPersist.gender,
          motherName: patientToPersist.motherName,
          motherPhone: patientToPersist.motherPhone,
          fatherName: patientToPersist.fatherName,
          fatherPhone: patientToPersist.fatherPhone,
          caregiver: patientToPersist.caregiver,
          caregiverPhone: patientToPersist.caregiverPhone,
          familyContacts: patientToPersist.familyContacts,
          accessNotes: patientToPersist.accessNotes,
          mobilityStatus: patientToPersist.mobilityStatus,
          demands: patientToPersist.demands,
          professionalId: isTherapistRestricted
            ? loggedInProfessionalId || undefined
            : effectiveSelectedDoctorId !== 'all'
            ? effectiveSelectedDoctorId
            : undefined,
          careTeamProfessionalIds: normalizedCareTeamIds
        })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const errorMsg = data.message || `Não foi possível salvar o paciente (HTTP ${res.status}).`;
        setNotifications((prev) => [
          {
            id: `notif-${Date.now()}`,
            type: 'alert',
            title: 'Erro ao Salvar Paciente',
            description: errorMsg,
            time: 'Agora'
          },
          ...prev
        ]);
        return { success: false, message: errorMsg };
      }

      const syncedTeamIds = Array.isArray(data.patient?.careTeamMembers)
        ? data.patient.careTeamMembers.map((m) => m.professionalId).filter(Boolean)
        : normalizedCareTeamIds;
      const syncedPatient = {
        ...patientToPersist,
        ...(data.patient?.id ? { id: data.patient.id } : {}),
        careTeamProfessionalIds: syncedTeamIds,
        careTeamMembers: data.patient?.careTeamMembers || patientToPersist.careTeamMembers
      };

      setPatients((prev) => {
        const exists = prev.some((p) => p.id === syncedPatient.id || p.id === patientToPersist.id);
        const updated = exists
          ? prev.map((p) => (p.id === syncedPatient.id || p.id === patientToPersist.id ? syncedPatient : p))
          : [syncedPatient, ...prev];
        localStorage.setItem('omnihome_patients_v3', JSON.stringify(updated));
        return updated;
      });
      setActivePatientId(syncedPatient.id);

      setNotifications((prev) => [
        {
          id: `notif-${Date.now()}`,
          type: 'success',
          title: 'Paciente Salvo na Nuvem',
          description: `${syncedPatient.name} foi salvo(a) com sucesso no servidor.`,
          time: 'Agora'
        },
        ...prev
      ]);
      return { success: true, patient: syncedPatient };
    } catch (err) {
      const errorMsg = err?.message || 'Erro de conexão ao salvar paciente no servidor.';
      setNotifications((prev) => [
        {
          id: `notif-${Date.now()}`,
          type: 'alert',
          title: 'Erro de Conexão ao Salvar Paciente',
          description: errorMsg,
          time: 'Agora'
        },
        ...prev
      ]);
      return { success: false, message: errorMsg };
    }
  };

  const handleDeletePatient = async (patientId) => {
    if (!patientId) return;
    if (isTherapistRestricted && !visiblePatientIdSet.has(String(patientId))) return;

    setPatients((prev) => {
      const updated = prev.filter((p) => p.id !== patientId);
      localStorage.setItem('omnihome_patients_v3', JSON.stringify(updated));
      return updated;
    });
    setAppointments((prev) => {
      const updated = prev.filter((a) => a.patientId !== patientId);
      localStorage.setItem('omnihome_appointments_v3', JSON.stringify(updated));
      return updated;
    });

    try {
      const token = localStorage.getItem('omnihome_jwt');
      await fetch(`${API_BASE_URL}/api/scheduler/patients/${patientId}`, {
        method: 'DELETE',
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
    } catch (err) {
      console.warn('Exclusão de paciente no backend ignorada:', err);
    }
  };

  const handleResetData = () => {
    setCurrentUser(null);
    setPatients([]);
    setAppointments([]);
    setDoctors(DOCTORS);
    setSelectedDoctorId('all');
    clearPatientSessionCaches();
    localStorage.removeItem('omnihome_records_v3');
    localStorage.removeItem('omnihome_doctors_v3');
    localStorage.removeItem('omnihome_registered_users');
    localStorage.removeItem('omnihome_jwt');
    localStorage.removeItem('omnihome_user_v3');
    localStorage.removeItem('omnihome_user');
    setNotifications((prev) => [
      {
        id: `notif-${Date.now()}`,
        type: 'info',
        title: 'Dados Locais Limpos',
        description: 'Todos os agendamentos, pacientes e equipe salvos localmente foram limpos.',
        time: 'Agora'
      },
      ...prev
    ]);
  };

  const handleLoadOrSyncPlannedScale = () => {
    if (!currentUser) return 0;
    const rawPlanned = getPlannedAppointments(visiblePatients, doctors);
    const planned = (isTherapistRestricted
      ? filterAppointmentsForProfessional(loggedInProfessionalId, rawPlanned).filter(
          (a) => a.patientId && visiblePatientIdSet.has(String(a.patientId))
        )
      : rawPlanned
    ).map((a) => ({ ...a, origin: getAppointmentOrigin(a) }));
    if (planned && planned.length > 0) {
      setAppointments((prev) => {
        const nonPlan = prev.filter((a) => !String(a.id || '').startsWith('apt-plan-'));
        const merged = [...planned, ...nonPlan];
        localStorage.setItem('omnihome_appointments_v3', JSON.stringify(merged));
        return merged;
      });
      if (planned[0]?.date) {
        setScheduleActiveDate(planned[0].date);
      }
      return planned.length;
    }
    return 0;
  };

  // Waiting in reception count
  const todayStr = new Date().toISOString().slice(0, 10);
  const waitingCount = visibleAppointments.filter(
    (a) => a.date === todayStr && a.status === 'waiting'
  ).length;

  const isMobileAppActive = isMobileScreen && !forceDesktopMode;

  return (
    <div className="app-container">
      {isMobileAppActive ? (
        <MobileAppView
          appointments={visibleAppointments}
          patients={visiblePatients}
          doctors={doctors}
          currentUser={currentUser}
          activeDoctor={currentUserDoctor || activeDoctor}
          evolutions={visibleEvolutions}
          onOpenVoiceEvolution={canAccessClinical ? handleOpenVoiceEvolution : undefined}
          onUpdateAppointmentStatus={handleUpdateAppointmentStatus}
          onOpenNewAppointment={handleOpenNewAppointment}
          onRescheduleAppointment={handleOpenReschedule}
          onOpenLoginModal={() => {
            setLoginModalTab('login');
            setIsLoginModalOpen(true);
          }}
          onSwitchToDesktop={() => {
            setForceDesktopMode(true);
            localStorage.setItem('omnihome_prefer_desktop', 'true');
          }}
          onLoadPlannedScale={handleLoadOrSyncPlannedScale}
        />
      ) : (
        <>
          {/* Sidebar Navigation */}
          <Sidebar
            activeTab={activeTab}
            setActiveTab={setActiveTab}
            darkMode={darkMode}
            setDarkMode={setDarkMode}
            waitingCount={waitingCount}
            doctor={currentUserDoctor || activeDoctor}
            currentUser={currentUser}
            isSecretary={isSecretary}
            isSuperAdmin={isSuperAdmin}
            onOpenLoginModal={() => {
              setLoginModalTab('login');
              setIsLoginModalOpen(true);
            }}
            onOpenProfileModal={() => setIsProfileModalOpen(true)}
          />

          {/* Main Content Area */}
          <main className="main-content">
            <Header
              searchQuery={searchQuery}
              setSearchQuery={setSearchQuery}
              selectedDoctorId={effectiveSelectedDoctorId}
              setSelectedDoctorId={handleSelectDoctorId}
              isTherapistRestricted={isTherapistRestricted}
              isSecretary={isSecretary}
              activeDoctor={activeDoctor}
              doctors={scopedDoctors}
              currentUser={currentUser}
              onOpenLoginModal={() => {
                setLoginModalTab('login');
                setIsLoginModalOpen(true);
              }}
              onOpenProfileModal={() => setIsProfileModalOpen(true)}
              onOpenNewProfessional={isAdmin ? handleOpenNewProfessional : undefined}
              onOpenNewAppointment={() => handleOpenNewAppointment(null, '09:00', todayStr, 45, activeDoctor?.id)}
              onOpenNewPatient={() => {
                setEditingPatient(null);
                setIsPatientModalOpen(true);
              }}
              onOpenNotifications={() => setIsNotificationsOpen(true)}
              unreadCount={notifications.length}
            />

            <div className="content-body">
              {!currentUser ? (
                <div
                  className="card"
                  style={{
                    maxWidth: '560px',
                    margin: '4rem auto',
                    padding: '2.5rem 2rem',
                    textAlign: 'center',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: '1rem'
                  }}
                >
                  <div
                    style={{
                      width: '64px',
                      height: '64px',
                      borderRadius: '18px',
                      background: 'var(--primary-subtle)',
                      color: 'var(--primary)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}
                  >
                    <Lock size={30} />
                  </div>
                  <h2 style={{ margin: 0, fontSize: '1.4rem', fontWeight: 800, color: 'var(--text-headline)' }}>
                    Acesso Protegido aos Pacientes
                  </h2>
                  <p style={{ margin: 0, fontSize: '0.92rem', color: 'var(--text-muted)', lineHeight: 1.55 }}>
                    Por privacidade clínica, cada terapeuta visualiza exclusivamente os seus próprios pacientes.
                    Faça login com sua conta para acessar sua rota, agenda, prontuários e fechamento mensal.
                  </p>
                  <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', justifyContent: 'center', marginTop: '0.5rem' }}>
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ padding: '0.65rem 1.35rem', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}
                      onClick={() => {
                        setLoginModalTab('login');
                        setIsLoginModalOpen(true);
                      }}
                    >
                      <KeyRound size={16} /> Entrar na Conta
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ padding: '0.65rem 1.15rem', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}
                      onClick={() => {
                        setLoginModalTab('register');
                        setIsLoginModalOpen(true);
                      }}
                    >
                      <UserPlus size={16} /> Cadastrar Perfil Profissional
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {activeTab === 'dashboard' && (
                    <Dashboard
                      appointments={visibleAppointments}
                      patients={visiblePatients}
                      doctors={doctors}
                      onUpdateAppointmentStatus={handleUpdateAppointmentStatus}
                      onOpenPatientRecord={handleOpenPatientRecord}
                      onOpenNewAppointment={() => handleOpenNewAppointment(null, '09:00', todayStr, 45, activeDoctor?.id)}
                      onRescheduleAppointment={handleOpenReschedule}
                      onOpenNewPatient={() => {
                        setEditingPatient(null);
                        setIsPatientModalOpen(true);
                      }}
                      activeDoctor={activeDoctor}
                      searchQuery={searchQuery}
                      evolutions={visibleEvolutions}
                      onOpenVoiceEvolution={canAccessClinical ? handleOpenVoiceEvolution : undefined}
                    />
                  )}

                  {activeTab === 'schedule' && (
                    <ScheduleView
                      appointments={visibleAppointments}
                      patients={visiblePatients}
                      doctors={doctors}
                      onUpdateAppointmentStatus={handleUpdateAppointmentStatus}
                      onOpenPatientRecord={handleOpenPatientRecord}
                      onOpenNewAppointment={handleOpenNewAppointment}
                      onRescheduleAppointment={handleOpenReschedule}
                      selectedDoctorId={effectiveSelectedDoctorId}
                      setSelectedDoctorId={isTherapistRestricted ? undefined : handleSelectDoctorId}
                      isTherapistRestricted={isTherapistRestricted}
                      initialSelectedDate={scheduleActiveDate}
                      onLoadPlannedScale={handleLoadOrSyncPlannedScale}
                      searchQuery={searchQuery}
                      evolutions={visibleEvolutions}
                      onOpenVoiceEvolution={canAccessClinical ? handleOpenVoiceEvolution : undefined}
                    />
                  )}

                  {activeTab === 'monthly-planner' && (
                    <MonthlyScalePlannerView
                      patients={visiblePatients}
                      doctors={isTherapistRestricted && currentUserDoctor ? [currentUserDoctor] : scopedDoctors}
                      currentUser={currentUser}
                      isTherapistRestricted={isTherapistRestricted}
                      isSecretary={isSecretary}
                      loggedInDoctorId={loggedInProfessionalId}
                      onCommitScaleToAppointments={async (newAppointments, scaleResult) => {
                        const scopedNewApts = (isTherapistRestricted
                          ? filterAppointmentsForProfessional(loggedInProfessionalId, newAppointments).filter(
                              (a) => a.patientId && visiblePatientIdSet.has(String(a.patientId))
                            )
                          : newAppointments
                        ).map((a) => ({ ...a, origin: getAppointmentOrigin(a) }));

                        // 1. Atualização imediata do estado local da UI
                        setAppointments((prev) => {
                          const nonPlanApts = prev.filter((a) => !a.id.startsWith('apt-plan-'));
                          const merged = [...scopedNewApts, ...nonPlanApts];
                          localStorage.setItem('omnihome_appointments_v3', JSON.stringify(merged));
                          return merged;
                        });
                        if (scopedNewApts.length > 0 && scopedNewApts[0].date) {
                          setScheduleActiveDate(scopedNewApts[0].date);
                        }
                        setActiveTab('schedule');

                        // 2. Persistência atômica no banco de dados em nuvem PostgreSQL
                        const rawSessions = scaleResult?.plannedSessions || [];
                        const scopedSessions = isTherapistRestricted
                          ? rawSessions.filter(
                              (s) =>
                                String(s.professionalId || '') === String(loggedInProfessionalId || '') &&
                                s.patientId &&
                                visiblePatientIdSet.has(String(s.patientId))
                            )
                          : rawSessions;

                        if (scopedSessions.length > 0) {
                          try {
                            const token = localStorage.getItem('omnihome_jwt');
                            const res = await fetch(`${API_BASE_URL}/api/scheduler/monthly-plan/commit`, {
                              method: 'POST',
                              headers: {
                                'Content-Type': 'application/json',
                                ...(token ? { Authorization: `Bearer ${token}` } : {})
                              },
                              body: JSON.stringify({
                                sessions: scopedSessions
                              })
                            });

                            if (res.ok) {
                              const data = await res.json().catch(() => ({}));
                              setNotifications((prev) => [
                                {
                                  id: `notif-${Date.now()}`,
                                  type: 'success',
                                  title: 'Escala Mensal Sincronizada na Nuvem',
                                  description: `${data.committedCount || scopedSessions.length} sessões gravadas com sucesso no PostgreSQL.`,
                                  time: 'Agora'
                                },
                                ...prev
                              ]);
                            }
                          } catch (commitErr) {
                            console.warn('Persistência da escala mensal em nuvem em contingência:', commitErr);
                          }
                        }
                      }}
                      onRegisterDoctorWithoutAccount={isAdmin ? handleRegisterDoctorWithoutAccount : undefined}
                      onNavigateToPatientsView={() => setActiveTab('patients')}
                      onUpdatePatient={handleSavePatient}
                    />
                  )}

                  {activeTab === 'patients' && (
                    <PatientsView
                      patients={visiblePatients}
                      appointments={visibleAppointments}
                      activeDoctor={activeDoctor}
                      isTherapistRestricted={isTherapistRestricted}
                      searchQuery={searchQuery}
                      doctors={doctors}
                      onOpenPatientRecord={handleOpenPatientRecord}
                      evolutions={visibleEvolutions}
                      onOpenVoiceEvolution={canAccessClinical ? handleOpenVoiceEvolution : undefined}
                      onOpenNewPatient={() => {
                        setEditingPatient(null);
                        setIsPatientModalOpen(true);
                      }}
                      onEditPatient={(pat) => {
                        setEditingPatient(pat);
                        setIsPatientModalOpen(true);
                      }}
                      onOpenNewAppointment={(patId) => handleOpenNewAppointment(patId, '09:00', todayStr, 45, activeDoctor?.id)}
                      onNavigateToPlanner={() => setActiveTab('monthly-planner')}
                      onDeletePatient={handleDeletePatient}
                      onUpdateDoctorPhone={handleUpdateDoctorPhone}
                    />
                  )}

                  {activeTab === 'professionals' && (
                    <ProfessionalsView
                      doctors={doctors}
                      isTherapistRestricted={isTherapistRestricted}
                      loggedInDoctorId={loggedInProfessionalId}
                      onOpenNewProfessional={isAdmin ? handleOpenNewProfessional : undefined}
                      onDeleteProfessional={isAdmin ? handleDeleteProfessional : undefined}
                      onSelectDoctorForSchedule={(docId) => {
                        if (isTherapistRestricted && docId !== loggedInProfessionalId) return;
                        handleSelectDoctorId(docId);
                        setActiveTab('schedule');
                      }}
                      onNavigateToPlanner={() => setActiveTab('monthly-planner')}
                      onUpdateDoctorPhone={handleUpdateDoctorPhone}
                      searchQuery={searchQuery}
                    />
                  )}

                  {activeTab === 'financial' && (
                    <MonthlyFinancialSettlementView
                      doctors={scopedDoctors}
                      patients={visiblePatients}
                      appointments={visibleAppointments}
                      currentUser={currentUser}
                      isTherapistRestricted={isTherapistRestricted}
                      isSecretary={isSecretary}
                      loggedInDoctorId={loggedInProfessionalId}
                      selectedDoctorId={effectiveSelectedDoctorId}
                      setSelectedDoctorId={isTherapistRestricted ? undefined : handleSelectDoctorId}
                      onUpdateAppointment={(aptId, updates) => {
                        setAppointments((prev) =>
                          prev.map((apt) => (apt.id === aptId ? { ...apt, ...updates } : apt))
                        );
                      }}
                    />
                  )}

                  {activeTab === 'clinic' && (
                    <ClinicSettingsView
                      doctors={doctors}
                      onResetData={handleResetData}
                      onOpenNewProfessional={isAdmin ? handleOpenNewProfessional : undefined}
                      onNavigateToProfessionals={() => setActiveTab('professionals')}
                    />
                  )}

                  {activeTab === 'admin' && isSuperAdmin && (
                    <AdminModuleView
                      currentUser={currentUser}
                      doctors={doctors}
                      onDataMutated={refreshCoreDataFromCloud}
                    />
                  )}
                </>
              )}
            </div>
          </main>
        </>
      )}

      {/* Modals */}
      <NewAppointmentModal
        isOpen={isAppointmentModalOpen}
        onClose={() => {
          setIsAppointmentModalOpen(false);
          setReschedulingAppointment(null);
        }}
        patients={visiblePatients}
        doctors={isTherapistRestricted && currentUserDoctor ? [currentUserDoctor] : scopedDoctors}
        lockDoctor={isTherapistRestricted}
        onSaveAppointment={handleSaveAppointment}
        editingAppointment={reschedulingAppointment}
        onRescheduleAppointment={handleRescheduleSuccess}
        initialPatientId={modalInitialPatientId}
        initialDoctorId={
          reschedulingAppointment?.doctorId ||
          (effectiveSelectedDoctorId && effectiveSelectedDoctorId !== 'all'
            ? effectiveSelectedDoctorId
            : (currentUserDoctor?.id || scopedDoctors[0]?.id || doctors[0]?.id))
        }
        initialTime={modalInitialTime}
        initialDate={modalInitialDate}
        initialDuration={modalInitialDuration}
      />

      <NewPatientModal
        isOpen={isPatientModalOpen}
        onClose={() => {
          setIsPatientModalOpen(false);
          setEditingPatient(null);
        }}
        onSavePatient={handleSavePatient}
        doctors={scopedDoctors}
        initialPatientData={editingPatient}
        defaultCareTeamDoctorId={
          isTherapistRestricted
            ? loggedInProfessionalId
            : isSecretary
            ? (effectiveSelectedDoctorId && effectiveSelectedDoctorId !== 'all'
                ? effectiveSelectedDoctorId
                : (scopedDoctors[0]?.id || null))
            : null
        }
        lockCurrentDoctorInCareTeam={isTherapistRestricted}
        onUpdateDoctorPhone={handleUpdateDoctorPhone}
      />

      <NewProfessionalModal
        isOpen={isProfessionalModalOpen}
        onClose={() => setIsProfessionalModalOpen(false)}
        onSaveProfessional={handleSaveNewProfessional}
      />

      <NotificationsModal
        isOpen={isNotificationsOpen}
        onClose={() => setIsNotificationsOpen(false)}
        notifications={notifications}
        onClearAll={() => setNotifications([])}
      />

      <LoginModal
        isOpen={isLoginModalOpen}
        onClose={() => setIsLoginModalOpen(false)}
        currentUser={currentUser}
        initialTab={loginModalTab}
        onRegisterSuccess={handleRegisterProfessional}
        onLoginSuccess={(user, token) => {
          const userEmail = (user.email || '').toLowerCase().trim();
          const userAvatar = user.avatar || (userEmail === 'sabrinapradolucas@elohabilitar.com.br' ? '/avatars/sabrina-prado-lucas.png' : null);
          const enrichedUser = {
            ...user,
            avatar: userAvatar
          };
          // Limpa cache de pacientes/agendamentos da sessão anterior antes de carregar os dados do usuário autenticado
          setPatients([]);
          setAppointments([]);
          clearPatientSessionCaches();
          setCurrentUser(enrichedUser);
          localStorage.setItem('omnihome_user_v3', JSON.stringify(enrichedUser));
          localStorage.setItem('omnihome_user', JSON.stringify(enrichedUser));

          if ((user.role || '').toUpperCase() === 'SECRETARY') {
            setSelectedDoctorId('all');
          } else if (user.professional) {
            setDoctors((prev) => {
              if (prev.some((d) => d.id === user.professional.id)) {
                return prev.map((d) =>
                  d.id === user.professional.id
                    ? { ...d, avatar: d.avatar || userAvatar, phone: user.professional.phone || d.phone }
                    : d
                );
              }
              const prof = {
                id: user.professional.id,
                userId: user.id,
                name: user.name,
                email: user.email,
                phone: user.professional.phone || '',
                profession: user.professional.specialty?.includes('Enfermagem')
                  ? 'Enfermagem'
                  : user.professional.specialty?.includes('Fono')
                  ? 'Fonoaudiologia'
                  : user.professional.specialty?.includes('Nutri')
                  ? 'Nutrição'
                  : 'Fisioterapia',
                specialty: user.professional.specialty || 'Atendimento Multidisciplinar',
                councilNumber: user.professional.crm || 'Registro Ativo',
                crm: user.professional.crm || 'Registro Ativo',
                avatar: userAvatar,
                color: '#0d9488',
                baseAddress: user.professional.baseAddress || 'Praia do Canto, Vitória - ES',
                baseCoordinates: {
                  latitude: user.professional.latitude ?? -20.3012,
                  longitude: user.professional.longitude ?? -40.2925
                }
              };
              return [prof, ...prev];
            });
            setSelectedDoctorId(user.professional.id);
          } else {
            const matched = doctors.find(
              (d) =>
                (user.professionalId && d.id === user.professionalId) ||
                (d.userId && d.userId === user.id) ||
                (d.email && user.email && d.email.toLowerCase().trim() === user.email.toLowerCase().trim()) ||
                (d.name && user.name && d.name.toLowerCase().trim() === user.name.toLowerCase().trim())
            );
            if (matched) {
              setSelectedDoctorId(matched.id);
            } else if (user.professionalId) {
              setSelectedDoctorId(user.professionalId);
            }
          }

          setNotifications((prev) => [
            {
              id: `notif-${Date.now()}`,
              type: 'info',
              title: 'Login Realizado com Sucesso',
              description: `Conectado como ${user.name} (${
                (user.role || '').toUpperCase() === 'ADMIN'
                  ? 'Administrador'
                  : (user.role || '').toUpperCase() === 'SECRETARY'
                  ? 'Secretária'
                  : 'Profissional'
              }).`,
              time: 'Agora'
            },
            ...prev
          ]);
        }}
        onLogout={handleLogout}
      />

      <ProfileModal
        isOpen={isProfileModalOpen}
        onClose={() => setIsProfileModalOpen(false)}
        currentUser={currentUser}
        currentDoctor={currentUserDoctor || activeDoctor}
        onUpdateProfile={handleUpdateProfile}
        onLogout={handleLogout}
      />
      <VoiceEvolutionModal
        isOpen={isVoiceEvoModalOpen && canAccessClinical}
        onClose={() => {
          setIsVoiceEvoModalOpen(false);
          setVoiceEvoPatient(null);
          setVoiceEvoAppointment(null);
        }}
        patient={voiceEvoPatient}
        appointment={voiceEvoAppointment}
        activeDoctor={currentUserDoctor || activeDoctor}
        currentUser={currentUser}
        evolutions={visibleEvolutions}
        initialTab={voiceEvoInitialTab}
        onSaveEvolution={handleSaveEvolution}
      />
    </div>
  );
}
