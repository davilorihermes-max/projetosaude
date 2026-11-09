import { describe, it, expect } from 'vitest';
import {
  resolveAddressCoordinates,
  ALL_PRESET_LOCATIONS,
  CITY_COORDINATES_MAP,
  buildWazeNavigationUrl,
  buildGoogleMapsUrl,
  extractFamilyContacts,
  resolveCareTeamContacts,
  formatPhoneDisplay
} from '../src/services/geocodingService.js';
import {
  calculateHaversineDistance,
  evaluateScheduleViability
} from '../src/services/scheduler-engine.js';

describe('Universal Geocoding & Nationwide Routing', () => {
  it('deve resolver coordenadas para Curitiba - PR', async () => {
    const coords = await resolveAddressCoordinates('Av. do Batel, 1500 - Batel, Curitiba - PR');
    expect(coords.latitude).toBeCloseTo(-25.44, 1);
    expect(coords.longitude).toBeCloseTo(-49.28, 1);
  });

  it('deve resolver coordenadas para Rio de Janeiro - RJ', async () => {
    const coords = await resolveAddressCoordinates('Av. Atlântica, 1500 - Copacabana, Rio de Janeiro - RJ');
    expect(coords.latitude).toBeCloseTo(-22.97, 1);
    expect(coords.longitude).toBeCloseTo(-43.18, 1);
  });

  it('deve resolver coordenadas para Belo Horizonte - MG', async () => {
    const coords = await resolveAddressCoordinates('Rua da Bahia, 1800 - Lourdes, Belo Horizonte - MG');
    expect(coords.latitude).toBeCloseTo(-19.92, 1);
    expect(coords.longitude).toBeCloseTo(-43.94, 1);
  });

  it('deve resolver coordenadas para Brasília - DF', async () => {
    const coords = await resolveAddressCoordinates('SHCS EQS 208 - Asa Sul, Brasília - DF');
    expect(coords.latitude).toBeCloseTo(-15.81, 1);
    expect(coords.longitude).toBeCloseTo(-47.90, 1);
  });

  it('deve calcular rota urbana viável dentro de Curitiba', () => {
    // Batel (-25.4428, -49.2889) até Água Verde (-25.4522, -49.2819) (~1.2 km)
    const distanceKm = calculateHaversineDistance(-25.4428, -49.2889, -25.4522, -49.2819);
    expect(distanceKm).toBeGreaterThan(0.8);
    expect(distanceKm).toBeLessThan(2.0);

    const baseCuritiba = { latitude: -25.4428, longitude: -49.2889 };
    const patientCuritiba = { latitude: -25.4522, longitude: -49.2819 };

    const proposedTime = new Date('2026-10-20T10:00:00.000Z');
    const report = evaluateScheduleViability(
      proposedTime,
      45,
      patientCuritiba,
      [],
      baseCuritiba
    );

    expect(report.viable).toBe(true);
    expect(report.distanceKm).toBe(distanceKm);
    expect(report.transitTimeMinutes).toBeLessThan(30);
  });

  it('deve calcular rota urbana viável dentro do Rio de Janeiro', () => {
    // Copacabana (-22.9711, -43.1825) até Ipanema (-22.9844, -43.2003) (~2.3 km)
    const distanceKm = calculateHaversineDistance(-22.9711, -43.1825, -22.9844, -43.2003);
    expect(distanceKm).toBeGreaterThan(1.5);
    expect(distanceKm).toBeLessThan(3.5);

    const baseRio = { latitude: -22.9711, longitude: -43.1825 };
    const patientRio = { latitude: -22.9844, longitude: -43.2003 };

    const proposedTime = new Date('2026-10-20T14:00:00.000Z');
    const report = evaluateScheduleViability(
      proposedTime,
      50,
      patientRio,
      [],
      baseRio
    );

    expect(report.viable).toBe(true);
    expect(report.distanceKm).toBe(distanceKm);
    expect(report.transitTimeMinutes).toBeLessThan(30);
  });

  it('deve gerar link direto do Waze com navigate=yes a partir do endereço e coordenadas do paciente', () => {
    const wazeWithCoords = buildWazeNavigationUrl({
      address: 'Rua Aleixo Netto, 1150 - Praia do Canto, Vitória - ES',
      latitude: -20.3012,
      longitude: -40.2925
    });
    expect(wazeWithCoords).toContain('https://waze.com/ul?');
    expect(wazeWithCoords).toContain('navigate=yes');
    expect(wazeWithCoords).toContain('ll=-20.3012,-40.2925');

    const wazeAddressOnly = buildWazeNavigationUrl('Av. Dante Michelini, 2400 - Mata da Praia, Vitória - ES');
    expect(wazeAddressOnly).toContain('https://waze.com/ul?q=');
    expect(wazeAddressOnly).toContain('navigate=yes');

    const mapsUrl = buildGoogleMapsUrl({
      address: 'Rua Aleixo Netto, 1150 - Praia do Canto, Vitória - ES',
      latitude: -20.3012,
      longitude: -40.2925
    });
    expect(mapsUrl).toContain('https://www.google.com/maps/search/?api=1&query=');
  });

  it('deve extrair contatos familiares (Mãe, Pai e Familiar/Responsável) da ficha do paciente', () => {
    const childPatient = {
      id: 'pat-child-1',
      name: 'Pedro Henrique',
      age: 7,
      motherName: 'Camila Oliveira',
      motherPhone: '(27) 99811-2233',
      fatherName: 'Marcelo Oliveira',
      fatherPhone: '(27) 99722-3344',
      caregiver: 'Avó Helena',
      caregiverPhone: '(27) 99633-4455'
    };

    const contacts = extractFamilyContacts(childPatient);
    expect(contacts).toHaveLength(3);
    expect(contacts[0]).toMatchObject({
      id: 'mother',
      role: 'Mãe',
      name: 'Camila Oliveira',
      phone: '(27) 99811-2233',
      whatsappUrl: 'https://wa.me/5527998112233',
      telUrl: 'tel:27998112233'
    });
    expect(contacts[1]).toMatchObject({
      id: 'father',
      role: 'Pai',
      name: 'Marcelo Oliveira',
      phone: '(27) 99722-3344',
      whatsappUrl: 'https://wa.me/5527997223344',
      telUrl: 'tel:27997223344'
    });
    expect(contacts[2]).toMatchObject({
      id: 'caregiver',
      role: 'Familiar / Cuidador(a)',
      name: 'Avó Helena',
      phone: '(27) 99633-4455',
      whatsappUrl: 'https://wa.me/5527996334455',
      telUrl: 'tel:27996334455'
    });
  });

  it('deve extrair telefone embutido quando caregiver estiver em formato legado "Nome - (27) 99999-8888"', () => {
    const legacyPatient = {
      id: 'pat-legacy',
      name: 'Sr. Antônio',
      caregiver: ' Cláudia (Filha) - (27) 99812-3456'
    };

    const contacts = extractFamilyContacts(legacyPatient);
    expect(contacts).toHaveLength(1);
    expect(contacts[0].name).toBe('Cláudia (Filha)');
    expect(contacts[0].phone).toBe('(27) 99812-3456');
  });

  it('deve resolver todos os membros da equipe (Care Team) que atendem o paciente com seus respectivos telefones', () => {
    const doctors = [
      {
        id: 'prof-es-1',
        name: 'Dra. Sabrina Prado Lucas',
        profession: 'Fisioterapia',
        specialty: 'Fisioterapia Motora, Fisioterapia Respiratória',
        phone: '(27) 99842-1101'
      },
      {
        id: 'prof-es-2',
        name: 'Dra. Beatriz Vianna',
        profession: 'Fonoaudiologia',
        specialty: 'Fonoaudiologia',
        phone: '(27) 99842-1102'
      }
    ];

    const patient = {
      id: 'pat-es-1',
      name: 'Enzo Gabriel',
      careTeamProfessionalIds: ['prof-es-1', 'prof-es-2']
    };

    const teamContacts = resolveCareTeamContacts(patient, doctors, []);
    expect(teamContacts).toHaveLength(2);
    expect(teamContacts[0].name).toBe('Dra. Sabrina Prado Lucas');
    expect(teamContacts[0].phone).toBe('(27) 99842-1101');
    expect(teamContacts[0].whatsappUrl).toContain('https://wa.me/5527998421101');
    expect(teamContacts[0].telUrl).toBe('tel:27998421101');
    expect(teamContacts[1].name).toBe('Dra. Beatriz Vianna');
    expect(teamContacts[1].phone).toBe('(27) 99842-1102');
    expect(formatPhoneDisplay('27998421101')).toBe('(27) 99842-1101');
  });
});
