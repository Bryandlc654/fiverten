# Backups, restauración y retención

## Política operativa

- **Proveedor**: PostgreSQL 16 en Docker dentro del servidor Lightsail `fiverten-server` (eu-west-3). Ver `deploy/aws/README.md`.
- **Backups automáticos**: `deploy/aws/backup.sh` hace un `pg_dump` diario a las 03:15 (cron del servidor). Se guarda 7 días en el servidor (`/opt/fiverten/backups`) y 35 días en el bucket S3 privado de copias (stack `fiverten`, salida `BackupBucketName`). No hay PITR: el punto de restauración más reciente es la última copia diaria.
- **Cifrado**: S3 cifra las copias en reposo y el bucket solo acepta TLS. El servidor accede con el usuario IAM `BackupUser`, limitado a ese bucket.
- **Claves de la aplicación**: `FILE_ENCRYPTION_KEY` y `MFA_ENCRYPTION_KEY` viven solo en `/opt/fiverten/api.env`, no en las copias. Guárdalas también en un gestor de contraseñas: sin ellas, los documentos cifrados, los 2FA y el Secret de PayPal de una copia restaurada no se pueden leer.
- **Acceso**: solo el propietario de la base de datos y el responsable de operaciones.
- **Frecuencia mínima aceptada**: 1 backup diario; para lanzamientos con migraciones, backup manual previo.

## Procedimiento previo a migraciones

1. Hacer una copia manual en el servidor (`/opt/fiverten/backup.sh`) y comprobar que llegó a S3.
2. Registrar las migraciones aplicadas (`docker compose exec api npx prisma migrate status`).
3. Desplegar la nueva imagen de la API: aplica `prisma migrate deploy` al arrancar. Si la migración añade tablas, ejecutar `docker compose exec api npm run db:rls`.
4. Verificar `/api/health` y un login/consulta crítica.

## Restauración probada

La restauración debe probarse al menos **trimestralmente** en una base temporal:

1. Crear una base PostgreSQL temporal.
2. Restaurar la última copia de S3 con `pg_restore` (procedimiento en `deploy/aws/README.md`).
3. Ejecutar `npx prisma migrate status` y comprobar que no hay migraciones pendientes.
4. Ejecutar los tests E2E contra la base restaurada.
5. Registrar fecha, responsable, duración y resultado.

No se considera válido un backup que no haya sido restaurado al menos una vez.

## Retención

| Dato | Retención | Observación |
|---|---|---|
| Backups de base de datos | 35 días en S3, 7 en el servidor | `backup.sh` y regla de ciclo de vida del bucket |
| `auth_attempts` | 90 días | `db:retention`, cada día |
| Tokens caducados | Hasta caducidad + limpieza diaria | `db:retention`, cada día |
| Reseñas sin confirmar | 7 días | `db:retention`, cada día |
| Invitaciones caducadas | Hasta caducidad + limpieza diaria | `db:retention`, cada día |
| Evidencias y verificaciones | Según obligación legal/contractual | No borrar sin revisión legal |
| Eventos de auditoría | Append-only | No se eliminan desde la aplicación |

> `backup.sh` lanza `db:retention` cada día al terminar la copia, y solo si ha ido bien. Usa
> el rol propietario, porque el de la API no puede borrar `auth_attempts`. Para lanzarla a
> mano: `docker compose exec api npm run db:retention`.

## Responsable

El equipo legal y el responsable de operaciones deben validar esta política antes de considerarla definitiva.
