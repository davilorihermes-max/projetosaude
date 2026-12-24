// src/components/AdminModuleView.jsx
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  ShieldCheck,
  LayoutGrid,
  Users,
  HeartPulse,
  CalendarDays,
  ScrollText,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Plus,
  Search,
  Pencil,
  KeyRound,
  Trash2,
  X,
  Eye,
  EyeOff,
  ArrowRight,
  Database,
  Sparkles,
  UserCheck,
  Stethoscope,
  ClipboardList,
  Activity,
  FileText,
  ShieldAlert,
  Clock
} from 'lucide-react';
import { API_BASE_URL } from '../services/apiConfig';
import './AdminModuleView.css';

const SUPER_ADMIN_EMAIL = 'sergio.hermesmeyer@yahoo.com';

const TABS = [
  { id: 'overview', label: 'Visão Geral', icon: LayoutGrid },
  { id: 'users', label: 'Contas & Permissões', icon: Users },
  { id: 'patients', label: 'Pacientes & Care Team', icon: HeartPulse },
  { id: 'appointments', label: 'Agendamentos', icon: CalendarDays },
  { id: 'audit', label: 'Auditoria & Manutenção', icon: ScrollText }
];

const ROLE_LABELS = {
  ADMIN: 'Gestor / Admin',
  PROFESSIONAL: 'Profissional',
  SECRETARY: 'Secretária'
};

const STATUS_LABELS = {
  SCHEDULED: 'Agendada',
  WAITING: 'Aguardando',
  IN_PROGRESS: 'Em Atendimento',
  COMPLETED: 'Concluída',
  CANCELLED: 'Cancelada'
};

const STATUS_BADGE_CLASS = {
  SCHEDULED: 'badge-scheduled',
  WAITING: 'badge-waiting',
  IN_PROGRESS: 'badge-in_progress',
  COMPLETED: 'badge-completed',
  CANCELLED: 'badge-cancelled'
};

function evaluatePasswordRules(pw = '') {
  const value = String(pw || '');
  return {
    minLength: value.length >= 8,
    upper: /[A-Z]/.test(value),
    lower: /[a-z]/.test(value),
    number: /\d/.test(value),
    symbol: /[^A-Za-z0-9]/.test(value)
  };
}

function isStrongPassword(pw = '') {
  const r = evaluatePasswordRules(pw);
  return r.minLength && r.upper && r.lower && r.number && r.symbol;
}

function formatDateTimePt(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function formatBytes(bytes) {
  const num = Number(bytes || 0);
  if (!Number.isFinite(num) || num <= 0) return '0 B';
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}

function isSuperAdminEmailLocal(email) {
  return String(email || '').toLowerCase().trim() === SUPER_ADMIN_EMAIL;
}

function toLocalDateInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return d.toISOString().slice(0, 10);
}

function toLocalTimeInput(iso) {
  if (!iso) return '09:00';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '09:00';
  return d.toISOString().slice(11, 16);
}

function inferAppointmentOrigin(apt) {
  if (apt?.origin === 'scale' || apt?.origin === 'adhoc') return apt.origin;
  const notes = String(apt?.notes || '');
  return /\[ESCALA\]|Plano Terapêutico:|Escala Mensal/i.test(notes) ? 'scale' : 'adhoc';
}

function PasswordChecklist({ password }) {
  const rules = evaluatePasswordRules(password);
  const items = [
    { key: 'minLength', label: 'Mínimo 8 caracteres', valid: rules.minLength },
    { key: 'upper', label: 'Letra maiúscula (A-Z)', valid: rules.upper },
    { key: 'lower', label: 'Letra minúscula (a-z)', valid: rules.lower },
    { key: 'number', label: 'Número (0-9)', valid: rules.number },
    { key: 'symbol', label: 'Símbolo especial (!@#...)', valid: rules.symbol }
  ];

  return (
    <div className="admin-password-rules" aria-live="polite">
      {items.map((item) => (
        <span key={item.key} className={`admin-pw-rule ${item.valid ? 'valid' : ''}`}>
          {item.valid ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
          {item.label}
        </span>
      ))}
    </div>
  );
}

export default function AdminModuleView({
  currentUser,
  doctors = [],
  onDataMutated
}) {
  const [activeTab, setActiveTab] = useState('overview');
  const [loading, setLoading] = useState(false);
  const [errorBanner, setErrorBanner] = useState('');
  const [successBanner, setSuccessBanner] = useState('');

  // Server datasets
  const [overview, setOverview] = useState(null);
  const [users, setUsers] = useState([]);
  const [patients, setPatients] = useState([]);
  const [appointments, setAppointments] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [configKeys, setConfigKeys] = useState([]);

  // Filters
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState('ALL');
  const [patientSearch, setPatientSearch] = useState('');
  const [onlyOrphanPatients, setOnlyOrphanPatients] = useState(false);
  const [aptSearch, setAptSearch] = useState('');
  const [aptStatusFilter, setAptStatusFilter] = useState('ALL');

  // Modals state
  const [createUserModalOpen, setCreateUserModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [resetPasswordUser, setResetPasswordUser] = useState(null);
  const [editingPatient, setEditingPatient] = useState(null);
  const [editingAppointment, setEditingAppointment] = useState(null);
  const [confirmAction, setConfirmAction] = useState(null); // { title, message, confirmLabel, danger, onConfirm }
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState('');

  // Form states
  const [newUserForm, setNewUserForm] = useState({
    name: '',
    email: '',
    password: '',
    role: 'PROFESSIONAL',
    crm: '',
    specialty: '',
    phone: '',
    baseAddress: '',
    delegatedProfessionalIds: []
  });
  const [showNewUserPw, setShowNewUserPw] = useState(false);

  const [editUserForm, setEditUserForm] = useState({
    name: '',
    email: '',
    role: 'PROFESSIONAL',
    crm: '',
    specialty: '',
    phone: '',
    baseAddress: '',
    delegatedProfessionalIds: []
  });

  const [resetPwValue, setResetPwValue] = useState('');
  const [showResetPw, setShowResetPw] = useState(false);

  const [editPatientForm, setEditPatientForm] = useState({
    name: '',
    cpf: '',
    email: '',
    phone: '',
    address: '',
    latitude: '',
    longitude: '',
    careTeamProfessionalIds: []
  });

  const [editAptForm, setEditAptForm] = useState({
    status: 'SCHEDULED',
    date: '',
    time: '09:00',
    durationMinutes: 45,
    professionalId: '',
    notes: ''
  });

  // Helper for authenticated requests
  const adminFetch = useCallback(async (path, options = {}) => {
    const token = localStorage.getItem('omnihome_jwt');
    const headers = {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {})
    };
    const res = await fetch(`${API_BASE_URL}/api/admin${path}`, {
      ...options,
      headers
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const serverMsg =
        data?.message ||
        data?.error ||
        (res.status === 403
          ? 'Acesso negado (403): apenas o Administrador Master pode executar esta ação.'
          : res.status === 401
          ? 'Sessão expirada (401). Faça login novamente.'
          : `Erro na requisição (HTTP ${res.status}).`);
      const err = new Error(serverMsg);
      err.status = res.status;
      throw err;
    }
    return data;
  }, []);

  const flashSuccess = useCallback((message) => {
    setSuccessBanner(message);
    setErrorBanner('');
  }, []);

  const notifyMutated = useCallback(() => {
    if (typeof onDataMutated === 'function') {
      try {
        onDataMutated();
      } catch {
        // Ignore callback failure so admin view stays responsive
      }
    }
  }, [onDataMutated]);

  // Loaders
  const loadOverview = useCallback(async () => {
    const data = await adminFetch('/overview');
    setOverview(data);
  }, [adminFetch]);

  const loadUsers = useCallback(async () => {
    const data = await adminFetch('/users');
    setUsers(Array.isArray(data?.users) ? data.users : []);
  }, [adminFetch]);

  const loadPatients = useCallback(async () => {
    const data = await adminFetch('/patients');
    setPatients(Array.isArray(data?.patients) ? data.patients : []);
  }, [adminFetch]);

  const loadAppointments = useCallback(async () => {
    const data = await adminFetch('/appointments?limit=250');
    setAppointments(Array.isArray(data?.appointments) ? data.appointments : []);
  }, [adminFetch]);

  const loadAudit = useCallback(async () => {
    const data = await adminFetch('/audit-logs');
    setAuditLogs(Array.isArray(data?.logs) ? data.logs : []);
    setConfigKeys(Array.isArray(data?.configKeys) ? data.configKeys : []);
  }, [adminFetch]);

  const loadTabData = useCallback(
    async (tab) => {
      setLoading(true);
      setErrorBanner('');
      try {
        if (tab === 'overview') {
          await loadOverview();
        } else if (tab === 'users') {
          await Promise.all([loadUsers(), loadOverview()]);
        } else if (tab === 'patients') {
          await Promise.all([loadPatients(), loadUsers()]);
        } else if (tab === 'appointments') {
          await Promise.all([loadAppointments(), loadUsers()]);
        } else if (tab === 'audit') {
          await loadAudit();
        }
      } catch (err) {
        setErrorBanner(err?.message || 'Falha ao carregar dados do Módulo Administrador.');
      } finally {
        setLoading(false);
      }
    },
    [loadOverview, loadUsers, loadPatients, loadAppointments, loadAudit]
  );

  useEffect(() => {
    loadTabData(activeTab);
  }, [activeTab, loadTabData]);

  // Derived list of professionals for checkboxes & dropdowns
  const availableProfessionals = useMemo(() => {
    const map = new Map();
    for (const u of users) {
      if (u?.professional?.id) {
        map.set(String(u.professional.id), {
          id: String(u.professional.id),
          name: u.name || 'Profissional',
          specialty: u.professional.specialty || '',
          crm: u.professional.crm || '',
          email: u.email || ''
        });
      }
    }
    for (const d of doctors) {
      if (d?.id && !map.has(String(d.id))) {
        map.set(String(d.id), {
          id: String(d.id),
          name: d.name || 'Profissional',
          specialty: d.specialty || d.profession || '',
          crm: d.crm || d.councilNumber || '',
          email: d.email || ''
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [users, doctors]);

  const profNameById = useMemo(() => {
    const m = new Map();
    for (const p of availableProfessionals) {
      m.set(String(p.id), p.name);
    }
    return m;
  }, [availableProfessionals]);

  // Overview counts & alerts normalization
  const counts = overview?.counts || overview || {};
  const alerts = overview?.alerts || overview || {};
  const orphanPatientsList = Array.isArray(alerts.orphanPatients) ? alerts.orphanPatients : [];
  const usersWithoutProfList = Array.isArray(alerts.usersWithoutProfessional) ? alerts.usersWithoutProfessional : [];
  const profsWithoutCoordsList = Array.isArray(alerts.professionalsWithoutCoords) ? alerts.professionalsWithoutCoords : [];
  const appointmentsByStatus = counts.appointmentsByStatus || overview?.appointmentsByStatus || {};

  // Filtered lists
  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      const role = String(u.role || 'PROFESSIONAL').toUpperCase();
      if (userRoleFilter !== 'ALL' && role !== userRoleFilter) return false;
      if (!q) return true;
      return (
        String(u.name || '').toLowerCase().includes(q) ||
        String(u.email || '').toLowerCase().includes(q) ||
        String(u.professional?.crm || '').toLowerCase().includes(q) ||
        String(u.professional?.specialty || '').toLowerCase().includes(q)
      );
    });
  }, [users, userSearch, userRoleFilter]);

  const filteredPatients = useMemo(() => {
    const q = patientSearch.trim().toLowerCase();
    return patients.filter((p) => {
      const teamIds = Array.isArray(p.careTeamProfessionalIds) ? p.careTeamProfessionalIds : [];
      if (onlyOrphanPatients && teamIds.length > 0) return false;
      if (!q) return true;
      return (
        String(p.name || '').toLowerCase().includes(q) ||
        String(p.cpf || '').toLowerCase().includes(q) ||
        String(p.address || '').toLowerCase().includes(q) ||
        String(p.phone || '').toLowerCase().includes(q)
      );
    });
  }, [patients, patientSearch, onlyOrphanPatients]);

  const filteredAppointments = useMemo(() => {
    const q = aptSearch.trim().toLowerCase();
    return appointments.filter((a) => {
      const status = String(a.status || 'SCHEDULED').toUpperCase();
      if (aptStatusFilter !== 'ALL' && status !== aptStatusFilter) return false;
      if (!q) return true;
      const pName = a.patientName || a.patient?.name || '';
      const dName = a.professionalName || a.professional?.user?.name || profNameById.get(String(a.professionalId)) || '';
      return (
        String(pName).toLowerCase().includes(q) ||
        String(dName).toLowerCase().includes(q) ||
        String(a.notes || '').toLowerCase().includes(q)
      );
    });
  }, [appointments, aptSearch, aptStatusFilter, profNameById]);

  const orphanCountInPatients = useMemo(
    () => patients.filter((p) => !Array.isArray(p.careTeamProfessionalIds) || p.careTeamProfessionalIds.length === 0).length,
    [patients]
  );

  // Handlers: Create User
  const handleOpenCreateUser = () => {
    setModalError('');
    setShowNewUserPw(false);
    setNewUserForm({
      name: '',
      email: '',
      password: '',
      role: 'PROFESSIONAL',
      crm: '',
      specialty: '',
      phone: '',
      baseAddress: '',
      delegatedProfessionalIds: []
    });
    setCreateUserModalOpen(true);
  };

  const handleSubmitCreateUser = async (e) => {
    e.preventDefault();
    setModalError('');
    if (!newUserForm.name.trim() || !newUserForm.email.trim()) {
      setModalError('Informe nome completo e e-mail.');
      return;
    }
    if (!isStrongPassword(newUserForm.password)) {
      setModalError('A senha ainda não atende a todos os requisitos de segurança.');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        name: newUserForm.name.trim(),
        email: newUserForm.email.trim().toLowerCase(),
        password: newUserForm.password,
        role: newUserForm.role,
        ...(newUserForm.role === 'PROFESSIONAL'
          ? {
              crm: newUserForm.crm.trim() || undefined,
              specialty: newUserForm.specialty.trim() || undefined,
              phone: newUserForm.phone.trim() || undefined,
              baseAddress: newUserForm.baseAddress.trim() || undefined
            }
          : {}),
        ...(newUserForm.role === 'SECRETARY'
          ? { delegatedProfessionalIds: newUserForm.delegatedProfessionalIds }
          : {})
      };
      await adminFetch('/users', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      setCreateUserModalOpen(false);
      flashSuccess(`Conta "${payload.name}" (${ROLE_LABELS[payload.role] || payload.role}) criada com sucesso.`);
      await Promise.all([loadUsers(), loadOverview()]);
      notifyMutated();
    } catch (err) {
      setModalError(err?.message || 'Erro ao criar conta.');
    } finally {
      setSubmitting(false);
    }
  };

  // Handlers: Edit User
  const handleOpenEditUser = (u) => {
    setModalError('');
    setEditingUser(u);
    setEditUserForm({
      name: u.name || '',
      email: u.email || '',
      role: String(u.role || 'PROFESSIONAL').toUpperCase(),
      crm: u.professional?.crm || '',
      specialty: u.professional?.specialty || '',
      phone: u.phone || u.professional?.phone || '',
      baseAddress: u.baseAddress || u.professional?.baseAddress || '',
      delegatedProfessionalIds: Array.isArray(u.delegatedProfessionalIds)
        ? u.delegatedProfessionalIds.map(String)
        : []
    });
  };

  const handleSubmitEditUser = async (e) => {
    e.preventDefault();
    if (!editingUser) return;
    setModalError('');
    if (!editUserForm.name.trim() || !editUserForm.email.trim()) {
      setModalError('Nome e e-mail são obrigatórios.');
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        name: editUserForm.name.trim(),
        email: editUserForm.email.trim().toLowerCase(),
        role: editUserForm.role,
        crm: editUserForm.crm.trim(),
        specialty: editUserForm.specialty.trim(),
        phone: editUserForm.phone.trim(),
        baseAddress: editUserForm.baseAddress.trim(),
        delegatedProfessionalIds:
          editUserForm.role === 'SECRETARY' ? editUserForm.delegatedProfessionalIds : undefined
      };
      await adminFetch(`/users/${editingUser.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      });
      setEditingUser(null);
      flashSuccess(`Conta "${payload.name}" atualizada com sucesso.`);
      await Promise.all([loadUsers(), loadOverview()]);
      notifyMutated();
    } catch (err) {
      setModalError(err?.message || 'Erro ao atualizar conta.');
    } finally {
      setSubmitting(false);
    }
  };

  // Handlers: Reset Password
  const handleOpenResetPassword = (u) => {
    setModalError('');
    setResetPwValue('');
    setShowResetPw(false);
    setResetPasswordUser(u);
  };

  const handleSubmitResetPassword = async (e) => {
    e.preventDefault();
    if (!resetPasswordUser) return;
    setModalError('');
    if (!isStrongPassword(resetPwValue)) {
      setModalError('A nova senha deve atender a todos os critérios de segurança.');
      return;
    }
    setSubmitting(true);
    try {
      await adminFetch(`/users/${resetPasswordUser.id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ password: resetPwValue })
      });
      const targetName = resetPasswordUser.name;
      setResetPasswordUser(null);
      setResetPwValue('');
      flashSuccess(`Senha de "${targetName}" redefinida com sucesso.`);
    } catch (err) {
      setModalError(err?.message || 'Erro ao redefinir senha.');
    } finally {
      setSubmitting(false);
    }
  };

  // Handlers: Delete User
  const handleRequestDeleteUser = (u) => {
    setConfirmAction({
      title: 'Excluir Conta de Usuário',
      message: `Tem certeza que deseja excluir permanentemente a conta de "${u.name}" (${u.email})? Esta ação será registrada na auditoria.`,
      confirmLabel: 'Excluir Conta',
      danger: true,
      onConfirm: async () => {
        await adminFetch(`/users/${u.id}`, { method: 'DELETE' });
        flashSuccess(`Conta "${u.name}" excluída com sucesso.`);
        await Promise.all([loadUsers(), loadOverview()]);
        notifyMutated();
      }
    });
  };

  // Handlers: Edit Patient & Care Team
  const handleOpenEditPatient = (p) => {
    setModalError('');
    setEditingPatient(p);
    setEditPatientForm({
      name: p.name || '',
      cpf: p.cpf || '',
      email: p.email || '',
      phone: p.phone || '',
      address: p.address || '',
      latitude: p.latitude !== null && p.latitude !== undefined ? String(p.latitude) : '',
      longitude: p.longitude !== null && p.longitude !== undefined ? String(p.longitude) : '',
      careTeamProfessionalIds: Array.isArray(p.careTeamProfessionalIds)
        ? p.careTeamProfessionalIds.map(String)
        : []
    });
  };

  const handleSubmitEditPatient = async (e) => {
    e.preventDefault();
    if (!editingPatient) return;
    setModalError('');
    if (!editPatientForm.name.trim()) {
      setModalError('O nome do paciente é obrigatório.');
      return;
    }
    setSubmitting(true);
    try {
      const latNum = editPatientForm.latitude.trim() === '' ? undefined : Number(editPatientForm.latitude);
      const lngNum = editPatientForm.longitude.trim() === '' ? undefined : Number(editPatientForm.longitude);
      if ((latNum !== undefined && Number.isNaN(latNum)) || (lngNum !== undefined && Number.isNaN(lngNum))) {
        setModalError('Latitude e longitude devem ser números válidos.');
        setSubmitting(false);
        return;
      }
      const payload = {
        name: editPatientForm.name.trim(),
        cpf: editPatientForm.cpf.trim(),
        email: editPatientForm.email.trim(),
        phone: editPatientForm.phone.trim(),
        address: editPatientForm.address.trim(),
        ...(latNum !== undefined ? { latitude: latNum } : {}),
        ...(lngNum !== undefined ? { longitude: lngNum } : {}),
        careTeamProfessionalIds: editPatientForm.careTeamProfessionalIds
      };
      await adminFetch(`/patients/${editingPatient.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      });
      setEditingPatient(null);
      flashSuccess(`Cadastro e Care Team de "${payload.name}" atualizados com sucesso.`);
      await Promise.all([loadPatients(), loadOverview()]);
      notifyMutated();
    } catch (err) {
      setModalError(err?.message || 'Erro ao atualizar paciente.');
    } finally {
      setSubmitting(false);
    }
  };

  // Handlers: Delete Patient
  const handleRequestDeletePatient = (p) => {
    setConfirmAction({
      title: 'Excluir Paciente',
      message: `Deseja excluir permanentemente o paciente "${p.name}" e seus vínculos associados? Esta ação não pode ser desfeita.`,
      confirmLabel: 'Excluir Paciente',
      danger: true,
      onConfirm: async () => {
        await adminFetch(`/patients/${p.id}`, { method: 'DELETE' });
        flashSuccess(`Paciente "${p.name}" excluído com sucesso.`);
        await Promise.all([loadPatients(), loadOverview()]);
        notifyMutated();
      }
    });
  };

  // Handlers: Edit Appointment
  const handleOpenEditAppointment = (apt) => {
    setModalError('');
    setEditingAppointment(apt);
    setEditAptForm({
      status: String(apt.status || 'SCHEDULED').toUpperCase(),
      date: toLocalDateInput(apt.scheduledTime),
      time: toLocalTimeInput(apt.scheduledTime),
      durationMinutes: Number(apt.durationMinutes || 45),
      professionalId: String(apt.professionalId || ''),
      notes: apt.notes || ''
    });
  };

  const handleSubmitEditAppointment = async (e) => {
    e.preventDefault();
    if (!editingAppointment) return;
    setModalError('');
    if (!editAptForm.date || !editAptForm.time) {
      setModalError('Informe data e horário válidos.');
      return;
    }
    setSubmitting(true);
    try {
      const scheduledTime = `${editAptForm.date}T${editAptForm.time}:00.000Z`;
      await adminFetch(`/appointments/${editingAppointment.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: editAptForm.status,
          scheduledTime,
          durationMinutes: Number(editAptForm.durationMinutes) || 45,
          professionalId: editAptForm.professionalId || undefined,
          notes: editAptForm.notes
        })
      });
      setEditingAppointment(null);
      flashSuccess('Agendamento atualizado com sucesso.');
      await Promise.all([loadAppointments(), loadOverview()]);
      notifyMutated();
    } catch (err) {
      setModalError(err?.message || 'Erro ao atualizar agendamento.');
    } finally {
      setSubmitting(false);
    }
  };

  // Handlers: Delete Appointment
  const handleRequestDeleteAppointment = (apt) => {
    const label = apt.patientName || apt.patient?.name || 'Paciente';
    setConfirmAction({
      title: 'Excluir Agendamento',
      message: `Confirmar a exclusão do agendamento de "${label}" em ${formatDateTimePt(apt.scheduledTime)}?`,
      confirmLabel: 'Excluir Agendamento',
      danger: true,
      onConfirm: async () => {
        await adminFetch(`/appointments/${apt.id}`, { method: 'DELETE' });
        flashSuccess('Agendamento excluído com sucesso.');
        await Promise.all([loadAppointments(), loadOverview()]);
        notifyMutated();
      }
    });
  };

  // Handler: Cleanup SIM-E2E
  const handleRequestCleanupSim = () => {
    setConfirmAction({
      title: 'Limpar Dados de Simulação [SIM-E2E]',
      message:
        'Esta manutenção remove registros sintéticos residuais marcados com [SIM-E2E] ou e-mail sim.e2e.*. Sua conta Super Admin permanece protegida.',
      confirmLabel: 'Executar Limpeza',
      danger: true,
      onConfirm: async () => {
        const res = await adminFetch('/maintenance/cleanup-sim', { method: 'POST' });
        const removed = res?.removed || res?.deleted || null;
        const detail = removed
          ? Object.entries(removed)
              .map(([k, v]) => `${k}: ${v}`)
              .join(' • ')
          : res?.message || 'Nenhum resíduo encontrado.';
        flashSuccess(`Limpeza [SIM-E2E] concluída. ${detail}`);
        await Promise.all([loadAudit(), loadOverview()]);
        notifyMutated();
      }
    });
  };

  // Execute modal confirmation
  const handleExecuteConfirm = async () => {
    if (!confirmAction?.onConfirm) return;
    setSubmitting(true);
    setModalError('');
    try {
      await confirmAction.onConfirm();
      setConfirmAction(null);
    } catch (err) {
      setErrorBanner(err?.message || 'Falha ao executar ação administrativa.');
      setConfirmAction(null);
    } finally {
      setSubmitting(false);
    }
  };

  const toggleIdInList = (list, id) => {
    const strId = String(id);
    return list.includes(strId) ? list.filter((x) => x !== strId) : [...list, strId];
  };

  const getTabCount = (tabId) => {
    if (tabId === 'users') return counts.users ?? (users.length || null);
    if (tabId === 'patients') return counts.patients ?? (patients.length || null);
    if (tabId === 'appointments') return counts.appointments ?? (appointments.length || null);
    if (tabId === 'audit') return auditLogs.length || null;
    return null;
  };

  return (
    <section className="admin-module-container">
      {/* Master Banner */}
      <header className="admin-master-banner">
        <div className="admin-master-banner-left">
          <div className="admin-master-shield">
            <ShieldCheck size={24} />
          </div>
          <div>
            <div className="admin-master-title-row">
              <h1 className="admin-master-title">
                Módulo Administrador Master • Acesso exclusivo: Sergio Hermesmeyer
              </h1>
              <span className="admin-master-pill">Master</span>
            </div>
            <p className="admin-master-subtitle">
              Governança completa de contas, permissões, Care Teams, agendamentos, auditoria e manutenção do banco em nuvem.
            </p>
          </div>
        </div>
        <div className="admin-master-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => loadTabData(activeTab)}
            disabled={loading}
          >
            <RefreshCw size={15} className={loading ? 'admin-spin' : ''} />
            Atualizar
          </button>
        </div>
      </header>

      {/* Error / Success Feedback */}
      {errorBanner && (
        <div className="admin-banner-error" role="alert">
          <div className="admin-banner-content">
            <AlertTriangle size={18} style={{ flexShrink: 0 }} />
            <span>{errorBanner}</span>
          </div>
          <button type="button" className="btn-icon" onClick={() => setErrorBanner('')} aria-label="Fechar erro">
            <X size={16} />
          </button>
        </div>
      )}

      {successBanner && (
        <div className="admin-banner-success" role="status">
          <div className="admin-banner-content">
            <CheckCircle2 size={18} style={{ flexShrink: 0 }} />
            <span>{successBanner}</span>
          </div>
          <button type="button" className="btn-icon" onClick={() => setSuccessBanner('')} aria-label="Fechar aviso">
            <X size={16} />
          </button>
        </div>
      )}

      {/* Navigation Tabs */}
      <nav className="admin-tabs-bar" role="tablist" aria-label="Seções do Módulo Administrador">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          const badgeVal = getTabCount(tab.id);
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={`admin-tab-btn ${isActive ? 'active' : ''}`}
              onClick={() => setActiveTab(tab.id)}
            >
              <Icon size={16} />
              <span>{tab.label}</span>
              {badgeVal !== null && badgeVal !== undefined && (
                <span className="admin-tab-count">{badgeVal}</span>
              )}
            </button>
          );
        })}
      </nav>

      {/* TAB 1: OVERVIEW */}
      {activeTab === 'overview' && (
        <>
          <div className="admin-kpi-grid">
            <div className="admin-kpi-card">
              <div className="admin-kpi-icon primary">
                <Users size={20} />
              </div>
              <div className="admin-kpi-info">
                <span className="admin-kpi-value">{counts.users ?? '—'}</span>
                <span className="admin-kpi-label">Usuários</span>
                <span className="admin-kpi-meta">{counts.admins ?? 0} admin(s)</span>
              </div>
            </div>

            <div className="admin-kpi-card">
              <div className="admin-kpi-icon accent">
                <Stethoscope size={20} />
              </div>
              <div className="admin-kpi-info">
                <span className="admin-kpi-value">{counts.professionals ?? '—'}</span>
                <span className="admin-kpi-label">Profissionais</span>
                <span className="admin-kpi-meta">Corpo clínico</span>
              </div>
            </div>

            <div className="admin-kpi-card">
              <div className="admin-kpi-icon info">
                <ClipboardList size={20} />
              </div>
              <div className="admin-kpi-info">
                <span className="admin-kpi-value">{counts.secretaries ?? '—'}</span>
                <span className="admin-kpi-label">Secretárias</span>
                <span className="admin-kpi-meta">Operação & agenda</span>
              </div>
            </div>

            <div className="admin-kpi-card">
              <div className="admin-kpi-icon success">
                <HeartPulse size={20} />
              </div>
              <div className="admin-kpi-info">
                <span className="admin-kpi-value">{counts.patients ?? '—'}</span>
                <span className="admin-kpi-label">Pacientes</span>
                <span className="admin-kpi-meta">Cadastrados</span>
              </div>
            </div>

            <div className="admin-kpi-card">
              <div className="admin-kpi-icon accent">
                <UserCheck size={20} />
              </div>
              <div className="admin-kpi-info">
                <span className="admin-kpi-value">{counts.careTeamLinks ?? '—'}</span>
                <span className="admin-kpi-label">Care Teams</span>
                <span className="admin-kpi-meta">Vínculos ativos</span>
              </div>
            </div>

            <div className="admin-kpi-card">
              <div className="admin-kpi-icon primary">
                <CalendarDays size={20} />
              </div>
              <div className="admin-kpi-info">
                <span className="admin-kpi-value">{counts.appointments ?? '—'}</span>
                <span className="admin-kpi-label">Agendamentos</span>
                <span className="admin-kpi-meta">{counts.settlements ?? 0} fechamento(s)</span>
              </div>
            </div>

            <div className="admin-kpi-card">
              <div className="admin-kpi-icon warning">
                <FileText size={20} />
              </div>
              <div className="admin-kpi-info">
                <span className="admin-kpi-value">{counts.evolutions ?? '—'}</span>
                <span className="admin-kpi-label">Evoluções</span>
                <span className="admin-kpi-meta">Prontuário clínico</span>
              </div>
            </div>
          </div>

          <div className="admin-panel">
            <div className="admin-panel-header">
              <div>
                <h2 className="admin-panel-title">
                  <Activity size={18} />
                  Alertas de Consistência Cadastral
                </h2>
                <p className="admin-panel-subtitle">
                  Verificação automática de integridade entre usuários, profissionais, coordenadas e equipes autorizadas.
                </p>
              </div>
            </div>

            <div className="admin-alerts-grid">
              {/* Orphan Patients */}
              <div className={`admin-alert-card ${orphanPatientsList.length > 0 ? 'has-issue' : 'is-clean'}`}>
                <div>
                  <div className="admin-alert-top">
                    <div>
                      <h3 className="admin-alert-title">Pacientes sem Care Team</h3>
                      <p className="admin-alert-desc">
                        Pacientes sem nenhum profissional autorizado vinculado ficam invisíveis para terapeutas e fora da escala.
                      </p>
                    </div>
                    <span className="admin-alert-badge">{orphanPatientsList.length}</span>
                  </div>
                  {orphanPatientsList.length > 0 && (
                    <div className="admin-alert-preview-list">
                      {orphanPatientsList.slice(0, 5).map((p) => (
                        <span key={p.id} className="admin-chip">{p.name}</span>
                      ))}
                      {orphanPatientsList.length > 5 && (
                        <span className="admin-chip">+{orphanPatientsList.length - 5}</span>
                      )}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setOnlyOrphanPatients(orphanPatientsList.length > 0);
                    setActiveTab('patients');
                  }}
                >
                  {orphanPatientsList.length > 0 ? 'Corrigir Pacientes' : 'Abrir Pacientes'}
                  <ArrowRight size={15} />
                </button>
              </div>

              {/* Users without Professional */}
              <div className={`admin-alert-card ${usersWithoutProfList.length > 0 ? 'has-issue' : 'is-clean'}`}>
                <div>
                  <div className="admin-alert-top">
                    <div>
                      <h3 className="admin-alert-title">Contas sem Registro Profissional</h3>
                      <p className="admin-alert-desc">
                        Usuários com perfil PROFESSIONAL que ainda não possuem ficha técnica na tabela Professional.
                      </p>
                    </div>
                    <span className="admin-alert-badge">{usersWithoutProfList.length}</span>
                  </div>
                  {usersWithoutProfList.length > 0 && (
                    <div className="admin-alert-preview-list">
                      {usersWithoutProfList.slice(0, 5).map((u) => (
                        <span key={u.id} className="admin-chip">{u.name || u.email}</span>
                      ))}
                      {usersWithoutProfList.length > 5 && (
                        <span className="admin-chip">+{usersWithoutProfList.length - 5}</span>
                      )}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setUserRoleFilter('PROFESSIONAL');
                    setActiveTab('users');
                  }}
                >
                  {usersWithoutProfList.length > 0 ? 'Corrigir Contas' : 'Abrir Contas'}
                  <ArrowRight size={15} />
                </button>
              </div>

              {/* Professionals without Coords */}
              <div className={`admin-alert-card ${profsWithoutCoordsList.length > 0 ? 'has-issue' : 'is-clean'}`}>
                <div>
                  <div className="admin-alert-top">
                    <div>
                      <h3 className="admin-alert-title">Profissionais sem Coordenadas</h3>
                      <p className="admin-alert-desc">
                        Sem latitude/longitude base, o cálculo geodésico de deslocamento perde precisão na roteirização.
                      </p>
                    </div>
                    <span className="admin-alert-badge">{profsWithoutCoordsList.length}</span>
                  </div>
                  {profsWithoutCoordsList.length > 0 && (
                    <div className="admin-alert-preview-list">
                      {profsWithoutCoordsList.slice(0, 5).map((p) => (
                        <span key={p.id} className="admin-chip">{p.name || p.user?.name || p.email}</span>
                      ))}
                      {profsWithoutCoordsList.length > 5 && (
                        <span className="admin-chip">+{profsWithoutCoordsList.length - 5}</span>
                      )}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setUserRoleFilter('PROFESSIONAL');
                    setActiveTab('users');
                  }}
                >
                  {profsWithoutCoordsList.length > 0 ? 'Completar Endereços' : 'Ver Equipe'}
                  <ArrowRight size={15} />
                </button>
              </div>
            </div>
          </div>

          {Object.keys(appointmentsByStatus).length > 0 && (
            <div className="admin-panel">
              <h2 className="admin-panel-title">
                <CalendarDays size={18} />
                Distribuição de Agendamentos por Status
              </h2>
              <div className="admin-status-breakdown">
                {Object.entries(appointmentsByStatus).map(([status, total]) => (
                  <div key={status} className="admin-status-stat">
                    <span className={`badge ${STATUS_BADGE_CLASS[status.toUpperCase()] || 'badge-scheduled'}`}>
                      {STATUS_LABELS[status.toUpperCase()] || status}
                    </span>
                    <strong>{total}</strong>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* TAB 2: USERS & PERMISSIONS */}
      {activeTab === 'users' && (
        <div className="admin-panel">
          <div className="admin-panel-header">
            <div>
              <h2 className="admin-panel-title">
                <Users size={18} />
                Contas & Permissões
              </h2>
              <p className="admin-panel-subtitle">
                Gerencie perfis de acesso, delegações de secretárias, dados profissionais e redefinição de senhas.
              </p>
            </div>
            <button type="button" className="btn btn-primary" onClick={handleOpenCreateUser}>
              <Plus size={16} />
              Nova Conta
            </button>
          </div>

          <div className="admin-toolbar">
            <div className="admin-toolbar-filters">
              <div className="admin-search-box">
                <Search size={15} />
                <input
                  type="text"
                  className="form-input"
                  placeholder="Buscar por nome, e-mail, conselho ou especialidade..."
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                />
              </div>
              <select
                className="form-select admin-filter-select"
                value={userRoleFilter}
                onChange={(e) => setUserRoleFilter(e.target.value)}
                aria-label="Filtrar por perfil"
              >
                <option value="ALL">Todos os perfis</option>
                <option value="ADMIN">ADMIN (Gestor)</option>
                <option value="PROFESSIONAL">PROFESSIONAL (Terapeuta)</option>
                <option value="SECRETARY">SECRETARY (Secretária)</option>
              </select>
            </div>
            <span className="admin-cell-sub">{filteredUsers.length} conta(s) exibida(s)</span>
          </div>

          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Usuário</th>
                  <th>Perfil</th>
                  <th>Registro / Especialidade</th>
                  <th>Contato / Delegação</th>
                  <th style={{ textAlign: 'right' }}>Ações</th>
                </tr>
              </thead>
              <tbody>
                {filteredUsers.length === 0 ? (
                  <tr>
                    <td colSpan={5}>
                      <div className="admin-empty-state">
                        <Users size={28} />
                        <span>{loading ? 'Carregando contas...' : 'Nenhuma conta encontrada para o filtro atual.'}</span>
                      </div>
                    </td>
                  </tr>
                ) : (
                  filteredUsers.map((u) => {
                    const roleUpper = String(u.role || 'PROFESSIONAL').toUpperCase();
                    const isSelfSuperAdmin =
                      isSuperAdminEmailLocal(u.email) ||
                      (currentUser?.id && u.id === currentUser.id && isSuperAdminEmailLocal(currentUser.email));
                    const delegatedIds = Array.isArray(u.delegatedProfessionalIds) ? u.delegatedProfessionalIds : [];

                    return (
                      <tr key={u.id}>
                        <td>
                          <div className="admin-cell-primary">
                            <span>{u.name}</span>
                            {isSelfSuperAdmin && (
                              <span className="admin-role-badge role-super">Master</span>
                            )}
                          </div>
                          <div className="admin-cell-sub">{u.email}</div>
                        </td>
                        <td>
                          <span
                            className={`admin-role-badge ${
                              roleUpper === 'ADMIN'
                                ? 'role-admin'
                                : roleUpper === 'SECRETARY'
                                ? 'role-secretary'
                                : 'role-professional'
                            }`}
                          >
                            {ROLE_LABELS[roleUpper] || roleUpper}
                          </span>
                        </td>
                        <td>
                          {u.professional ? (
                            <>
                              <div className="admin-cell-primary">{u.professional.crm || 'Sem registro'}</div>
                              <div className="admin-cell-sub">{u.professional.specialty || 'Especialidade não informada'}</div>
                            </>
                          ) : roleUpper === 'PROFESSIONAL' ? (
                            <span className="admin-warning-pill">
                              <AlertTriangle size={12} />
                              Sem ficha Professional
                            </span>
                          ) : (
                            <span className="admin-cell-sub">—</span>
                          )}
                        </td>
                        <td>
                          {roleUpper === 'SECRETARY' ? (
                            <div className="admin-care-team-pills">
                              {delegatedIds.length === 0 ? (
                                <span className="admin-chip">Acesso a toda a equipe</span>
                              ) : (
                                delegatedIds.map((pid) => (
                                  <span key={pid} className="admin-chip">
                                    {profNameById.get(String(pid)) || String(pid).slice(0, 8)}
                                  </span>
                                ))
                              )}
                            </div>
                          ) : (
                            <>
                              <div>{u.phone || u.professional?.phone || '—'}</div>
                              <div className="admin-cell-sub">
                                {u.baseAddress || u.professional?.baseAddress || 'Endereço base não informado'}
                              </div>
                            </>
                          )}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <div className="admin-row-actions">
                            <button
                              type="button"
                              className="admin-action-btn"
                              onClick={() => handleOpenEditUser(u)}
                              title="Editar conta"
                            >
                              <Pencil size={13} />
                              Editar
                            </button>
                            <button
                              type="button"
                              className="admin-action-btn"
                              onClick={() => handleOpenResetPassword(u)}
                              title="Redefinir senha"
                            >
                              <KeyRound size={13} />
                              Senha
                            </button>
                            <button
                              type="button"
                              className="admin-action-btn danger"
                              disabled={isSelfSuperAdmin}
                              onClick={() => handleRequestDeleteUser(u)}
                              title={
                                isSelfSuperAdmin
                                  ? 'Não é permitido excluir o próprio Super Admin Master.'
                                  : 'Excluir conta'
                              }
                            >
                              <Trash2 size={13} />
                              Excluir
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: PATIENTS & CARE TEAM */}
      {activeTab === 'patients' && (
        <div className="admin-panel">
          <div className="admin-panel-header">
            <div>
              <h2 className="admin-panel-title">
                <HeartPulse size={18} />
                Pacientes & Care Team
              </h2>
              <p className="admin-panel-subtitle">
                Edite dados cadastrais rapidamente e defina exatamente quais profissionais compõem o Care Team de cada paciente.
              </p>
            </div>
            {orphanCountInPatients > 0 && (
              <span className="admin-warning-pill">
                <AlertTriangle size={13} />
                {orphanCountInPatients} sem Care Team
              </span>
            )}
          </div>

          <div className="admin-toolbar">
            <div className="admin-toolbar-filters">
              <div className="admin-search-box">
                <Search size={15} />
                <input
                  type="text"
                  className="form-input"
                  placeholder="Buscar por nome, CPF, telefone ou endereço..."
                  value={patientSearch}
                  onChange={(e) => setPatientSearch(e.target.value)}
                />
              </div>
              <label className="admin-checkbox-pill">
                <input
                  type="checkbox"
                  checked={onlyOrphanPatients}
                  onChange={(e) => setOnlyOrphanPatients(e.target.checked)}
                />
                <span>Somente sem equipe ({orphanCountInPatients})</span>
              </label>
            </div>
            <span className="admin-cell-sub">{filteredPatients.length} paciente(s)</span>
          </div>

          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Paciente</th>
                  <th>Endereço & Contato</th>
                  <th>Care Team Autorizado</th>
                  <th>Sessões</th>
                  <th style={{ textAlign: 'right' }}>Ações</th>
                </tr>
              </thead>
              <tbody>
                {filteredPatients.length === 0 ? (
                  <tr>
                    <td colSpan={5}>
                      <div className="admin-empty-state">
                        <HeartPulse size={28} />
                        <span>{loading ? 'Carregando pacientes...' : 'Nenhum paciente encontrado.'}</span>
                      </div>
                    </td>
                  </tr>
                ) : (
                  filteredPatients.map((p) => {
                    const teamIds = Array.isArray(p.careTeamProfessionalIds) ? p.careTeamProfessionalIds : [];
                    return (
                      <tr key={p.id}>
                        <td>
                          <div className="admin-cell-primary">
                            <span>{p.name}</span>
                            {teamIds.length === 0 && (
                              <span className="admin-warning-pill">
                                <AlertTriangle size={11} />
                                Sem equipe
                              </span>
                            )}
                          </div>
                          <div className="admin-cell-sub">
                            {p.cpf ? `CPF: ${p.cpf}` : 'CPF não informado'}
                          </div>
                        </td>
                        <td>
                          <div>{p.address || 'Endereço não informado'}</div>
                          <div className="admin-cell-sub">{p.phone || p.email || '—'}</div>
                        </td>
                        <td>
                          {teamIds.length === 0 ? (
                            <span className="admin-cell-sub">Nenhum profissional vinculado</span>
                          ) : (
                            <div className="admin-care-team-pills">
                              {teamIds.map((pid) => (
                                <span key={pid} className="admin-chip">
                                  {profNameById.get(String(pid)) || String(pid).slice(0, 8)}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                        <td>
                          <span className="admin-chip">{p.appointmentsCount ?? 0}</span>
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <div className="admin-row-actions">
                            <button
                              type="button"
                              className="admin-action-btn"
                              onClick={() => handleOpenEditPatient(p)}
                            >
                              <Pencil size={13} />
                              Editar / Equipe
                            </button>
                            <button
                              type="button"
                              className="admin-action-btn danger"
                              onClick={() => handleRequestDeletePatient(p)}
                            >
                              <Trash2 size={13} />
                              Excluir
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: APPOINTMENTS */}
      {activeTab === 'appointments' && (
        <div className="admin-panel">
          <div className="admin-panel-header">
            <div>
              <h2 className="admin-panel-title">
                <CalendarDays size={18} />
                Agendamentos
              </h2>
              <p className="admin-panel-subtitle">
                Audite origem (Escala Clínica vs Avulso) e ajuste status, data, horário, profissional ou observações diretamente.
              </p>
            </div>
          </div>

          <div className="admin-toolbar">
            <div className="admin-toolbar-filters">
              <div className="admin-search-box">
                <Search size={15} />
                <input
                  type="text"
                  className="form-input"
                  placeholder="Buscar por paciente, profissional ou observação..."
                  value={aptSearch}
                  onChange={(e) => setAptSearch(e.target.value)}
                />
              </div>
              <select
                className="form-select admin-filter-select"
                value={aptStatusFilter}
                onChange={(e) => setAptStatusFilter(e.target.value)}
                aria-label="Filtrar por status"
              >
                <option value="ALL">Todos os status</option>
                <option value="SCHEDULED">Agendada</option>
                <option value="WAITING">Aguardando</option>
                <option value="IN_PROGRESS">Em Atendimento</option>
                <option value="COMPLETED">Concluída</option>
                <option value="CANCELLED">Cancelada</option>
              </select>
            </div>
            <span className="admin-cell-sub">{filteredAppointments.length} agendamento(s)</span>
          </div>

          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Data / Hora</th>
                  <th>Paciente</th>
                  <th>Profissional</th>
                  <th>Origem</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Ações</th>
                </tr>
              </thead>
              <tbody>
                {filteredAppointments.length === 0 ? (
                  <tr>
                    <td colSpan={6}>
                      <div className="admin-empty-state">
                        <CalendarDays size={28} />
                        <span>{loading ? 'Carregando agendamentos...' : 'Nenhum agendamento encontrado.'}</span>
                      </div>
                    </td>
                  </tr>
                ) : (
                  filteredAppointments.map((apt) => {
                    const statusUpper = String(apt.status || 'SCHEDULED').toUpperCase();
                    const origin = inferAppointmentOrigin(apt);
                    const pName = apt.patientName || apt.patient?.name || 'Paciente';
                    const dName =
                      apt.professionalName ||
                      apt.professional?.user?.name ||
                      profNameById.get(String(apt.professionalId)) ||
                      'Profissional';

                    return (
                      <tr key={apt.id}>
                        <td>
                          <div className="admin-cell-primary">
                            <Clock size={13} />
                            <span>{formatDateTimePt(apt.scheduledTime)}</span>
                          </div>
                          <div className="admin-cell-sub">{apt.durationMinutes || 45} min</div>
                        </td>
                        <td>
                          <div className="admin-cell-primary">{pName}</div>
                          {apt.notes && (
                            <div className="admin-cell-sub" title={apt.notes}>
                              {apt.notes.length > 52 ? `${apt.notes.slice(0, 52)}...` : apt.notes}
                            </div>
                          )}
                        </td>
                        <td>{dName}</td>
                        <td>
                          <span
                            className={`admin-origin-badge ${
                              origin === 'scale' ? 'origin-scale' : 'origin-adhoc'
                            }`}
                          >
                            {origin === 'scale' ? 'Escala Clínica' : 'Avulso'}
                          </span>
                        </td>
                        <td>
                          <span className={`badge ${STATUS_BADGE_CLASS[statusUpper] || 'badge-scheduled'}`}>
                            {STATUS_LABELS[statusUpper] || statusUpper}
                          </span>
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <div className="admin-row-actions">
                            <button
                              type="button"
                              className="admin-action-btn"
                              onClick={() => handleOpenEditAppointment(apt)}
                            >
                              <Pencil size={13} />
                              Ajustar
                            </button>
                            <button
                              type="button"
                              className="admin-action-btn danger"
                              onClick={() => handleRequestDeleteAppointment(apt)}
                            >
                              <Trash2 size={13} />
                              Excluir
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 5: AUDIT & MAINTENANCE */}
      {activeTab === 'audit' && (
        <>
          <div className="admin-maintenance-card">
            <div className="admin-maintenance-info">
              <h4>
                <Sparkles size={16} />
                Limpeza de Dados de Simulação
              </h4>
              <p>
                Remove registros sintéticos residuais com prefixo <span className="admin-mono">[SIM-E2E]</span> ou e-mail{' '}
                <span className="admin-mono">sim.e2e.*</span>. A conta Super Admin nunca é afetada.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-danger"
              onClick={handleRequestCleanupSim}
              disabled={loading || submitting}
            >
              <Trash2 size={15} />
              Limpar Dados de Simulação [SIM-E2E]
            </button>
          </div>

          <div className="admin-panel">
            <div className="admin-panel-header">
              <div>
                <h2 className="admin-panel-title">
                  <ScrollText size={18} />
                  Log Cronológico de Auditoria
                </h2>
                <p className="admin-panel-subtitle">
                  Histórico dos últimos ajustes administrativos executados no Módulo Master.
                </p>
              </div>
              <span className="admin-cell-sub">{auditLogs.length} evento(s)</span>
            </div>

            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Data / Hora</th>
                    <th>Autor</th>
                    <th>Ação</th>
                    <th>Alvo</th>
                    <th>Resumo</th>
                  </tr>
                </thead>
                <tbody>
                  {auditLogs.length === 0 ? (
                    <tr>
                      <td colSpan={5}>
                        <div className="admin-empty-state">
                          <ScrollText size={28} />
                          <span>{loading ? 'Carregando auditoria...' : 'Nenhum evento registrado até o momento.'}</span>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    auditLogs.map((log, idx) => (
                      <tr key={log.id || `${log.timestamp}-${idx}`}>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          {formatDateTimePt(log.timestamp || log.createdAt)}
                        </td>
                        <td className="admin-mono">{log.actorEmail || '—'}</td>
                        <td>
                          <span className="admin-chip admin-mono">{log.action || '—'}</span>
                        </td>
                        <td className="admin-mono">
                          {log.targetType || '—'}
                          {log.targetId ? `:${String(log.targetId).slice(0, 10)}` : ''}
                        </td>
                        <td>{log.summary || '—'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="admin-panel">
            <div className="admin-panel-header">
              <div>
                <h2 className="admin-panel-title">
                  <Database size={18} />
                  Chaves ScalePlannerConfig
                </h2>
                <p className="admin-panel-subtitle">
                  Metadados técnicos das chaves persistidas em nuvem (valores brutos omitidos por segurança).
                </p>
              </div>
              <span className="admin-cell-sub">{configKeys.length} chave(s)</span>
            </div>

            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Chave</th>
                    <th>Última Atualização</th>
                    <th style={{ textAlign: 'right' }}>Tamanho</th>
                  </tr>
                </thead>
                <tbody>
                  {configKeys.length === 0 ? (
                    <tr>
                      <td colSpan={3}>
                        <div className="admin-empty-state">
                          <Database size={28} />
                          <span>{loading ? 'Carregando chaves...' : 'Nenhuma chave encontrada.'}</span>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    configKeys.map((item) => (
                      <tr key={item.key}>
                        <td className="admin-mono">{item.key}</td>
                        <td>{formatDateTimePt(item.updatedAt)}</td>
                        <td style={{ textAlign: 'right' }} className="admin-mono">
                          {formatBytes(item.sizeBytes)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* MODAL: CREATE USER */}
      {createUserModalOpen && (
        <div className="modal-backdrop" onClick={() => !submitting && setCreateUserModalOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
                <Plus size={18} />
                Nova Conta
              </h3>
              <button
                type="button"
                className="btn-icon"
                onClick={() => setCreateUserModalOpen(false)}
                disabled={submitting}
                aria-label="Fechar"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSubmitCreateUser}>
              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.95rem' }}>
                {modalError && (
                  <div className="admin-banner-error" role="alert">
                    <div className="admin-banner-content">
                      <AlertTriangle size={16} />
                      <span>{modalError}</span>
                    </div>
                  </div>
                )}

                <div className="admin-form-grid">
                  <div className="form-group">
                    <label className="form-label">Nome completo *</label>
                    <input
                      type="text"
                      className="form-input"
                      required
                      value={newUserForm.name}
                      onChange={(e) => setNewUserForm((f) => ({ ...f, name: e.target.value }))}
                      placeholder="Ex: Dra. Ana Oliveira"
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Perfil de acesso *</label>
                    <select
                      className="form-select"
                      value={newUserForm.role}
                      onChange={(e) => setNewUserForm((f) => ({ ...f, role: e.target.value }))}
                    >
                      <option value="PROFESSIONAL">Profissional (Terapeuta)</option>
                      <option value="SECRETARY">Secretária (Operacional)</option>
                      <option value="ADMIN">Gestor / Administrador</option>
                    </select>
                  </div>

                  <div className="form-group admin-form-span-2">
                    <label className="form-label">E-mail de acesso *</label>
                    <input
                      type="email"
                      className="form-input"
                      required
                      value={newUserForm.email}
                      onChange={(e) => setNewUserForm((f) => ({ ...f, email: e.target.value }))}
                      placeholder="nome@clinica.com.br"
                    />
                  </div>

                  <div className="form-group admin-form-span-2">
                    <label className="form-label">Senha inicial *</label>
                    <div className="admin-password-wrap">
                      <input
                        type={showNewUserPw ? 'text' : 'password'}
                        className="form-input"
                        required
                        value={newUserForm.password}
                        onChange={(e) => setNewUserForm((f) => ({ ...f, password: e.target.value }))}
                        placeholder="Crie uma senha forte"
                      />
                      <button
                        type="button"
                        className="admin-password-toggle"
                        onClick={() => setShowNewUserPw((v) => !v)}
                        aria-label={showNewUserPw ? 'Ocultar senha' : 'Mostrar senha'}
                      >
                        {showNewUserPw ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                    <PasswordChecklist password={newUserForm.password} />
                  </div>

                  {newUserForm.role === 'PROFESSIONAL' && (
                    <>
                      <div className="form-group">
                        <label className="form-label">Conselho / Registro (CRM/CREFITO...)</label>
                        <input
                          type="text"
                          className="form-input"
                          value={newUserForm.crm}
                          onChange={(e) => setNewUserForm((f) => ({ ...f, crm: e.target.value }))}
                          placeholder="Ex: CREFITO-2/ES 12345-F"
                        />
                      </div>
                      <div className="form-group">
                        <label className="form-label">Especialidade</label>
                        <input
                          type="text"
                          className="form-input"
                          value={newUserForm.specialty}
                          onChange={(e) => setNewUserForm((f) => ({ ...f, specialty: e.target.value }))}
                          placeholder="Ex: Fisioterapia Motora"
                        />
                      </div>
                      <div className="form-group">
                        <label className="form-label">Telefone</label>
                        <input
                          type="text"
                          className="form-input"
                          value={newUserForm.phone}
                          onChange={(e) => setNewUserForm((f) => ({ ...f, phone: e.target.value }))}
                          placeholder="(27) 99999-9999"
                        />
                      </div>
                      <div className="form-group">
                        <label className="form-label">Endereço base</label>
                        <input
                          type="text"
                          className="form-input"
                          value={newUserForm.baseAddress}
                          onChange={(e) => setNewUserForm((f) => ({ ...f, baseAddress: e.target.value }))}
                          placeholder="Bairro, Cidade - UF"
                        />
                      </div>
                    </>
                  )}

                  {newUserForm.role === 'SECRETARY' && (
                    <div className="form-group admin-form-span-2">
                      <div className="admin-care-header-actions">
                        <label className="form-label" style={{ margin: 0 }}>
                          Delegação de Profissionais (vazio = toda a equipe)
                        </label>
                        <button
                          type="button"
                          className="admin-link-btn"
                          onClick={() =>
                            setNewUserForm((f) => ({ ...f, delegatedProfessionalIds: [] }))
                          }
                        >
                          Limpar seleção
                        </button>
                      </div>
                      <div className="admin-checklist-box">
                        {availableProfessionals.length === 0 ? (
                          <span className="admin-cell-sub">Nenhum profissional disponível.</span>
                        ) : (
                          availableProfessionals.map((prof) => {
                            const checked = newUserForm.delegatedProfessionalIds.includes(prof.id);
                            return (
                              <label key={prof.id} className="admin-checklist-item">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setNewUserForm((f) => ({
                                      ...f,
                                      delegatedProfessionalIds: toggleIdInList(
                                        f.delegatedProfessionalIds,
                                        prof.id
                                      )
                                    }))
                                  }
                                />
                                <span className="admin-checklist-label">
                                  <span>{prof.name}</span>
                                  <span className="admin-checklist-meta">
                                    {prof.crm || prof.specialty || prof.email}
                                  </span>
                                </span>
                              </label>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setCreateUserModalOpen(false)}
                  disabled={submitting}
                >
                  Cancelar
                </button>
                <button type="submit" className="btn btn-primary" disabled={submitting}>
                  {submitting ? 'Criando...' : 'Criar Conta'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: EDIT USER */}
      {editingUser && (
        <div className="modal-backdrop" onClick={() => !submitting && setEditingUser(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
                <Pencil size={18} />
                Editar Conta
              </h3>
              <button
                type="button"
                className="btn-icon"
                onClick={() => setEditingUser(null)}
                disabled={submitting}
                aria-label="Fechar"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSubmitEditUser}>
              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.95rem' }}>
                {modalError && (
                  <div className="admin-banner-error" role="alert">
                    <div className="admin-banner-content">
                      <AlertTriangle size={16} />
                      <span>{modalError}</span>
                    </div>
                  </div>
                )}

                <div className="admin-form-grid">
                  <div className="form-group">
                    <label className="form-label">Nome completo *</label>
                    <input
                      type="text"
                      className="form-input"
                      required
                      value={editUserForm.name}
                      onChange={(e) => setEditUserForm((f) => ({ ...f, name: e.target.value }))}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Perfil</label>
                    <select
                      className="form-select"
                      value={editUserForm.role}
                      disabled={isSuperAdminEmailLocal(editingUser.email)}
                      onChange={(e) => setEditUserForm((f) => ({ ...f, role: e.target.value }))}
                    >
                      <option value="ADMIN">ADMIN (Gestor)</option>
                      <option value="PROFESSIONAL">PROFESSIONAL (Terapeuta)</option>
                      <option value="SECRETARY">SECRETARY (Secretária)</option>
                    </select>
                  </div>

                  <div className="form-group admin-form-span-2">
                    <label className="form-label">E-mail *</label>
                    <input
                      type="email"
                      className="form-input"
                      required
                      value={editUserForm.email}
                      disabled={isSuperAdminEmailLocal(editingUser.email)}
                      onChange={(e) => setEditUserForm((f) => ({ ...f, email: e.target.value }))}
                    />
                    {isSuperAdminEmailLocal(editingUser.email) && (
                      <span className="admin-cell-sub">
                        O e-mail e o perfil ADMIN do Super Admin Master são protegidos.
                      </span>
                    )}
                  </div>

                  <div className="form-group">
                    <label className="form-label">Conselho / Registro</label>
                    <input
                      type="text"
                      className="form-input"
                      value={editUserForm.crm}
                      onChange={(e) => setEditUserForm((f) => ({ ...f, crm: e.target.value }))}
                      placeholder="CRM / CREFITO / COREN..."
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Especialidade</label>
                    <input
                      type="text"
                      className="form-input"
                      value={editUserForm.specialty}
                      onChange={(e) => setEditUserForm((f) => ({ ...f, specialty: e.target.value }))}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Telefone</label>
                    <input
                      type="text"
                      className="form-input"
                      value={editUserForm.phone}
                      onChange={(e) => setEditUserForm((f) => ({ ...f, phone: e.target.value }))}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Endereço base</label>
                    <input
                      type="text"
                      className="form-input"
                      value={editUserForm.baseAddress}
                      onChange={(e) => setEditUserForm((f) => ({ ...f, baseAddress: e.target.value }))}
                    />
                  </div>

                  {editUserForm.role === 'SECRETARY' && (
                    <div className="form-group admin-form-span-2">
                      <div className="admin-care-header-actions">
                        <label className="form-label" style={{ margin: 0 }}>
                          Delegação de Profissionais (vazio = toda a equipe)
                        </label>
                        <button
                          type="button"
                          className="admin-link-btn"
                          onClick={() =>
                            setEditUserForm((f) => ({ ...f, delegatedProfessionalIds: [] }))
                          }
                        >
                          Liberar toda a equipe
                        </button>
                      </div>
                      <div className="admin-checklist-box">
                        {availableProfessionals.length === 0 ? (
                          <span className="admin-cell-sub">Nenhum profissional disponível.</span>
                        ) : (
                          availableProfessionals.map((prof) => {
                            const checked = editUserForm.delegatedProfessionalIds.includes(prof.id);
                            return (
                              <label key={prof.id} className="admin-checklist-item">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setEditUserForm((f) => ({
                                      ...f,
                                      delegatedProfessionalIds: toggleIdInList(
                                        f.delegatedProfessionalIds,
                                        prof.id
                                      )
                                    }))
                                  }
                                />
                                <span className="admin-checklist-label">
                                  <span>{prof.name}</span>
                                  <span className="admin-checklist-meta">
                                    {prof.crm || prof.specialty || prof.email}
                                  </span>
                                </span>
                              </label>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setEditingUser(null)}
                  disabled={submitting}
                >
                  Cancelar
                </button>
                <button type="submit" className="btn btn-primary" disabled={submitting}>
                  {submitting ? 'Salvando...' : 'Salvar Alterações'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: RESET PASSWORD */}
      {resetPasswordUser && (
        <div className="modal-backdrop" onClick={() => !submitting && setResetPasswordUser(null)}>
          <div className="modal-card" style={{ maxWidth: '480px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
                <KeyRound size={18} />
                Redefinir Senha
              </h3>
              <button
                type="button"
                className="btn-icon"
                onClick={() => setResetPasswordUser(null)}
                disabled={submitting}
                aria-label="Fechar"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSubmitResetPassword}>
              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-body)' }}>
                  Definir nova senha para <strong>{resetPasswordUser.name}</strong> ({resetPasswordUser.email}).
                </p>

                {modalError && (
                  <div className="admin-banner-error" role="alert">
                    <div className="admin-banner-content">
                      <AlertTriangle size={16} />
                      <span>{modalError}</span>
                    </div>
                  </div>
                )}

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Nova senha forte *</label>
                  <div className="admin-password-wrap">
                    <input
                      type={showResetPw ? 'text' : 'password'}
                      className="form-input"
                      required
                      value={resetPwValue}
                      onChange={(e) => setResetPwValue(e.target.value)}
                      placeholder="Digite a nova senha"
                    />
                    <button
                      type="button"
                      className="admin-password-toggle"
                      onClick={() => setShowResetPw((v) => !v)}
                      aria-label={showResetPw ? 'Ocultar senha' : 'Mostrar senha'}
                    >
                      {showResetPw ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                  <PasswordChecklist password={resetPwValue} />
                </div>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setResetPasswordUser(null)}
                  disabled={submitting}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={submitting || !isStrongPassword(resetPwValue)}
                >
                  {submitting ? 'Salvando...' : 'Atualizar Senha'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: EDIT PATIENT & CARE TEAM */}
      {editingPatient && (
        <div className="modal-backdrop" onClick={() => !submitting && setEditingPatient(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
                <HeartPulse size={18} />
                Editar Paciente & Care Team
              </h3>
              <button
                type="button"
                className="btn-icon"
                onClick={() => setEditingPatient(null)}
                disabled={submitting}
                aria-label="Fechar"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSubmitEditPatient}>
              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.95rem' }}>
                {modalError && (
                  <div className="admin-banner-error" role="alert">
                    <div className="admin-banner-content">
                      <AlertTriangle size={16} />
                      <span>{modalError}</span>
                    </div>
                  </div>
                )}

                <div className="admin-form-grid">
                  <div className="form-group admin-form-span-2">
                    <label className="form-label">Nome completo *</label>
                    <input
                      type="text"
                      className="form-input"
                      required
                      value={editPatientForm.name}
                      onChange={(e) => setEditPatientForm((f) => ({ ...f, name: e.target.value }))}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">CPF</label>
                    <input
                      type="text"
                      className="form-input"
                      value={editPatientForm.cpf}
                      onChange={(e) => setEditPatientForm((f) => ({ ...f, cpf: e.target.value }))}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Telefone</label>
                    <input
                      type="text"
                      className="form-input"
                      value={editPatientForm.phone}
                      onChange={(e) => setEditPatientForm((f) => ({ ...f, phone: e.target.value }))}
                    />
                  </div>
                  <div className="form-group admin-form-span-2">
                    <label className="form-label">E-mail</label>
                    <input
                      type="email"
                      className="form-input"
                      value={editPatientForm.email}
                      onChange={(e) => setEditPatientForm((f) => ({ ...f, email: e.target.value }))}
                    />
                  </div>
                  <div className="form-group admin-form-span-2">
                    <label className="form-label">Endereço residencial</label>
                    <input
                      type="text"
                      className="form-input"
                      value={editPatientForm.address}
                      onChange={(e) => setEditPatientForm((f) => ({ ...f, address: e.target.value }))}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Latitude</label>
                    <input
                      type="text"
                      className="form-input admin-mono"
                      value={editPatientForm.latitude}
                      onChange={(e) => setEditPatientForm((f) => ({ ...f, latitude: e.target.value }))}
                      placeholder="-20.301200"
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Longitude</label>
                    <input
                      type="text"
                      className="form-input admin-mono"
                      value={editPatientForm.longitude}
                      onChange={(e) => setEditPatientForm((f) => ({ ...f, longitude: e.target.value }))}
                      placeholder="-40.292500"
                    />
                  </div>

                  <div className="form-group admin-form-span-2">
                    <div className="admin-care-header-actions">
                      <label className="form-label" style={{ margin: 0 }}>
                        Care Team Autorizado ({editPatientForm.careTeamProfessionalIds.length} selecionado(s))
                      </label>
                      <button
                        type="button"
                        className="admin-link-btn"
                        onClick={() =>
                          setEditPatientForm((f) => ({ ...f, careTeamProfessionalIds: [] }))
                        }
                      >
                        Desmarcar todos
                      </button>
                    </div>
                    <div className="admin-checklist-box">
                      {availableProfessionals.length === 0 ? (
                        <span className="admin-cell-sub">Nenhum profissional cadastrado na equipe.</span>
                      ) : (
                        availableProfessionals.map((prof) => {
                          const checked = editPatientForm.careTeamProfessionalIds.includes(prof.id);
                          return (
                            <label key={prof.id} className="admin-checklist-item">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setEditPatientForm((f) => ({
                                    ...f,
                                    careTeamProfessionalIds: toggleIdInList(
                                      f.careTeamProfessionalIds,
                                      prof.id
                                    )
                                  }))
                                }
                              />
                              <span className="admin-checklist-label">
                                <span>{prof.name}</span>
                                <span className="admin-checklist-meta">
                                  {prof.crm || prof.specialty || prof.email}
                                </span>
                              </span>
                            </label>
                          );
                        })
                      )}
                    </div>
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setEditingPatient(null)}
                  disabled={submitting}
                >
                  Cancelar
                </button>
                <button type="submit" className="btn btn-primary" disabled={submitting}>
                  {submitting ? 'Salvando...' : 'Salvar Paciente & Equipe'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: EDIT APPOINTMENT */}
      {editingAppointment && (
        <div className="modal-backdrop" onClick={() => !submitting && setEditingAppointment(null)}>
          <div className="modal-card" style={{ maxWidth: '560px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
                <CalendarDays size={18} />
                Ajustar Agendamento
              </h3>
              <button
                type="button"
                className="btn-icon"
                onClick={() => setEditingAppointment(null)}
                disabled={submitting}
                aria-label="Fechar"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSubmitEditAppointment}>
              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.95rem' }}>
                {modalError && (
                  <div className="admin-banner-error" role="alert">
                    <div className="admin-banner-content">
                      <AlertTriangle size={16} />
                      <span>{modalError}</span>
                    </div>
                  </div>
                )}

                <div className="admin-form-grid">
                  <div className="form-group">
                    <label className="form-label">Status</label>
                    <select
                      className="form-select"
                      value={editAptForm.status}
                      onChange={(e) => setEditAptForm((f) => ({ ...f, status: e.target.value }))}
                    >
                      <option value="SCHEDULED">Agendada</option>
                      <option value="WAITING">Aguardando</option>
                      <option value="IN_PROGRESS">Em Atendimento</option>
                      <option value="COMPLETED">Concluída</option>
                      <option value="CANCELLED">Cancelada</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">Duração (min)</label>
                    <input
                      type="number"
                      min={10}
                      max={300}
                      className="form-input"
                      value={editAptForm.durationMinutes}
                      onChange={(e) =>
                        setEditAptForm((f) => ({ ...f, durationMinutes: e.target.value }))
                      }
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Data</label>
                    <input
                      type="date"
                      className="form-input"
                      required
                      value={editAptForm.date}
                      onChange={(e) => setEditAptForm((f) => ({ ...f, date: e.target.value }))}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Horário</label>
                    <input
                      type="time"
                      className="form-input"
                      required
                      value={editAptForm.time}
                      onChange={(e) => setEditAptForm((f) => ({ ...f, time: e.target.value }))}
                    />
                  </div>
                  <div className="form-group admin-form-span-2">
                    <label className="form-label">Profissional</label>
                    <select
                      className="form-select"
                      value={editAptForm.professionalId}
                      onChange={(e) =>
                        setEditAptForm((f) => ({ ...f, professionalId: e.target.value }))
                      }
                    >
                      <option value="">Manter atual</option>
                      {availableProfessionals.map((prof) => (
                        <option key={prof.id} value={prof.id}>
                          {prof.name}
                          {prof.crm ? ` (${prof.crm})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="form-group admin-form-span-2">
                    <label className="form-label">Observações</label>
                    <textarea
                      className="form-textarea"
                      value={editAptForm.notes}
                      onChange={(e) => setEditAptForm((f) => ({ ...f, notes: e.target.value }))}
                      placeholder="Inclua [ESCALA] se for sessão de escala clínica."
                    />
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setEditingAppointment(null)}
                  disabled={submitting}
                >
                  Cancelar
                </button>
                <button type="submit" className="btn btn-primary" disabled={submitting}>
                  {submitting ? 'Salvando...' : 'Salvar Agendamento'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: CONFIRMATION */}
      {confirmAction && (
        <div className="modal-backdrop" onClick={() => !submitting && setConfirmAction(null)}>
          <div className="modal-card" style={{ maxWidth: '460px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
                <ShieldAlert size={18} style={{ color: 'var(--danger)' }} />
                {confirmAction.title}
              </h3>
              <button
                type="button"
                className="btn-icon"
                onClick={() => setConfirmAction(null)}
                disabled={submitting}
                aria-label="Fechar"
              >
                <X size={18} />
              </button>
            </div>
            <div className="modal-body">
              <p style={{ margin: 0, fontSize: '0.9rem', color: 'var(--text-body)', lineHeight: 1.55 }}>
                {confirmAction.message}
              </p>
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setConfirmAction(null)}
                disabled={submitting}
              >
                Cancelar
              </button>
              <button
                type="button"
                className={`btn ${confirmAction.danger ? 'btn-danger' : 'btn-primary'}`}
                onClick={handleExecuteConfirm}
                disabled={submitting}
              >
                {submitting ? 'Processando...' : confirmAction.confirmLabel || 'Confirmar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
