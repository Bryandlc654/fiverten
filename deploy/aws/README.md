# FIVERTEN en AWS (Lightsail)

Infraestructura: `infra/aws/fiverten.yaml` (stack de CloudFormation `fiverten`, eu-west-3).

| Pieza | Dónde |
|---|---|
| Servidor | Lightsail `fiverten-server` (Ubuntu 24.04, 2 GB + 2 GB swap) con IP estática `fiverten-ip` |
| App | `/opt/fiverten`: Docker Compose con postgres, api, web y caddy |
| HTTPS | Caddy + Let's Encrypt (automático); `www` redirige a `fiverten.com` |
| DNS | Zona de Route 53 `fiverten.com` (A, CAA, SPF, DMARC, DKIM) |
| Imágenes | S3 privado + CloudFront (variables `R2_*` apuntando a S3) |
| Correo | Amazon SES por SMTP, remitente `no-reply@fiverten.com`, DKIM y MAIL FROM `mail.fiverten.com` (SPF alineado) |
| Copias | `backup.sh` diario 03:15 → S3 (35 días) + 7 días en el servidor; instantánea diaria del disco de Lightsail a la 01:00 UTC (7 últimas) |
| Auditoría | CloudTrail `fiverten-audit` (todas las regiones, bucket `AuditBucketName`, 1 año) y GuardDuty |

SSH: `ssh -i ~/.ssh/fiverten_lightsail ubuntu@<StaticIpAddress>`. Solo se permite
desde la IP de `AdminCidr`; si cambia tu IP, actualiza el parámetro del stack.

## Archivos en el servidor (no están en git)

- `/opt/fiverten/.env`: `POSTGRES_PASSWORD` (lo lee Compose).
- `/opt/fiverten/api.env`: variables de la API (plantilla en `api.env.example`).
- `/opt/fiverten/backup.env`: `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`,
  `AWS_DEFAULT_REGION`, `BACKUP_BUCKET` del usuario BackupUser.

Todos con permisos 600. `FILE_ENCRYPTION_KEY` y `MFA_ENCRYPTION_KEY` se generaron
en el servidor el 2026-12-01 y no están en las copias de S3: guárdalas en un gestor
de contraseñas (`grep ENCRYPTION_KEY /opt/fiverten/api.env`). Si cambian o se pierden,
los documentos cifrados y los 2FA dejan de funcionar.

## Desplegar una versión nueva

Las imágenes se compilan en local (el servidor de 2 GB no compila Next.js con holgura):

```bash
docker build -t fiverten-api:latest backend
docker build -t fiverten-web:latest frontend
docker save fiverten-api:latest fiverten-web:latest | gzip | \
  ssh -i ~/.ssh/fiverten_lightsail ubuntu@<IP> 'gunzip | docker load'
ssh -i ~/.ssh/fiverten_lightsail ubuntu@<IP> 'cd /opt/fiverten && docker compose up -d'
```

Si cambias el `Caddyfile`, recrea el contenedor (Compose monta el archivo
directamente y `caddy reload` seguiría leyendo la versión anterior):

```bash
docker compose up -d --force-recreate caddy
```

La API aplica `prisma migrate deploy` al arrancar. Si una migración añade
tablas, vuelve a aplicar RLS:

```bash
docker compose exec api npm run db:rls
```

Para volver atrás, etiqueta la imagen anterior antes de cargar la nueva
(`docker tag fiverten-api:latest fiverten-api:prev`) y usa `API_TAG=prev`.

## Restaurar una copia

```bash
aws s3 cp s3://<BackupBucketName>/postgres/fiverten-AAAAMMDD-HHMM.dump .
docker compose exec -T postgres pg_restore -U fiverten_owner -d fiverten --clean --if-exists < fiverten-AAAAMMDD-HHMM.dump
docker compose exec api npm run db:rls
```
