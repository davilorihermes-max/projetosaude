// src/components/Header.jsx
import React from 'react';
import { Search, Bell, Plus, UserPlus, CalendarPlus, UserCheck, KeyRound, ShieldCheck, X } from 'lucide-react';
import './Header.css';
import Avatar from './Avatar';

export default function Header({
  searchQuery,
  setSearchQuery,
  selectedDoctorId,
  setSelectedDoctorId,
  isTherapistRestricted = false,
  isSecretary = false,
  activeDoctor = null,
  doctors = [],
  onOpenNewAppointment,
  onOpenNewPatient,
  onOpenNotifications,
  unreadCount = 2,
  currentUser,
  onOpenLoginModal,
  onOpenProfileModal,
  onOpenNewProfessional
}) {
  const uniqueDoctors = doctors.filter((doc, idx, arr) => {
    const key = doc.email ? doc.email.toLowerCase().trim() : doc.id;
    return arr.findIndex((d) => (d.email ? d.email.toLowerCase().trim() : d.id) === key) === idx;
  });
  return (
    <header className="header-container">
      <div className="header-left">
        <div className="search-box">
          <Search size={18} className="search-icon" />
          <input
            type="text"
            className="search-input"
            placeholder={
              isTherapistRestricted
                ? 'Buscar entre seus pacientes, endereço ou bairro...'
                : 'Buscar por paciente, endereço residencial, CPF ou bairro...'
            }
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            disabled={!currentUser}
          />
          {searchQuery && (
            <button
              type="button"
              className="search-clear-btn"
              onClick={() => setSearchQuery('')}
              title="Limpar busca"
              style={{
                background: 'transparent',
                border: 'none',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                padding: '0 6px',
                color: 'var(--text-muted)'
              }}
            >
              <X size={15} />
            </button>
          )}
        </div>
      </div>

      <div className="header-right">
        {/* JWT Auth Status & Profile Button */}
        <button
          className="btn btn-secondary auth-session-btn"
          onClick={() => {
            if (currentUser && onOpenProfileModal) {
              onOpenProfileModal();
            } else if (onOpenLoginModal) {
              onOpenLoginModal();
            }
          }}
          title={currentUser ? "Meu Perfil Profissional" : "Entrar ou Criar Perfil"}
        >
          {currentUser ? (
            <Avatar src={currentUser.avatar} name={currentUser.name} size={18} />
          ) : (
            <KeyRound size={15} color="var(--primary)" />
          )}
          <span className="auth-btn-label">
            {currentUser ? (currentUser.name || 'Perfil').split(' ')[0] : 'Entrar'}
          </span>
        </button>

        {currentUser && (
          isSecretary ? (
            <div
              className="doctor-select-wrapper secretary-select-wrapper"
              title="Modo Secretária: escolha em nome de qual profissional deseja operar"
            >
              <span className="secretary-mode-badge">Secretária</span>
              <span className="doctor-select-label secretary-select-label">Operando em nome de:</span>
              <select
                className="doctor-select secretary-select"
                value={selectedDoctorId}
                onChange={(e) => setSelectedDoctorId(e.target.value)}
              >
                <option value="all">Toda a Equipe</option>
                {uniqueDoctors.map((doc) => (
                  <option key={doc.id} value={doc.id}>
                    {doc.name} • {doc.profession || 'Especialista'} ({doc.councilNumber || doc.crm || doc.specialty})
                  </option>
                ))}
              </select>
            </div>
          ) : isTherapistRestricted ? (
            <div
              className="doctor-select-wrapper"
              title="Visualização restrita aos seus pacientes e à sua própria rota"
            >
              <ShieldCheck size={16} color="var(--primary)" />
              <span className="doctor-select-label">Meus Pacientes:</span>
              <span
                style={{
                  fontSize: '0.82rem',
                  fontWeight: 700,
                  color: 'var(--text-headline)',
                  whiteSpace: 'nowrap'
                }}
              >
                {activeDoctor?.name || currentUser?.name || 'Terapeuta'}
              </span>
            </div>
          ) : (
            <div className="doctor-select-wrapper">
              <UserCheck size={16} color="var(--primary)" />
              <span className="doctor-select-label">Profissional em Rota:</span>
              <select
                className="doctor-select"
                value={selectedDoctorId}
                onChange={(e) => setSelectedDoctorId(e.target.value)}
              >
                <option value="all">Toda a Equipe Multidisciplinar</option>
                {uniqueDoctors.map((doc) => (
                  <option key={doc.id} value={doc.id}>
                    {doc.name} • {doc.profession || 'Especialista'} ({doc.councilNumber || doc.crm || doc.specialty})
                  </option>
                ))}
              </select>
            </div>
          )
        )}

        <button
          className="btn-icon notifications-btn"
          onClick={onOpenNotifications}
          title="Notificações Operacionais e Alertas"
        >
          <Bell size={19} />
          {unreadCount > 0 && <span className="notification-badge">{unreadCount}</span>}
        </button>

        {currentUser && (
          <div className="action-buttons">
            {onOpenNewProfessional && (
              <button className="btn btn-secondary action-btn-compact" onClick={onOpenNewProfessional} title="Cadastrar Novo Profissional de Saúde">
                <UserCheck size={16} color="var(--primary)" />
                <span className="btn-label-desktop">Novo Profissional</span>
                <span className="btn-label-mobile">Profissional</span>
              </button>
            )}
            <button className="btn btn-secondary action-btn-compact" onClick={onOpenNewPatient} title="Cadastrar Novo Paciente">
              <UserPlus size={16} />
              <span className="btn-label-desktop">Novo Paciente</span>
              <span className="btn-label-mobile">Paciente</span>
            </button>
            <button className="btn btn-primary action-btn-compact" onClick={onOpenNewAppointment} title="Agendar Nova Sessão Domiciliar">
              <CalendarPlus size={16} />
              <span className="btn-label-desktop">Nova Sessão Domiciliar</span>
              <span className="btn-label-mobile">Sessão</span>
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
