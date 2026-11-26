import { describe, expect, it } from 'vitest';
import { normalizeRichField, richHtmlToText, sanitizeRichHtml } from './rich-text';

describe('rich text', () => {
  it('loại script, thuộc tính và link', () => {
    expect(sanitizeRichHtml('<p onclick="x()">A<script>alert(1)</script><a href="javascript:x">b</a><img src=x onerror=y></p>')).toBe('<p>Ab</p>');
  });
  it('giữ định dạng cho phép và chuẩn hoá b/i', () => {
    expect(sanitizeRichHtml('<p><b>H</b><sub>2</sub>O <i>x</i><sup>2</sup> <code>a&lt;b</code></p>')).toBe('<p><strong>H</strong><sub>2</sub>O <em>x</em><sup>2</sup> <code>a&lt;b</code></p>');
  });
  it('suy ra chữ thuần có xuống dòng và giải mã ký tự', () => {
    expect(richHtmlToText('<p>Dòng 1</p><ul><li>a &amp; b</li><li>x&lt;y</li></ul>')).toBe('Dòng 1\na & b\nx<y');
  });
  it('HTML không định dạng thì không lưu bản HTML', () => {
    expect(normalizeRichField('bỏ qua', '<p>Chỉ chữ</p>')).toEqual({ text: 'Chỉ chữ', html: null });
    expect(normalizeRichField('bỏ qua', '<p><strong>Đậm</strong></p>').html).toBe('<p><strong>Đậm</strong></p>');
  });
  it('không có HTML thì giữ chữ thuần client gửi', () => {
    expect(normalizeRichField('  abc ', undefined)).toEqual({ text: 'abc', html: null });
  });
});
