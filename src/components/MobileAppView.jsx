// src/components/MobileAppView.jsx
import React, { useState, useMemo } from 'react';
import confetti from 'canvas-confetti';
import {
  CalendarDays,
  Clock,
  Car,
  MapPin,
  CheckCircle2,
  Play,
  Plus,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  ShieldCheck,
  Compass,
  User,
  Monitor,
  Sparkles,
  Mic,
  FileText,
  Phone,
  MessageCircle,
  CalendarClock
} from 'lucide-react';
import Avatar from './Avatar';
import './MobileAppView.css';
import { getAppointmentOrigin } from '../lib/appointmentOrigin';
import {
  buildWazeNavigationUrl,
  buildGoogleMapsUrl,
  extractFamilyContacts,
  resolveCareTeamContacts,
  buildWhatsAppUrl,
  buildTelUrl
} from '../services/geocodingService';

function timeToMinutes(timeStr) {
  if (!timeStr) return 0;
  const [h, m] = timeStr.split(':').map(Number);
  return h * 60 + m;
}

function minutesToTime(totalMin) {
  const h = Math.floor(totalMin / 60) % 24;
  const m = totalMin % 60;
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
}

function getEndTime(startStr, durationMin = 45) {
  return minutesToTime(timeToMinutes(startStr) + Number(durationMin));
}

export default function MobileAppView({
  appointments = [],
  patients = [],
  doctors = [],
  currentUser = null,
  activeDoctor = null,
  evolutions = [],
  onOpenVoiceEvolution,
  onUpdateAppointmentStatus,
  onOpenNewAppointment,
  onRescheduleAppointment,
  onOpenLoginModal,
  onSwitchToDesktop,
  onLoadPlannedScale
}) {
  const todayStr = new Date().toISOString().slice(0, 10);

  const doctorScopedAppointments = useMemo(() => {
    if (!currentUser) return [];
    if (activeDoctor && activeDoctor.id !== 'all') {
      return appointments.filter((a) => a.doctorId === activeDoctor.id);
    }
    return appointments;
  }, [appointments, activeDoctor, currentUser]);

  // Lista de datas disponíveis com atendimentos
  const allDatesWithApts = useMemo(() => {
    return Array.from(new Set(doctorScopedAppointments.map((a) => a.date).filter(Boolean))).sort();
  }, [doctorScopedAppointments]);

  // Data ativa selecionada: sempre por padrão o dia atual (hoje)
  const [selectedDate, setSelectedDate] = useState(todayStr);

  const handlePrevDay = () => {
    const d = new Date(selectedDate + 'T12:00:00');
    d.setDate(d.getDate() - 1);
    setSelectedDate(d.toISOString().slice(0, 10));
  };

  const handleNextDay = () => {
    const d = new Date(selectedDate + 'T12:00:00');
    d.setDate(d.getDate() + 1);
    setSelectedDate(d.toISOString().slice(0, 10));
  };

  // Filtragem dos atendimentos do dia para o profissional
  const dayAppointments = useMemo(() => {
    return appointments
      .filter((apt) => {
        const matchesDate = apt.date === selectedDate;
        if (!matchesDate) return false;
        if (activeDoctor && activeDoctor.id !== 'all') {
          return apt.doctorId === activeDoctor.id;
        }
        return true;
      })
      .sort((a, b) => (a.time || '').localeCompare(b.time || ''));
  }, [appointments, selectedDate, activeDoctor]);

  // KPIs da Rota
  const totalCount = dayAppointments.length;
  const completedCount = dayAppointments.filter((a) => a.status === 'completed').length;
  const inProgressCount = dayAppointments.filter((a) => a.status === 'in_progress').length;
  const totalKm = dayAppointments
    .reduce((acc, curr) => acc + (curr.distanceFromPrevKm || curr.transitKmFromPrevious || 2.5), 0)
    .toFixed(1);
  const totalTransitMinutes = dayAppointments.reduce(
    (acc, curr) => acc + (curr.transitTimeMinutes || 15),
    0
  );

  const handleCompleteWithCelebration = (aptId) => {
    onUpdateAppointmentStatus(aptId, 'completed');
    try {
      confetti({
        particleCount: 60,
        spread: 55,
        origin: { y: 0.7 }
      });
    } catch {}
  };

  const getStatusBadge = (status) => {
    switch (status) {
      case 'in_progress':
        return <span className="mob-badge mob-badge-progress">📍 Em Atendimento</span>;
      case 'completed':
        return <span className="mob-badge mob-badge-completed">✓ Concluído</span>;
      default:
        return <span className="mob-badge mob-badge-scheduled">Agendado</span>;
    }
  };

  return (
    <div className="mobile-app-root">
      {/* Top Mobile Bar */}
      <header className="mobile-app-header">
        <div className="mob-header-info">
          <span className="mob-app-brand">OmniHome Care</span>
          <span className="mob-app-subtitle">
            {activeDoctor?.name ? `Dr(a). ${activeDoctor.name}` : 'Atendimentos Domiciliares'}
          </span>
        </div>

        <div className="mob-header-actions">
          {currentUser ? (
            <button
              type="button"
              className="mob-btn-icon"
              onClick={onOpenLoginModal}
              title={`Conectado como ${currentUser.name}`}
            >
              <User size={18} />
            </button>
          ) : (
            <button
              type="button"
              className="mob-btn-login"
              onClick={onOpenLoginModal}
            >
              Entrar
            </button>
          )}

          {onSwitchToDesktop && (
            <button
              type="button"
              className="mob-btn-desktop-toggle"
              onClick={onSwitchToDesktop}
              title="Abrir versão de computador completa"
            >
              <Monitor size={15} /> Versão PC
            </button>
          )}
        </div>
      </header>

      {/* Date Navigation Strip */}
      <section className="mob-date-strip">
        <button
          type="button"
          className="mob-date-nav-btn"
          onClick={handlePrevDay}
          title="Dia Anterior"
        >
          <ChevronLeft size={18} />
        </button>

        <div className="mob-date-display">
          <CalendarDays size={16} color="var(--primary)" />
          <input
            type="date"
            className="mob-date-input"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
          />
          {selectedDate === todayStr && (
            <span className="mob-today-tag">Hoje</span>
          )}
        </div>

        <button
          type="button"
          className="mob-date-nav-btn"
          onClick={handleNextDay}
          title="Próximo Dia"
        >
          <ChevronRight size={18} />
        </button>
      </section>

      {/* KPIs Summary Cards */}
      <section className="mob-kpi-row">
        <div className="mob-kpi-card">
          <span className="mob-kpi-num">{completedCount}/{totalCount}</span>
          <span className="mob-kpi-txt">Sessões</span>
        </div>
        <div className="mob-kpi-card">
          <span className="mob-kpi-num">{totalKm} km</span>
          <span className="mob-kpi-txt">Deslocamento</span>
        </div>
        <div className="mob-kpi-card">
          <span className="mob-kpi-num">~{totalTransitMinutes} min</span>
          <span className="mob-kpi-txt">Em Trânsito</span>
        </div>
      </section>

      {/* Actions Bar com Atalho para Agendamento e Gravação por Voz */}
      <div className="mob-action-bar" style={{ display: 'flex', gap: '0.5rem' }}>
        <button
          type="button"
          className="mob-btn-add-session"
          style={{ flex: 1 }}
          onClick={() => onOpenNewAppointment(null, '09:00', selectedDate)}
        >
          <Plus size={16} /> Nova Sessão
        </button>

        {onOpenVoiceEvolution && (
          <button
            type="button"
            className="mob-btn-voice-quick"
            onClick={() => {
              const targetApt =
                dayAppointments.find((a) => a.status === 'in_progress') ||
                dayAppointments.find((a) => a.status === 'scheduled') ||
                dayAppointments[0];
              const targetPatient = targetApt
                ? patients.find((p) => p.id === targetApt.patientId)
                : patients[0];
              if (targetPatient) {
                onOpenVoiceEvolution(targetApt || targetPatient);
              }
            }}
            title="Gravar evolução por áudio rápido para um paciente"
          >
            <Mic size={16} /> Ditar Evolução
          </button>
        )}
      </div>

      {/* Appointments & Displacement Feed */}
      <main className="mob-sessions-feed">
        {!currentUser ? (
          <div className="mob-empty-feed">
            <ShieldCheck size={42} color="var(--primary)" />
            <h3>Entre na sua conta</h3>
            <p>
              Por privacidade clínica, cada terapeuta visualiza apenas os seus próprios pacientes e atendimentos.
            </p>
            <button
              type="button"
              className="btn btn-primary"
              style={{ margin: '0.85rem auto', padding: '0.6rem 1.25rem', fontWeight: 700 }}
              onClick={onOpenLoginModal}
            >
              Entrar na Conta
            </button>
          </div>
        ) : dayAppointments.length === 0 ? (
          <div className="mob-empty-feed">
            <Compass size={40} color="var(--primary)" />
            <h3>Nenhuma sessão nesta data</h3>
            <p>
              Você não tem atendimentos agendados para este dia. Toque no botão acima para agendar uma nova sessão.
            </p>
            {onLoadPlannedScale && (
              <button
                type="button"
                className="btn btn-primary"
                style={{
                  margin: '0.85rem auto',
                  fontSize: '0.8rem',
                  padding: '0.45rem 0.85rem',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.35rem'
                }}
                onClick={onLoadPlannedScale}
              >
                <Sparkles size={14} /> Carregar Escala Planejada
              </button>
            )}
            {allDatesWithApts.length > 0 && !allDatesWithApts.includes(selectedDate) && (
              <div className="mob-suggested-dates">
                <span>Dias com atendimentos:</span>
                <div className="mob-dates-tags">
                  {allDatesWithApts.slice(0, 4).map((d) => (
                    <button
                      key={d}
                      type="button"
                      className="mob-date-pill"
                      onClick={() => setSelectedDate(d)}
                    >
                      {d.slice(8, 10)}/{d.slice(5, 7)}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          dayAppointments.map((apt, index) => {
            const patient = patients.find((p) => p.id === apt.patientId);
            const doctor = doctors.find((d) => d.id === apt.doctorId);
            const endTime = getEndTime(apt.time, apt.durationMinutes);
            const isInProgress = apt.status === 'in_progress';
            const isCompleted = apt.status === 'completed';

            // Verifica se este atendimento já possui evolução clínica registrada
            const aptEvolution = evolutions.find(
              (e) =>
                e.appointmentId === apt.id ||
                (e.patientId === apt.patientId && e.date === apt.date)
            );

            // Links Waze & Google Maps
            const targetAddress = patient?.address || apt.address || 'Vitória - ES';
            const wazeUrl = buildWazeNavigationUrl({
              address: targetAddress,
              latitude: patient?.latitude,
              longitude: patient?.longitude
            });
            const mapsUrl = buildGoogleMapsUrl({
              address: targetAddress,
              latitude: patient?.latitude,
              longitude: patient?.longitude
            });

            const familyContacts = extractFamilyContacts(patient);
            const careTeamContacts = resolveCareTeamContacts(patient, doctors, appointments);

            return (
              <div key={apt.id} className="mob-item-container">
                {/* Deslocamento entre atendimentos */}
                {index > 0 && (
                  <div className="mob-transit-banner">
                    <Car size={15} color="#2563eb" />
                    <span>
                      Deslocamento previsto: <strong>~{apt.transitTimeMinutes || 15} min</strong> ({apt.distanceFromPrevKm || apt.transitKmFromPrevious || '2.8'} km)
                    </span>
                  </div>
                )}

                {/* Card do Atendimento */}
                <div className={`mob-session-card ${isInProgress ? 'is-active' : ''} ${isCompleted ? 'is-completed' : ''}`}>
                  {/* Topo do Card */}
                  <div className="mob-card-header" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
                    <div className="mob-time-badge">
                      <Clock size={13} />
                      <span>{apt.time} - {endTime}</span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', flexWrap: 'wrap' }}>
                      {getAppointmentOrigin(apt) === 'scale' ? (
                        <span
                          className="mob-badge"
                          style={{
                            background: 'rgba(13, 148, 136, 0.12)',
                            color: '#0f766e',
                            border: '1px solid rgba(13, 148, 136, 0.35)',
                            fontWeight: 700,
                            fontSize: '0.68rem'
                          }}
                        >
                          Escala Clínica
                        </span>
                      ) : (
                        <span
                          className="mob-badge"
                          style={{
                            background: 'rgba(245, 158, 11, 0.14)',
                            color: '#b45309',
                            border: '1px solid rgba(245, 158, 11, 0.38)',
                            fontWeight: 700,
                            fontSize: '0.68rem'
                          }}
                        >
                          Avulso
                        </span>
                      )}
                      {getStatusBadge(apt.status)}
                    </div>
                  </div>

                  {/* Dados do Paciente */}
                  <div className="mob-patient-row">
                    <Avatar
                      src={patient?.avatar}
                      name={patient?.name}
                      size={42}
                    />
                    <div className="mob-patient-details">
                      <span className="mob-patient-name">{patient?.name || 'Paciente'}</span>
                      <span className="mob-therapy-name">
                        {apt.therapyType || apt.type || 'Sessão Domiciliar'}
                      </span>
                    </div>
                  </div>

                  {/* Endereço com Clique Direto para o WAZE + Atalho Maps */}
                  <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'stretch' }}>
                    <a
                      href={wazeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mob-maps-link"
                      style={{ flex: 1 }}
                      title="Toque no endereço para abrir o Waze"
                    >
                      <div className="mob-maps-icon" style={{ background: '#e0f2fe', color: '#0284c7' }}>
                        <MapPin size={16} />
                      </div>
                      <span className="mob-maps-address">
                        {patient?.address || apt.address || 'Endereço não cadastrado'}
                      </span>
                      <span className="mob-maps-badge" style={{ background: '#0ea5e9', color: '#ffffff' }}>
                        🚗 Waze
                      </span>
                    </a>
                    <a
                      href={mapsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '0.2rem',
                        padding: '0 0.65rem',
                        borderRadius: '10px',
                        border: '1px solid var(--border-color)',
                        background: 'var(--bg-secondary)',
                        color: 'var(--primary)',
                        fontSize: '0.72rem',
                        fontWeight: 700,
                        textDecoration: 'none',
                        flexShrink: 0
                      }}
                      title="Abrir no Google Maps"
                    >
                      <ExternalLink size={12} /> Maps
                    </a>
                  </div>

                  {/* Contatos Rápidos: Familiar (Pai/Mãe/Responsável) e Equipe que Atende */}
                  {(familyContacts.length > 0 || careTeamContacts.length > 0) && (
                    <div
                      style={{
                        background: 'var(--bg-secondary)',
                        borderRadius: '8px',
                        padding: '0.5rem 0.65rem',
                        border: '1px solid var(--border-color)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.35rem',
                        fontSize: '0.74rem'
                      }}
                    >
                      {familyContacts.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', alignItems: 'center' }}>
                          <span style={{ fontWeight: 700, color: '#0284c7' }}>👨‍👩‍👧 Familiar:</span>
                          {familyContacts.map((fc, idx) => (
                            <span
                              key={`mob-fc-${idx}`}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '0.25rem',
                                background: 'var(--bg-card)',
                                padding: '2px 6px',
                                borderRadius: '5px',
                                border: '1px solid var(--border-color)'
                              }}
                            >
                              <strong>{fc.role}:</strong> {fc.name}
                              {fc.phone && (
                                <a
                                  href={buildWhatsAppUrl(fc.phone)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  style={{ color: '#059669', fontWeight: 700, textDecoration: 'none', marginLeft: '2px' }}
                                >
                                  {fc.phone}
                                </a>
                              )}
                            </span>
                          ))}
                        </div>
                      )}
                      {careTeamContacts.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', alignItems: 'center' }}>
                          <span style={{ fontWeight: 700, color: '#047857' }}>🛡️ Equipe:</span>
                          {careTeamContacts.map((tm) => (
                            <span
                              key={`mob-tm-${tm.id}`}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '0.25rem',
                                background: 'var(--bg-card)',
                                padding: '2px 6px',
                                borderRadius: '5px',
                                border: '1px solid var(--border-color)'
                              }}
                            >
                              <span>{tm.name}</span>
                              {tm.phone && (
                                <a
                                  href={tm.whatsappUrl || buildTelUrl(tm.phone)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  style={{ color: '#059669', fontWeight: 700, textDecoration: 'none' }}
                                >
                                  ({tm.phone})
                                </a>
                              )}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Ações de Check-in Simplificado e Evolução por Voz */}
                  <div className="mob-actions-row" style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', width: '100%' }}>
                    {/* Badge se já possui evolução gravada */}
                    {onOpenVoiceEvolution && aptEvolution && (
                      <button
                        type="button"
                        className="mob-evo-done-tag"
                        onClick={() => onOpenVoiceEvolution(apt)}
                        title="Ver evolução e áudio registrado"
                      >
                        <CheckCircle2 size={14} color="#059669" />
                        <span>Evolução por Voz Registrada ({aptEvolution.time})</span>
                      </button>
                    )}

                    {apt.status !== 'in_progress' && apt.status !== 'completed' ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', width: '100%' }}>
                        <div style={{ display: 'flex', gap: '0.45rem', width: '100%' }}>
                          <button
                            type="button"
                            className="mob-btn-action mob-btn-checkin"
                            style={{ flex: 1 }}
                            onClick={() => onUpdateAppointmentStatus(apt.id, 'in_progress')}
                          >
                            <CheckCircle2 size={16} /> Fazer Check-in
                          </button>
                          {onOpenVoiceEvolution && (
                            <button
                              type="button"
                              className="mob-btn-action mob-btn-voice-evo"
                              style={{ flex: 1 }}
                              onClick={() => onOpenVoiceEvolution(apt)}
                            >
                              <Mic size={15} /> Gravar Áudio
                            </button>
                          )}
                        </div>
                        {onRescheduleAppointment && apt.status !== 'cancelled' && (
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{
                              width: '100%',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: '0.35rem',
                              fontSize: '0.8rem',
                              padding: '0.45rem 0.75rem'
                            }}
                            onClick={() => onRescheduleAppointment(apt)}
                          >
                            <CalendarClock size={14} /> Remarcar
                          </button>
                        )}
                      </div>
                    ) : apt.status === 'in_progress' ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', width: '100%' }}>
                        <div className="mob-done-indicator">
                          <CheckCircle2 size={16} color="#059669" />
                          <span>Presença confirmada (Em atendimento)</span>
                        </div>

                        {onOpenVoiceEvolution && (
                          <button
                            type="button"
                            className="mob-btn-action mob-btn-voice-highlight"
                            onClick={() => onOpenVoiceEvolution(apt)}
                          >
                            <Mic size={18} /> Gravar Evolução por Voz & Concluir
                          </button>
                        )}

                        {onRescheduleAppointment && (
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{
                              width: '100%',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: '0.35rem',
                              fontSize: '0.8rem',
                              padding: '0.45rem 0.75rem'
                            }}
                            onClick={() => onRescheduleAppointment(apt)}
                          >
                            <CalendarClock size={14} /> Remarcar
                          </button>
                        )}

                        <button
                          type="button"
                          className="mob-btn-action mob-btn-checkin"
                          style={{ background: '#059669', borderColor: '#059669', color: '#ffffff', fontWeight: 700 }}
                          onClick={() => handleCompleteWithCelebration(apt.id)}
                        >
                          <CheckCircle2 size={16} /> Concluir Atendimento
                        </button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                        <div className="mob-done-indicator">
                          <CheckCircle2 size={16} color="#059669" />
                          <span style={{ fontWeight: 700, color: '#047857' }}>Sessão Concluída</span>
                        </div>
                        {onOpenVoiceEvolution && (
                          <button
                            type="button"
                            className="mob-btn-mini-voice"
                            onClick={() => onOpenVoiceEvolution(apt)}
                          >
                            <Mic size={13} /> {aptEvolution ? 'Ver Prontuário' : 'Gravar Áudio'}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </main>
    </div>
  );
}
