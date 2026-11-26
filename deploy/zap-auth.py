"""Hook ZAP chỉ dùng dữ liệu demo trên staging localhost, không ghi cookie ra báo cáo."""
import os
import re
import requests


def zap_started(zap, target):
    if target.rstrip('/') != 'https://localhost:8443':
        raise RuntimeError('Chỉ cho phép localhost:8443')
    authenticate(zap)


def authenticate(zap):
    target = 'https://localhost:8443'
    role = os.environ.get('ZAP_ROLE', 'student')
    if role not in ('admin', 'lecturer', 'student'):
        raise RuntimeError('Vai trò demo không hợp lệ')
    # nosemgrep: python.requests.security.disabled-cert-validation.disabled-cert-validation -- CA internal, đích localhost cố định.
    response = requests.post(target + '/api/v1/auth/login', json={
        'email': role + '@examai.local', 'password': 'Demo123!'
    }, verify=False, allow_redirects=False, timeout=15)
    response.raise_for_status()
    cookie = '; '.join(key + '=' + value for key, value in response.cookies.items())
    if not cookie:
        raise RuntimeError('Staging chưa có session demo')
    for header, value in [('Cookie', cookie), ('X-CSRF-Token', response.json()['csrfToken'])]:
        zap.replacer.add_rule('staging-' + header, True, 'REQ_HEADER', False, header, value,
                              initiators='', url='^' + re.escape(target) + '/.*')
    zap.context.new_context('staging-local')
    zap.context.include_in_context('staging-local', '^' + re.escape(target) + '/.*')
    zap.context.exclude_from_context('staging-local', '.*/auth/(login|logout|change-password).*')
