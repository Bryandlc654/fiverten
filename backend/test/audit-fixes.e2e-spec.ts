import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Plan } from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PaypalCheckoutService } from '../src/billing/paypal-checkout.service';
import { hashPassword } from '../src/common/passwords';
import { hashToken } from '../src/common/tokens';
import { MailService } from '../src/mail/mail.service';
import { applyRetention } from '../src/maintenance/retention';
import { PrismaService } from '../src/prisma/prisma.service';

const PASSWORD = 'Secret1234';
const ORG = '/api/organizations/me';
const DAY_MS = 86_400_000;
const TRUNCATE =
  'TRUNCATE TABLE "organizations","users","roles","permissions","role_permissions","organization_memberships","organization_invitations","reviews","review_requests","review_campaigns","review_responses","sessions","refresh_tokens","email_verifications","password_reset_tokens","auth_attempts","notifications","review_cases","review_case_messages","review_case_files","review_resolutions","resolution_messages","review_reports","moderation_actions","plans","subscriptions","subscription_events","payments","platform_settings","email_templates","sectors","countries","languages","report_reasons","support_tickets","support_ticket_messages","media_files" RESTART IDENTITY CASCADE';

describe('Correcciones de la auditoría (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let free: Plan;
  let big: Plan;
  let root: { id: string; auth: { Authorization: string } };

  const http = () => request(app.getHttpServer());

  async function login(email: string) {
    const response = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return { Authorization: `Bearer ${response.body.accessToken as string}` };
  }

  async function register(name: string) {
    const response = await http()
      .post('/api/auth/register')
      .send({ email: `${name}@audit.test`, password: PASSWORD, companyName: name })
      .expect(201);
    return {
      auth: { Authorization: `Bearer ${response.body.accessToken as string}` },
      org: response.body.organization as { id: string; slug: string; publicId: string },
      user: response.body.user as { id: string; email: string },
    };
  }

  function submitReview(slug: string, email: string, extra: object = {}) {
    return http()
      .post(`/api/public/organizations/${slug}/reviews`)
      .send({
        name: 'Ana Prueba',
        email,
        rating: 5,
        body: 'Una reseña de prueba suficientemente larga',
        consent: true,
        ...extra,
      });
  }

  const assignPlan = (orgId: string, planId: string) =>
    http()
      .put(`/api/admin/organizations/${orgId}/subscription`)
      .set(root.auth)
      .send({ planId })
      .expect(200);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.listen(0);
    prisma = app.get(PrismaService);
    const mail = app.get(MailService);
    jest.spyOn(mail, 'sendEmailVerification').mockResolvedValue(undefined);
    jest.spyOn(mail, 'sendOrganizationInvitation').mockResolvedValue(undefined);
    jest.spyOn(mail, 'sendReviewConfirmation').mockResolvedValue(undefined);
    await prisma.$executeRawUnsafe(TRUNCATE);

    free = await prisma.plan.create({
      data: { code: 'free', name: 'Free', userLimit: 3, reviewLimit: 2 },
    });
    big = await prisma.plan.create({
      data: {
        code: 'big',
        name: 'Big',
        priceMonthly: 50,
        priceYearly: 500,
        userLimit: 50,
        reviewLimit: 900,
      },
    });
    const user = await prisma.user.create({
      data: {
        email: 'root@audit.test',
        username: 'root-audit',
        passwordHash: await hashPassword(PASSWORD),
        isActive: true,
        isSuperAdmin: true,
      },
    });
    root = { id: user.id, auth: await login(user.email) };
  });

  afterAll(async () => {
    // Los planes de esta prueba no deben limitar a las siguientes.
    await prisma.$executeRawUnsafe(TRUNCATE);
    await app.close();
  });

  it('la exportación solo incluye datos por correo si el correo está verificado', async () => {
    const company = await register('exporta');
    await prisma.review.create({
      data: {
        organizationId: company.org.id,
        reviewerName: 'Persona Real',
        reviewerEmail: 'victima@audit.test',
        rating: 1,
        body: 'Texto sin publicar',
        consent: true,
      },
    });
    const impostor = await register('victima');

    const before = await http().get('/api/privacy/export').set(impostor.auth).expect(200);
    expect(before.body.reviews).toEqual([]);
    expect(before.body.notice).toContain('Verifica tu correo');

    await prisma.user.update({
      where: { id: impostor.user.id },
      data: { emailVerifiedAt: new Date() },
    });
    const after = await http().get('/api/privacy/export').set(impostor.auth).expect(200);
    expect(after.body.reviews).toHaveLength(1);
    expect(after.body.notice).toBeUndefined();
  });

  it('el perfil público solo muestra las sedes marcadas como públicas', async () => {
    const company = await register('sedes');
    await http()
      .post(`${ORG}/locations`)
      .set(company.auth)
      .send({ label: 'Privada', addressLine: 'Calle Privada 1' })
      .expect(201);
    await http()
      .post(`${ORG}/locations`)
      .set(company.auth)
      .send({ label: 'Oficina', isPublic: true })
      .expect(201);
    await prisma.organization.update({ where: { id: company.org.id }, data: { isPublic: true } });

    const base = `/api/public/organizations/${company.org.slug}`;
    const profile = await http().get(base).expect(200);
    const verification = await http().get(`${base}/verification`).expect(200);
    for (const locations of [profile.body.locations, verification.body.organization.locations]) {
      expect(locations.map((item: { label: string }) => item.label)).toEqual(['Oficina']);
    }
  });

  it('los proyectos privados no se ofrecen y el cliente se confirma con su correo', async () => {
    const company = await register('proyectos');
    const organizationId = company.org.id;
    await prisma.organization.update({
      where: { id: organizationId },
      data: { verificationStatus: 'verified', isPublic: true },
    });
    const approved = await prisma.verificationRequest.create({
      data: { organizationId, status: 'approved', reviewedAt: new Date() },
    });
    const project = (name: string, publicVisibility: string) =>
      prisma.verificationProject.create({
        data: { organizationId, requestId: approved.id, name, publicVisibility },
      });
    const hidden = await project('Confidencial', 'private');
    const visible = await project('Visible', 'public');

    const form = await http()
      .get(`/api/public/organizations/${company.org.slug}/review-form`)
      .expect(200);
    expect(form.body.projects.map((item: { name: string }) => item.name)).toEqual(['Visible']);
    await submitReview(company.org.slug, 'a@cliente.test', { projectId: hidden.id }).expect(400);

    const sent = await submitReview(company.org.slug, 'b@cliente.test', { projectId: visible.id });
    expect(sent.status).toBeLessThan(300);
    const status = async () =>
      (await prisma.verificationProject.findUniqueOrThrow({ where: { id: visible.id } }))
        .clientStatus;
    expect(await status()).toBe('identified');

    await prisma.review.updateMany({
      where: { reviewerEmail: 'b@cliente.test' },
      data: { confirmTokenHash: hashToken('token-de-proyecto-audit') },
    });
    const confirmed = await http()
      .post('/api/public/reviews/confirm')
      .send({ token: 'token-de-proyecto-audit' });
    expect(confirmed.status).toBeLessThan(300);
    expect(await status()).toBe('confirmed');

    // Si el proyecto pasa a privado, su nombre desaparece de la reseña pública.
    const list = () => http().get(`/api/public/organizations/${company.org.slug}/reviews`);
    expect((await list()).body.items[0].project.name).toBe('Visible');
    await prisma.verificationProject.update({
      where: { id: visible.id },
      data: { publicVisibility: 'private' },
    });
    expect((await list()).body.items[0].project).toBeNull();
  });

  it('una empresa suspendida solo puede usar facturación y soporte', async () => {
    const company = await register('suspendida');
    await prisma.organization.update({
      where: { id: company.org.id },
      data: { verificationStatus: 'verified', isPublic: true },
    });
    const seal = async () =>
      String((await http().get(`/api/seal/${company.org.publicId}.svg`).buffer(true)).body);
    expect(await seal()).toContain('Empresa verificada');

    const setStatus = (status: string) =>
      http()
        .patch(`/api/admin/organizations/${company.org.id}`)
        .set(root.auth)
        .send({ status })
        .expect(200);
    await setStatus('suspended');

    expect(await seal()).not.toContain('Empresa verificada');
    const blocked = await http().get(`${ORG}/reviews`).set(company.auth).expect(403);
    expect(blocked.body.code).toBe('ORGANIZATION_SUSPENDED');
    await http().patch(ORG).set(company.auth).send({ description: 'x' }).expect(403);
    await http().get(`${ORG}/stats`).set(company.auth).expect(403);
    const upload = await http().post('/api/media/organization-logo').set(company.auth).expect(403);
    expect(upload.body.code).toBe('ORGANIZATION_SUSPENDED');
    // Las rutas personales siguen abiertas: el avatar falla por falta de archivo.
    await http().post('/api/media/avatar').set(company.auth).expect(400);

    await http().get(`${ORG}/subscription`).set(company.auth).expect(200);
    await http()
      .post(`${ORG}/tickets`)
      .set(company.auth)
      .send({ subject: 'Reactivar empresa', message: 'Queremos volver a estar activos' })
      .expect(201);
    const me = await http().get('/api/auth/me').set(company.auth).expect(200);
    expect(me.body.organization.isSuspended).toBe(true);

    await setStatus('active');
    await http().get(`${ORG}/reviews`).set(company.auth).expect(200);
  });

  it('las reseñas sin confirmar no consumen el cupo del plan', async () => {
    const company = await register('cupo');
    for (let index = 0; index < 4; index += 1) {
      const sent = await submitReview(company.org.slug, `falso${index}@cliente.test`);
      expect(sent.status).toBeLessThan(300);
    }
    await prisma.review.updateMany({
      where: { reviewerEmail: { in: ['falso0@cliente.test', 'falso1@cliente.test'] } },
      data: { emailConfirmedAt: new Date() },
    });
    await submitReview(company.org.slug, 'otro@cliente.test').expect(403);
  });

  it('una suscripción cancelada aplica los límites de Free', async () => {
    const company = await register('cancelada');
    await assignPlan(company.org.id, big.id);
    const { id } = await prisma.subscription.findUniqueOrThrow({
      where: { organizationId: company.org.id },
    });
    await http()
      .post(`/api/admin/subscriptions/${id}/cancel`)
      .set(root.auth)
      .send({ immediate: true });

    const current = await http().get(`${ORG}/subscription`).set(company.auth).expect(200);
    expect(current.body.plan.code).toBe('free');
    expect(current.body.subscription.status).toBe('cancelled');
    const invite = (index: number) =>
      http()
        .post(`${ORG}/invitations`)
        .set(company.auth)
        .send({ email: `invitado${index}@audit.test`, role: 'viewer' });
    await invite(1).expect(201);
    await invite(2).expect(201);
    await invite(3).expect(400);
  });

  it('la cancelación al final del periodo se cumple en planes asignados a mano', async () => {
    const cancelled = await register('manualfin');
    const kept = await register('manualsigue');
    await assignPlan(cancelled.org.id, big.id);
    await assignPlan(kept.org.id, big.id);
    const { id } = await prisma.subscription.findUniqueOrThrow({
      where: { organizationId: cancelled.org.id },
    });
    await http()
      .post(`/api/admin/subscriptions/${id}/cancel`)
      .set(root.auth)
      .send({ immediate: false });

    const expiry = app.get(PaypalCheckoutService);
    const planOf = async (organizationId: string) =>
      (await prisma.subscription.findUniqueOrThrow({ where: { organizationId } })).planId;
    await expiry.expireSubscriptions();
    expect(await planOf(cancelled.org.id)).toBe(big.id);

    await expiry.expireSubscriptions(new Date(Date.now() + 40 * DAY_MS));
    expect(await planOf(cancelled.org.id)).toBe(free.id);
    expect(await planOf(kept.org.id)).toBe(big.id);
  });

  it('reactivar miembros respeta el límite de usuarios', async () => {
    const company = await register('miembros');
    const role = await prisma.role.findFirstOrThrow({
      where: { organizationId: company.org.id, baseRole: 'viewer' },
    });
    const ids: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      const user = await prisma.user.create({
        data: {
          email: `miembro${index}@audit.test`,
          username: `miembro-audit-${index}`,
          passwordHash: 'x',
        },
      });
      const membership = await prisma.organizationMembership.create({
        data: {
          organizationId: company.org.id,
          userId: user.id,
          roleId: role.id,
          isActive: false,
        },
      });
      ids.push(membership.id);
    }
    const activate = (id: string) =>
      http().patch(`${ORG}/members/${id}`).set(company.auth).send({ isActive: true });
    await activate(ids[0]).expect(200);
    await activate(ids[1]).expect(200);
    await activate(ids[2]).expect(400);
    await http()
      .patch(`/api/admin/organizations/${company.org.id}/members/${ids[2]}`)
      .set(root.auth)
      .send({ isActive: true })
      .expect(400);
  });

  it('volver a Free desde un plan anual empieza un periodo mensual', async () => {
    const company = await register('anual');
    await prisma.subscription.update({
      where: { organizationId: company.org.id },
      data: {
        planId: big.id,
        billingCycle: 'yearly',
        currentPeriodStart: new Date(Date.now() - 200 * DAY_MS),
        currentPeriodEnd: new Date(Date.now() + 165 * DAY_MS),
      },
    });
    for (let index = 0; index < 5; index += 1) {
      await prisma.review.create({
        data: {
          organizationId: company.org.id,
          reviewerName: 'Cliente',
          reviewerEmail: `antiguo${index}@cliente.test`,
          rating: 5,
          body: 'Reseña antigua',
          consent: true,
          emailConfirmedAt: new Date(),
          createdAt: new Date(Date.now() - 150 * DAY_MS),
        },
      });
    }
    const changed = await http()
      .post(`${ORG}/subscription/change`)
      .set(company.auth)
      .send({ planId: free.id })
      .expect(200);
    expect(changed.body.billingCycle).toBe('monthly');
    const end = new Date(changed.body.currentPeriodEnd as string).getTime();
    expect(end).toBeLessThan(Date.now() + 32 * DAY_MS);
    const sent = await submitReview(company.org.slug, 'nuevo@cliente.test');
    expect(sent.status).toBeLessThan(300);
  });

  it('la empresa nunca se queda sin propietario administrador', async () => {
    const company = await register('propietario');
    const { id } = await prisma.organizationMembership.findFirstOrThrow({
      where: { organizationId: company.org.id, isOwner: true },
    });
    const own = await http()
      .patch(`${ORG}/members/${id}`)
      .set(company.auth)
      .send({ role: 'viewer' })
      .expect(400);
    expect(own.body.message).toContain('propietario');
    for (const change of [{ role: 'viewer' }, { isActive: false }]) {
      await http()
        .patch(`/api/admin/organizations/${company.org.id}/members/${id}`)
        .set(root.auth)
        .send(change)
        .expect(400);
    }
  });

  it('siempre queda al menos un super admin activo', async () => {
    const demote = () =>
      http().patch(`/api/admin/users/${root.id}`).set(root.auth).send({ isSuperAdmin: false });
    await demote().expect(400);
    expect(await prisma.user.count({ where: { isSuperAdmin: true } })).toBe(1);

    const second = await register('segundoadmin');
    await prisma.user.update({ where: { id: second.user.id }, data: { isSuperAdmin: true } });
    await demote().expect(200);
    await prisma.user.update({ where: { id: root.id }, data: { isSuperAdmin: true } });
  });

  it('el soporte exige la verificación en dos pasos', async () => {
    const agent = await register('agente');
    await prisma.user.update({ where: { id: agent.user.id }, data: { isSupportAgent: true } });
    const previous = process.env.REQUIRE_STAFF_MFA;
    process.env.REQUIRE_STAFF_MFA = 'true';
    try {
      const blocked = await http().get('/api/support/stats').set(agent.auth).expect(403);
      expect(blocked.body.code).toBe('MFA_REQUIRED');
      await prisma.user.update({ where: { id: agent.user.id }, data: { mfaEnabled: true } });
      await http().get('/api/support/stats').set(agent.auth).expect(200);
    } finally {
      if (previous === undefined) delete process.env.REQUIRE_STAFF_MFA;
      else process.env.REQUIRE_STAFF_MFA = previous;
    }
  });

  it('la limpieza diaria borra solo lo caducado', async () => {
    const company = await register('limpieza');
    const old = new Date(Date.now() - 8 * DAY_MS);
    const review = (email: string, data: object) =>
      prisma.review.create({
        data: {
          organizationId: company.org.id,
          reviewerName: 'Cliente',
          reviewerEmail: email,
          rating: 5,
          body: 'Reseña',
          consent: true,
          ...data,
        },
      });
    await review('vieja@limpieza.test', { createdAt: old });
    await review('reciente@limpieza.test', {});
    await review('confirmada@limpieza.test', { createdAt: old, emailConfirmedAt: old });
    await prisma.authAttempt.create({
      data: { attemptType: 'login', success: true, createdAt: new Date(Date.now() - 91 * DAY_MS) },
    });

    const result = await prisma.$transaction((tx) => applyRetention(tx));
    expect(result.authAttempts).toBe(1);
    const left = await prisma.review.findMany({
      where: { organizationId: company.org.id },
      orderBy: { reviewerEmail: 'asc' },
    });
    expect(left.map((item) => item.reviewerEmail)).toEqual([
      'confirmada@limpieza.test',
      'reciente@limpieza.test',
    ]);
  });

  it('al terminar un bloqueo se vuelve a empezar la cuenta de fallos', async () => {
    const company = await register('bloqueo');
    const attempt = (password: string) =>
      http().post('/api/auth/login').send({ email: company.user.email, password });
    for (let index = 0; index < 5; index += 1) await attempt('Incorrecta1').expect(401);
    await attempt(PASSWORD).expect(401);

    await prisma.user.update({
      where: { id: company.user.id },
      data: { lockedUntil: new Date(Date.now() - 1000) },
    });
    await attempt('Incorrecta1').expect(401);
    await attempt(PASSWORD).expect(200);
  });

  it('verificar a mano pone la caducidad y editar la empresa no la mueve', async () => {
    const company = await register('verificamanual');
    const edit = (body: object) =>
      http()
        .patch(`/api/admin/organizations/${company.org.id}`)
        .set(root.auth)
        .send(body)
        .expect(200);
    const dates = () =>
      prisma.organization.findUniqueOrThrow({
        where: { id: company.org.id },
        select: { verifiedAt: true, verificationExpiresAt: true },
      });

    await prisma.organization.update({
      where: { id: company.org.id },
      data: { verificationExpiresAt: new Date(Date.now() - DAY_MS) },
    });
    await edit({ verificationStatus: 'verified', verificationReason: 'Revisada a mano' });
    const first = await dates();
    const days = (first.verificationExpiresAt!.getTime() - Date.now()) / DAY_MS;
    expect(Math.round(days)).toBe(365);

    await edit({ verificationStatus: 'verified', description: 'Nueva descripción' });
    expect(await dates()).toEqual(first);
  });

  it('el directorio ordena por nota y trata % como texto', async () => {
    const seed = async (name: string, ratings: number[]) => {
      const company = await register(name);
      await prisma.organization.update({ where: { id: company.org.id }, data: { isPublic: true } });
      await prisma.review.createMany({
        data: ratings.map((rating, index) => ({
          organizationId: company.org.id,
          reviewerName: 'Cliente',
          reviewerEmail: `${name}${index}@cliente.test`,
          rating,
          body: 'Reseña',
          consent: true,
          emailConfirmedAt: new Date(),
          lifecycleStatus: 'published',
          visibility: 'public',
          publishedAt: new Date(),
        })),
      });
    };
    await seed('rankmuchas', [2, 2, 2, 3]);
    await seed('rankmejor', [5]);
    await seed('rankempate', [5, 5]);
    await seed('ranksin', []);

    const list = async (query: string) => {
      const response = await http().get(`/api/public/organizations?${query}`).expect(200);
      return (response.body.items as { tradeName: string }[]).map((item) => item.tradeName);
    };
    const expected = ['rankempate', 'rankmejor', 'rankmuchas', 'ranksin'];
    expect(await list('search=rank&sort=rating')).toEqual(expected);
    expect(await list('search=rank&sort=rating&page=2&pageSize=2')).toEqual(expected.slice(2));
    expect(await list('search=%25')).toEqual([]);
  });

  it('los ajustes del panel se aplican', async () => {
    const save = (settings: object) =>
      http().patch('/api/admin/settings').set(root.auth).send({ settings }).expect(200);
    await save({
      'general.default_currency': 'usd',
      'general.default_locale': 'en',
      'general.maintenance_mode': true,
      'notifications.default_new_reviews': false,
      'reviews.max_reviews_per_ip_day': 1,
    });

    const config = await http().get('/api/public/config').expect(200);
    expect(config.body.maintenanceMode).toBe(true);

    const company = await register('ajustes');
    expect(
      await prisma.organization.findUniqueOrThrow({ where: { id: company.org.id } }),
    ).toMatchObject({
      billingCurrency: 'USD',
      locale: 'en',
      notifyNewReviews: false,
      notifyNegativeReviews: true,
    });

    // Segunda reseña desde la misma IP: con máximo 1 pasa a revisión.
    for (const email of ['ip1@cliente.test', 'ip2@cliente.test']) {
      const sent = await submitReview(company.org.slug, email);
      expect(sent.status).toBeLessThan(300);
    }
    await prisma.review.updateMany({
      where: { reviewerEmail: 'ip2@cliente.test' },
      data: { confirmTokenHash: hashToken('token-de-ip-audit-2') },
    });
    const confirmed = await http()
      .post('/api/public/reviews/confirm')
      .send({ token: 'token-de-ip-audit-2' })
      .expect(200);
    expect(confirmed.body.status).toBe('under_review');

    await save({
      'general.default_currency': 'EUR',
      'general.default_locale': 'es',
      'general.maintenance_mode': false,
      'notifications.default_new_reviews': true,
      'reviews.max_reviews_per_ip_day': 3,
    });
  });

  it('cada plan da acceso solo a sus funciones', async () => {
    const company = await register('funciones');
    await prisma.organization.update({ where: { id: company.org.id }, data: { isPublic: true } });
    const plan = (code: string, features: object) =>
      prisma.plan.create({ data: { code, name: code, priceMonthly: 10, features } });
    const starter = await plan('f-starter', {
      qr: true,
      campaigns: true,
      resolutions: true,
      analytics: 'standard',
    });
    const full = await plan('f-full', {
      campaigns: true,
      resolutions: true,
      widgets: true,
      analytics: 'advanced',
      prioritySupport: true,
    });
    const review = await prisma.review.create({
      data: {
        organizationId: company.org.id,
        reviewerName: 'Cliente',
        reviewerEmail: 'queja@cliente.test',
        rating: 1,
        body: 'No estoy conforme',
        consent: true,
        emailConfirmedAt: new Date(),
        lifecycleStatus: 'published',
        visibility: 'public',
        publishedAt: new Date(),
      },
    });

    const analytics = (days: number) =>
      http().get(`${ORG}/analytics?days=${days}`).set(company.auth);
    const campaign = () =>
      http()
        .post(`${ORG}/review-requests/campaigns`)
        .set(company.auth)
        .send({ name: 'Campaña', recipients: [{ name: 'Ana', email: 'ana@cliente.test' }] });
    const resolution = () =>
      http()
        .post(`${ORG}/reviews/${review.id}/resolution`)
        .set(company.auth)
        .send({ message: 'Queremos resolver tu problema cuanto antes.' });
    const widget = async () =>
      (await http().get(`/api/widget/${company.org.publicId}.js`).expect(200)).text;
    const ticketPriority = async () =>
      (
        await http()
          .post(`${ORG}/tickets`)
          .set(company.auth)
          .send({ subject: 'Una consulta', message: 'Necesito ayuda con mi cuenta' })
          .expect(201)
      ).body.priority as string;

    // Free
    for (const blocked of [campaign(), resolution(), analytics(90)]) {
      expect((await blocked.expect(403)).body.code).toBe('PLAN_FEATURE_REQUIRED');
    }
    expect((await analytics(30).expect(200)).body.sources).toBeNull();
    expect(await widget()).toContain('no incluye el widget');
    expect(await ticketPriority()).toBe('normal');
    await http()
      .put(`${ORG}/reviews/${review.id}/response`)
      .set(company.auth)
      .send({ body: 'Responder es posible en todos los planes.' })
      .expect(200);

    // Intermedio
    await assignPlan(company.org.id, starter.id);
    await campaign().expect(201);
    expect((await resolution()).status).toBeLessThan(300);
    expect((await analytics(90).expect(200)).body.sources).toEqual([]);
    await analytics(365).expect(403);
    expect(await widget()).toContain('no incluye el widget');

    // Completo
    await assignPlan(company.org.id, full.id);
    await analytics(365).expect(200);
    expect(await widget()).toContain('data-fiverten-widget');
    expect(await ticketPriority()).toBe('high');

    // Al perder el plan, la incidencia abierta se puede terminar.
    await prisma.subscription.update({
      where: { organizationId: company.org.id },
      data: { status: 'cancelled' },
    });
    await campaign().expect(403);
    const message = await http()
      .post(`${ORG}/reviews/${review.id}/resolution/messages`)
      .set(company.auth)
      .send({ body: 'Seguimos con tu caso.' });
    expect(message.status).toBeLessThan(300);
  });
});
