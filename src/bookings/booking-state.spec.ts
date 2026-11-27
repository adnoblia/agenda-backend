import { canTransition, holdIsLive, occupies, type BookingStatus } from './booking-state.js';

describe('booking state machine', () => {
  it.each<[BookingStatus, BookingStatus]>([
    ['hold', 'pending'],
    ['hold', 'confirmed'],
    ['hold', 'cancelled'],
    ['hold', 'expired'],
    ['pending', 'confirmed'],
    ['pending', 'cancelled'],
    ['confirmed', 'completed'],
    ['confirmed', 'no_show'],
    ['confirmed', 'cancelled'],
  ])('allows %s -> %s', (from, to) => expect(canTransition(from, to)).toBe(true));

  it.each<[BookingStatus, BookingStatus]>([
    ['completed', 'cancelled'],
    ['cancelled', 'confirmed'],
    ['no_show', 'completed'],
    ['expired', 'confirmed'],
    ['pending', 'completed'],
    ['hold', 'completed'],
    ['confirmed', 'pending'],
  ])('refuses %s -> %s', (from, to) => expect(canTransition(from, to)).toBe(false));

  it('treats only open statuses as occupying the resource', () => {
    expect(occupies('hold')).toBe(true);
    expect(occupies('pending')).toBe(true);
    expect(occupies('confirmed')).toBe(true);
    expect(occupies('completed')).toBe(false);
    expect(occupies('cancelled')).toBe(false);
    expect(occupies('expired')).toBe(false);
  });

  it('frees a hold the moment its timer runs out', () => {
    const now = new Date('2027-01-04T12:00:00Z');
    expect(holdIsLive('hold', new Date('2027-01-04T12:05:00Z'), now)).toBe(true);
    expect(holdIsLive('hold', new Date('2027-01-04T11:59:59Z'), now)).toBe(false);
    expect(holdIsLive('hold', new Date('2027-01-04T12:00:00Z'), now)).toBe(false);
  });

  it('keeps confirmed bookings occupying regardless of the clock', () => {
    expect(holdIsLive('confirmed', null, new Date())).toBe(true);
  });
});
