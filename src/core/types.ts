// Core data model for the festival. Everything the agent reads lives here.
// The prototype uses only made-up people (proposal guardrail: Privacy).

/** Festival day, counted from 1. Festivals can run any number of days (up to 31). */
export type DayNumber = number;
export const MAX_DAYS = 31;
/** The festival's day numbers in order, from its dates. */
export const festivalDays = (f: { dates: Record<number, string> }): DayNumber[] => Object.keys(f.dates).map(Number).filter(n => n >= 1).sort((a, b) => a - b);

export interface Venue {
  id: string;
  name: string;
  capacity: number;
  address: string;
  /** Screens or rooms inside the venue, each with its own seats. */
  rooms?: Room[];
  /** Where it is, for the map (WGS84). */
  lat?: number;
  lng?: number;
  /** Neighbourhood, e.g. "Downtown" or "CU Boulder campus". */
  area?: string;
  /** What the festival uses it for, e.g. "Premieres" or "Festival hub". */
  use?: string;
}

export interface Room { name: string; capacity: number }

/** Minutes to travel between two venues, door to door. */
export type TravelMatrix = Record<string, Record<string, number>>;

export interface Film {
  id: string;
  title: string;
  director: string;
  runtimeMin: number;
  section: string;
  /** Person ids of featured filmmakers attached to the film. */
  filmmakerIds: string[];
}

export type EventKind = 'screening' | 'qa' | 'panel' | 'market' | 'activity';

/** Access flags beyond the event kind. */
export type EventRestriction = 'press_only' | 'industry_only' | 'vip_only';

export interface FestivalEvent {
  id: string;
  kind: EventKind;
  title: string;
  venueId: string;
  day: DayNumber;
  /** ISO local datetime, e.g. 2027-04-15T18:30 */
  start: string;
  end: string;
  filmId?: string;
  /** Guests (filmmakers, panelists, moderators) booked to appear. */
  guestIds: string[];
  restriction?: EventRestriction;
  status: 'scheduled' | 'cancelled';
  /** Screen or room inside the venue, if the venue has several. */
  room?: string;
  /** Box office: seats sold, and seats held back for guests, press and sponsors. */
  seatsSold?: number;
  seatsHeld?: number;
}

export type PersonRole =
  | 'festival_staff'
  | 'volunteer'
  | 'guest'
  | 'attendee'
  | 'industry'
  | 'press';

export type Channel = 'app_push' | 'email' | 'sms' | 'website' | 'volunteer_brief';

export interface Person {
  id: string;
  name: string;
  role: PersonRole;
  email: string;
  /** Mobile number for SMS, if given. */
  phone?: string;
  /** Channels this person has opted in to. */
  channels: Channel[];
  /** Volunteers and staff: their job, e.g. "door", "usher", "projection". */
  staffRole?: string;
  /** Opted in to crowd tracking via check-in scans. */
  crowdOptIn: boolean;
  /** Guests: when they arrive in town and leave (ISO local datetime), and how. */
  arrives?: string;
  departs?: string;
  travelNote?: string;
  /** Volunteers: what they can do (e.g. "projection", "Spanish") and the days they can work. */
  skills?: string[];
  availableDays?: DayNumber[];
}

/**
 * The 10 pass types, modeled on the Tribeca badge.
 * Passes: day_pass, single_ticket, three_day, vip
 * Badges: industry, press, panelist, featured_filmmaker, volunteer, festival_staff
 */
export type PassType =
  | 'day_pass'
  | 'single_ticket'
  | 'three_day'
  | 'vip'
  | 'industry'
  | 'press'
  | 'panelist'
  | 'featured_filmmaker'
  | 'volunteer'
  | 'festival_staff';

export interface Pass {
  id: string;
  personId: string;
  type: PassType;
  /** Day passes are valid on one day; others on every day they list. */
  validDays: DayNumber[];
}

/** An extra ticket for one event, linked to the same person and QR. */
export interface Ticket {
  id: string;
  personId: string;
  eventId: string;
  /** e.g. "General", "Student", "Member", "Comp". */
  type?: string;
  /** What the holder paid, in dollars. */
  price?: number;
}

/** A volunteer or staff shift at a venue. */
export interface Shift {
  id: string;
  personId: string;
  venueId: string;
  day: DayNumber;
  start: string;
  end: string;
  task: string;
}

/** An event a person saved to their itinerary in the app (activity booking). */
export interface Booking {
  personId: string;
  eventId: string;
}

/**
 * Someone arriving at the festival on a day, from a QR scan at any venue
 * entrance. The first scan of a day is the arrival; later ones are re-entries.
 */
export interface Arrival {
  id: string;
  /** A person id, or a vendor id such as v-print. */
  personId: string;
  kind: 'attendee' | 'guest' | 'vendor' | 'staff' | 'organizer';
  day: DayNumber;
  venueId: string;
  at: string;
  /** Who scanned them in. */
  by: string;
  reentry: boolean;
}

export interface CheckIn {
  id: string;
  personId: string;
  eventId: string;
  at: string;
  allowed: boolean;
}

/** An official document the agent may quote from. Never generated. */
export interface OfficialDoc {
  id: string;
  title: string;
  /** Plain text, split into sections the agent can cite. */
  sections: { heading: string; body: string }[];
}

export interface Festival {
  name: string;
  dates: Record<DayNumber, string>; // ISO date per festival day
  venues: Venue[];
  /** Minutes between venues by the quickest way: what plans and clash checks use. */
  travel: TravelMatrix;
  /** Walking minutes between venues, when the festival's travel tab has a walk grid. */
  walk?: TravelMatrix;
  /** Shuttle minutes (wait and loading included), when the travel tab has a shuttle grid. */
  shuttle?: TravelMatrix;
  films: Film[];
  events: FestivalEvent[];
  people: Person[];
  passes: Pass[];
  tickets: Ticket[];
  shifts: Shift[];
  bookings: Booking[];
  checkIns: CheckIn[];
  /** Who arrived on site each day. Filled by scans only, never by hand. */
  arrivals?: Arrival[];
  docs: OfficialDoc[];
}
