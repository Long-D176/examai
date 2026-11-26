"""API scan nhận đường dẫn spec làm target; xác thực luôn vào staging local cố định."""
import importlib.util


def zap_started(zap, target):
    spec = importlib.util.spec_from_file_location('staging_auth', '/zap/hooks/auth.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.authenticate(zap)
