export interface Coordinates {
  latitude: number;
  longitude: number;
  city?: string;
  matched?: string;
  formattedAddress?: string;
  source?: string;
}

export interface LocationInput {
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  coordinates?: {
    latitude?: number | null;
    longitude?: number | null;
  } | null;
}

export interface FamilyContactItem {
  id: string;
  role: string;
  name: string;
  phone: string;
  whatsappUrl: string | null;
  telUrl: string | null;
}

export interface CareTeamContactItem {
  id: string;
  name: string;
  profession: string;
  specialty: string;
  councilNumber: string;
  phone: string;
  email: string;
  avatar: string | null;
  color: string;
  whatsappUrl: string | null;
  telUrl: string | null;
}

export declare const CITY_COORDINATES_MAP: Record<string, Coordinates>;
export declare const ALL_PRESET_LOCATIONS: Record<string, Coordinates>;

export declare function resolveAddressCoordinates(addressText: string): Promise<Coordinates>;
export declare function buildWazeNavigationUrl(location?: LocationInput | string): string;
export declare function buildGoogleMapsUrl(location?: LocationInput | string): string;
export declare function formatPhoneDisplay(value?: string): string;
export declare function buildWhatsAppUrl(phone?: string, message?: string): string | null;
export declare function buildTelUrl(phone?: string): string | null;
export declare function extractFamilyContacts(patient?: any): FamilyContactItem[];
export declare function resolveCareTeamContacts(patient?: any, doctors?: any[], appointments?: any[]): CareTeamContactItem[];
