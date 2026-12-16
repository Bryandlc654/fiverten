import type { Prisma } from '@prisma/client';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Igual que la validez del enlace de confirmación: después ya no se puede publicar. */
const UNCONFIRMED_REVIEW_DAYS = 7;

/** Días que se guardan los intentos de acceso (AUTH_ATTEMPTS_RETENTION_DAYS, 90 por defecto). */
export function attemptsRetentionDays(): number {
  const days = Number(process.env.AUTH_ATTEMPTS_RETENTION_DAYS ?? 90);
  return Number.isFinite(days) && days >= 1 ? days : 90;
}

/**
 * Borra datos operativos caducados. Necesita el rol propietario: el de la API no
 * puede borrar `auth_attempts`, para que nadie oculte accesos a través de ella.
 */
export async function applyRetention(tx: Prisma.TransactionClient, now = new Date()) {
  const before = (days: number) => new Date(now.getTime() - days * DAY_MS);

  const attempts = await tx.authAttempt.deleteMany({
    where: { createdAt: { lt: before(attemptsRetentionDays()) } },
  });
  const verifications = await tx.emailVerification.deleteMany({
    where: { expiresAt: { lt: now } },
  });
  const resets = await tx.passwordResetToken.deleteMany({ where: { expiresAt: { lt: now } } });
  const invitations = await tx.organizationInvitation.deleteMany({
    where: { acceptedAt: null, expiresAt: { lt: now } },
  });
  // Reseñas que su autor nunca confirmó (nunca una publicada).
  const reviews = await tx.review.deleteMany({
    where: {
      emailConfirmedAt: null,
      lifecycleStatus: { not: 'published' },
      createdAt: { lt: before(UNCONFIRMED_REVIEW_DAYS) },
    },
  });

  return {
    authAttempts: attempts.count,
    emailVerifications: verifications.count,
    passwordResetTokens: resets.count,
    invitations: invitations.count,
    unconfirmedReviews: reviews.count,
  };
}
