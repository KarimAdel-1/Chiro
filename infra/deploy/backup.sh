#!/usr/bin/env bash
# Nightly backup: a compressed database dump and an archive of the object storage volume, kept
# for 7 days in infra/deploy/backups. Copy that folder off the server too (it holds candidate data).
#   crontab -e  →  15 3 * * * bash /opt/kiviro/infra/deploy/backup.sh >> /var/log/kiviro-backup.log 2>&1
set -euo pipefail
cd "$(dirname "$0")"
COMPOSE="docker compose -f ../docker/compose.prod.yml --env-file .env.production"
STAMP=$(date +%Y%m%d-%H%M%S)
mkdir -p backups
chmod 700 backups

$COMPOSE exec -T postgres pg_dump -U postgres -Fc interview_intelligence > "backups/db-$STAMP.dump"
docker run --rm -v kiviro_seaweeddata:/data:ro -v "$PWD/backups:/out" alpine:3.22 \
  tar -czf "/out/files-$STAMP.tar.gz" -C /data .

find backups -type f -mtime +7 -delete
echo "$(date -Is) backup done: db-$STAMP.dump files-$STAMP.tar.gz"
# Restore the database: $COMPOSE exec -T postgres pg_restore -U postgres -d interview_intelligence --clean < backups/db-<stamp>.dump
