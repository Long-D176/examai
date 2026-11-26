# PostgreSQL 17 (image Debian chính thức, ghim digest) + pgBackRest từ kho apt PGDG mà image đã cấu hình sẵn.
# Dùng image này từ đầu cho production nếu bật PITR: đổi image Postgres trên volume đang chạy cần dump/restore.
FROM postgres:17-bookworm@sha256:1eff563f6c868b9b433566e9f3cf6e5c79fbd3b95bf70ec7277d376cdbfc50d7
RUN apt-get update \
  && apt-get install -y --no-install-recommends pgbackrest \
  && rm -rf /var/lib/apt/lists/* \
  && install -d -o postgres -g postgres -m 750 /var/lib/pgbackrest /var/log/pgbackrest /var/spool/pgbackrest
