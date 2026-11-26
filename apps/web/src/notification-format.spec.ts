import { describe, expect, it } from 'vitest';
import { notificationBadge, notificationTime, notificationToday } from './notification-format';
describe('Vietnamese notification formatting', () => {
  it('hides zero and caps the badge at 9+', () => {
    expect([0, 1, 9, 10, 100].map(notificationBadge)).toEqual(['', '1', '9', '9+', '9+']);
  });
  it('formats relative time using the Vietnam calendar day', () => {
    const now = new Date('2026-11-19T04:00:00Z');
    expect(notificationTime('2026-11-19T03:59:45Z', now)).toBe('Vừa xong');
    expect(notificationTime('2026-11-19T03:55:00Z', now)).toBe('5 phút trước');
    expect(notificationTime('2026-11-19T02:00:00Z', now)).toBe('2 giờ trước');
    expect(notificationTime('2026-11-18T10:00:00Z', now)).toBe('Hôm qua');
    expect(notificationTime('2026-11-15T10:00:00Z', now)).toBe('15/11/2026');
    expect(notificationToday('2026-11-18T18:00:00Z', now)).toBe(true);
  });
});
