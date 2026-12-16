#!/bin/bash
# Copia diaria de la BD de FIVERTEN a S3. Cron: 15 3 * * * /opt/fiverten/backup.sh
# Credenciales del usuario BackupUser en /opt/fiverten/backup.env (solo s3:PutObject).
set -euo pipefail
umask 077
cd /opt/fiverten
set -a; . ./backup.env; set +a
stamp=$(date +%Y%m%d-%H%M)
file="backups/fiverten-${stamp}.dump"
docker compose exec -T postgres pg_dump -U fiverten_owner -d fiverten -Fc > "$file"
test -s "$file"
aws s3 cp "$file" "s3://${BACKUP_BUCKET}/postgres/fiverten-${stamp}.dump" --only-show-errors
find backups -name 'fiverten-*.dump' -mtime +7 -delete
echo "$(date -Is) ok $file $(stat -c %s "$file") bytes"
# Limpieza de datos caducados, solo si la copia ha ido bien (docs/security/BACKUPS.md).
docker compose exec -T api npm run -s db:retention
