import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('Nén phản hồi ứng dụng qua Caddy', () => {
  it.each(['Caddyfile', 'Caddyfile.local'])('%s bật Zstandard và gzip cho cả hai site', (file) => {
    const config = readFileSync(`../../deploy/${file}`, 'utf8');
    expect(config.match(/^[ \t]*encode zstd gzip\s*$/gmu)).toHaveLength(2);
    expect(config.match(/^[ \t]*reverse_proxy (?:owner-)?web:80\s*$/gmu)).toHaveLength(2);
  });
});
