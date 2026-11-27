import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { RequestMethod, type Type } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA, MODULE_METADATA } from '@nestjs/common/constants';
import { AppModule } from '../app.module';
import { AuthGuard } from './auth.guard';
import { CsrfGuard, OwnerCsrfGuard } from './csrf.guard';
import { OwnerGuard } from './owner.guard';
import { sanitizeRichHtml } from './rich-text';

describe('Ranh giới bảo mật tự động', () => {
  it('mọi mutation riêng tư có xác thực và CSRF', () => {
    const seen = new Set<Type>();
    const missing: string[] = [];
    let checked = 0;
    function scan(module: Type) {
      if (seen.has(module)) return;
      seen.add(module);
      for (const controller of Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, module) ?? []) {
        for (const name of Object.getOwnPropertyNames(controller.prototype)) {
          const method = controller.prototype[name];
          const verb = Reflect.getMetadata(METHOD_METADATA, method);
          if (![RequestMethod.POST, RequestMethod.PUT, RequestMethod.PATCH, RequestMethod.DELETE].includes(verb)) continue;
          const path = Reflect.getMetadata(PATH_METADATA, controller) + '/' + Reflect.getMetadata(PATH_METADATA, method);
          // Đăng nhập là mutation công khai duy nhất: chưa có phiên/token CSRF.
          if (['auth/login', 'owner/auth/login', 'owner/auth/verify'].includes(path)) continue;
          checked++;
          const guards = [...(Reflect.getMetadata(GUARDS_METADATA, controller) ?? []), ...(Reflect.getMetadata(GUARDS_METADATA, method) ?? [])];
          const owner = path.startsWith('owner/');
          if (!guards.includes(owner ? OwnerGuard : AuthGuard) || !guards.includes(owner ? OwnerCsrfGuard : CsrfGuard)) missing.push(path);
        }
      }
      for (const imported of Reflect.getMetadata(MODULE_METADATA.IMPORTS, module) ?? []) scan(imported.module ?? imported);
    }
    scan(AppModule);
    expect(checked).toBeGreaterThan(50);
    expect(missing).toEqual([]);
  });
  it.each(['<img src=x onerror=alert(1)>', '<a href="javascript:alert(1)">x</a>', '<svg onload=alert(1)>x</svg>', '<p style="background:url(javascript:alert(1))">x</p>', '<iframe src=x>x</iframe>', '<math href="javascript:x">x</math>'])('lọc XSS %s', (payload) => {
    expect(sanitizeRichHtml(payload)).not.toMatch(/onerror|onload|javascript:|style=|<img|<svg|<iframe|<math|href=/i);
  });
});
