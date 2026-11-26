import { describe, expect, it } from 'vitest';
import { buildVietnameseSpacingRepair } from './vietnamese-spacing';

describe('Vietnamese missing-space repair', () => {
  const joinedQuestion = 'Áp dụng kỹthuật cho toàn bộtập dữliệu. Điều gì sẽxảy ra?';
  const joinedOption = 'Mô hình có thểhọc sai ngữnghĩa của một sốlớp.';
  const joinedInstruction = 'Hãy sửdụng thông tin vịtrí.';
  const corpus = [
    ...Array(100).fill('kỹ thuật dữ liệu bộ tập sẽ xảy ra sử dụng ngữ nghĩa vị trí thể học số lớp'),
    joinedQuestion,
    joinedOption,
    joinedInstruction,
  ];
  const repair = buildVietnameseSpacingRepair(corpus);

  it('repairs joined Vietnamese words recursively', () => {
    expect(repair.repair(joinedQuestion)).toBe(
      'Áp dụng kỹ thuật cho toàn bộ tập dữ liệu. Điều gì sẽ xảy ra?',
    );
    expect(repair.repair(joinedOption)).toBe('Mô hình có thể học sai ngữ nghĩa của một số lớp.');
    expect(repair.repair(joinedInstruction)).toBe('Hãy sử dụng thông tin vị trí.');
  });

  it('preserves identifiers and ordinary words', () => {
    expect(repair.repair('flipped_img = cv2.flip(img, 1); database CNN')).toBe(
      'flipped_img = cv2.flip(img, 1); database CNN',
    );
  });
});
