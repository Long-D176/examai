# Manifest cho bước pnpm install, bỏ trường scripts: sửa/thêm script không làm mất cache cài dependency
# (bước cài của image Node chạy qua QEMU, ~8 phút). COPY --from so theo nội dung nên kết quả giống thì cache trúng.
FROM --platform=$BUILDPLATFORM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS manifests
WORKDIR /manifests
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY apps/owner/package.json apps/owner/
COPY packages/contracts/package.json packages/contracts/
RUN node -e "const fs = require('fs'); for (const f of ['package.json', 'apps/api/package.json', 'apps/worker/package.json', 'apps/web/package.json', 'apps/owner/package.json', 'packages/contracts/package.json']) { const p = JSON.parse(fs.readFileSync(f, 'utf8')); delete p.scripts; fs.writeFileSync(f, JSON.stringify(p, null, 2) + String.fromCharCode(10)); }"

# Build tĩnh chạy trên kiến trúc máy build (không qua QEMU); chỉ stage nginx theo kiến trúc đích.
FROM --platform=$BUILDPLATFORM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS build
RUN corepack enable
WORKDIR /app
# Chỉ chép manifest (đã bỏ scripts) trước: dependency không đổi thì layer pnpm install lấy từ cache.
COPY --from=manifests /manifests/ ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm --filter @examai/web build
FROM nginx:stable-alpine@sha256:8eb04fe3b385090e9aa02961f77398ad09b6bf33ab07f6669a5bb7acce22c0d3
# Base image ghim theo digest: nâng gói Alpine để nhận bản vá bảo mật mới (Trivy chặn High/Critical).
# OpenSSL CVE-2026-124709, CVE-2026-107494: ghi bản tối thiểu để CI không dùng lại layer apk cũ đã cache.
RUN apk upgrade --no-cache && apk add --no-cache 'libcrypto3>=3.5.10-r0' 'libssl3>=3.5.10-r0'
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
