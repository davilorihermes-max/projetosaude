// src/lib/appointmentOrigin.js

/**
 * Identifica se um atendimento foi originado da Escala Clínica planejada
 * ou se trata de um atendimento avulso.
 */
export function isScaleAppointment(apt) {
  if (!apt) return false;
  return (
    apt?.origin === 'scale' ||
    Boolean(apt?.isPlannedScale) ||
    String(apt?.id || '').startsWith('apt-plan-') ||
    /\[ESCALA\]|Plano Terapêutico:|Escala Mensal|escala mensal automatizada/i.test(
      `${apt?.notes || ''} ${apt?.accessNotes || ''}`
    )
  );
}

/**
 * Retorna a origem normalizada do atendimento: 'scale' ou 'adhoc'.
 */
export function getAppointmentOrigin(apt) {
  return isScaleAppointment(apt) ? 'scale' : 'adhoc';
}
