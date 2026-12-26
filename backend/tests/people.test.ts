import { describe, expect, it } from 'vitest';
import { countPeople } from '../src/utils/people.js';

const card = (firstName: string, lastName: string, courseId: string) => ({ firstName, lastName, courseId });

describe('countPeople', () => {
  it('ikki kursdagi bir odam bitta, bitta kursdagi ismdoshlar alohida sanaladi', () => {
    expect(countPeople([])).toBe(0);
    expect(countPeople([card('Ali', 'Valiyev', 'eng'), card('Ali', 'Valiyev', 'math'), card('Vali', 'Aliyev', 'eng')])).toBe(2);
    expect(countPeople([card('Ali', 'Valiyev', 'eng'), card('Ali', 'Valiyev', 'eng'), card('Ali', 'Valiyev', 'math')])).toBe(2);
  });

  it('yozuvdagi farq (katta harf, bo‘shliq, apostrof, x/h) bitta odamni ikkiga ajratmaydi', () => {
    expect(countPeople([card('Xasanboy', "G'ofurov", 'eng'), card('HASANBOY ', 'G‘ofurov', 'math')])).toBe(1);
  });
});
