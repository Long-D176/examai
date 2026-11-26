import { describe, expect, it } from 'vitest';
import { splitEmbeddedOptions } from './question-format';

describe('splitEmbeddedOptions', () => {
  it('separates options copied after the stem', () => {
    const parts = splitEmbeddedOptions('Hai bước bị ẩn (?) là gì? A. Bước (i): MIDI. B. Bước (i): MFCC. C. Chuẩn hóa. D. Librosa.');
    expect(parts.stem).toBe('Hai bước bị ẩn (?) là gì?');
    expect(parts.embeddedOptions.map((option) => option.label)).toEqual(['A', 'B', 'C', 'D']);
    expect(parts.embeddedOptions[1].text).toBe('Bước (i): MFCC.');
    expect(parts.embeddedOptions[3].text).toBe('Librosa.');
  });

  it('leaves ordinary stems untouched', () => {
    const content = 'Cho một DataFrame df với các cột name, age, và salary. Lệnh nào lọc nhân viên trên 30 tuổi?';
    expect(splitEmbeddedOptions(content)).toEqual({ stem: content, embeddedOptions: [] });
  });

  it('does not split when labels are out of order or only two appear', () => {
    expect(splitEmbeddedOptions('Chọn B. hoặc A. đúng?').embeddedOptions).toEqual([]);
    expect(splitEmbeddedOptions('Vitamin A. và vitamin B. có tác dụng gì?').embeddedOptions).toEqual([]);
  });

  it('keeps the whole text when nothing precedes option A', () => {
    const content = 'A. một B. hai C. ba';
    expect(splitEmbeddedOptions(content)).toEqual({ stem: content, embeddedOptions: [] });
  });

  it('only splits when the copied text matches the real options', () => {
    const copied = 'Hai bước bị ẩn là gì? A. MIDI. B. MFCC. C. Chuẩn hóa. D. Librosa.';
    const options = [{ content: 'MIDI' }, { content: 'MFCC' }, { content: 'Chuẩn hóa' }, { content: 'Librosa' }];
    expect(splitEmbeddedOptions(copied, options).stem).toBe('Hai bước bị ẩn là gì?');
    const statements = 'Cho các mệnh đề: A. x > 0 B. y < 0 C. x = y. Mệnh đề nào luôn đúng?';
    const choices = [{ content: 'Chỉ A' }, { content: 'Chỉ B' }, { content: 'A và C' }, { content: 'Cả ba' }];
    expect(splitEmbeddedOptions(statements, choices)).toEqual({ stem: statements, embeddedOptions: [] });
  });

  it('treats a trailing explanation glued to the last option as part of the copy', () => {
    const content = 'Pipeline đang dùng kỹ thuật gì? A. Oversampling - Đúng B. Oversampling - Sai C. Undersampling - Đúng D. Undersampling - Sai Lời giải Trên ảnh dùng oversampling';
    const options = ['Oversampling - Đúng', 'Oversampling - Sai', 'Undersampling - Đúng', 'Undersampling - Sai'].map((value) => ({ content: value }));
    expect(splitEmbeddedOptions(content, options).stem).toBe('Pipeline đang dùng kỹ thuật gì?');
  });
});
