# Manifest cho bước pnpm install, bỏ trường scripts: sửa/thêm script không làm mất cache cài dependency
# COPY --from so theo nội dung nên kết quả manifest giống thì cache trúng.
FROM --platform=$BUILDPLATFORM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS manifests
WORKDIR /manifests
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY apps/owner/package.json apps/owner/
COPY packages/contracts/package.json packages/contracts/
RUN node -e "const fs = require('fs'); for (const f of ['package.json', 'apps/api/package.json', 'apps/worker/package.json', 'apps/web/package.json', 'apps/owner/package.json', 'packages/contracts/package.json']) { const p = JSON.parse(fs.readFileSync(f, 'utf8')); delete p.scripts; fs.writeFileSync(f, JSON.stringify(p, null, 2) + String.fromCharCode(10)); }"

# Biên dịch TypeScript trên kiến trúc máy build (không qua QEMU): dist là JS thuần, dùng được cho mọi CPU.
FROM --platform=$BUILDPLATFORM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS build
RUN corepack enable
WORKDIR /app
# Chỉ chép manifest (đã bỏ scripts) trước: dependency không đổi thì layer pnpm install lấy từ cache.
COPY --from=manifests /manifests/ ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm db:generate && pnpm --filter @examai/worker build

# Chuẩn bị dependency đích trên máy build, không chạy pnpm/node qua QEMU. Chỉ phụ thuộc manifest, lockfile,
# packages/ và prisma/ nên đa số lượt deploy lấy nguyên từ cache.
FROM --platform=$BUILDPLATFORM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS deps
RUN corepack enable
WORKDIR /app
# Chỉ chép manifest (đã bỏ scripts) trước: dependency không đổi thì layer pnpm install lấy từ cache.
COPY --from=manifests /manifests/ ./
# Chỉ layer từ đây phụ thuộc kiến trúc đích; không sửa workspace của repo.
ARG TARGETARCH
# Bỏ lifecycle: esbuild chỉ dùng ở stage build; argon2 mang sẵn prebuild cả hai CPU.
# Prisma được tải và sinh tường minh sau deploy, tránh postinstall chọn kiến trúc máy build.
RUN case "$TARGETARCH" in \
      arm64) cpu=arm64; target=linux-musl-arm64-openssl-3.0.x ;; \
      amd64) cpu=x64; target=linux-musl-openssl-3.0.x ;; \
      *) echo "Kiến trúc không hỗ trợ: $TARGETARCH" >&2; exit 1 ;; \
    esac \
  && printf '\nsupportedArchitectures:\n  os: [linux]\n  cpu: [%s]\n  libc: [musl]\n' "$cpu" >> pnpm-workspace.yaml \
  && printf '%s' "$target" > /tmp/prisma-target \
  && pnpm install --frozen-lockfile --ignore-scripts
COPY packages packages
COPY prisma prisma
# Chỉ dependency production của worker; sinh Prisma Client ngay trong thư mục deploy bằng CLI của workspace.
RUN pnpm --filter @examai/worker deploy --prod --legacy --ignore-scripts /out \
  && cp -r prisma /out/prisma \
  && export PRISMA_CLI_BINARY_TARGETS="$(cat /tmp/prisma-target)" \
  && node -e "const fs=require('fs'); const p='/out/prisma/schema.prisma'; const s=fs.readFileSync(p,'utf8'); if (!/generator client\\s*\\{/.test(s)) throw new Error('Thiếu generator client'); fs.writeFileSync(p,s.replace(/generator client\\s*\\{/, 'generator client {'+String.fromCharCode(10)+'  binaryTargets = ['+JSON.stringify(process.env.PRISMA_CLI_BINARY_TARGETS)+']'));" \
  && node -e "const p=require.resolve('@prisma/engines',{paths:[require('fs').realpathSync('/app/node_modules/prisma')]}); const {download}=require(require.resolve('@prisma/fetch-engine',{paths:[p]})); require(p).ensureNeededBinariesExist({clientEngineType:'library',download,hasMigrateAdapterInConfig:false}).catch(e=>{console.error(e);process.exit(1)});" \
  && node /app/node_modules/prisma/build/index.js generate --schema /out/prisma/schema.prisma \
  && node -e "const fs=require('fs'),path=require('path'); const c=require.resolve('@prisma/client',{paths:['/out']}); const p=require.resolve('.prisma/client/default',{paths:[path.dirname(c)]}); fs.accessSync(path.join(path.dirname(p),'libquery_engine-'+process.env.PRISMA_CLI_BINARY_TARGETS+'.so.node'));"

FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a
# OpenSSL CVE-2026-124709, CVE-2026-107494: ghi bản tối thiểu để CI không dùng lại layer apk cũ đã cache.
RUN apk upgrade --no-cache && apk add --no-cache 'libcrypto3>=3.5.10-r0' 'libssl3>=3.5.10-r0'
# Runtime chỉ gọi node; giữ pnpm ở stage build cho service tools.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
  /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg \
  /usr/local/bin/pnpm /usr/local/bin/pnpx /opt/yarn*
WORKDIR /app
COPY --from=deps --chown=node:node /out/node_modules ./node_modules
COPY --from=deps --chown=node:node /out/package.json ./package.json
COPY --from=build --chown=node:node /app/apps/worker/dist ./dist
# Prompt và luật kiểm dùng chung với ml/ (spec.ts tìm ở ml/examai_ml/ tính từ thư mục làm việc).
COPY --from=build --chown=node:node /app/ml/examai_ml/prompt_spec.json ./ml/examai_ml/prompt_spec.json
USER node
ENV WORKER_HEARTBEAT_FILE=/tmp/worker-heartbeat
# Khỏe khi vòng chấm bài quá hạn đã chạy thành công trong 60 giây gần nhất.
HEALTHCHECK --interval=15s --timeout=3s --start-period=30s --retries=3 \
  CMD node -e "const s=require('fs').statSync(process.env.WORKER_HEARTBEAT_FILE);process.exit(Date.now()-s.mtimeMs<60000?0:1)"
CMD ["node", "dist/main.js"]
