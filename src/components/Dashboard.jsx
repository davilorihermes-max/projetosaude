// src/components/Dashboard.jsx
import React, { useState, useMemo, useEffect } from 'react';
import confetti from 'canvas-confetti';
import {
  Calendar,
  Clock,
  CheckCircle2,
  AlertCircle,
  TrendingUp,
  MapPin,
  Car,
  Home,
  Play,
  Navigation,
  ShieldAlert,
  Sparkles,
  Phone,
  Compass,
  UserPlus,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Mic,
  CalendarClock
} from 'lucide-react';
import './Dashboard.css';
import Avatar from './Avatar';
import { getAppointmentOrigin } from '../lib/appointmentOrigin';
import {
  buildWazeNavigationUrl,
  buildGoogleMapsUrl,
  extractFamilyContacts,
  buildWhatsAppUrl
} from '../services/geocodingService';

export default function Dashboard({
  appointments = [],
  patients = [],
  doctors = [],
  onUpdateAppointmentStatus,
  onOpenNewAppointment,
  onOpenNewPatient,
  onOpenPatientRecord,
  onRescheduleAppointment,
  activeDoctor,
  searchQuery = '',
  evolutions = [],
  onOpenVoiceEvolution
}) {
  const isAllDoctors = !activeDoctor || activeDoctor.id === 'all';
  const realTodayStr = new Date().toISOString().slice(0, 10);

  const doctorScopedAppointments = useMemo(() => {
    if (isAllDoctors) return appointments;
    return appointments.filter((a) => a.doctorId === activeDoctor.id);
  }, [appointments, isAllDoctors, activeDoctor]);

  // Lista de todas as datas que possuem atendimentos agendados
  const allDatesWithApts = useMemo(() => {
    return Array.from(new Set(doctorScopedAppointments.map((a) => a.date).filter(Boolean))).sort();
  }, [doctorScopedAppointments]);

  // Data selecionada da rota do dia: prioriza data com atendimentos se hoje não tiver
  const [selectedDate, setSelectedDate] = useState(() => {
    if (doctorScopedAppointments.some((a) => a.date === realTodayStr)) return realTodayStr;
    if (allDatesWithApts.length > 0) return allDatesWithApts[0];
    return realTodayStr;
  });

  // Se appointments mudar (por exemplo, após salvar a escala mensal), seleciona a data mais relevante
  useEffect(() => {
    if (allDatesWithApts.length > 0 && !allDatesWithApts.includes(selectedDate)) {
      if (allDatesWithApts.includes(realTodayStr)) {
        setSelectedDate(realTodayStr);
      } else {
        setSelectedDate(allDatesWithApts[0]);
      }
    }
  }, [allDatesWithApts]);

  const handlePrevDay = () => {
    const cur = new Date(selectedDate + 'T12:00:00');
    cur.setDate(cur.getDate() - 1);
    setSelectedDate(cur.toISOString().slice(0, 10));
  };

  const handleNextDay = () => {
    const cur = new Date(selectedDate + 'T12:00:00');
    cur.setDate(cur.getDate() + 1);
    setSelectedDate(cur.toISOString().slice(0, 10));
  };

  // Atendimentos filtrados pela data e pelo profissional selecionado, ordenados cronologicamente
  const todayAppointments = useMemo(() => {
    return appointments
      .filter((apt) => {
        const isMatchDate = apt.date === selectedDate;
        if (!isMatchDate) return false;
        if (!isAllDoctors && apt.doctorId !== activeDoctor.id) return false;
        if (searchQuery && searchQuery.trim()) {
          const q = searchQuery.toLowerCase().trim();
          const pat = patients.find((p) => p.id === apt.patientId);
          const patName = (pat?.name || '').toLowerCase();
          const patAddr = (pat?.address || apt.address || '').toLowerCase();
          const patCpf = (pat?.cpf || '').toLowerCase();
          if (!patName.includes(q) && !patAddr.includes(q) && !patCpf.includes(q)) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => (a.time || '').localeCompare(b.time || ''));
  }, [appointments, selectedDate, isAllDoctors, activeDoctor, searchQuery, patients]);

  const pendingCount = todayAppointments.filter((a) => a.status === 'scheduled' || a.status === 'waiting').length;
  const inProgressCount = todayAppointments.filter((a) => a.status === 'in_progress').length;
  const completedCount = todayAppointments.filter((a) => a.status === 'completed').length;
  const totalSessions = todayAppointments.length;

  // Total planned distance and transit
  const totalDistanceKm = todayAppointments
    .reduce((acc, apt) => acc + (apt.distanceFromPrevKm || 2.5), 0)
    .toFixed(1);

  const totalTransitMinutes = todayAppointments.reduce(
    (acc, apt) => acc + (apt.transitTimeMinutes || 15),
    0
  );

  // Dynamic access alerts for scheduled patients today
  const accessAlerts = todayAppointments
    .map((apt) => {
      const patient = patients.find((p) => p.id === apt.patientId);
      if (patient && patient.accessNotes) {
        return {
          id: `alert-${apt.id}`,
          patientName: patient.name,
          address: patient.address || apt.address,
          notes: patient.accessNotes
        };
      }
      return null;
    })
    .filter(Boolean);

  // Dynamic modality distribution calculated from real appointments
  const modalityStats = useMemo(() => {
    if (!doctorScopedAppointments || doctorScopedAppointments.length === 0) return [];

    const counts = {};
    doctorScopedAppointments.forEach((apt) => {
      const modality = apt.type || apt.therapyType || 'Atendimento Geral';
      counts[modality] = (counts[modality] || 0) + 1;
    });

    const total = doctorScopedAppointments.length;
    const colors = ['#0284c7', '#9333ea', '#d97706', '#059669', '#e11d48', '#4f46e5'];

    return Object.entries(counts)
      .map(([name, count], index) => {
        const percentage = Math.round((count / total) * 100);
        return {
          name,
          percentage,
          count,
          color: colors[index % colors.length]
        };
      })
      .sort((a, b) => b.percentage - a.percentage);
  }, [doctorScopedAppointments]);

  const handleCompleteWithCelebration = (aptId) => {
    onUpdateAppointmentStatus(aptId, 'completed');
    confetti({
      particleCount: 80,
      spread: 70,
      origin: { y: 0.6 }
    });
  };

  const getStatusBadge = (status) => {
    switch (status) {
      case 'waiting':
        return <span className="badge badge-waiting"><span className="badge-dot"></span>A Caminho do Domicílio</span>;
      case 'in_progress':
        return <span className="badge badge-in_progress"><span className="badge-dot"></span>Na Residência (Em Atendimento)</span>;
      case 'completed':
        return <span className="badge badge-completed"><span className="badge-dot"></span>Sessão Concluída</span>;
      case 'cancelled':
        return <span className="badge badge-cancelled"><span className="badge-dot"></span>Cancelada / Reagendada</span>;
      default:
        return <span className="badge badge-scheduled"><span className="badge-dot"></span>Programada na Rota</span>;
    }
  };

  const getOriginBadge = (apt) => {
    const origin = getAppointmentOrigin(apt);
    if (origin === 'scale') {
      return (
        <span
          className="badge"
          style={{
            background: 'rgba(13, 148, 136, 0.12)',
            color: '#0f766e',
            border: '1px solid rgba(13, 148, 136, 0.35)',
            fontWeight: 700,
            fontSize: '0.7rem'
          }}
          title="Atendimento originado da Escala Clínica planejada"
        >
          Escala Clínica
        </span>
      );
    }
    return (
      <span
        className="badge"
        style={{
          background: 'rgba(245, 158, 11, 0.14)',
          color: '#b45309',
          border: '1px solid rgba(245, 158, 11, 0.38)',
          fontWeight: 700,
          fontSize: '0.7rem'
        }}
        title="Atendimento avulso fora da escala fixa"
      >
        Avulso
      </span>
    );
  };

  return (
    <div className="dashboard-container">
      {/* Welcome Banner */}
      <div className="welcome-banner">
        <div className="welcome-text">
          <h1>Roteiro Domiciliar: {activeDoctor?.name || 'Central Operacional'}</h1>
          <p>
            {totalSessions > 0 ? (
              <>
                Você possui <strong>{totalSessions} sessões domiciliares</strong> programadas hoje. Rota estimada em <strong>{totalDistanceKm} km</strong> de deslocamento urbano estimado.
              </>
            ) : (
              <>
                Você não possui atendimentos domiciliares agendados para hoje. Roteiro livre e disponível para novos atendimentos.
              </>
            )}
          </p>
        </div>
        <div className="welcome-badge-date">
          <Navigation size={15} />
          <span>Central Operacional • Grande Vitória (ES)</span>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">Sessões Domiciliares</span>
            <div className="kpi-icon-box" style={{ background: 'var(--primary-subtle)', color: 'var(--primary)' }}>
              <Home size={20} />
            </div>
          </div>
          <div className="kpi-value">{totalSessions}</div>
          <div className="kpi-trend" style={{ background: 'var(--primary-subtle)', color: 'var(--primary)' }}>
            {totalSessions > 0 ? 'Roteiro 100% otimizado' : 'Sem agendamentos hoje'}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">Deslocamento Estimado</span>
            <div className="kpi-icon-box" style={{ background: 'var(--info-subtle)', color: 'var(--info)' }}>
              <Compass size={20} />
            </div>
          </div>
          <div className="kpi-value">{totalDistanceKm} <span style={{ fontSize: '1rem' }}>km</span></div>
          <div className="kpi-trend" style={{ background: 'var(--info-subtle)', color: 'var(--info)' }}>
            {totalSessions > 0 ? `~${totalTransitMinutes} min em trânsito` : '0.0 km de deslocamento'}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">Em Atendimento no Domicílio</span>
            <div className="kpi-icon-box" style={{ background: 'var(--warning-subtle)', color: 'var(--warning)' }}>
              <Play size={20} />
            </div>
          </div>
          <div className="kpi-value">{inProgressCount}</div>
          <div className="kpi-trend" style={{ background: 'var(--warning-subtle)', color: 'var(--warning)' }}>
            {inProgressCount > 0 ? 'Check-in ativo' : 'Aguardando início de rota'}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">Sessões Concluídas</span>
            <div className="kpi-icon-box" style={{ background: 'var(--success-subtle)', color: 'var(--success)' }}>
              <CheckCircle2 size={20} />
            </div>
          </div>
          <div className="kpi-value">{completedCount}</div>
          <div className="kpi-trend" style={{ background: 'var(--success-subtle)', color: 'var(--success)' }}>
            {completedCount > 0 ? 'Finalizadas com sucesso' : 'Nenhuma sessão concluída'}
          </div>
        </div>
      </div>

      {/* Main Grid: Domestic Sessions Route & Alerts */}
      <div className="dashboard-grid">
        {/* Left Column: Domestic Route List */}
        <div>
          <div className="card">
            <div className="section-header" style={{ flexDirection: 'column', alignItems: 'stretch', gap: '0.75rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
                <h2 className="section-title" style={{ margin: 0 }}>
                  <Navigation size={18} color="var(--primary)" />
                  Roteiro de Atendimentos Domiciliares
                </h2>
                <button
                  className="btn btn-outline-primary"
                  style={{ padding: '0.4rem 0.8rem', fontSize: '0.8rem' }}
                  onClick={onOpenNewAppointment}
                >
                  Encaixar Nova Sessão
                </button>
              </div>

              {/* Barra de Navegação e Seleção de Data da Rota */}
              <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '0.5rem',
                background: 'var(--bg-surface-hover)',
                padding: '0.5rem 0.75rem',
                borderRadius: '8px',
                border: '1px solid var(--border-light)'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem' }}
                    onClick={handlePrevDay}
                    title="Dia anterior"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <input
                    type="date"
                    className="form-control"
                    style={{ padding: '0.25rem 0.5rem', fontSize: '0.8rem', width: 'auto', fontWeight: 600 }}
                    value={selectedDate}
                    onChange={(e) => setSelectedDate(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem' }}
                    onClick={handleNextDay}
                    title="Próximo dia"
                  >
                    <ChevronRight size={14} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{
                      padding: '0.25rem 0.6rem',
                      fontSize: '0.75rem',
                      background: selectedDate === realTodayStr ? 'var(--primary)' : 'var(--bg-card)',
                      color: selectedDate === realTodayStr ? '#ffffff' : 'inherit'
                    }}
                    onClick={() => setSelectedDate(realTodayStr)}
                  >
                    Hoje
                  </button>
                </div>

                {/* Atalhos Rápidos para Datas com Atendimentos da Escala */}
                {allDatesWithApts.length > 0 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', overflowX: 'auto', maxWidth: '100%' }}>
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                      Dias c/ escala:
                    </span>
                    {allDatesWithApts.slice(0, 7).map((dStr) => {
                      const countInDate = doctorScopedAppointments.filter((a) => a.date === dStr).length;
                      const isCur = selectedDate === dStr;
                      const [yr, mo, dy] = dStr.split('-');
                      return (
                        <button
                          key={dStr}
                          type="button"
                          className="badge"
                          onClick={() => setSelectedDate(dStr)}
                          style={{
                            cursor: 'pointer',
                            fontSize: '0.7rem',
                            padding: '0.25rem 0.45rem',
                            border: `1px solid ${isCur ? 'var(--primary)' : 'var(--border-light)'}`,
                            background: isCur ? 'var(--primary)' : 'var(--bg-card)',
                            color: isCur ? '#ffffff' : 'var(--text-headline)',
                            fontWeight: isCur ? 700 : 500
                          }}
                        >
                          {dy}/{mo} ({countInDate})
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <div className="queue-list">
              {todayAppointments.length === 0 ? (
                <div className="empty-route-state">
                  <div className="empty-route-icon">
                    <Home size={34} color="var(--primary)" />
                  </div>
                  <h3>Nenhum paciente agendado para sua rota hoje</h3>
                  <p>
                    {activeDoctor?.name && activeDoctor.id !== 'all'
                      ? `O profissional ${activeDoctor.name} ainda não possui atendimentos ou pacientes atribuídos para esta data.`
                      : 'Não há sessões programadas para a equipe na data selecionada.'}
                    {' '}Como esta é uma nova conta ou uma escala em aberto, você pode começar agendando uma nova sessão ou cadastrando um novo paciente.
                  </p>
                  <div className="empty-route-actions">
                    <button className="btn btn-primary" onClick={onOpenNewAppointment}>
                      <CalendarPlus size={15} /> Encaixar Nova Sessão
                    </button>
                    {onOpenNewPatient && (
                      <button className="btn btn-secondary" onClick={onOpenNewPatient}>
                        <UserPlus size={15} /> Cadastrar Paciente
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                todayAppointments.map((apt, index) => {
                  const patient = patients.find((p) => p.id === apt.patientId);
                  const isAttending = apt.status === 'in_progress';
                  const addrTarget = patient?.address || apt.address || 'Vitória - ES';
                  const wazeUrl = buildWazeNavigationUrl({
                    address: addrTarget,
                    latitude: patient?.latitude,
                    longitude: patient?.longitude
                  });
                  const mapsUrl = buildGoogleMapsUrl({
                    address: addrTarget,
                    latitude: patient?.latitude,
                    longitude: patient?.longitude
                  });
                  const familyContacts = extractFamilyContacts(patient);

                  return (
                    <div key={apt.id} style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                      {/* Transit indicator between houses */}
                      {index > 0 && (
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.5rem',
                            fontSize: '0.75rem',
                            color: 'var(--text-muted)',
                            paddingLeft: '1rem',
                            borderLeft: '2px dashed var(--primary-border)',
                            margin: '0.2rem 0 0.2rem 1.5rem'
                          }}
                        >
                          <Car size={14} color="var(--primary)" />
                          <span>
                            Deslocamento previsto: <strong>{apt.distanceFromPrevKm || '3.2'} km</strong> (~{apt.transitTimeMinutes || '16'} min c/ trânsito e buffer)
                          </span>
                        </div>
                      )}

                      <div className={`queue-card ${isAttending ? 'active-attending' : ''}`}>
                        <div className="queue-patient-info">
                          <Avatar
                            src={patient?.avatar}
                            name={patient?.name}
                            size={44}
                            className="queue-patient-avatar"
                          />
                          <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                              <span
                                className="queue-patient-name"
                                style={{ cursor: onOpenPatientRecord ? 'pointer' : 'default' }}
                                onClick={() => onOpenPatientRecord && patient?.id && onOpenPatientRecord(patient.id)}
                                title="Abrir dados do paciente e prontuário"
                              >
                                {patient?.name}
                              </span>
                              {getStatusBadge(apt.status)}
                              {getOriginBadge(apt)}
                            </div>

                            {/* Endereço Clicável -> Abre Waze direto + opção Maps */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.8rem', color: 'var(--primary)', marginTop: '0.25rem', fontWeight: 600, flexWrap: 'wrap' }}>
                              <MapPin size={14} />
                              <a
                                href={wazeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{
                                  color: 'var(--primary)',
                                  fontWeight: 600,
                                  textDecoration: 'none',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '0.35rem'
                                }}
                                title="Clique no endereço para abrir a rota no Waze"
                              >
                                <span style={{ textDecoration: 'underline', textUnderlineOffset: '2px' }}>
                                  {patient?.address || apt.address}
                                </span>
                                <span style={{ fontSize: '0.7rem', padding: '2px 6px', borderRadius: '4px', background: '#0ea5e9', color: '#ffffff', fontWeight: 700 }}>
                                  🚗 Waze
                                </span>
                              </a>
                              <a
                                href={mapsUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{
                                  fontSize: '0.7rem',
                                  padding: '2px 6px',
                                  borderRadius: '4px',
                                  background: 'var(--primary-subtle)',
                                  color: 'var(--primary)',
                                  fontWeight: 700,
                                  textDecoration: 'none'
                                }}
                                title="Abrir também no Google Maps"
                              >
                                Maps ↗
                              </a>
                            </div>

                            <div className="queue-meta" style={{ flexWrap: 'wrap' }}>
                              <span className="queue-time">
                                <Clock size={12} /> {apt.time} ({apt.durationMinutes || 45} min)
                              </span>
                              <span>• {apt.type}</span>
                              {familyContacts.length > 0 && (
                                <span style={{ color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: '0.3rem', flexWrap: 'wrap' }}>
                                  • {familyContacts[0].role}: <strong>{familyContacts[0].name}</strong>
                                  {familyContacts[0].phone && (
                                    <a
                                      href={buildWhatsAppUrl(familyContacts[0].phone)}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      style={{ color: '#059669', fontWeight: 700, textDecoration: 'none' }}
                                      title="Chamar familiar no WhatsApp"
                                    >
                                      ({familyContacts[0].phone})
                                    </a>
                                  )}
                                </span>
                              )}
                            </div>

                            {patient?.accessNotes && (
                              <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontStyle: 'italic', marginTop: '0.2rem' }}>
                                Acesso: {patient.accessNotes}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="queue-actions" style={{ flexDirection: 'column', alignItems: 'flex-end', gap: '0.4rem' }}>
                          {apt.status !== 'in_progress' && apt.status !== 'completed' ? (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                              {onRescheduleAppointment && apt.status !== 'cancelled' && (
                                <button
                                  type="button"
                                  className="btn btn-secondary"
                                  style={{ padding: '0.42rem 0.7rem', fontSize: '0.76rem', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}
                                  onClick={() => onRescheduleAppointment(apt)}
                                  title="Remarcar data ou horário deste atendimento"
                                >
                                  <CalendarClock size={14} /> Remarcar
                                </button>
                              )}
                              <button
                                className="btn btn-primary"
                                style={{ padding: '0.45rem 0.85rem', fontSize: '0.78rem' }}
                                onClick={() => onUpdateAppointmentStatus(apt.id, 'in_progress')}
                              >
                                <CheckCircle2 size={14} /> Fazer Check-in no Domicílio
                              </button>
                            </div>
                          ) : apt.status === 'in_progress' ? (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                              <span
                                style={{
                                  fontSize: '0.78rem',
                                  fontWeight: 700,
                                  color: '#059669',
                                  background: '#ecfdf5',
                                  border: '1px solid #a7f3d0',
                                  padding: '0.35rem 0.65rem',
                                  borderRadius: '6px',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '0.35rem'
                                }}
                              >
                                <CheckCircle2 size={13} color="#059669" /> Presença Confirmada
                              </span>
                              {onRescheduleAppointment && (
                                <button
                                  type="button"
                                  className="btn btn-secondary"
                                  style={{ padding: '0.42rem 0.7rem', fontSize: '0.76rem', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}
                                  onClick={() => onRescheduleAppointment(apt)}
                                  title="Remarcar data ou horário deste atendimento"
                                >
                                  <CalendarClock size={14} /> Remarcar
                                </button>
                              )}
                              <button
                                className="btn btn-primary"
                                style={{
                                  padding: '0.45rem 0.85rem',
                                  fontSize: '0.78rem',
                                  background: '#059669',
                                  borderColor: '#059669',
                                  color: '#ffffff',
                                  fontWeight: 700
                                }}
                                onClick={() => handleCompleteWithCelebration(apt.id)}
                                title="Finalizar atendimento e registrar conclusão da sessão"
                              >
                                <CheckCircle2 size={14} /> Concluir Sessão
                              </button>
                            </div>
                          ) : (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                              <span
                                style={{
                                  fontSize: '0.78rem',
                                  fontWeight: 700,
                                  color: '#059669',
                                  background: '#ecfdf5',
                                  border: '1px solid #a7f3d0',
                                  padding: '0.35rem 0.65rem',
                                  borderRadius: '6px',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '0.35rem'
                                }}
                              >
                                <CheckCircle2 size={13} color="#059669" /> Sessão Concluída
                              </span>
                              {onOpenVoiceEvolution && (
                                <button
                                  className="btn btn-secondary"
                                  style={{
                                    padding: '0.25rem 0.55rem',
                                    fontSize: '0.72rem',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '0.3rem',
                                    marginLeft: '0.4rem'
                                  }}
                                  onClick={() => onOpenVoiceEvolution(apt)}
                                  title="Ver ou gravar evolução clínica por voz"
                                >
                                  <Mic size={12} /> {evolutions.some(e => e.appointmentId === apt.id) ? 'Ver Evolução' : 'Gravar Áudio'}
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
            </div>
          </div>
        </div>

        {/* Right Column: Home Care Logistics & Alerts */}
        <div>
          {/* Care Team & Home Alerts */}
          <div className="card" style={{ marginBottom: '1.5rem' }}>
            <div className="section-header">
              <h2 className="section-title">
                <ShieldAlert size={18} color="var(--danger)" />
                Alertas da Atenção Domiciliar
              </h2>
              <span className="badge badge-waiting">
                {accessAlerts.length} {accessAlerts.length === 1 ? 'Aviso de Acesso' : 'Avisos de Acesso'}
              </span>
            </div>

            {accessAlerts.length === 0 ? (
              <div className="alert-card-item alert-info-soft" style={{ background: 'var(--bg-subtle)' }}>
                <CheckCircle2 size={18} color="var(--success)" style={{ flexShrink: 0 }} />
                <div>
                  <strong>Nenhuma restrição predial pendente</strong>
                  <p style={{ marginTop: '0.2rem', fontSize: '0.78rem' }}>
                    Não há instruções de portaria, interfone ou restrições de acesso pendentes para sua rota hoje.
                  </p>
                </div>
              </div>
            ) : (
              accessAlerts.map((alert, idx) => (
                <div
                  key={alert.id}
                  className={`alert-card-item ${idx % 2 === 0 ? 'alert-danger-soft' : 'alert-warning-soft'}`}
                >
                  <AlertCircle size={20} style={{ flexShrink: 0 }} />
                  <div>
                    <strong>Acesso Residencial: {alert.patientName}</strong>
                    <p style={{ marginTop: '0.2rem', fontSize: '0.78rem' }}>
                      {alert.notes}
                    </p>
                  </div>
                </div>
              ))
            )}

            <div className="alert-card-item alert-info-soft">
              <Compass size={20} style={{ flexShrink: 0 }} />
              <div>
                <strong>Otimizador de Rotas Ativo</strong>
                <p style={{ marginTop: '0.2rem', fontSize: '0.78rem' }}>
                  Janelas de trânsito calculadas automaticamente com velocidade média urbana de 30 km/h e 10 min de margem para estacionamento e acesso.
                </p>
              </div>
            </div>
          </div>

          {/* Modalidades de Atendimento Domiciliar */}
          <div className="card">
            <div className="section-header">
              <h2 className="section-title">
                <Home size={18} color="var(--accent)" />
                Distribuição Operacional por Modalidade
              </h2>
            </div>

            {modalityStats.length > 0 ? (
              modalityStats.map((item) => (
                <div key={item.name} className="specialty-row">
                  <div className="specialty-meta">
                    <span>{item.name}</span>
                    <span style={{ color: item.color }}>{item.percentage}%</span>
                  </div>
                  <div className="specialty-bar-track">
                    <div
                      className="specialty-bar-fill"
                      style={{ width: `${item.percentage}%`, background: item.color }}
                    ></div>
                  </div>
                </div>
              ))
            ) : (
              <div style={{ textAlign: 'center', padding: '1.5rem', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                <p style={{ margin: 0, fontWeight: 500 }}>Nenhum atendimento registrado no momento.</p>
                <span style={{ fontSize: '0.78rem', display: 'block', marginTop: '0.3rem' }}>
                  A distribuição será calculada automaticamente conforme novas sessões forem agendadas.
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
