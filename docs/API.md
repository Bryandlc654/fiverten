# FIVERTEN · Referencia de la API

Última revisión: 16/12/2026. Recoge los 203 endpoints de `backend/src/**/*.controller.ts`.
Los cuerpos admitidos están en los DTO de cada módulo, y las respuestas, tipadas en
`frontend/lib/api.ts`.

## Convenciones

- **Base:** `https://fiverten.com/api` en producción y `http://localhost:4000/api` en local.
- **Autenticación:** cabecera `Authorization: Bearer <token de acceso>`. El token se
  obtiene en `/auth/login` y se renueva en `/auth/refresh` con la cookie `fiverten_refresh`.
- **Formato:** JSON, salvo las subidas de archivos (`multipart/form-data`).
- **Paginación:** los listados paginados admiten `page` y `pageSize`, y devuelven
  `items`, `total`, `page` y `pageSize`.
- **Campos desconocidos:** un campo no declarado en el DTO devuelve 400.

**Columna Acceso**

| Valor | Significado |
|---|---|
| Público | Sin sesión. Algunas rutas exigen un token de un solo uso en el cuerpo |
| Sesión | Cualquier usuario con sesión |
| Miembro | Usuario con empresa, sea cual sea su rol |
| Rol `editor` / Rol `admin` | Ese rol o uno superior en la empresa. El super admin también pasa |
| Super admin, Verificador | Equipo FIVERTEN, con 2FA obligatorio en producción. El super admin puede usar las rutas de verificador |
| Soporte | Agentes de soporte y super admin, con 2FA obligatorio en producción |

**Columna Límite:** peticiones por minuto e IP. Vacía, se aplica el general de 100.

**Errores**

```json
{ "statusCode": 400, "message": "Indica el motivo de la decisión", "error": "Bad Request" }
```

`message` puede ser un texto o una lista, cuando fallan varias validaciones.

| Código | Causa habitual |
|---|---|
| 400 | Datos no válidos o acción no permitida en el estado actual |
| 401 | Falta la sesión, ha caducado o se ha revocado |
| 403 | Sin permiso, límite del plan, origen no permitido falta el 2FA (`code: MFA_REQUIRED`), función no incluida en el plan (`code: PLAN_FEATURE_REQUIRED`) o empresa suspendida (`code: ORGANIZATION_SUSPENDED`) |
| 404 | No existe, o pertenece a otra empresa |
| 409 | Conflicto: dato duplicado |
| 429 | Demasiadas peticiones |
| 502 / 503 | Falla un servicio externo, o no está configurado |


## Autenticación

| Método | Ruta | Acceso | Límite |
|---|---|---|---|
| GET | `/auth/google/callback` | Público | 20 |
| POST | `/auth/google/complete` | Público | 10 |
| GET | `/auth/google/start` | Público | 20 |
| POST | `/auth/login` | Público | 10 |
| POST | `/auth/logout` | Público |  |
| POST | `/auth/logout-all` | Sesión |  |
| GET | `/auth/me` | Sesión |  |
| PATCH | `/auth/me` | Sesión |  |
| POST | `/auth/mfa/disable` | Sesión | 10 |
| POST | `/auth/mfa/enable` | Sesión | 10 |
| POST | `/auth/mfa/setup` | Sesión | 5 |
| POST | `/auth/mfa/verify` | Público | 10 |
| POST | `/auth/password/change` | Sesión | 5 |
| POST | `/auth/password/forgot` | Público | 5 |
| POST | `/auth/password/reset` | Público | 10 |
| GET | `/auth/providers` | Público |  |
| POST | `/auth/refresh` | Público | 60 |
| POST | `/auth/register` | Público | 10 |
| GET | `/auth/sessions` | Sesión |  |
| DELETE | `/auth/sessions/:id` | Sesión |  |
| POST | `/auth/verify-email` | Público | 10 |
| POST | `/auth/verify-email/request` | Sesión | 5 |

## Público

| Método | Ruta | Acceso | Límite |
|---|---|---|---|
| GET | `/health` | Público |  |
| POST | `/invitations/accept` | Público | 10 |
| POST | `/invitations/accept-existing` | Sesión | 10 |
| POST | `/invitations/preview` | Público | 20 |
| GET | `/media/files/:id` | Público |  |
| POST | `/public/analytics/events` | Público | 120 |
| POST | `/public/cases/agree` | Público | 10 |
| POST | `/public/cases/files/:fileId` | Público | 60 |
| POST | `/public/cases/lookup` | Público | 30 |
| POST | `/public/cases/messages` | Público | 10 |
| GET | `/public/catalogs` | Público |  |
| GET | `/public/config` | Público |  |
| GET | `/public/organizations` | Público |  |
| GET | `/public/organizations/:slug` | Público |  |
| GET | `/public/organizations/:slug/review-form` | Público |  |
| GET | `/public/organizations/:slug/review-request` | Público | 30 |
| GET | `/public/organizations/:slug/reviews` | Público |  |
| POST | `/public/organizations/:slug/reviews` | Público | 5 |
| GET | `/public/organizations/:slug/verification` | Público |  |
| GET | `/public/plans` | Público |  |
| GET | `/public/report-reasons` | Público |  |
| POST | `/public/resolutions/accept` | Público | 10 |
| POST | `/public/resolutions/lookup` | Público | 30 |
| POST | `/public/resolutions/messages` | Público | 10 |
| POST | `/public/resolutions/reject` | Público | 10 |
| POST | `/public/resolutions/review` | Público | 10 |
| POST | `/public/reviews/:id/report` | Público | 3 |
| POST | `/public/reviews/confirm` | Público | 10 |
| GET | `/public/verification-info` | Público |  |
| POST | `/public/verification-inquiry` | Público | 5 |
| GET | `/seal/:file` | Público |  |
| GET | `/widget/:file` | Público | 300 |

## Empresa

| Método | Ruta | Acceso | Límite |
|---|---|---|---|
| GET | `/organizations/me` | Miembro |  |
| PATCH | `/organizations/me` | Rol `editor` |  |
| GET | `/organizations/me/analytics` | Miembro |  |
| GET | `/organizations/me/cases` | Miembro |  |
| GET | `/organizations/me/cases/:id` | Miembro |  |
| POST | `/organizations/me/cases/:id/agree` | Rol `editor` |  |
| GET | `/organizations/me/cases/:id/files/:fileId` | Miembro |  |
| POST | `/organizations/me/cases/:id/messages` | Rol `editor` |  |
| GET | `/organizations/me/client-relations` | Miembro |  |
| POST | `/organizations/me/client-relations` | Rol `editor` |  |
| PATCH | `/organizations/me/client-relations/:id` | Rol `editor` |  |
| DELETE | `/organizations/me/client-relations/:id` | Rol `editor` |  |
| GET | `/organizations/me/invitations` | Rol `admin` |  |
| POST | `/organizations/me/invitations` | Rol `admin` | 20 |
| DELETE | `/organizations/me/invitations/:id` | Rol `admin` |  |
| GET | `/organizations/me/locations` | Miembro |  |
| POST | `/organizations/me/locations` | Rol `editor` |  |
| PATCH | `/organizations/me/locations/:id` | Rol `editor` |  |
| DELETE | `/organizations/me/locations/:id` | Rol `editor` |  |
| GET | `/organizations/me/members` | Miembro |  |
| PATCH | `/organizations/me/members/:id` | Rol `admin` |  |
| DELETE | `/organizations/me/members/:id` | Rol `admin` |  |
| GET | `/organizations/me/payments` | Miembro |  |
| GET | `/organizations/me/review-requests` | Rol `editor` |  |
| POST | `/organizations/me/review-requests` | Rol `editor` | 20 |
| GET | `/organizations/me/review-requests/campaigns` | Rol `editor` |  |
| POST | `/organizations/me/review-requests/campaigns` | Rol `editor` | 5 |
| GET | `/organizations/me/review-requests/campaigns/:id` | Rol `editor` |  |
| GET | `/organizations/me/reviews` | Miembro |  |
| POST | `/organizations/me/reviews/:id/report` | Rol `editor` |  |
| GET | `/organizations/me/reviews/:id/resolution` | Miembro |  |
| POST | `/organizations/me/reviews/:id/resolution` | Rol `editor` |  |
| POST | `/organizations/me/reviews/:id/resolution/close` | Rol `editor` |  |
| POST | `/organizations/me/reviews/:id/resolution/messages` | Rol `editor` |  |
| PUT | `/organizations/me/reviews/:id/response` | Rol `editor` |  |
| DELETE | `/organizations/me/reviews/:id/response` | Rol `editor` |  |
| GET | `/organizations/me/slug-availability` | Miembro |  |
| GET | `/organizations/me/stats` | Miembro |  |
| GET | `/organizations/me/subscription` | Miembro |  |
| POST | `/organizations/me/subscription/change` | Rol `admin` |  |
| POST | `/organizations/me/subscription/checkout` | Rol `admin` | 10 |
| POST | `/organizations/me/subscription/checkout/capture` | Rol `admin` | 10 |
| GET | `/organizations/me/tickets` | Miembro |  |
| POST | `/organizations/me/tickets` | Miembro |  |
| GET | `/organizations/me/tickets/:id` | Miembro |  |
| POST | `/organizations/me/tickets/:id/close` | Miembro |  |
| POST | `/organizations/me/tickets/:id/messages` | Miembro |  |
| GET | `/organizations/me/verification` | Miembro |  |
| POST | `/organizations/me/verification/certifications` | Rol `admin` |  |
| DELETE | `/organizations/me/verification/certifications/:id` | Rol `admin` |  |
| POST | `/organizations/me/verification/documents` | Rol `editor` |  |
| DELETE | `/organizations/me/verification/documents/:id` | Rol `editor` |  |
| GET | `/organizations/me/verification/documents/:id` | Rol `editor` |  |
| POST | `/organizations/me/verification/projects` | Rol `editor` |  |
| DELETE | `/organizations/me/verification/projects/:id` | Rol `editor` |  |
| POST | `/organizations/me/verification/projects/:id/documents` | Rol `editor` |  |
| POST | `/organizations/me/verification/submit` | Rol `admin` |  |

## Usuario: avisos, privacidad e imágenes

| Método | Ruta | Acceso | Límite |
|---|---|---|---|
| POST | `/media/avatar` | Sesión |  |
| POST | `/media/organization-cover` | Rol `admin` |  |
| POST | `/media/organization-logo` | Rol `admin` |  |
| POST | `/media/organization-presentation` | Rol `admin` |  |
| GET | `/notifications` | Sesión |  |
| POST | `/notifications/:id/read` | Sesión |  |
| POST | `/notifications/read-all` | Sesión |  |
| GET | `/notifications/unread-count` | Sesión |  |
| GET | `/privacy/export` | Sesión | 3 |
| POST | `/privacy/requests` | Sesión | 5 |
| GET | `/privacy/requests` | Sesión |  |

## Soporte (equipo FIVERTEN)

| Método | Ruta | Acceso | Límite |
|---|---|---|---|
| GET | `/support/stats` | Soporte |  |
| GET | `/support/tickets` | Soporte |  |
| GET | `/support/tickets/:id` | Soporte |  |
| PATCH | `/support/tickets/:id` | Soporte |  |
| POST | `/support/tickets/:id/assign-me` | Soporte |  |
| POST | `/support/tickets/:id/messages` | Soporte |  |

## Administración

| Método | Ruta | Acceso | Límite |
|---|---|---|---|
| GET | `/admin/billing/paypal` | Super admin |  |
| PUT | `/admin/billing/paypal` | Super admin | 10 |
| DELETE | `/admin/billing/paypal` | Super admin |  |
| GET | `/admin/billing/stats` | Super admin |  |
| GET | `/admin/cases` | Super admin |  |
| GET | `/admin/cases/:id` | Super admin |  |
| GET | `/admin/cases/:id/files/:fileId` | Super admin |  |
| POST | `/admin/cases/:id/messages` | Super admin |  |
| POST | `/admin/cases/:id/publish` | Super admin |  |
| POST | `/admin/cases/:id/reject` | Super admin |  |
| POST | `/admin/cases/:id/request-evidence` | Super admin |  |
| POST | `/admin/cases/:id/validate` | Super admin |  |
| POST | `/admin/cases/:id/withdraw` | Super admin |  |
| GET | `/admin/countries` | Super admin |  |
| POST | `/admin/countries` | Super admin |  |
| PATCH | `/admin/countries/:id` | Super admin |  |
| DELETE | `/admin/countries/:id` | Super admin |  |
| GET | `/admin/email-templates` | Super admin |  |
| POST | `/admin/email-templates` | Super admin |  |
| PATCH | `/admin/email-templates/:code` | Super admin |  |
| DELETE | `/admin/email-templates/:code` | Super admin |  |
| GET | `/admin/languages` | Super admin |  |
| POST | `/admin/languages` | Super admin |  |
| PATCH | `/admin/languages/:code` | Super admin |  |
| DELETE | `/admin/languages/:code` | Super admin |  |
| GET | `/admin/organizations` | Super admin |  |
| POST | `/admin/organizations` | Super admin |  |
| GET | `/admin/organizations/:id` | Super admin |  |
| PATCH | `/admin/organizations/:id` | Super admin |  |
| POST | `/admin/organizations/:id/invitations` | Super admin |  |
| PATCH | `/admin/organizations/:id/members/:membershipId` | Super admin |  |
| DELETE | `/admin/organizations/:id/members/:membershipId` | Super admin |  |
| GET | `/admin/organizations/:id/reviews` | Super admin |  |
| GET | `/admin/organizations/:id/stats` | Super admin |  |
| GET | `/admin/organizations/:id/subscription` | Super admin |  |
| PUT | `/admin/organizations/:id/subscription` | Super admin |  |
| GET | `/admin/payments` | Super admin |  |
| POST | `/admin/payments` | Super admin |  |
| PATCH | `/admin/payments/:id` | Super admin |  |
| GET | `/admin/plans` | Super admin |  |
| POST | `/admin/plans` | Super admin |  |
| PATCH | `/admin/plans/:id` | Super admin |  |
| GET | `/admin/privacy/requests` | Super admin |  |
| POST | `/admin/privacy/requests/:id/complete` | Super admin |  |
| GET | `/admin/report-reasons` | Super admin |  |
| POST | `/admin/report-reasons` | Super admin |  |
| PATCH | `/admin/report-reasons/:id` | Super admin |  |
| DELETE | `/admin/report-reasons/:id` | Super admin |  |
| POST | `/admin/review-verifications/:id` | Verificador |  |
| GET | `/admin/reviews` | Super admin |  |
| POST | `/admin/reviews/:id/:action` | Super admin |  |
| GET | `/admin/sectors` | Super admin |  |
| POST | `/admin/sectors` | Super admin |  |
| PATCH | `/admin/sectors/:id` | Super admin |  |
| DELETE | `/admin/sectors/:id` | Super admin |  |
| GET | `/admin/settings` | Super admin |  |
| PATCH | `/admin/settings` | Super admin |  |
| GET | `/admin/stats` | Super admin |  |
| GET | `/admin/subscriptions` | Super admin |  |
| PATCH | `/admin/subscriptions/:id` | Super admin |  |
| POST | `/admin/subscriptions/:id/cancel` | Super admin |  |
| GET | `/admin/users` | Super admin |  |
| PATCH | `/admin/users/:id` | Super admin |  |
| GET | `/admin/verifications` | Verificador |  |
| GET | `/admin/verifications/:id` | Verificador |  |
| POST | `/admin/verifications/:id/approve` | Verificador |  |
| GET | `/admin/verifications/:id/documents/:documentId` | Verificador |  |
| POST | `/admin/verifications/:id/reject` | Verificador |  |
| POST | `/admin/verifications/:id/revoke` | Verificador |  |
| GET | `/admin/verifications/certifications` | Verificador |  |
| POST | `/admin/verifications/certifications/:id/approve` | Verificador |  |
| POST | `/admin/verifications/certifications/:id/reject` | Verificador |  |
| GET | `/admin/verifications/inquiries` | Verificador |  |
| POST | `/admin/verifications/inquiries/:id` | Verificador |  |

## Webhooks

| Método | Ruta | Acceso | Límite |
|---|---|---|---|
| POST | `/billing/paypal/webhook` | Público | sin límite |

## Ejemplo

```bash
# Iniciar sesión (guarda la cookie de refresco)
curl -c cookies.txt -H "Content-Type: application/json" \
  -d '{"email":"admin@empresa.com","password":"..."}' \
  http://localhost:4000/api/auth/login

# Usar el accessToken de la respuesta
curl -H "Authorization: Bearer $TOKEN" \
  http://localhost:4000/api/organizations/me

# Renovar la sesión
curl -b cookies.txt -c cookies.txt -X POST http://localhost:4000/api/auth/refresh
```

Si la cuenta tiene 2FA, el login devuelve `mfaRequired: true` y un `mfaToken`, que se
completa en `/auth/mfa/verify`.
