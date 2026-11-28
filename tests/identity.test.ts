import { describe, expect, it } from 'vitest';
import { guessIdentity, nameFromTitle } from '../src/onboard/identity';

const venues = [['Location', 'Capacity', 'Address'], ['Macky Auditorium', '2036', '1595 Pleasant St, Boulder, CO 80302'], ['Boulder Theater', '850', '2032 14th St, Boulder, CO 80302']];
const sched = [['Screening ID', 'Title'], ['S-1', 'Opening Night']];

describe('festival name and city from files', () => {
  it('reads both from Google Sheets style file names and venue addresses', () => {
    const g = guessIdentity([
      { name: 'Sundance 2027 Boulder - Usher data - Venue list.csv', table: venues },
      { name: 'Sundance 2027 Boulder - Usher data - Screening schedule.csv', table: sched },
    ]);
    expect(g).toEqual({ name: 'Sundance 2027', city: 'Boulder' });
  });
  it('reads a workbook file name', () => {
    expect(nameFromTitle('harbor-lights-festival-data')).toBe('Harbor Lights Festival');
    expect(guessIdentity([{ name: 'x - Venues.csv', table: venues }], 'sundance-2027-boulder-usher-data').name).toBe('Sundance 2027');
  });
  it('says nothing when plain files carry no name', () => {
    const g = guessIdentity([{ name: 'venue-list.csv', table: [['Location', 'Address'], ['Hall', '2201 N Kedzie Ave']] }, { name: 'screening-schedule.csv', table: sched }]);
    expect(g).toEqual({ name: undefined, city: undefined });
  });
  it('finds a festival name written in the cells', () => {
    const t = [['Topic', 'Details'], ['Welcome', 'Welcome to the Prairie Light Film Festival'], ['Bags', 'Prairie Light Film Festival allows small bags']];
    expect(guessIdentity([{ name: 'handbook.csv', table: t }]).name).toBe('Prairie Light Film Festival');
  });
});
