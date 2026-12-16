# FIVERTEN · Documentación técnica

Última revisión: 16/12/2026, sobre la rama `aws-lightsail` (commit `748d212`).

Este documento describe cómo funciona el sistema hoy. Ante cualquier diferencia,
manda el código. `contexto.md` y `ESTADO_IMPLEMENTACION_FIVERTEN.md` son de octubre
de 2026 y describen una fase anterior (Render, Neon, Next.js 14): no los uses como
referencia técnica.

1. [Arquitectura](#1-arquitectura)
2. [Backend](#2-backend)
3. [Frontend](#3-frontend)
4. [Modelo de datos](#4-modelo-de-datos)
5. [Aislamiento entre empresas (RLS)](#5-aislamiento-entre-empresas-rls)
6. [Autenticación y permisos](#6-autenticación-y-permisos)
7. [Flujos de negocio](#7-flujos-de-negocio)
8. [Integraciones](#8-integraciones)
9. [Seguridad](#9-seguridad)
10. [Configuración](#10-configuración)
11. [Pruebas y calidad](#11-pruebas-y-calidad)
12. [Producción y operación](#12-producción-y-operación)
13. [Cómo hacer cambios habituales](#13-cómo-hacer-cambios-habituales)
14. [Limitaciones y pendientes](#14-limitaciones-y-pendientes)

## 1. Arquitectura

```mermaid
flowchart LR
  U[Navegador] -->|HTTPS| C[Caddy]
  subgraph L[Lightsail fiverten-server]
    C -->|"/api/*"| A[API NestJS :4000]
    C -->|resto| W[Web Next.js :3000]
    A --> P[(PostgreSQL 16)]
  end
  A --> S3[S3 y CloudFront: imágenes]
  A --> SES[Amazon SES: correo]
  A --> PP[PayPal]
  A --> G[Google OAuth]
  P -->|pg_dump diario| B[S3: copias]
```

| Capa | Tecnología |
|---|---|
| API | NestJS 11, TypeScript, Prisma 5, class-validator |
| Web | Next.js 15 (App Router), React 18, Tailwind CSS 3 |
| Base de datos | PostgreSQL 16 con Row-Level Security |
| Proxy y HTTPS | Caddy 2 con Let's Encrypt |
| Infraestructura | AWS Lightsail, Route 53, S3, CloudFront, SES, CloudTrail y GuardDuty (región `eu-west-3`) |

Decisiones que condicionan el resto del sistema:

- **Un solo dominio.** La web y la API comparten `fiverten.com`; la API cuelga de
  `/api`. Así las cookies son del mismo origen.
- **Aislamiento en la base de datos.** Cada consulta se ejecuta con el usuario y la
  empresa fijados en la transacción, y PostgreSQL filtra las filas.
- **Una sola instancia.** El límite de peticiones y las cachés de configuración viven
  en memoria. Para tener varias réplicas, ver [limitaciones](#14-limitaciones-y-pendientes).

## 2. Backend

Código en `backend/src`, con un módulo de NestJS por dominio. Todas las rutas llevan
el prefijo `/api`.

| Módulo | Responsabilidad |
|---|---|
| `auth` | Registro, login, Google, 2FA, sesiones, contraseñas y perfil del usuario |
| `organizations` | Datos de la empresa, sedes, miembros e invitaciones |
| `admin` | Super admin: métricas, empresas y usuarios |
| `reviews` | Reseñas, respuestas, moderación, casos, resoluciones, solicitudes y campañas |
| `verification` | Verificación de empresa, documentos, proyectos, certificaciones y captación |
| `seal`, `widget` | Sello SVG/PNG y script incrustable en webs de terceros |
| `billing` | Planes, suscripciones, pagos y PayPal |
| `clients` | Relaciones entre empresa y cliente |
| `analytics` | Eventos del perfil público, sin datos personales del visitante |
| `notifications` | Centro de avisos y correos de reseñas |
| `support` | Tickets de soporte |
| `privacy` | Derechos RGPD y exportación de datos |
| `settings` | Ajustes globales clave/valor, con caché de 30 s |
| `configuration` | Catálogos (sectores, países, idiomas, motivos) y plantillas de correo |
| `media` | Subida de imágenes |
| `maintenance` | Reglas de borrado de datos caducados |
| `mail` | Envío de correo |
| `prisma` | Cliente de base de datos y contexto RLS |
| `common` | Cifrado, tokens, contraseñas, TOTP, roles y validación de URL |
| `config` | Validación de variables de entorno al arrancar |
| `health` | `GET /api/health` |

Comportamiento común, definido en `app.setup.ts` y `app.module.ts`:

- **Validación:** un campo que no esté declarado en el DTO devuelve 400.
- **CSRF:** las peticiones que modifican datos se rechazan (403) si traen una cabecera
  `Origin` que no está en `CORS_ORIGIN`.
- **Límite de peticiones:** 100 por minuto e IP, y menos en las rutas sensibles (ver
  [API.md](API.md)). Se desactiva con `NODE_ENV=test`.
- **Cabeceras:** Helmet y `trust proxy = 1`, porque hay un único proxy (Caddy).

### Tareas programadas dentro de la API

| Tarea | Cuándo | Qué hace |
|---|---|---|
| `paypal-subscription-expiry` | 02:15 UTC | Vencimientos de planes pagados con PayPal y cancelaciones al final del periodo |
| `verification-renewal-reminders` | 09:00 Madrid | Correo para renovar la verificación, una vez por fecha de caducidad |

### Scripts de mantenimiento

| Comando | Uso |
|---|---|
| `npm run db:rls` | Crea o actualiza el rol `fiverten_app` y todas las políticas. Se puede repetir |
| `npm run db:seed` | Super admin, planes, catálogos y ajustes |
| `npm run db:seed:demo` | Empresa de demostración; borra y recrea sus datos |
| `npm run db:retention` | Borra tokens e invitaciones caducados, reseñas sin confirmar (7 días) e intentos de acceso (90 días). La lanza cada día `backup.sh` |
| `npm run db:encrypt-files` | Cifra los archivos antiguos guardados sin cifrar |

> **Cuidado con `db:seed` en producción:** sobrescribe nombre, precios, límites y
> visibilidad de los planes `free`, `starter`, `business` y `enterprise`, aunque se
> hayan cambiado en el panel.

## 3. Frontend

Código en `frontend/`, con App Router.

| Zona | Rutas | Acceso |
|---|---|---|
| Pública | `/`, `/empresas`, `/empresa/[slug]` y sus secciones, `/precios`, `/verificar-empresa`, `/trust-center`, `/metodologia`, `/como-funciona`, `/soluciones`, `/recursos` | Todos |
| Cuenta | `/login`, `/register`, `/forgot-password`, `/reset-password`, `/verify-email`, `/accept-invitation`, `/auth/google` | Todos |
| Cliente | `/review/[slug]`, `/confirmar-resena`, `/resolucion/[token]`, `/caso/[token]` | Sin cuenta. Salvo `/review`, requieren el enlace recibido por correo |
| Panel de empresa | `/app/*`: perfil, documentos, proyectos, opiniones, casos, clientes, analytics, sello, facturación, configuración y soporte | Miembros de la empresa |
| Administración | `/admin/*`: empresas, usuarios, reseñas, casos, suscripciones, configuración, verificaciones, certificaciones, solicitudes, privacidad y soporte | Equipo FIVERTEN |

Las rutas antiguas `/dashboard/*` redirigen a `/app/*` (`next.config.mjs`).

Piezas principales:

- **`lib/api.ts`**: único cliente HTTP, con todos los tipos. Guarda el token de acceso
  en memoria. Ante un 401 renueva la sesión una sola vez, aunque fallen varias
  peticiones a la vez, y repite la petición; si no puede, lleva al login.
- **`lib/auth-context.tsx`**: usuario, empresa y rol de la sesión (`useAuth`).
- **`middleware.ts`**: si falta la cookie indicadora `fiverten_session`, redirige
  `/app` y `/admin` al login. Es solo comodidad: quien autoriza es la API.
- **`components/DashboardShell.tsx`**: estructura y menú de ambos paneles.
- **`components/ui`**: piezas visuales compartidas.

Las variables `NEXT_PUBLIC_*` y `API_PROXY_TARGET` se fijan **al compilar**: cambiarlas
exige generar otra imagen.

## 4. Modelo de datos

El esquema está en `backend/prisma/schema.prisma` (51 modelos) y los cambios, en
`backend/prisma/migrations`. Parte de las restricciones (`CHECK`, índices parciales y
triggers) existe solo en el SQL de las migraciones, porque Prisma no la representa.

**Empresa, usuarios y facturación**

```mermaid
erDiagram
  Organization ||--o{ OrganizationMembership : tiene
  User ||--o{ OrganizationMembership : pertenece
  Role ||--o{ OrganizationMembership : asigna
  User ||--o{ Session : abre
  Session ||--o{ RefreshToken : rota
  Organization ||--o| Subscription : contrata
  Plan ||--o{ Subscription : define
  Organization ||--o{ Payment : paga
```

**Reseñas**

```mermaid
erDiagram
  Organization ||--o{ Review : recibe
  Review ||--o| ReviewResponse : respuesta
  Review ||--o{ ReviewReport : reportes
  Review ||--o| ReviewCase : evidencias
  Review ||--o{ ReviewResolution : resoluciones
  Review ||--o{ ModerationAction : historial
```

**Verificación**

```mermaid
erDiagram
  Organization ||--o{ VerificationRequest : solicita
  VerificationRequest ||--o{ VerificationDocument : documentos
  VerificationRequest ||--o{ VerificationProject : proyectos
  Organization ||--o{ VerificationEvent : auditoria
  Organization ||--o| PublicBadge : sello
```

| Área | Modelos |
|---|---|
| Identidad | `User`, `Session`, `RefreshToken`, `EmailVerification`, `PasswordResetToken`, `AuthAttempt` |
| Empresa | `Organization`, `OrganizationLocation`, `OrganizationMembership`, `OrganizationInvitation`, `Role`, `Permission`, `RolePermission` |
| Reseñas | `Review`, `ReviewRevision`, `ReviewResponse`, `ReviewReport`, `ReportReason`, `ModerationAction`, `ReviewResolution`, `ResolutionMessage`, `ReviewCase`, `ReviewCaseMessage`, `ReviewCaseFile` |
| Captación de reseñas | `ReviewRequest`, `ReviewCampaign`, `ClientRelation` |
| Verificación | `VerificationRequest`, `VerificationDocument`, `VerificationProject`, `Evidence`, `Certification`, `VerificationEvent`, `PublicBadge`, `VerificationInquiry` |
| Facturación | `Plan`, `Subscription`, `SubscriptionEvent`, `Payment` |
| Plataforma | `PlatformSetting`, `Sector`, `Country`, `Language`, `EmailTemplate`, `MediaFile`, `AnalyticsEvent` |
| Comunicación y privacidad | `Notification`, `SupportTicket`, `SupportTicketMessage`, `ConsentRecord`, `PrivacyRequest` |

Convenciones:

- Casi todos los identificadores son UUID. Cada empresa tiene además un `publicId`
  legible (`FT-XXXXX-XXX`).
- Tablas y columnas en `snake_case`; en el código, `camelCase`.
- Los estados son textos con `CHECK`, no tipos `enum` de PostgreSQL.
- Los tokens de sesión, de confirmación y de recuperación se guardan como hash SHA-256.
- `verification_events` y `moderation_actions` solo admiten inserciones: un trigger
  impide modificar o borrar.

## 5. Aislamiento entre empresas (RLS)

La API se conecta con `fiverten_app`, un rol que no es propietario de las tablas y al
que PostgreSQL aplica las políticas. Las migraciones usan el rol propietario.

Las consultas pasan por `PrismaService.withContext`, que abre una transacción y fija el
contexto:

```ts
await this.prisma.withContext({ orgId, userId }, (tx) =>
  tx.review.findMany({ where: { organizationId: orgId } }),
);
```

| Contexto | Variable en PostgreSQL | Permite ver |
|---|---|---|
| `userId` | `app.current_user` | Los datos del propio usuario |
| `orgId` | `app.current_org` | Los datos de esa empresa |
| `isPlatformAdmin: true` | `app.is_platform_admin` | Todo. Para administración y para buscar antes de conocer la identidad |

Reglas para quien programa:

1. **Usa siempre el `tx` recibido.** Una consulta con `this.prisma` directamente va sin
   contexto y no ve las filas protegidas.
2. **`isPlatformAdmin: true` desactiva el aislamiento.** Antes de usarlo, comprueba los
   permisos en el código y filtra por empresa.
3. **Toda tabla nueva necesita política** en `prisma/rls/setup-statements.ts`. La prueba
   `rls.e2e-spec.ts` falla si falta.

Activación y diagnóstico: [security/RLS.md](security/RLS.md).

## 6. Autenticación y permisos

### Sesión

| Elemento | Dónde vive | Duración |
|---|---|---|
| Token de acceso (JWT) | Memoria del navegador | 15 min |
| Token de refresco | Cookie `fiverten_refresh`, `httpOnly`, limitada a `/api/auth` | 30 días desde el login; no se prolonga al renovar |
| Indicador de sesión | Cookie `fiverten_session`, sin datos sensibles | Igual que el refresco |

- **Rotación:** cada renovación invalida el token de refresco anterior. Si uno ya usado
  vuelve a aparecer, se revoca la sesión por posible robo. Hay un margen de 10 segundos
  para que dos pestañas puedan renovar a la vez.
- **Revocación inmediata:** en cada petición se comprueban en la base el usuario, la
  sesión y la membresía. El rol se lee de la base, no del JWT.
- **Bloqueo:** 5 fallos seguidos bloquean la cuenta 15 minutos; después se cuenta de cero. También cuentan los
  códigos 2FA erróneos.
- **Contraseñas:** Argon2id. Los hashes bcrypt antiguos se convierten al iniciar sesión.
- **Cambio de contraseña:** cierra las demás sesiones. Restablecerla por correo las
  cierra todas.

### Segundo factor (TOTP)

Con 2FA activo, la contraseña o Google devuelven un reto de 5 minutos que se completa
en `POST /auth/mfa/verify`. En producción es obligatorio para el super admin, los
verificadores y los agentes de soporte: sin él, las rutas con `StaffMfaGuard` responden 403 `MFA_REQUIRED`.

### Google

Flujo OpenID Connect con PKCE. La cuenta se identifica por el `sub` de Google, no por
el correo. Si ya existe una cuenta con ese correo, se vincula. Si ese correo no estaba
verificado, además se anulan su contraseña y sus sesiones, por si alguien lo había
registrado antes que su dueño. Si no existe cuenta, el usuario solo indica el nombre de
su empresa.

### Roles

Rol dentro de la empresa. Cada nivel incluye los inferiores:

| Rol | Puede |
|---|---|
| `admin` | Todo: miembros, plan y pagos, envío de la verificación, certificaciones e imágenes de la empresa |
| `editor` | Editar el perfil y las sedes, responder reseñas, enviar solicitudes de reseña, y gestionar documentos, proyectos y clientes |
| `viewer` | Consultar y abrir tickets de soporte |

La propiedad no es un rol, sino la marca `isOwner` sobre una membresía `admin`. La API
impide dejar a una empresa sin propietario `admin` activo, y a la plataforma sin super
admin activo.

Marcas globales del usuario, independientes de la empresa:

| Marca | Acceso |
|---|---|
| `isSuperAdmin` | Todo `/admin` y `/support`; supera cualquier `@Roles` |
| `isVerifier` | Verificaciones, certificaciones, captación y nivel de verificación de las reseñas |
| `isSupportAgent` | Tickets de soporte |

En el código se combinan `JwtAuthGuard`, `RolesGuard` con `@Roles('editor')`,
`PlatformAdminGuard` con `@PlatformAdmin()`, `VerificationReviewerGuard` con
`@VerificationReviewer()`, `SupportStaffGuard` y `StaffMfaGuard`.

### Empresa suspendida

Una empresa con `isActive = false` o estado `suspended` o `inactive` solo puede usar
facturación y soporte, además de la cuenta personal de cada usuario. `JwtAuthGuard`
responde 403 `ORGANIZATION_SUSPENDED` en el resto de rutas `organizations/…` y en las
subidas `media/organization-…`. Una ruta de empresa que deba seguir abierta necesita
`@AllowSuspended()`. Su sello deja de mostrarse como verificado.

## 7. Flujos de negocio

### 7.1 Reseñas

```mermaid
stateDiagram-v2
  [*] --> pending: el cliente envía
  pending --> published: confirma el correo
  pending --> under_review: baja valoración o señal de fraude
  under_review --> published: publish
  under_review --> rejected: reject
  published --> reported: reporte
  reported --> published: unflag
  published --> hidden: hide
  reported --> hidden: hide
  hidden --> published: restore
  rejected --> published: restore
```

- El enlace de confirmación dura 7 días. Un mismo correo solo puede reseñar a una
  empresa una vez cada 30 días.
- **Señales de fraude:** `reviews.max_reviews_per_ip_day` o más reseñas previas (3 por
  defecto) a la misma empresa desde la misma IP en 24 horas, o enlaces en el texto.
- Una reseña reportada sigue visible hasta que se decide. `reject` y `hide` exigen motivo.
- El estado visible se calcula a partir de columnas independientes: `lifecycle_status`,
  `visibility` y `moderation_status`. Las transiciones están en
  `reviews/review-states.ts`.
- **Nivel de verificación:** `identified` (solo correo), `confirmed` (llegó por un
  enlace personalizado o un proyecto) o `verified` (revisada por FIVERTEN).
- Solo los proyectos con visibilidad `public` se ofrecen en el formulario y aparecen en
  la reseña. El proyecto pasa a `confirmed` cuando el cliente confirma su correo.
- En público nunca salen el correo ni la IP del autor, y el apellido se reduce a su inicial.

### 7.2 Caso de evidencias

Una reseña de 2 estrellas o menos (ajuste `reviews.low_rating_max`) no se publica al
confirmarse: abre un caso.

```mermaid
stateDiagram-v2
  [*] --> awaiting_admin
  awaiting_admin --> evidence_requested: el admin pide pruebas
  evidence_requested --> evidence_submitted: el cliente las aporta
  evidence_submitted --> company_notified: el admin las valida
  company_notified --> company_responded: la empresa responde
  company_notified --> closed
  company_responded --> closed
  closed --> [*]
```

| Cierre | Cuándo se permite |
|---|---|
| `rejected` | En cualquier fase anterior a avisar a la empresa |
| `published` | Con la empresa ya avisada |
| `withdrawn` | Con la empresa avisada y acuerdo de cliente y empresa |

El cliente participa con un enlace de 30 días, sin cuenta. La empresa no ve la
conversación previa entre el administrador y el cliente, solo las pruebas aportadas.

### 7.3 Resolución de incidencias

Para reseñas de baja valoración **ya publicadas**. La empresa abre una conversación y
el cliente responde desde un enlace de 30 días, donde puede actualizar su reseña y
aceptar o rechazar la solución. Se puede desactivar con el ajuste
`reviews.allow_low_rating_resolution`.

### 7.4 Verificación de empresa

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> submitted: la empresa envía
  submitted --> in_review: un revisor la abre
  in_review --> approved
  in_review --> rejected
  approved --> revoked
```

- **Para enviar hacen falta:** razón social, CIF/NIF, correo, descripción y perfil
  público activo; los documentos obligatorios (por defecto identidad, fiscal y
  domicilio) y al menos un proyecto. Se configura en los ajustes `verification.*`.
- **Al aprobar:** la empresa queda `verified` durante 365 días (configurable), se activa
  el sello y se registra un evento de auditoría. La misma validez se aplica cuando el
  super admin verifica a mano desde la ficha de la empresa.
- **Al revocar:** la verificación pasa a caducada y el sello, a revocado.
- **Caducidad:** se calcula al leer (`effectiveVerificationStatus`), sin tarea
  programada. La renovación se abre 30 días antes.

### 7.5 Sello y widget

```html
<img src="https://fiverten.com/api/seal/FT-XXXXX-XXX.svg" alt="Sello FIVERTEN">
<script src="https://fiverten.com/api/widget/FT-XXXXX-XXX.js"></script>
```

Muestran el estado actual de la empresa, con cachés de 1 y 2 minutos. Admiten el
`publicId` o el token del sello. El token cambia al reactivar un sello revocado; el
`publicId`, no.

### 7.6 Planes y pagos

| Plan | Mensual | Anual | Reseñas por periodo | Usuarios |
|---|---|---|---|---|
| Free | 0 € | 0 € | 50 | 1 |
| Starter | 29 € | 290 € | 500 | 3 |
| Business | 99 € | 990 € | 2.000 | 10 |
| Enterprise | A medida | A medida | Sin límite | Sin límite |

Valores en producción a 16/12/2026. Se editan en **Membresías → Planes**. La API aplica
los límites de reseñas y usuarios:

- Solo consumen cupo las reseñas con el correo confirmado.
- Una suscripción `cancelled` o `expired` aplica los límites de Free.
- Reactivar a un miembro cuenta como añadir un usuario.

Funciones de cada plan (`plans.features`, editables en **Membresías → Planes**):

| Función | Clave | Free | Starter | Business | Enterprise |
|---|---|---|---|---|---|
| Código QR | `qr` | No | Sí | Sí | Sí |
| Campañas de reseñas | `campaigns` | No | Sí | Sí | Sí |
| Abrir incidencias | `resolutions` | No | Sí | Sí | Sí |
| Widget | `widgets` | No | No | Sí | Sí |
| Analítica | `analytics` | `basic`: 30 días, sin fuentes | `standard`: 90 días | `advanced`: 365 días | `advanced` |
| Soporte prioritario | `prioritySupport` | No | No | No | Sí: sus tickets entran como mínimo en prioridad alta |

- `BillingService.assertFeature` responde 403 `PLAN_FEATURE_REQUIRED`. El widget de un plan
  que no lo incluye deja de mostrarse. El QR se genera en el navegador a partir de una URL
  pública, así que solo se limita en la pantalla.
- Responder reseñas, el sello y las solicitudes individuales están en todos los planes.
- Las incidencias ya abiertas se pueden terminar aunque se pierda el plan.
- `features.api` (Enterprise) no hace nada: no existe una API para clientes.

Una empresa solo puede activar sin pagar el plan con código `free`. Cualquier otro plan
con precio 0 se considera **a medida** (como Enterprise) y solo lo asigna el super admin
desde la ficha de la empresa.

```mermaid
sequenceDiagram
  participant E as Empresa
  participant A as API
  participant P as PayPal
  E->>A: POST /organizations/me/subscription/checkout
  A->>A: Crea un pago pendiente
  A->>P: Crea la orden
  A-->>E: Enlace de PayPal
  E->>P: Aprueba el pago
  P-->>E: Vuelve a /app/facturacion/paypal
  E->>A: POST /organizations/me/subscription/checkout/capture
  A->>P: Captura el pago
  A->>A: Comprueba importe y moneda, y activa el plan
  P->>A: Webhook firmado, como respaldo
```

- Son **pagos únicos por periodo**, no cobros recurrentes: la empresa renueva a mano.
  Renovar el mismo plan y ciclo antes de vencer suma el tiempo al periodo actual.
- La activación bloquea la fila del pago y no se repite, aunque lleguen a la vez el
  retorno del comprador y el webhook.
- **Al vencer**, la suscripción pasa a `past_due` y, tras 7 días de gracia, vuelve a
  Free. Solo afecta a suscripciones cuyo último pago fue por PayPal.
- **Una cancelación al final del periodo** vuelve a Free sin gracia, sea cual sea la
  forma de pago, también en planes asignados a mano.
- **Un reembolso** marca el pago como `refunded`, pero no retira el plan: hay que
  revisarlo a mano.
- PayPal no admite todas las monedas (por ejemplo, PEN). La lista está en
  `billing/paypal.service.ts`.

## 8. Integraciones

| Servicio | Uso | Si no está configurado |
|---|---|---|
| PayPal | Cobro de planes | No se puede pagar; el checkout responde 503 |
| Google | Inicio de sesión | El botón indica que no está disponible |
| S3 (variables `R2_*`) | Imágenes públicas | Se guardan en la tabla `media_files` |
| SMTP o Resend | Correo | Modo `json`: no se envía nada |
| ClamAV | Antivirus de archivos | Se marcan `not_scanned`; con `UPLOAD_SCAN_REQUIRED=true` se rechazan |

### Credenciales de PayPal

Las pone el super admin en **Membresías → PayPal**. Tienen prioridad sobre las
variables `PAYPAL_*` y se aplican sin reiniciar.

1. En <https://developer.paypal.com>, crear una app en **Live** (o **Sandbox** para pruebas).
2. Añadirle un webhook a `https://fiverten.com/api/billing/paypal/webhook` con los
   eventos que indica el panel.
3. Copiar Client ID, Secret y Webhook ID, y pulsar **Comprobar y guardar**.

La API valida los datos con PayPal antes de guardarlos. El Secret se cifra en
`platform_settings` (clave `billing.paypal`) y ningún endpoint lo devuelve.

En Sandbox no se cobra dinero real, pero **el plan sí se activa**. No dejes ese modo
activo en producción.

### Correo

Las plantillas se editan en **Configuración**. El ajuste `notifications.email_enabled`
desactiva los avisos, incluidos los recordatorios de renovación.

## 9. Seguridad

| Riesgo | Medida |
|---|---|
| Acceso a datos de otra empresa | RLS en PostgreSQL, además de los filtros del código |
| Robo de sesión | Token de acceso solo en memoria; refresco `httpOnly` con rotación y detección de reutilización |
| Averiguar qué correos existen | Mensajes genéricos y tiempos de respuesta equiparados |
| Fuerza bruta | Bloqueo de cuenta y límite de peticiones |
| Bots en formularios | Campo trampa en registro y reseñas |
| Archivos maliciosos | Comprobación de la firma binaria, límite de tamaño y ClamAV opcional |
| Filtración de documentos | Cifrado AES-256-GCM en la base; descarga solo con permisos o con el enlace del cliente |
| Webhooks falsos | Firma verificada con la API de PayPal |
| Manipulación de la auditoría | Tablas de solo inserción |
| Clickjacking | `X-Frame-Options` y `frame-ancestors` en Caddy |

Tamaños máximos: 5 MB por imagen, 10 MB por documento de verificación, y 5 archivos de
5 MB por mensaje en los casos.

### Claves

| Variable | Protege | Si se pierde o cambia |
|---|---|---|
| `FILE_ENCRYPTION_KEY` | Documentos y archivos guardados en la base | No se pueden leer sin la clave original |
| `MFA_ENCRYPTION_KEY` | Secretos 2FA y Secret de PayPal | Hay que reconfigurar los 2FA y volver a introducir el Secret |
| `JWT_ACCESS_SECRET` | Firma de los tokens de acceso | Dejan de valer; el navegador los renueva con el refresco |

Si faltan las dos primeras, se derivan de `JWT_ACCESS_SECRET`. En producción están
definidas y **no** van en las copias de la base: guárdalas en un gestor de contraseñas.

## 10. Configuración

Las plantillas comentadas son `backend/.env.example`, `frontend/.env.example` y
`deploy/aws/api.env.example`. La API valida las variables al arrancar y no inicia si
hay errores (`config/env.validation.ts`).

**Necesarias en producción**

| Variable | Nota |
|---|---|
| `DATABASE_URL` | Rol propietario: migraciones y `db:rls` |
| `APP_DATABASE_URL` | Rol `fiverten_app`: la usa la API |
| `APP_DB_PASSWORD` | La misma contraseña que en `APP_DATABASE_URL` |
| `DB_RLS_ENABLED` | Debe ser `true` |
| `JWT_ACCESS_SECRET` | 32 caracteres o más |
| `FRONTEND_URL`, `CORS_ORIGIN` | `https://fiverten.com` |
| `FILE_ENCRYPTION_KEY`, `MFA_ENCRYPTION_KEY`, `JWT_MFA_SECRET` | La API arranca sin ellas, pero deben ser claves propias |

**Opcionales por función**

| Grupo | Variables |
|---|---|
| Sesión | `JWT_ACCESS_TTL`, `JWT_REFRESH_TTL_DAYS`, `REFRESH_COOKIE_NAME`, `COOKIE_SECURE`, `COOKIE_SAMESITE`, `COOKIE_PATH` |
| Cuentas | `MAX_FAILED_LOGINS`, `LOCK_MINUTES`, `REQUIRE_EMAIL_VERIFICATION`, `REQUIRE_STAFF_MFA` |
| Caducidad de enlaces | `EMAIL_VERIFICATION_TTL_HOURS`, `PASSWORD_RESET_TTL_MINUTES`, `INVITATION_TTL_HOURS`, `REVIEW_REQUEST_TTL_DAYS` |
| Correo | `MAIL_TRANSPORT`, `MAIL_FROM`, `SMTP_*`, `RESEND_API_KEY` |
| Imágenes | `R2_*` |
| Antivirus | `CLAMAV_HOST`, `CLAMAV_PORT`, `UPLOAD_SCAN_REQUIRED` |
| Google | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` |
| PayPal | `PAYPAL_*` (mejor desde el panel) |
| Web, al compilar | `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SITE_URL`, `API_PROXY_TARGET`, `NEXT_OUTPUT` |

Los ajustes de negocio (registro abierto, umbral de baja valoración, requisitos de
verificación…) no son variables: se cambian en **Configuración** del panel.

## 11. Pruebas y calidad

| Qué | Dónde | Cómo |
|---|---|---|
| Unitarias | `backend/src/**/*.spec.ts` | `npm run test:unit` |
| API, con PostgreSQL real | `backend/test` | `npm test` |
| Navegador | `frontend/e2e` | `npm run e2e` |
| Humo en producción | `frontend/e2e-prod` | `npx playwright test -c e2e-prod/playwright.prod.config.ts` |
| Tipos, estilo y formato | Ambos proyectos | `npm run typecheck`, `npm run lint`, `npm run format:check` |

- Las pruebas de la API usan la base `fiverten_test` (o `TEST_DATABASE_URL`) y **vacían
  sus tablas**. Debe existir y tener las migraciones aplicadas:

  ```bash
  DATABASE_URL="postgresql://postgres:postgres@localhost:5432/fiverten_test?schema=public" \
    npx prisma migrate deploy
  ```

- Las de navegador necesitan antes `npm run build` en el backend. Para sembrar datos
  usan `E2E_DATABASE_URL`, que debe ser siempre una base local.
- Las pruebas de la API simulan PayPal y Google.
- GitHub Actions (`.github/workflows/ci.yml`) ejecuta tipos, estilo, pruebas de la API y
  compilación del frontend. Las de navegador se lanzan a mano antes de desplegar.

## 12. Producción y operación

Cuatro contenedores en `/opt/fiverten`: `postgres`, `api`, `web` y `caddy`. Solo Caddy
está expuesto. Los comandos completos están en
[deploy/aws/README.md](../deploy/aws/README.md).

**Desplegar**

1. Pasar las pruebas y hacer commit.
2. Hacer una copia: `/opt/fiverten/backup.sh`.
3. Etiquetar las imágenes actuales como `prev`, para poder volver atrás.
4. Compilar en local, transferir con `docker save | docker load` y ejecutar
   `docker compose up -d`. La API aplica las migraciones al arrancar.
5. Si hay tablas nuevas: `docker compose exec api npm run db:rls`.
6. Comprobar `https://fiverten.com/api/health` y un inicio de sesión.

La transferencia ronda los 200 MB y puede tardar unos 20 minutos, según la conexión. La
web sigue disponible hasta el reinicio.

**Volver atrás:** `API_TAG=prev WEB_TAG=prev docker compose up -d`. No deshace las
migraciones: si una es incompatible con la versión anterior, hay que restaurar la copia.

**Diagnóstico**

| Síntoma | Dónde mirar |
|---|---|
| La API no arranca | `docker compose logs api`: errores de configuración o de conexión |
| `Authentication failed` con la base | [security/RLS.md](security/RLS.md), último apartado |
| No llegan correos | Registros de la API al arrancar ("SMTP listo") y estado de SES |
| El admin recibe 403 | Le falta activar la verificación en dos pasos |
| PayPal sin configurar | Membresías → PayPal. Si vuelve a pedir el Secret, cambió `MFA_ENCRYPTION_KEY` |
| Cobro sin plan activo | Buscar el id de la orden en Membresías → Pagos y en los registros de la API |

**Copias:** `pg_dump` diario a las 03:15, con 7 días en el servidor y 35 en S3, más una
instantánea diaria del disco. Detalles en [security/BACKUPS.md](security/BACKUPS.md).

## 13. Cómo hacer cambios habituales

**Añadir una tabla**

1. Definir el modelo en `schema.prisma` y crear la migración con `npm run prisma:migrate`.
2. Añadir la política en `prisma/rls/setup-statements.ts` (`tenantTablePolicy`,
   `userTablePolicy`, `platformTablePolicy` o `catalogTablePolicy`).
3. Ejecutar `npm run db:rls` en cada entorno y `npm test -- rls`.

**Añadir un endpoint**

1. Crear el DTO con class-validator, el método del servicio con `withContext` y la ruta.
2. Elegir los guards. Una ruta sin `JwtAuthGuard` es pública.
3. Añadir el método y sus tipos en `frontend/lib/api.ts`, la prueba en `backend/test` y
   la ruta en [API.md](API.md).

**Añadir un ajuste global**

1. Declararlo en `SETTING_DEFAULTS` (`settings/settings.service.ts`).
2. Leerlo con `settings.get(...)` donde se aplique y añadirlo a la pantalla de Configuración.

Los secretos **no** van en `SETTING_DEFAULTS`, porque `/admin/settings` los devolvería.
Sigue el ejemplo de `billing/paypal-config.service.ts`.

## 14. Limitaciones y pendientes

Comprobado en el código y en el servidor el 16/12/2026.

**Conviene corregir**

1. **La API e integraciones de Enterprise no existen.** Las menciona la descripción del
   plan.

**Límites conocidos**

- **Escalado:** con varias réplicas harían falta un almacén compartido para el límite de
  peticiones y evitar que las tareas programadas se ejecuten en cada una.
- **Copias diarias, sin recuperación a un momento concreto:** se puede perder hasta un
  día de datos.
- **Sin antivirus en producción:** los archivos quedan como `not_scanned`.
