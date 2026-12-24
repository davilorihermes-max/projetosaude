// src/components/NewPatientModal.jsx
import React, { useState, useEffect } from 'react';
import {
  X,
  UserPlus,
  MapPin,
  Stethoscope,
  Plus,
  Trash2,
  CheckCircle2,
  ShieldCheck,
  Clock,
  Phone,
  Users,
  Navigation,
  ExternalLink,
  AlertCircle
} from 'lucide-react';
import {
  resolveAddressCoordinates,
  buildWazeNavigationUrl,
  buildGoogleMapsUrl,
  formatPhoneDisplay
} from '../services/geocodingService';

export const CLINICAL_SPECIALTY_OPTIONS = [
  'Fisioterapia Motora',
  'Fisioterapia Respiratória',
  'Terapia Ocupacional',
  'Fonoaudiologia'
];

export const THERAPY_OPTIONS = CLINICAL_SPECIALTY_OPTIONS;

const WEEKDAYS = [
  { num: 1, label: 'Seg', full: 'Segunda-feira' },
  { num: 2, label: 'Ter', full: 'Terça-feira' },
  { num: 3, label: 'Qua', full: 'Quarta-feira' },
  { num: 4, label: 'Qui', full: 'Quinta-feira' },
  { num: 5, label: 'Sex', full: 'Sexta-feira' },
  { num: 6, label: 'Sáb', full: 'Sábado' },
  { num: 0, label: 'Dom', full: 'Domingo' }
];

const createDefaultWindows = (shift = 'any') => {
  const start = shift === 'afternoon' ? '13:00' : '08:00';
  const end = shift === 'morning' ? '12:00' : '18:00';
  return {
    1: { enabled: true, startTime: start, endTime: end },
    2: { enabled: true, startTime: start, endTime: end },
    3: { enabled: true, startTime: start, endTime: end },
    4: { enabled: true, startTime: start, endTime: end },
    5: { enabled: true, startTime: start, endTime: end },
    6: { enabled: false, startTime: '08:00', endTime: '12:00' },
    0: { enabled: false, startTime: '08:00', endTime: '12:00' }
  };
};

export default function NewPatientModal({
  isOpen,
  onClose,
  onSavePatient,
  doctors = [],
  initialPatientData = null,
  defaultCareTeamDoctorId = null,
  lockCurrentDoctorInCareTeam = false,
  onUpdateDoctorPhone = null
}) {
  const [name, setName] = useState('');
  const [cpf, setCpf] = useState('');
  const [birthDate, setBirthDate] = useState('1990-01-01');
  const [gender, setGender] = useState('Feminino');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [accessNotes, setAccessNotes] = useState('');
  const [patientCoordinates, setPatientCoordinates] = useState({ latitude: -20.3155, longitude: -40.2925 });
  const [resolvedLocationName, setResolvedLocationName] = useState('');

  // Contatos Familiares (Mãe, Pai e Familiar / Cuidador Responsável)
  const [motherName, setMotherName] = useState('');
  const [motherPhone, setMotherPhone] = useState('');
  const [fatherName, setFatherName] = useState('');
  const [fatherPhone, setFatherPhone] = useState('');
  const [caregiver, setCaregiver] = useState('');
  const [caregiverPhone, setCaregiverPhone] = useState('');

  // Edição rápida de telefone de membro da equipe direto na ficha
  const [editingDocPhoneId, setEditingDocPhoneId] = useState(null);
  const [tempDocPhone, setTempDocPhone] = useState('');

  // Demandas Terapêuticas cadastradas diretamente no perfil do paciente
  const [demands, setDemands] = useState([
    {
      id: `dem-1`,
      therapyType: 'Fisioterapia Motora',
      sessionsPerWeek: 2,
      durationMinutes: 45,
      preferredShift: 'morning',
      availableWindows: createDefaultWindows('morning')
    }
  ]);

  // Care Team do paciente selecionado a partir dos profissionais cadastrados
  const [selectedCareTeamIds, setSelectedCareTeamIds] = useState([]);

  const [isGeocoding, setIsGeocoding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [submitError, setSubmitError] = useState('');

  // Inicializa dados se for modo de edição ou reset se novo
  useEffect(() => {
    if (initialPatientData) {
      setName(initialPatientData.name || '');
      setCpf(initialPatientData.cpf || '');
      setBirthDate(initialPatientData.birthDate || '1990-01-01');
      setGender(initialPatientData.gender || 'Feminino');
      setPhone(initialPatientData.phone || '');
      setEmail(initialPatientData.email || '');
      setAddress(initialPatientData.address || '');
      setAccessNotes(initialPatientData.accessNotes || '');
      if (initialPatientData.latitude && initialPatientData.longitude) {
        setPatientCoordinates({
          latitude: initialPatientData.latitude,
          longitude: initialPatientData.longitude
        });
      }
      setMotherName(initialPatientData.motherName || '');
      setMotherPhone(initialPatientData.motherPhone || '');
      setFatherName(initialPatientData.fatherName || '');
      setFatherPhone(initialPatientData.fatherPhone || '');

      // Se caregiver continha "- Tel: (XX) ...", separa nome e telefone para edição limpa
      const rawCaregiver = initialPatientData.caregiver || '';
      const rawCaregiverPhone = initialPatientData.caregiverPhone || '';
      if (rawCaregiver && !rawCaregiverPhone) {
        const match = rawCaregiver.match(/(\(?\d{2}\)?\s*9?\d{4}[-\s]?\d{4})/);
        if (match) {
          setCaregiverPhone(match[1].trim());
          setCaregiver(
            rawCaregiver
              .replace(match[0], '')
              .replace(/[-•|]\s*Tel:?\s*$/i, '')
              .replace(/Tel:?\s*$/i, '')
              .replace(/[-•|]\s*$/, '')
              .trim()
          );
        } else {
          setCaregiver(rawCaregiver);
          setCaregiverPhone('');
        }
      } else {
        setCaregiver(rawCaregiver);
        setCaregiverPhone(rawCaregiverPhone);
      }

      if (initialPatientData.demands && initialPatientData.demands.length > 0) {
        const normalized = initialPatientData.demands.map((d) => ({
          ...d,
          availableWindows: (d.availableWindows && Object.keys(d.availableWindows).length > 0)
            ? d.availableWindows
            : createDefaultWindows(d.preferredShift || 'any')
        }));
        setDemands(normalized);
      }
      const initialTeam = initialPatientData.careTeamProfessionalIds ||
        initialPatientData.careTeamMembers?.map((m) => m.professionalId || m) || [];
      setSelectedCareTeamIds(
        lockCurrentDoctorInCareTeam && defaultCareTeamDoctorId
          ? Array.from(new Set([...initialTeam, defaultCareTeamDoctorId]))
          : initialTeam
      );
    } else {
      setName('');
      setCpf('');
      setBirthDate('1990-01-01');
      setGender('Feminino');
      setPhone('');
      setEmail('');
      setAddress('');
      setAccessNotes('');
      setPatientCoordinates({ latitude: -20.3155, longitude: -40.2925 });
      setResolvedLocationName('');
      setMotherName('');
      setMotherPhone('');
      setFatherName('');
      setFatherPhone('');
      setCaregiver('');
      setCaregiverPhone('');
      setDemands([
        {
          id: `dem-${Date.now()}-1`,
          therapyType: 'Fisioterapia Motora',
          sessionsPerWeek: 2,
          durationMinutes: 45,
          preferredShift: 'morning',
          availableWindows: createDefaultWindows('morning')
        }
      ]);
      setSelectedCareTeamIds(defaultCareTeamDoctorId ? [defaultCareTeamDoctorId] : []);
    }
    setEditingDocPhoneId(null);
    setTempDocPhone('');
    setSaving(false);
    setSubmitError('');
  }, [initialPatientData, isOpen, defaultCareTeamDoctorId, lockCurrentDoctorInCareTeam]);

  const triggerGeocode = async (val) => {
    if (!val || val.trim().length < 3) return;
    setIsGeocoding(true);
    try {
      const coords = await resolveAddressCoordinates(val);
      if (coords && coords.latitude && coords.longitude) {
        setPatientCoordinates({ latitude: coords.latitude, longitude: coords.longitude });
        setResolvedLocationName(coords.matched || coords.city || coords.formattedAddress || 'Localização identificada');
      }
    } catch {
    } finally {
      setIsGeocoding(false);
    }
  };

  // Debounce automático ao digitar endereço
  useEffect(() => {
    if (!address || address.trim().length < 4) return;
    const timer = setTimeout(() => {
      triggerGeocode(address);
    }, 600);
    return () => clearTimeout(timer);
  }, [address]);

  // Gerenciamento de Demandas Terapêuticas
  const handleAddDemand = () => {
    const newDemand = {
      id: `dem-${Date.now()}-${demands.length + 1}`,
      therapyType: THERAPY_OPTIONS[demands.length % THERAPY_OPTIONS.length],
      sessionsPerWeek: 2,
      durationMinutes: 45,
      preferredShift: 'morning',
      availableWindows: createDefaultWindows('morning')
    };
    setDemands([...demands, newDemand]);
  };

  const handleUpdateDemand = (index, field, value) => {
    const updated = [...demands];
    updated[index] = {
      ...updated[index],
      [field]: field === 'sessionsPerWeek' || field === 'durationMinutes' ? Number(value) : value
    };
    setDemands(updated);
  };

  const handleToggleDemandDay = (demandIndex, dayNum) => {
    const updated = [...demands];
    const target = updated[demandIndex];
    const windows = target.availableWindows || createDefaultWindows(target.preferredShift);
    const curDay = windows[dayNum] || { enabled: false, startTime: '08:00', endTime: '18:00' };

    updated[demandIndex] = {
      ...target,
      availableWindows: {
        ...windows,
        [dayNum]: {
          ...curDay,
          enabled: !curDay.enabled
        }
      }
    };
    setDemands(updated);
  };

  const handleUpdateDemandDayTime = (demandIndex, dayNum, field, val) => {
    const updated = [...demands];
    const target = updated[demandIndex];
    const windows = target.availableWindows || createDefaultWindows(target.preferredShift);
    const curDay = windows[dayNum] || { enabled: true, startTime: '08:00', endTime: '18:00' };

    updated[demandIndex] = {
      ...target,
      availableWindows: {
        ...windows,
        [dayNum]: {
          ...curDay,
          [field]: val
        }
      }
    };
    setDemands(updated);
  };

  const handleApplyPresetToDemand = (demandIndex, preset) => {
    const updated = [...demands];
    const target = updated[demandIndex];
    let nextWindows = { ...(target.availableWindows || createDefaultWindows(target.preferredShift)) };

    if (preset === 'morning') {
      [1, 2, 3, 4, 5].forEach((d) => {
        nextWindows[d] = { enabled: true, startTime: '08:00', endTime: '12:00' };
      });
      nextWindows[6] = { enabled: false, startTime: '08:00', endTime: '12:00' };
    } else if (preset === 'afternoon') {
      [1, 2, 3, 4, 5].forEach((d) => {
        nextWindows[d] = { enabled: true, startTime: '13:00', endTime: '18:00' };
      });
      nextWindows[6] = { enabled: false, startTime: '08:00', endTime: '12:00' };
    } else if (preset === 'all_day') {
      [1, 2, 3, 4, 5].forEach((d) => {
        nextWindows[d] = { enabled: true, startTime: '08:00', endTime: '18:00' };
      });
      nextWindows[6] = { enabled: false, startTime: '08:00', endTime: '12:00' };
    } else if (preset === 'mwf') {
      [1, 3, 5].forEach((d) => {
        nextWindows[d] = { enabled: true, startTime: '08:00', endTime: '18:00' };
      });
      [2, 4, 6].forEach((d) => {
        nextWindows[d] = { enabled: false, startTime: '08:00', endTime: '18:00' };
      });
    } else if (preset === 'tth') {
      [2, 4].forEach((d) => {
        nextWindows[d] = { enabled: true, startTime: '08:00', endTime: '18:00' };
      });
      [1, 3, 5, 6].forEach((d) => {
        nextWindows[d] = { enabled: false, startTime: '08:00', endTime: '18:00' };
      });
    }

    updated[demandIndex] = {
      ...target,
      availableWindows: nextWindows
    };
    setDemands(updated);
  };

  const handleRemoveDemand = (index) => {
    if (demands.length <= 1) return;
    setDemands(demands.filter((_, idx) => idx !== index));
  };

  // Alternar membro do Care Team (mantém o terapeuta logado vinculado ao paciente que está criando/editando)
  const handleToggleCareTeamDoctor = (docId) => {
    if (lockCurrentDoctorInCareTeam && defaultCareTeamDoctorId && docId === defaultCareTeamDoctorId) {
      return;
    }
    setSelectedCareTeamIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
    );
  };

  const birthYear = birthDate ? new Date(birthDate).getFullYear() : 1990;
  const calculatedAge = Math.max(0, 2026 - birthYear);
  const isPediatric = calculatedAge < 18;

  const handleSubmit = async (e) => {
    e.preventDefault();
    // ÚNICA informação obrigatória: Nome Completo do Paciente!
    if (!name || !name.trim()) {
      setSubmitError('Informe o nome completo do paciente.');
      return;
    }

    setSaving(true);
    setSubmitError('');

    try {
      let coords = patientCoordinates;
      if (address && address.trim()) {
        try {
          const resolved = await resolveAddressCoordinates(address);
          if (resolved && resolved.latitude && resolved.longitude) {
            coords = { latitude: resolved.latitude, longitude: resolved.longitude };
          }
        } catch {}
      }

      const patientId = initialPatientData?.id || `pat-${Date.now()}`;

      // Formata string de resumo do cuidador mantendo compatibilidade com componentes legados
      const cleanCaregiverName = caregiver.trim();
      const cleanCaregiverPhone = caregiverPhone.trim();
      const formattedCaregiverSummary =
        cleanCaregiverName && cleanCaregiverPhone && !cleanCaregiverName.includes(cleanCaregiverPhone)
          ? `${cleanCaregiverName} - Tel: ${cleanCaregiverPhone}`
          : cleanCaregiverName || (motherName.trim() ? `${motherName.trim()} (Mãe)${motherPhone.trim() ? ` - Tel: ${motherPhone.trim()}` : ''}` : '');

      const newPatient = {
        id: patientId,
        name: name.trim(),
        cpf: cpf.trim() || `000.${Math.floor(100 + Math.random() * 900)}.${Math.floor(100 + Math.random() * 900)}-00`,
        birthDate: birthDate || '1990-01-01',
        age: Math.max(1, calculatedAge || 35),
        isChild: isPediatric,
        gender: gender || 'Feminino',
        phone: phone.trim() || '',
        email: email.trim() || '',
        address: address.trim() || 'Vitória - ES',
        accessNotes: accessNotes.trim() || '',
        latitude: coords.latitude,
        longitude: coords.longitude,
        motherName: motherName.trim() || '',
        motherPhone: motherPhone.trim() || '',
        fatherName: fatherName.trim() || '',
        fatherPhone: fatherPhone.trim() || '',
        caregiver: formattedCaregiverSummary,
        caregiverPhone: cleanCaregiverPhone,
        demands: demands.length > 0 ? demands : [
          {
            id: `dem-${patientId}-1`,
            therapyType: 'Fisioterapia Cardiorrespiratória & Motora',
            sessionsPerWeek: 2,
            durationMinutes: 45,
            preferredShift: 'morning'
          }
        ],
        careTeamProfessionalIds: selectedCareTeamIds,
        careTeamMembers: selectedCareTeamIds.map((profId) => ({
          professionalId: profId,
          role: 'PRIMARY_CARE',
          active: true
        })),
        avatar: initialPatientData?.avatar || null
      };

      const result = await onSavePatient(newPatient);
      if (result && result.success === false) {
        setSubmitError(
          result.message || 'Não foi possível salvar o paciente no servidor. Verifique os dados e tente novamente.'
        );
        return;
      }

      onClose();
    } catch (err) {
      setSubmitError(
        err?.message || 'Erro ao conectar com o servidor. O paciente não foi salvo.'
      );
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  const wazePreviewUrl = buildWazeNavigationUrl({
    address: address || 'Vitória - ES',
    latitude: patientCoordinates.latitude,
    longitude: patientCoordinates.longitude
  });

  const mapsPreviewUrl = buildGoogleMapsUrl({
    address: address || 'Vitória - ES',
    latitude: patientCoordinates.latitude,
    longitude: patientCoordinates.longitude
  });

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-content"
        style={{ maxWidth: '720px', maxHeight: '92vh', overflowY: 'auto' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h3 style={{ fontSize: '1.2rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <UserPlus size={20} color="var(--primary)" />
            {initialPatientData ? 'Editar Ficha do Paciente' : 'Cadastrar Novo Paciente'}
          </h3>
          <button className="btn-icon" onClick={onClose} type="button">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {submitError && (
              <div
                role="alert"
                style={{
                  background: 'var(--danger-subtle, #fef2f2)',
                  border: '1px solid var(--danger-border, #fecaca)',
                  color: 'var(--danger, #dc2626)',
                  borderRadius: '8px',
                  padding: '0.75rem 0.9rem',
                  fontSize: '0.84rem',
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.5rem'
                }}
              >
                <AlertCircle size={18} style={{ flexShrink: 0 }} />
                <span>{submitError}</span>
              </div>
            )}

            {/* Aviso informativo de campo obrigatório único */}
            <div style={{
              background: 'var(--primary-subtle)',
              border: '1px solid var(--primary-border)',
              borderRadius: '8px',
              padding: '0.65rem 0.85rem',
              fontSize: '0.8rem',
              color: 'var(--text-headline)',
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem'
            }}>
              <ShieldCheck size={18} color="var(--primary)" />
              <span>
                <strong>Ficha Completa do Paciente:</strong> Apenas o <strong>Nome Completo</strong> é obrigatório. Cadastre o endereço (com rota direta no <strong>Waze</strong>), contatos dos familiares (Pai, Mãe, Cuidador) e a equipe de atendimento.
              </span>
            </div>

            {/* 1. Nome Completo (Único obrigatório) */}
            <div className="form-group">
              <label className="form-label" style={{ fontWeight: 700 }}>
                Nome Completo do Paciente * <span style={{ color: 'var(--primary)', fontSize: '0.75rem' }}>(Obrigatório)</span>
              </label>
              <input
                type="text"
                className="form-input"
                placeholder="Ex: Carlos Eduardo de Oliveira"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                autoFocus
              />
            </div>

            {/* 2. Dados Pessoais Opcionais */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '0.75rem' }}>
              <div className="form-group">
                <label className="form-label">CPF (Opcional)</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="000.000.000-00"
                  value={cpf}
                  onChange={(e) => setCpf(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label className="form-label">
                  Data de Nascimento {isPediatric && <span style={{ color: '#0284c7', fontWeight: 700 }}>(Criança/Pediátrico)</span>}
                </label>
                <input
                  type="date"
                  className="form-input"
                  value={birthDate}
                  onChange={(e) => setBirthDate(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label className="form-label">Sexo</label>
                <select className="form-select" value={gender} onChange={(e) => setGender(e.target.value)}>
                  <option value="Feminino">Feminino</option>
                  <option value="Masculino">Masculino</option>
                </select>
              </div>
            </div>

            {/* 3. Contatos do Paciente */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
              <div className="form-group">
                <label className="form-label">Telefone / WhatsApp do Paciente</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="(27) 99999-0000"
                  value={phone}
                  onChange={(e) => setPhone(formatPhoneDisplay(e.target.value))}
                />
              </div>

              <div className="form-group">
                <label className="form-label">E-mail</label>
                <input
                  type="email"
                  className="form-input"
                  placeholder="paciente@exemplo.com.br"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
            </div>

            {/* 3.1. SEÇÃO DEDICADA: Contatos do Familiar do Paciente (Mãe, Pai se for criança, e Familiar/Cuidador) */}
            <div style={{
              background: 'var(--bg-surface-hover)',
              border: '1px solid var(--border-light)',
              borderRadius: '10px',
              padding: '0.9rem 1rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.75rem'
            }}>
              <div>
                <h4 style={{ margin: 0, fontSize: '0.9rem', fontWeight: 700, color: 'var(--text-headline)', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <Users size={16} color="var(--primary)" />
                  Contatos Familiares do Paciente (Pai, Mãe e Responsável)
                </h4>
                <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                  Deixe registrado o contato dos pais (quando criança) e do familiar/cuidador responsável para ligação ou WhatsApp rápido na ficha.
                </p>
              </div>

              {/* Contato da Mãe */}
              <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr', gap: '0.65rem' }}>
                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label" style={{ fontSize: '0.75rem', fontWeight: 600 }}>
                    👩 Nome da Mãe {isPediatric ? '(Responsável)' : '(Opcional)'}
                  </label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="Ex: Patrícia Oliveira"
                    value={motherName}
                    onChange={(e) => setMotherName(e.target.value)}
                  />
                </div>
                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label" style={{ fontSize: '0.75rem', fontWeight: 600 }}>
                    📱 Telefone / WhatsApp da Mãe
                  </label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="(27) 99999-1111"
                    value={motherPhone}
                    onChange={(e) => setMotherPhone(formatPhoneDisplay(e.target.value))}
                  />
                </div>
              </div>

              {/* Contato do Pai */}
              <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr', gap: '0.65rem' }}>
                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label" style={{ fontSize: '0.75rem', fontWeight: 600 }}>
                    👨 Nome do Pai {isPediatric ? '(Responsável)' : '(Opcional)'}
                  </label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="Ex: Marcos Oliveira"
                    value={fatherName}
                    onChange={(e) => setFatherName(e.target.value)}
                  />
                </div>
                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label" style={{ fontSize: '0.75rem', fontWeight: 600 }}>
                    📱 Telefone / WhatsApp do Pai
                  </label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="(27) 99999-2222"
                    value={fatherPhone}
                    onChange={(e) => setFatherPhone(formatPhoneDisplay(e.target.value))}
                  />
                </div>
              </div>

              {/* Outro Familiar / Cuidador(a) */}
              <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr', gap: '0.65rem' }}>
                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label" style={{ fontSize: '0.75rem', fontWeight: 600 }}>
                    🤝 Familiar / Cuidador(a) Responsável
                  </label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="Ex: Tatiana Guimarães (Filha)"
                    value={caregiver}
                    onChange={(e) => setCaregiver(e.target.value)}
                  />
                </div>
                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label" style={{ fontSize: '0.75rem', fontWeight: 600 }}>
                    📱 Telefone / WhatsApp do Familiar
                  </label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="(27) 99923-4512"
                    value={caregiverPhone}
                    onChange={(e) => setCaregiverPhone(formatPhoneDisplay(e.target.value))}
                  />
                </div>
              </div>
            </div>

            {/* 4. Endereço Residencial com Waze e Mapa Integrado */}
            <div className="form-group">
              <label className="form-label" style={{ fontWeight: 600 }}>
                Endereço Residencial (Domicílio de Atendimento — Abre no Waze e Maps)
              </label>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Ex: Rua Aleixo Netto, 800 - Praia do Canto, Vitória - ES ou CEP..."
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      triggerGeocode(address);
                    }
                  }}
                  style={{ flex: 1, minWidth: '220px' }}
                />
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.8rem', padding: '0.45rem 0.85rem' }}
                  onClick={() => triggerGeocode(address)}
                  disabled={isGeocoding || !address}
                  title="Localizar endereço e marcar no mapa"
                >
                  <MapPin size={14} color="var(--primary)" />
                  {isGeocoding ? 'Localizando...' : 'Localizar no Mapa'}
                </button>
              </div>

              {/* Atalhos diretos para abrir o endereço no Waze ou Google Maps */}
              <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '0.5rem',
                marginTop: '0.45rem',
                fontSize: '0.75rem'
              }}>
                <span style={{ color: 'var(--primary)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                  <MapPin size={12} /> {resolvedLocationName || (isGeocoding ? 'Localizando endereço no mapa...' : 'Clique em Waze para abrir a navegação até o paciente')}
                </span>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <a
                    href={wazePreviewUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{
                      background: '#0284c7',
                      color: '#ffffff',
                      padding: '0.22rem 0.6rem',
                      borderRadius: '6px',
                      fontWeight: 700,
                      fontSize: '0.72rem',
                      textDecoration: 'none',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.25rem'
                    }}
                    title="Abrir endereço direto no Waze para deslocamento"
                  >
                    <Navigation size={11} /> 🚗 Abrir no Waze
                  </a>
                  <a
                    href={mapsPreviewUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{
                      background: 'var(--primary-subtle)',
                      color: 'var(--primary)',
                      border: '1px solid var(--primary-border)',
                      padding: '0.2rem 0.55rem',
                      borderRadius: '6px',
                      fontWeight: 700,
                      fontSize: '0.72rem',
                      textDecoration: 'none',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.25rem'
                    }}
                    title="Abrir endereço no Google Maps"
                  >
                    📍 Maps <ExternalLink size={10} />
                  </a>
                </div>
              </div>

              {/* Observações de Portaria / Acesso */}
              <div style={{ marginTop: '0.5rem' }}>
                <input
                  type="text"
                  className="form-input"
                  style={{ fontSize: '0.8rem' }}
                  placeholder="Observações de portaria/acesso (Ex: Apto 302, avisar portaria, vaga de visitante...)"
                  value={accessNotes}
                  onChange={(e) => setAccessNotes(e.target.value)}
                />
              </div>

              {/* PEQUENO MAPA ABAIXO DO ENDEREÇO RESIDENCIAL */}
              <div style={{
                marginTop: '0.65rem',
                borderRadius: '10px',
                overflow: 'hidden',
                border: '1px solid var(--border-light)',
                background: 'var(--bg-card)',
                boxShadow: '0 2px 8px rgba(0,0,0,0.04)'
              }}>
                <div style={{
                  padding: '0.35rem 0.65rem',
                  background: 'var(--bg-surface-hover)',
                  borderBottom: '1px solid var(--border-light)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  fontSize: '0.72rem',
                  fontWeight: 600,
                  color: 'var(--text-muted)'
                }}>
                  <span>🗺️ Localização Residencial Mapeada</span>
                  <span style={{ fontFamily: 'monospace' }}>
                    Lat: {patientCoordinates.latitude.toFixed(4)}, Lon: {patientCoordinates.longitude.toFixed(4)}
                  </span>
                </div>
                <iframe
                  key={`${patientCoordinates.latitude.toFixed(5)}-${patientCoordinates.longitude.toFixed(5)}`}
                  title="Mapa Residencial do Paciente"
                  width="100%"
                  height="150"
                  style={{ border: 0, display: 'block' }}
                  loading="lazy"
                  src={`https://www.openstreetmap.org/export/embed.html?bbox=${patientCoordinates.longitude - 0.008}%2C${patientCoordinates.latitude - 0.006}%2C${patientCoordinates.longitude + 0.008}%2C${patientCoordinates.latitude + 0.006}&layer=mapnik&marker=${patientCoordinates.latitude}%2C${patientCoordinates.longitude}`}
                />
              </div>
            </div>

            {/* 5. Demandas Terapêuticas do Paciente */}
            <div style={{
              background: 'var(--bg-surface-hover)',
              border: '1px solid var(--border-light)',
              borderRadius: '10px',
              padding: '1rem'
            }}>
              <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: '0.75rem'
              }}>
                <div>
                  <h4 style={{ margin: 0, fontSize: '0.92rem', fontWeight: 700, color: 'var(--text-headline)', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <Stethoscope size={16} color="var(--primary)" />
                    Demandas Terapêuticas do Paciente ({demands.length})
                  </h4>
                  <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                    As demandas cadastradas aqui alimentam automaticamente a escala mensal inteligente.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ fontSize: '0.75rem', padding: '0.35rem 0.65rem', display: 'flex', alignItems: 'center', gap: '0.3rem' }}
                  onClick={handleAddDemand}
                >
                  <Plus size={13} /> Adicionar Terapia
                </button>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                {demands.map((demand, idx) => (
                  <div
                    key={demand.id || idx}
                    style={{
                      background: 'var(--bg-card)',
                      border: '1px solid var(--border-light)',
                      borderRadius: '8px',
                      padding: '0.75rem',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.5rem'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                      <span style={{ fontWeight: 800, fontSize: '0.75rem', color: 'var(--primary)' }}>
                        #{idx + 1} Especialidade
                      </span>
                      {demands.length > 1 && (
                        <button
                          type="button"
                          className="btn-icon"
                          style={{ color: 'var(--danger)', padding: '2px' }}
                          title="Remover terapia"
                          onClick={() => handleRemoveDemand(idx)}
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>

                    <div className="form-group" style={{ margin: 0 }}>
                      <select
                        className="form-select"
                        style={{ fontSize: '0.82rem' }}
                        value={demand.therapyType}
                        onChange={(e) => handleUpdateDemand(idx, 'therapyType', e.target.value)}
                      >
                        {THERAPY_OPTIONS.map((opt) => (
                          <option key={opt} value={opt}>{opt}</option>
                        ))}
                      </select>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.6rem' }}>
                      <div className="form-group" style={{ margin: 0 }}>
                        <label className="form-label" style={{ fontSize: '0.72rem' }}>Frequência Semanal</label>
                        <select
                          className="form-select"
                          style={{ fontSize: '0.8rem' }}
                          value={demand.sessionsPerWeek}
                          onChange={(e) => handleUpdateDemand(idx, 'sessionsPerWeek', e.target.value)}
                        >
                          <option value={1}>1x por semana</option>
                          <option value={2}>2x por semana</option>
                          <option value={3}>3x por semana</option>
                          <option value={4}>4x por semana</option>
                          <option value={5}>5x por semana</option>
                        </select>
                      </div>

                      <div className="form-group" style={{ margin: 0 }}>
                        <label className="form-label" style={{ fontSize: '0.72rem' }}>Duração por Sessão</label>
                        <select
                          className="form-select"
                          style={{ fontSize: '0.8rem' }}
                          value={demand.durationMinutes || 45}
                          onChange={(e) => handleUpdateDemand(idx, 'durationMinutes', e.target.value)}
                        >
                          <option value={30}>30 minutos</option>
                          <option value={45}>45 minutos</option>
                          <option value={60}>60 minutos (1 hora)</option>
                          <option value={90}>90 minutos (1h30)</option>
                        </select>
                      </div>
                    </div>

                    {/* DIAS E HORÁRIOS DISPONÍVEIS PARA ESTA TERAPIA */}
                    <div style={{
                      marginTop: '0.4rem',
                      padding: '0.65rem',
                      borderRadius: '8px',
                      background: 'var(--bg-surface-hover)',
                      border: '1px solid var(--border-light)'
                    }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.45rem', flexWrap: 'wrap', gap: '0.35rem' }}>
                        <label style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-headline)', display: 'flex', alignItems: 'center', gap: '0.3rem', margin: 0 }}>
                          <Clock size={13} color="var(--primary)" />
                          Dias e Horários Disponíveis do Paciente:
                        </label>
                        <div style={{ display: 'flex', gap: '0.25rem', flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="badge"
                            style={{ cursor: 'pointer', fontSize: '0.68rem', padding: '0.2rem 0.45rem', background: 'var(--bg-card)', border: '1px solid var(--border-light)' }}
                            onClick={() => handleApplyPresetToDemand(idx, 'morning')}
                            title="Seg a Sex: 08:00 às 12:00"
                          >
                            ⚡ Manhã
                          </button>
                          <button
                            type="button"
                            className="badge"
                            style={{ cursor: 'pointer', fontSize: '0.68rem', padding: '0.2rem 0.45rem', background: 'var(--bg-card)', border: '1px solid var(--border-light)' }}
                            onClick={() => handleApplyPresetToDemand(idx, 'afternoon')}
                            title="Seg a Sex: 13:00 às 18:00"
                          >
                            ⚡ Tarde
                          </button>
                          <button
                            type="button"
                            className="badge"
                            style={{ cursor: 'pointer', fontSize: '0.68rem', padding: '0.2rem 0.45rem', background: 'var(--bg-card)', border: '1px solid var(--border-light)' }}
                            onClick={() => handleApplyPresetToDemand(idx, 'all_day')}
                            title="Seg a Sex: 08:00 às 18:00"
                          >
                            ⚡ Dia Todo
                          </button>
                          <button
                            type="button"
                            className="badge"
                            style={{ cursor: 'pointer', fontSize: '0.68rem', padding: '0.2rem 0.45rem', background: 'var(--bg-card)', border: '1px solid var(--border-light)' }}
                            onClick={() => handleApplyPresetToDemand(idx, 'mwf')}
                            title="Segunda, Quarta e Sexta: 08:00 às 18:00"
                          >
                            ⚡ Seg/Qua/Sex
                          </button>
                          <button
                            type="button"
                            className="badge"
                            style={{ cursor: 'pointer', fontSize: '0.68rem', padding: '0.2rem 0.45rem', background: 'var(--bg-card)', border: '1px solid var(--border-light)' }}
                            onClick={() => handleApplyPresetToDemand(idx, 'tth')}
                            title="Terça e Quinta: 08:00 às 18:00"
                          >
                            ⚡ Ter/Qui
                          </button>
                        </div>
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: '0.4rem' }}>
                        {WEEKDAYS.map((wd) => {
                          const win = demand.availableWindows?.[wd.num] || { enabled: false, startTime: '08:00', endTime: '18:00' };
                          const isEnabled = win.enabled;

                          return (
                            <div
                              key={wd.num}
                              style={{
                                padding: '0.45rem 0.55rem',
                                borderRadius: '6px',
                                border: `1px solid ${isEnabled ? 'var(--primary)' : 'var(--border-light)'}`,
                                background: isEnabled ? 'var(--primary-subtle)' : 'var(--bg-card)',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '0.35rem',
                                transition: 'all 0.15s ease'
                              }}
                            >
                              <div
                                style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer' }}
                                onClick={() => handleToggleDemandDay(idx, wd.num)}
                              >
                                <span style={{ fontSize: '0.75rem', fontWeight: isEnabled ? 700 : 500, color: isEnabled ? 'var(--primary)' : 'var(--text-muted)' }}>
                                  {wd.full}
                                </span>
                                <input
                                  type="checkbox"
                                  checked={isEnabled}
                                  onChange={() => handleToggleDemandDay(idx, wd.num)}
                                  onClick={(e) => e.stopPropagation()}
                                  style={{ cursor: 'pointer' }}
                                />
                              </div>

                              {isEnabled ? (
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', fontSize: '0.72rem' }}>
                                  <input
                                    type="time"
                                    className="form-control"
                                    style={{ padding: '0.15rem 0.25rem', fontSize: '0.72rem', height: '26px' }}
                                    value={win.startTime || '08:00'}
                                    onChange={(e) => handleUpdateDemandDayTime(idx, wd.num, 'startTime', e.target.value)}
                                  />
                                  <span style={{ color: 'var(--text-muted)' }}>às</span>
                                  <input
                                    type="time"
                                    className="form-control"
                                    style={{ padding: '0.15rem 0.25rem', fontSize: '0.72rem', height: '26px' }}
                                    value={win.endTime || '18:00'}
                                    onChange={(e) => handleUpdateDemandDayTime(idx, wd.num, 'endTime', e.target.value)}
                                  />
                                </div>
                              ) : (
                                <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)', fontStyle: 'italic' }}>
                                  Indisponível neste dia
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* 6. Care Team do Paciente (Profissionais que Atendem + Telefones da Equipe) */}
            <div style={{
              background: 'var(--bg-surface-hover)',
              border: '1px solid var(--border-light)',
              borderRadius: '10px',
              padding: '1rem'
            }}>
              <h4 style={{ margin: '0 0 0.35rem 0', fontSize: '0.92rem', fontWeight: 700, color: 'var(--text-headline)', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                <ShieldCheck size={16} color="var(--primary)" />
                Equipe que Atende o Paciente (Care Team & Telefones)
              </h4>
              <p style={{ margin: '0 0 0.75rem 0', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                Selecione os profissionais que atendem este paciente. Os telefones de todos os membros selecionados ficam visíveis na ficha do paciente.
              </p>

              {doctors.length === 0 ? (
                <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', fontStyle: 'italic', padding: '0.5rem', textAlign: 'center' }}>
                  Nenhum profissional cadastrado no sistema ainda. Você pode cadastrar fisioterapeutas no Planejador Mensal ou na aba de Equipe.
                </div>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '0.55rem' }}>
                  {doctors.filter((d) => d.id !== 'all').map((doc) => {
                    const isSelected = selectedCareTeamIds.includes(doc.id);
                    const isEditingPhone = editingDocPhoneId === doc.id;

                    return (
                      <div
                        key={doc.id}
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '0.35rem',
                          padding: '0.6rem 0.75rem',
                          borderRadius: '8px',
                          border: `1px solid ${isSelected ? 'var(--primary)' : 'var(--border-light)'}`,
                          background: isSelected ? 'var(--primary-subtle)' : 'var(--bg-card)',
                          transition: 'all 0.15s ease'
                        }}
                      >
                        <div
                          onClick={() => handleToggleCareTeamDoctor(doc.id)}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            cursor: 'pointer'
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                            <div style={{
                              width: '20px',
                              height: '20px',
                              borderRadius: '4px',
                              border: `2px solid ${isSelected ? 'var(--primary)' : 'var(--border-light)'}`,
                              background: isSelected ? 'var(--primary)' : 'transparent',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              color: '#ffffff',
                              flexShrink: 0
                            }}>
                              {isSelected && <CheckCircle2 size={14} color="#ffffff" />}
                            </div>
                            <div>
                              <div style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--text-headline)' }}>
                                {doc.name}
                              </div>
                              <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                                {doc.specialty || doc.profession || 'Profissional de Saúde'}
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Linha de Telefone do Membro da Equipe */}
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            paddingTop: '0.25rem',
                            borderTop: '1px dashed var(--border-light)',
                            fontSize: '0.73rem'
                          }}
                          onClick={(e) => e.stopPropagation()}
                        >
                          {isEditingPhone ? (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', width: '100%' }}>
                              <input
                                type="text"
                                className="form-input"
                                style={{ padding: '0.2rem 0.45rem', fontSize: '0.74rem', height: '26px', flex: 1 }}
                                placeholder="(27) 99999-0000"
                                value={tempDocPhone}
                                onChange={(e) => setTempDocPhone(formatPhoneDisplay(e.target.value))}
                                autoFocus
                              />
                              <button
                                type="button"
                                className="btn btn-primary"
                                style={{ padding: '0.2rem 0.45rem', fontSize: '0.7rem' }}
                                onClick={() => {
                                  if (onUpdateDoctorPhone) {
                                    onUpdateDoctorPhone(doc.id, tempDocPhone);
                                  }
                                  setEditingDocPhoneId(null);
                                }}
                              >
                                Salvar
                              </button>
                            </div>
                          ) : (
                            <>
                              <span style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', color: doc.phone ? 'var(--text-body)' : 'var(--text-muted)', fontWeight: doc.phone ? 600 : 400 }}>
                                <Phone size={11} color="var(--primary)" />
                                {doc.phone || 'Sem telefone cadastrado'}
                              </span>
                              {onUpdateDoctorPhone && (
                                <button
                                  type="button"
                                  style={{
                                    background: 'none',
                                    border: 'none',
                                    color: 'var(--primary)',
                                    fontSize: '0.7rem',
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                    padding: '0 2px'
                                  }}
                                  onClick={() => {
                                    setEditingDocPhoneId(doc.id);
                                    setTempDocPhone(doc.phone || '');
                                  }}
                                >
                                  {doc.phone ? 'Editar fone' : '+ Informar fone'}
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <div className="modal-footer" style={{ marginTop: '1rem' }}>
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary" style={{ fontWeight: 700 }} disabled={saving}>
              {saving
                ? 'Salvando...'
                : initialPatientData
                ? 'Salvar Alterações na Ficha'
                : 'Cadastrar Paciente'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
