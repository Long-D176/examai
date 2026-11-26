#!/usr/bin/env bash
# Chuẩn bị VM Ubuntu 24.04 mới cho ExamAI (Oracle Cloud ARM hoặc VPS x86). Chạy một lần bằng user có sudo:
#   bash server-setup.sh
# Script chạy lại được (idempotent), không chứa và không in bí mật.
set -Eeuo pipefail
[[ $EUID -eq 0 ]] || exec sudo -E bash "$0" "$@"
export DEBIAN_FRONTEND=noninteractive

apt-get update
apt-get -y full-upgrade
apt-get install -y ca-certificates curl gnupg jq restic fail2ban unattended-upgrades

# Docker Engine + Compose từ repo chính thức của Docker.
if ! command -v docker >/dev/null; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  . /etc/os-release
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
systemctl enable --now docker

# Máy dưới 4 GB RAM (ví dụ AWS t4g.small 2 GB): thêm swap 2 GB để build ảnh và Postgres không bị OOM.
if ! swapon --show | grep -q . && (( $(awk '/MemTotal/ {print $2}' /proc/meminfo) < 4000000 )); then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  sysctl -w vm.swappiness=10
  echo 'vm.swappiness=10' > /etc/sysctl.d/99-examai-swap.conf
fi

# User vận hành `deploy`; nhận SSH key của user mặc định (ubuntu trên Oracle) nếu chưa có key riêng.
id deploy >/dev/null 2>&1 || adduser --disabled-password --gecos '' deploy
usermod -aG docker deploy
install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
if [[ ! -s /home/deploy/.ssh/authorized_keys && -s /home/${SUDO_USER:-ubuntu}/.ssh/authorized_keys ]]; then
  install -m 600 -o deploy -g deploy "/home/${SUDO_USER:-ubuntu}/.ssh/authorized_keys" /home/deploy/.ssh/authorized_keys
fi

# Thư mục theo deploy/README.md: mã nguồn, cấu hình bí mật, trạng thái deploy.
install -d -m 750 -o deploy -g deploy /opt/examai /var/lib/examai
install -d -m 700 -o deploy -g deploy /etc/examai

# SSH chỉ bằng key, không cho root đăng nhập.
cat > /etc/ssh/sshd_config.d/99-examai.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
EOF
sshd -t
systemctl reload ssh

# Image Ubuntu của Oracle có iptables chặn mọi cổng trừ 22: mở 80/443 trước luật REJECT rồi lưu lại.
if [[ -f /etc/iptables/rules.v4 ]]; then
  for port in 80 443; do
    iptables -C INPUT -p tcp --dport "$port" -m state --state NEW -j ACCEPT 2>/dev/null \
      || iptables -I INPUT 5 -p tcp --dport "$port" -m state --state NEW -j ACCEPT
  done
  netfilter-persistent save
elif command -v ufw >/dev/null; then
  ufw allow OpenSSH
  ufw allow 80/tcp
  ufw allow 443/tcp
  ufw --force enable
fi

# Tự cài bản vá bảo mật; chặn dò mật khẩu SSH.
dpkg-reconfigure -f noninteractive unattended-upgrades
systemctl enable --now fail2ban

echo "Xong. Kiến trúc: $(dpkg --print-architecture). Docker: $(docker --version)"
echo "Mở phiên SSH MỚI bằng: ssh deploy@<IP> (giữ phiên hiện tại tới khi đăng nhập được)."
