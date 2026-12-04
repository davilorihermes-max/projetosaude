// src/components/PatientsView.jsx
import React, { useState } from 'react';
import {
  Users,
  Search,
  UserPlus,
  Phone,
  CalendarPlus,
  ShieldCheck,
  UserCheck,
  Edit,
  MapPin,
  Trash2,
  Mic,
  FileText,
  Navigation,
  MessageCircle,
  ExternalLink
} from 'lucide-react';
import './PatientsView.css';
import Avatar from './Avatar';
import {
  buildWazeNavigationUrl,
  buildGoogleMapsUrl,
  extractFamilyContacts,
  resolveCareTeamContacts,
  formatPhoneDisplay
} from '../services/geocodingService';

export default function PatientsView({
  patients = [],
  appointments = [],
  activeDoctor,
  isTherapistRestricted = false,
  doctors = [],
  evolutions = [],
  onOpenVoiceEvolution,
  onOpenNewPatient,
  onEditPatient,
  onOpenNewAppointment,
  onNavigateToPlanner,
  onDeletePatient,
  onUpdateDoctorPhone,
  searchQuery = ''
}) {
  const [search, setSearch] = useState(searchQuery || '');
  const [editingTeamPhoneKey, setEditingTeamPhoneKey] = useState(null);
  const [tempTeamPhone, setTempTeamPhone] = useState('');

  React.useEffect(() => {
    if (searchQuery !== undefined) {
      setSearch(searchQuery);
    }
  }, [searchQuery]);

  const [scope, setScope] = useState(
    isTherapistRestricted || (activeDoctor && activeDoctor.id !== 'all') ? 'my' : 'all'
  );

  React.useEffect(() => {
    if (isTherapistRestricted) {
      setScope('my');
    } else if (activeDoctor && activeDoctor.id !== 'all') {
      setScope('my');
    } else {
      setScope('all');
    }
  }, [isTherapistRestricted, activeDoctor?.id]);

  const effectiveScope = isTherapistRestricted ? 'my' : scope;

  // IDs de pacientes vinculados aos atendimentos ou Care Team do profissional ativo
  const myPatientIds = new Set([
    ...appointments
      .filter((a) => !activeDoctor || activeDoctor.id === 'all' || a.doctorId === activeDoctor.id)
      .map((a) => a.patientId),
    ...patients
      .filter(
        (p) =>
          !activeDoctor ||
          activeDoctor.id === 'all' ||
          (Array.isArray(p.careTeamProfessionalIds) &&
            p.careTeamProfessionalIds.includes(activeDoctor.id)) ||
          (Array.isArray(p.careTeamMembers) &&
            p.careTeamMembers.some((ct) => (ct.professionalId || ct) === activeDoctor.id))
      )
      .map((p) => p.id)
  ]);

  const scopedPatients =
    effectiveScope === 'my' && activeDoctor && activeDoctor.id !== 'all'
      ? patients.filter((p) => myPatientIds.has(p.id))
      : isTherapistRestricted
      ? []
      : patients;

  const filteredPatients = scopedPatients.filter((patient) => {
    const term = search.toLowerCase();
    return (
      patient.name.toLowerCase().includes(term) ||
      (patient.cpf && patient.cpf.includes(term)) ||
      (patient.phone && patient.phone.includes(term)) ||
      (patient.address && patient.address.toLowerCase().includes(term)) ||
      (patient.caregiver && patient.caregiver.toLowerCase().includes(term)) ||
      (patient.motherName && patient.motherName.toLowerCase().includes(term)) ||
      (patient.fatherName && patient.fatherName.toLowerCase().includes(term))
    );
  });

  const myCount = patients.filter((p) => myPatientIds.has(p.id)).length;

  return (
    <div className="patients-container">
      {/* Top Toolbar */}
      <div className="patients-toolbar">
        <div>
          <h2 style={{ fontSize: '1.35rem', fontWeight: 800 }}>Gestão de Pacientes & Fichas Domiciliares</h2>
          <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
            {effectiveScope === 'my' && activeDoctor && activeDoctor.id !== 'all' ? (
              <>
                Exibindo <strong>{filteredPatients.length}</strong> paciente(s) sob cuidado de <strong>{activeDoctor.name}</strong>.
              </>
            ) : (
              <>
                Total de <strong>{patients.length}</strong> pacientes ativos na base da clínica (endereço com Waze, familiares e telefones da equipe).
              </>
            )}
          </p>
        </div>

        <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
          <div className="search-box" style={{ width: '280px' }}>
            <Search size={16} className="search-icon" />
            <input
              type="text"
              className="search-input"
              placeholder="Buscar por nome, endereço, familiar ou fone..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <button className="btn btn-primary" onClick={onOpenNewPatient}>
            <UserPlus size={16} /> Cadastrar Paciente
          </button>
          {onOpenVoiceEvolution && (
            <button
              type="button"
              className="btn"
              style={{
                background: 'linear-gradient(135deg, #0284c7, #0369a1)',
                color: '#ffffff',
                fontWeight: 700,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.4rem',
                padding: '0.55rem 0.95rem',
                borderRadius: '8px',
                cursor: 'pointer',
                boxShadow: '0 2px 6px rgba(2, 132, 199, 0.3)'
              }}
              onClick={() => {
                const target = filteredPatients[0] || patients[0];
                if (target) {
                  onOpenVoiceEvolution(target, 'record');
                }
              }}
              title="Gravação rápida de evolução por voz com IA (ActiveVoice Cascade)"
            >
              <Mic size={16} /> 🎙️ Gravar Voz (ActiveVoice)
            </button>
          )}
        </div>
      </div>

      {/* Banner de Demandas Terapêuticas, Waze & Contatos da Equipe */}
      <div style={{
        background: 'var(--primary-subtle)',
        border: '1px solid var(--primary-border)',
        borderRadius: 'var(--radius-md)',
        padding: '0.85rem 1.25rem',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '0.75rem',
        marginBottom: '1rem'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
          <ShieldCheck size={20} color="var(--primary)" />
          <span style={{ fontSize: '0.85rem', color: 'var(--text-headline)' }}>
            <strong>Ficha Completa:</strong> Clique no endereço do paciente para abrir direto o <strong>Waze</strong> no deslocamento, consulte o telefone dos familiares (Pai, Mãe, Cuidador) e de todos os membros da equipe.
          </span>
        </div>
        {onNavigateToPlanner && (
          <button
            className="btn btn-primary"
            style={{ fontSize: '0.8rem', padding: '0.45rem 0.85rem', fontWeight: 600 }}
            onClick={onNavigateToPlanner}
          >
            ⚙️ Abrir Planejador Mensal de Escalas ➡️
          </button>
        )}
      </div>

      {/* Scope Filter Bar (apenas administradores podem alternar para todos os pacientes da clínica) */}
      {!isTherapistRestricted && activeDoctor && activeDoctor.id !== 'all' && (
        <div className="patients-filters-bar" style={{ marginBottom: '1rem' }}>
          <div className="scope-tabs">
            <button
              className={`scope-tab ${effectiveScope === 'my' ? 'active' : ''}`}
              onClick={() => setScope('my')}
            >
              <UserCheck size={14} /> Meus Pacientes ({myCount})
            </button>
            <button
              className={`scope-tab ${effectiveScope === 'all' ? 'active' : ''}`}
              onClick={() => setScope('all')}
            >
              <Users size={14} /> Todos da Clínica ({patients.length})
            </button>
          </div>
        </div>
      )}

      {/* Patients Grid */}
      <div className="patients-grid">
        {filteredPatients.length === 0 ? (
          <div className="card empty-patients-card">
            <div className="empty-patients-icon-box">
              <Users size={36} color="var(--primary)" />
            </div>
            <h3>
              {effectiveScope === 'my'
                ? `Nenhum paciente vinculado ao perfil de ${activeDoctor?.name || 'seu usuário'}`
                : 'Nenhum paciente encontrado com os filtros atuais'}
            </h3>
            <p>
              {effectiveScope === 'my'
                ? isTherapistRestricted
                  ? 'Sua conta ainda não possui pacientes vinculados ao seu Care Team. Cadastre um novo paciente ou solicite à coordenação o vínculo na equipe de cuidado.'
                  : 'Esta conta ainda não possui pacientes vinculados ao Care Team. Você pode cadastrar um paciente ou visualizar o cadastro geral da clínica.'
                : 'Tente alterar os termos de busca.'}
            </p>
            <div className="empty-patients-actions">
              <button className="btn btn-primary" onClick={onOpenNewPatient}>
                <UserPlus size={16} /> Cadastrar Novo Paciente
              </button>
              {!isTherapistRestricted && effectiveScope === 'my' && (
                <button className="btn btn-secondary" onClick={() => setScope('all')}>
                  Ver Todos da Clínica ({patients.length})
                </button>
              )}
            </div>
          </div>
        ) : (
          filteredPatients.map((patient) => {
            // Contatos Familiares (Mãe, Pai, Familiar/Cuidador)
            const familyContacts = extractFamilyContacts(patient);

            // Equipe que atende este paciente (com telefone de cada membro)
            const careTeamContacts = resolveCareTeamContacts(patient, doctors, appointments);

            // Links de navegação Waze e Google Maps
            const wazeUrl = buildWazeNavigationUrl(patient);
            const mapsUrl = buildGoogleMapsUrl(patient);

            // Contagem de evoluções deste paciente
            const patientEvoCount = evolutions.filter((e) => e.patientId === patient.id).length;

            return (
              <div key={patient.id} className="patient-card">
                <div className="patient-card-header" style={{ position: 'relative' }}>
                  <Avatar
                    src={patient.avatar}
                    name={patient.name}
                    size={48}
                    className="patient-card-avatar"
                  />
                  <div className="patient-card-info" style={{ flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                      <h4 style={{ margin: 0 }}>{patient.name}</h4>
                      {(patient.isChild || (patient.age && patient.age < 18)) && (
                        <span style={{
                          fontSize: '0.66rem',
                          background: '#e0f2fe',
                          color: '#0369a1',
                          padding: '1px 6px',
                          borderRadius: '10px',
                          fontWeight: 700
                        }}>
                          Pediátrico
                        </span>
                      )}
                    </div>
                    <p>
                      {patient.age ? `${patient.age} anos` : 'Idade não informada'} • {patient.gender || 'Paciente'}
                    </p>
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                      {patient.phone || 'Sem telefone próprio informado'}
                    </span>
                  </div>
                  {onDeletePatient && (
                    <button
                      type="button"
                      className="btn-icon"
                      title="Excluir paciente"
                      style={{ color: 'var(--danger, #ef4444)', padding: '0.35rem' }}
                      onClick={() => onDeletePatient(patient.id)}
                    >
                      <Trash2 size={16} />
                    </button>
                  )}
                </div>

                <div className="patient-card-body">
                  {/* 1. ENDEREÇO DO PACIENTE — CLICANDO ABRE O WAZE DIRETO */}
                  <div
                    style={{
                      background: 'var(--bg-surface-hover)',
                      border: '1px solid var(--border-light)',
                      borderRadius: '8px',
                      padding: '0.55rem 0.65rem',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.35rem'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem' }}>
                      <span style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                        <MapPin size={13} color="var(--primary)" /> Endereço (Clique para abrir o Waze):
                      </span>
                    </div>

                    <a
                      href={wazeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        fontSize: '0.8rem',
                        color: 'var(--text-headline)',
                        textDecoration: 'none',
                        fontWeight: 700,
                        lineHeight: 1.35,
                        display: 'block'
                      }}
                      title="Clique no endereço para abrir o Waze e iniciar o deslocamento"
                    >
                      📍 {patient.address || 'Vitória - ES'}
                    </a>

                    {patient.accessNotes && (
                      <span style={{ fontSize: '0.71rem', color: 'var(--text-muted)', fontStyle: 'italic' }}>
                        Portaria/Acesso: {patient.accessNotes}
                      </span>
                    )}

                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginTop: '0.15rem' }}>
                      <a
                        href={wazeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{
                          flex: 1,
                          background: '#0284c7',
                          color: '#ffffff',
                          fontSize: '0.74rem',
                          fontWeight: 700,
                          padding: '0.32rem 0.55rem',
                          borderRadius: '6px',
                          textDecoration: 'none',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '0.3rem',
                          boxShadow: '0 1px 3px rgba(2, 132, 199, 0.25)'
                        }}
                        title="Abrir rota direto no Waze para ajudar no deslocamento"
                      >
                        <Navigation size={12} /> 🚗 Ir com Waze
                      </a>
                      <a
                        href={mapsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{
                          background: 'var(--bg-card)',
                          color: 'var(--primary)',
                          border: '1px solid var(--primary-border)',
                          fontSize: '0.73rem',
                          fontWeight: 700,
                          padding: '0.3rem 0.55rem',
                          borderRadius: '6px',
                          textDecoration: 'none',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '0.25rem'
                        }}
                        title="Abrir endereço no Google Maps"
                      >
                        Maps <ExternalLink size={11} />
                      </a>
                    </div>
                  </div>

                  {/* 2. CONTATOS DO FAMILIAR DO PACIENTE (MÃE, PAI SE CRIANÇA, FAMILIAR/CUIDADOR) */}
                  <div
                    style={{
                      marginTop: '0.55rem',
                      background: 'var(--bg-surface-hover)',
                      border: '1px solid var(--border-light)',
                      borderRadius: '8px',
                      padding: '0.55rem 0.65rem',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.35rem'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                        👨‍👩‍👧 Contato Familiar / Responsáveis:
                      </span>
                      {onEditPatient && (
                        <button
                          type="button"
                          onClick={() => onEditPatient(patient)}
                          style={{
                            background: 'none',
                            border: 'none',
                            color: 'var(--primary)',
                            fontSize: '0.68rem',
                            fontWeight: 700,
                            cursor: 'pointer',
                            padding: 0
                          }}
                        >
                          + {familyContacts.length > 0 ? 'Editar' : 'Adicionar'}
                        </button>
                      )}
                    </div>

                    {familyContacts.length > 0 ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                        {familyContacts.map((fc) => (
                          <div
                            key={fc.id}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: '0.35rem',
                              background: 'var(--bg-card)',
                              border: '1px solid var(--border-light)',
                              borderRadius: '6px',
                              padding: '0.35rem 0.5rem',
                              fontSize: '0.75rem'
                            }}
                          >
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div style={{ fontWeight: 700, color: 'var(--text-headline)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                <span style={{ color: 'var(--primary)' }}>{fc.role}:</span> {fc.name}
                              </div>
                              {fc.phone ? (
                                <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                                  📞 {fc.phone}
                                </div>
                              ) : (
                                <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', fontStyle: 'italic' }}>
                                  Telefone não informado
                                </div>
                              )}
                            </div>

                            {fc.phone && (
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', flexShrink: 0 }}>
                                {fc.whatsappUrl && (
                                  <a
                                    href={fc.whatsappUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    style={{
                                      background: '#ecfdf5',
                                      color: '#047857',
                                      border: '1px solid #a7f3d0',
                                      borderRadius: '5px',
                                      padding: '2px 6px',
                                      fontSize: '0.68rem',
                                      fontWeight: 700,
                                      textDecoration: 'none',
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '2px'
                                    }}
                                    title={`Conversar no WhatsApp com ${fc.name} (${fc.phone})`}
                                  >
                                    <MessageCircle size={11} /> Whats
                                  </a>
                                )}
                                {fc.telUrl && (
                                  <a
                                    href={fc.telUrl}
                                    style={{
                                      background: 'var(--primary-subtle)',
                                      color: 'var(--primary)',
                                      border: '1px solid var(--primary-border)',
                                      borderRadius: '5px',
                                      padding: '2px 5px',
                                      fontSize: '0.68rem',
                                      fontWeight: 700,
                                      textDecoration: 'none',
                                      display: 'inline-flex',
                                      alignItems: 'center'
                                    }}
                                    title={`Ligar para ${fc.name} (${fc.phone})`}
                                  >
                                    <Phone size={11} />
                                  </a>
                                )}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <span
                        onClick={() => onEditPatient && onEditPatient(patient)}
                        style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontStyle: 'italic', cursor: onEditPatient ? 'pointer' : 'default' }}
                      >
                        Nenhum familiar registrado (clique em Editar para registrar Pai, Mãe ou Cuidador).
                      </span>
                    )}
                  </div>

                  {/* 3. TELEFONES DE TODOS OS MEMBROS DA EQUIPE QUE ATENDE ESTE PACIENTE */}
                  <div
                    style={{
                      marginTop: '0.55rem',
                      background: 'var(--bg-surface-hover)',
                      border: '1px solid var(--border-light)',
                      borderRadius: '8px',
                      padding: '0.55rem 0.65rem',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.35rem'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                        🛡️ Equipe que Atende & Telefones ({careTeamContacts.length}):
                      </span>
                    </div>

                    {careTeamContacts.length > 0 ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                        {careTeamContacts.map((member) => {
                          const editKey = `${patient.id}-${member.id}`;
                          const isEditingThisPhone = editingTeamPhoneKey === editKey;

                          return (
                            <div
                              key={member.id}
                              style={{
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '0.25rem',
                                background: 'var(--bg-card)',
                                border: '1px solid var(--border-light)',
                                borderRadius: '6px',
                                padding: '0.38rem 0.5rem',
                                fontSize: '0.74rem'
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.35rem' }}>
                                <div style={{ minWidth: 0, flex: 1 }}>
                                  <div style={{ fontWeight: 700, color: 'var(--text-headline)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    {member.name}
                                  </div>
                                  <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>
                                    {member.specialty}
                                  </div>
                                </div>

                                {member.phone ? (
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', flexShrink: 0 }}>
                                    {member.whatsappUrl && (
                                      <a
                                        href={member.whatsappUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        style={{
                                          background: '#ecfdf5',
                                          color: '#047857',
                                          border: '1px solid #a7f3d0',
                                          borderRadius: '5px',
                                          padding: '2px 6px',
                                          fontSize: '0.68rem',
                                          fontWeight: 700,
                                          textDecoration: 'none',
                                          display: 'inline-flex',
                                          alignItems: 'center',
                                          gap: '3px'
                                        }}
                                        title={`Abrir WhatsApp de ${member.name} (${member.phone})`}
                                      >
                                        <MessageCircle size={11} /> {member.phone}
                                      </a>
                                    )}
                                    {member.telUrl && (
                                      <a
                                        href={member.telUrl}
                                        style={{
                                          background: 'var(--primary-subtle)',
                                          color: 'var(--primary)',
                                          border: '1px solid var(--primary-border)',
                                          borderRadius: '5px',
                                          padding: '2px 5px',
                                          fontSize: '0.68rem',
                                          fontWeight: 700,
                                          textDecoration: 'none',
                                          display: 'inline-flex',
                                          alignItems: 'center'
                                        }}
                                        title={`Ligar para ${member.name} (${member.phone})`}
                                      >
                                        <Phone size={11} />
                                      </a>
                                    )}
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    style={{
                                      background: 'var(--primary-subtle)',
                                      color: 'var(--primary)',
                                      border: '1px dashed var(--primary-border)',
                                      borderRadius: '5px',
                                      padding: '2px 6px',
                                      fontSize: '0.68rem',
                                      fontWeight: 700,
                                      cursor: 'pointer'
                                    }}
                                    onClick={() => {
                                      setEditingTeamPhoneKey(editKey);
                                      setTempTeamPhone('');
                                    }}
                                  >
                                    + Cadastrar fone
                                  </button>
                                )}
                              </div>

                              {isEditingThisPhone && (
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', marginTop: '0.2rem' }}>
                                  <input
                                    type="text"
                                    className="form-input"
                                    style={{ padding: '0.2rem 0.45rem', fontSize: '0.73rem', height: '25px', flex: 1 }}
                                    placeholder="(27) 99999-0000"
                                    value={tempTeamPhone}
                                    onChange={(e) => setTempTeamPhone(formatPhoneDisplay(e.target.value))}
                                    autoFocus
                                  />
                                  <button
                                    type="button"
                                    className="btn btn-primary"
                                    style={{ padding: '0.18rem 0.45rem', fontSize: '0.68rem' }}
                                    onClick={() => {
                                      if (onUpdateDoctorPhone && tempTeamPhone.trim()) {
                                        onUpdateDoctorPhone(member.id, tempTeamPhone.trim());
                                      }
                                      setEditingTeamPhoneKey(null);
                                    }}
                                  >
                                    Salvar
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-secondary"
                                    style={{ padding: '0.18rem 0.4rem', fontSize: '0.68rem' }}
                                    onClick={() => setEditingTeamPhoneKey(null)}
                                  >
                                    ✕
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontStyle: 'italic' }}>
                        Nenhum profissional vinculado à equipe deste paciente ainda.
                      </span>
                    )}
                  </div>

                  {/* 4. Demandas Terapêuticas Cadastradas */}
                  <div style={{ marginTop: '0.55rem', display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                    <span style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)' }}>
                      🩺 Demandas Terapêuticas ({patient.demands?.length || 0}):
                    </span>
                    {patient.demands && patient.demands.length > 0 ? (
                      patient.demands.map((d, i) => (
                        <div
                          key={d.id || i}
                          style={{
                            fontSize: '0.74rem',
                            background: 'var(--primary-subtle)',
                            color: 'var(--primary)',
                            padding: '4px 8px',
                            borderRadius: '6px',
                            fontWeight: 600,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between'
                          }}
                        >
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '75%' }}>
                            {d.therapyType}
                          </span>
                          <span>{d.sessionsPerWeek}x/sem</span>
                        </div>
                      ))
                    ) : (
                      <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontStyle: 'italic' }}>
                        Nenhuma terapia cadastrada
                      </span>
                    )}
                  </div>

                  {/* Banner / Resumo do Prontuário e Evoluções Registradas */}
                  {patientEvoCount > 0 ? (
                    <div
                      style={{
                        marginTop: '0.65rem',
                        background: '#ecfdf5',
                        border: '1px solid #a7f3d0',
                        borderRadius: '8px',
                        padding: '0.5rem 0.65rem',
                        cursor: 'pointer'
                      }}
                      onClick={() => onOpenVoiceEvolution && onOpenVoiceEvolution(patient, 'history')}
                      title="Clique para abrir e ouvir as evoluções clínicas deste paciente"
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '3px' }}>
                        <span style={{ fontSize: '0.74rem', fontWeight: 800, color: '#047857', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                          <FileText size={13} /> {patientEvoCount} {patientEvoCount === 1 ? 'Evolução Registrada' : 'Evoluções Registradas'}
                        </span>
                        <span style={{ fontSize: '0.7rem', color: '#0284c7', fontWeight: 700 }}>
                          Ver Prontuário ➔
                        </span>
                      </div>
                      <p style={{ margin: 0, fontSize: '0.76rem', color: '#166534', lineHeight: 1.35 }}>
                        <strong>Última: </strong>
                        {evolutions.filter((e) => e.patientId === patient.id)[0]?.summarizedConduct || 'Atendimento domiciliar registrado'}
                      </p>
                    </div>
                  ) : (
                    <div style={{ marginTop: '0.5rem', fontSize: '0.72rem', color: 'var(--text-muted)', fontStyle: 'italic' }}>
                      📋 Prontuário: Nenhuma evolução gravada ainda
                    </div>
                  )}
                </div>

                <div className="patient-card-actions" style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                  {/* Ações de Prontuário: Gravar por Voz e Ver Histórico */}
                  {onOpenVoiceEvolution && (
                    <div style={{ display: 'flex', gap: '0.4rem', width: '100%' }}>
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{
                          flex: 1,
                          fontSize: '0.8rem',
                          padding: '0.5rem 0.35rem',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '0.35rem',
                          background: 'linear-gradient(135deg, #0284c7, #0369a1)',
                          color: '#ffffff',
                          fontWeight: 700,
                          cursor: 'pointer',
                          borderRadius: '8px',
                          boxShadow: '0 2px 5px rgba(2, 132, 199, 0.25)'
                        }}
                        onClick={() => onOpenVoiceEvolution(patient, 'record')}
                        title="Ditar nova evolução clínica por voz para este paciente"
                      >
                        <Mic size={15} /> 🎙️ Gravar Voz
                      </button>

                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{
                          flex: 1,
                          fontSize: '0.8rem',
                          padding: '0.5rem 0.35rem',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '0.35rem',
                          background: patientEvoCount > 0 ? '#ecfdf5' : 'var(--bg-surface)',
                          borderColor: patientEvoCount > 0 ? '#a7f3d0' : 'var(--border-light)',
                          color: patientEvoCount > 0 ? '#047857' : 'var(--text-body)',
                          fontWeight: 700,
                          cursor: 'pointer',
                          borderRadius: '8px'
                        }}
                        onClick={() => onOpenVoiceEvolution(patient, 'history')}
                        title="Ver histórico de evoluções, notas SOAP e gravações de áudio deste paciente"
                      >
                        <FileText size={15} /> 📋 Prontuário ({patientEvoCount})
                      </button>
                    </div>
                  )}

                  {onEditPatient && (
                    <button
                      className="btn btn-secondary"
                      style={{
                        width: '100%',
                        fontSize: '0.78rem',
                        padding: '0.45rem',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '0.4rem',
                        border: '1px solid var(--border-light)',
                        color: 'var(--text-body)',
                        background: 'var(--bg-surface)',
                        fontWeight: 600,
                        cursor: 'pointer'
                      }}
                      onClick={() => onEditPatient(patient)}
                    >
                      <Edit size={14} /> Editar Ficha, Familiares & Equipe
                    </button>
                  )}
                  <button
                    className="btn btn-primary"
                    style={{ width: '100%', fontSize: '0.8rem', padding: '0.45rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem' }}
                    onClick={() => onOpenNewAppointment(patient.id)}
                  >
                    <CalendarPlus size={15} /> Agendar Sessão Domiciliar
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
