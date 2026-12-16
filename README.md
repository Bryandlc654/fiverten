# FIVERTEN

Plataforma de reputación verificable para empresas: perfil público, reseñas con
confirmación y moderación, verificación documental con sello, y planes de pago.
En producción en <https://fiverten.com>.

| Carpeta | Contenido |
|---|---|
| `backend/` | API NestJS + Prisma (PostgreSQL) |
| `frontend/` | Web Next.js: sitio público, panel de empresa y administración |
| `infra/aws/` | Plantilla de CloudFormation |
| `deploy/aws/` | Docker Compose, Caddy, copias de seguridad y guía de despliegue |
| `docs/` | Documentación |

## Documentación

- [Documentación técnica](docs/DOCUMENTACION_TECNICA.md): arquitectura, datos, seguridad, flujos, configuración, pruebas y operación.
- [Referencia de la API](docs/API.md): todos los endpoints y quién puede usarlos.
- [Despliegue en AWS](deploy/aws/README.md)
- [Row-Level Security](docs/security/RLS.md)
- [Copias y retención](docs/security/BACKUPS.md)

## Arranque rápido

Requisitos: Node.js 22 y Docker (o PostgreSQL 16 local).

```bash
docker compose up -d                 # PostgreSQL en localhost:5432

cd backend
npm install
cp .env.example .env
npx prisma migrate deploy            # crea las tablas
npm run db:rls                       # crea el rol fiverten_app y las políticas
npm run db:seed                      # super admin, planes y catálogos
npm run start:dev                    # http://localhost:4000/api
```

En otra terminal:

```bash
cd frontend
npm install
echo "NEXT_PUBLIC_API_URL=http://localhost:4000/api" > .env.local
npm run dev                          # http://localhost:3000
```

El super admin inicial se define con `ADMIN_EMAIL` y `ADMIN_PASSWORD` al ejecutar
`db:seed`. Si no se indican, se usan los valores por defecto de
`backend/prisma/seed.ts`, válidos solo para desarrollo.
