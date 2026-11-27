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

# Biên dịch TypeScript trên kiến trúc máy build (không qua QEMU): dist là JS thuần, dùng được cho mọi CPU.
FROM --platform=$BUILDPLATFORM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS build
RUN corepack enable
WORKDIR /app
# Chỉ chép manifest (đã bỏ scripts) trước: dependency không đổi thì layer pnpm install lấy từ cache.
COPY --from=manifests /manifests/ ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm db:generate && pnpm --filter @examai/api build

# Dependency production theo kiến trúc đích (argon2, Prisma engine là mã native). Chỉ phụ thuộc lockfile,
# packages/ và prisma/ nên đa số lượt deploy lấy nguyên từ cache.
FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS deps
RUN corepack enable
WORKDIR /app
# Chỉ chép manifest (đã bỏ scripts) trước: dependency không đổi thì layer pnpm install lấy từ cache.
COPY --from=manifests /manifests/ ./
RUN pnpm install --frozen-lockfile
COPY packages packages
COPY prisma prisma
# Chỉ dependency production của API (kèm Prisma CLI để chạy migrate khi khởi động), không mang cả cây monorepo.
RUN pnpm --filter @examai/api deploy --prod --legacy /out \
  && cp -r prisma /out/prisma \
  && node /out/node_modules/prisma/build/index.js generate --schema /out/prisma/schema.prisma

FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a
# Runtime chỉ gọi node; bỏ công cụ quản lý gói đi kèm base image.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
  /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg \
  /usr/local/bin/pnpm /usr/local/bin/pnpx /opt/yarn*
WORKDIR /app
COPY --from=deps --chown=node:node /out/node_modules ./node_modules
COPY --from=deps --chown=node:node /out/prisma ./prisma
COPY --from=deps --chown=node:node /out/package.json ./package.json
COPY --from=build --chown=node:node /app/apps/api/dist ./dist
# Font tiếng Việt (OFL) cho xuất PDF; write.ts tìm ở ../../../assets/fonts tính từ dist/shared/documents.
COPY --from=build --chown=node:node /app/apps/api/assets ./assets
# Thư mục tải lên được mount volume `examai_uploads` (compose.yaml); tạo sẵn để volume mới nhận quyền của user node.
RUN mkdir -p /app/uploads && chown node:node /app/uploads
USER node
EXPOSE 3000
CMD ["sh", "-c", "if [ \"$RUN_MIGRATIONS\" != false ]; then node node_modules/prisma/build/index.js migrate deploy || exit 1; fi; exec node dist/main.js"]
