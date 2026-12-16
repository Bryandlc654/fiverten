import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { likeSafe } from '../common/search';
import { PrismaService } from '../prisma/prisma.service';
import {
  ModerateReviewDto,
  ReportReviewDto,
  ReviewVerificationDto,
} from './dto/moderation.dto';
import { assertTransition, dataForStatus, type ModerationActionName } from './review-states';
import { reviewStatus, statusFilter, type ReviewStatus } from './reviews.mappers';

interface AdminListQuery {
  status?: ReviewStatus;
  search?: string;
  organizationId?: string;
  page: number;
  pageSize: number;
}

interface Reporter {
  userId?: string;
  organizationId?: string;
  ipAddress?: string;
}

/** Estados en los que una reseña es pública y por tanto se puede reportar. */
const REPORTABLE: ReviewStatus[] = ['published', 'reported'];

/**
 * Reportes y moderación de reseñas. Las escrituras se hacen en contexto de
 * plataforma: review_reports y moderation_actions son tablas internas.
 */
@Injectable()
export class ModerationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  listReasons() {
    return this.prisma.withContext({}, async (tx) => {
      const reasons = await tx.reportReason.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
        select: { code: true, label: true },
      });
      return { reasons };
    });
  }

  // ---------------------------------------------------------------------------
  // Reportes
  // ---------------------------------------------------------------------------
  /** Una empresa reporta una reseña propia (p. ej. no corresponde a un cliente real). */
  async reportAsOrganization(
    orgId: string,
    userId: string,
    reviewId: string,
    dto: ReportReviewDto,
  ) {
    return this.report(reviewId, dto, { userId, organizationId: orgId }, orgId);
  }

  /** Un visitante reporta una reseña publicada desde el perfil público. */
  async reportAsVisitor(reviewId: string, dto: ReportReviewDto, ipAddress?: string) {
    return this.report(reviewId, dto, { ipAddress });
  }

  private async report(
    reviewId: string,
    dto: ReportReviewDto,
    reporter: Reporter,
    ownerOrgId?: string,
  ) {
    return this.prisma.withContext({ isPlatformAdmin: true }, async (tx) => {
      const review = await tx.review.findFirst({
        where: {
          id: reviewId,
          deletedAt: null,
          ...(ownerOrgId ? { organizationId: ownerOrgId } : {}),
        },
      });
      if (!review || !REPORTABLE.includes(reviewStatus(review))) {
        throw new NotFoundException('Reseña no encontrada');
      }
      const reason = await tx.reportReason.findFirst({
        where: { code: dto.reason, isActive: true },
      });
      if (!reason) {
        throw new BadRequestException('Motivo no válido');
      }

      // Un mismo denunciante no acumula reportes abiertos sobre la misma reseña.
      const duplicate = await tx.reviewReport.findFirst({
        where: {
          reviewId,
          status: 'open',
          OR: [
            reporter.organizationId ? { reporterOrganizationId: reporter.organizationId } : {},
            reporter.ipAddress ? { ipAddress: reporter.ipAddress } : {},
          ].filter((condition) => Object.keys(condition).length > 0),
        },
        select: { id: true },
      });
      if (!duplicate) {
        await tx.reviewReport.create({
          data: {
            reviewId,
            reasonId: reason.id,
            reporterUserId: reporter.userId ?? null,
            reporterOrganizationId: reporter.organizationId ?? null,
            ipAddress: reporter.ipAddress ?? null,
            comment: dto.comment?.trim() || null,
          },
        });
      }

      if (reviewStatus(review) === 'published') {
        await tx.review.update({
          where: { id: reviewId },
          data: dataForStatus('reported', review),
        });
        await tx.moderationAction.create({
          data: {
            reviewId,
            moderatorId: null,
            action: 'flag',
            fromStatus: 'published',
            toStatus: 'reported',
            reason: `Reporte: ${reason.label}`,
          },
        });
      }
      return { status: 'reported' as const };
    });
  }

  // ---------------------------------------------------------------------------
  // Moderación (super admin)
  // ---------------------------------------------------------------------------
  async adminList(query: AdminListQuery) {
    const page = Math.max(1, query.page);
    const pageSize = Math.min(100, Math.max(1, query.pageSize));
    const where: Prisma.ReviewWhereInput = {
      deletedAt: null,
      ...(query.status ? statusFilter(query.status) : {}),
      ...(query.organizationId ? { organizationId: query.organizationId } : {}),
    };
    const search = query.search?.trim();
    if (search) {
      where.OR = [
        { body: { contains: likeSafe(search), mode: 'insensitive' } },
        { reviewerName: { contains: likeSafe(search), mode: 'insensitive' } },
        { reviewerEmail: { contains: likeSafe(search), mode: 'insensitive' } },
        { organization: { tradeName: { contains: likeSafe(search), mode: 'insensitive' } } },
      ];
    }

    return this.prisma.withContext({ isPlatformAdmin: true }, async (tx) => {
      const [total, rows, underReview, reported] = await Promise.all([
        tx.review.count({ where }),
        tx.review.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: (page - 1) * pageSize,
          take: pageSize,
          include: {
            organization: { select: { tradeName: true, slug: true } },
            response: { select: { body: true } },
            reports: {
              where: { status: 'open' },
              orderBy: { createdAt: 'desc' },
              include: { reason: { select: { label: true } } },
            },
            moderationActions: { orderBy: { createdAt: 'desc' }, take: 10 },
            case: { select: { id: true, status: true } },
          },
        }),
        tx.review.count({ where: { deletedAt: null, ...statusFilter('under_review') } }),
        tx.review.count({ where: { deletedAt: null, ...statusFilter('reported') } }),
      ]);

      return {
        items: rows.map((review) => ({
          id: review.id,
          organization: review.organization,
          reviewerName: review.reviewerName,
          reviewerEmail: review.reviewerEmail,
          rating: review.rating,
          title: review.title,
          body: review.body,
          status: reviewStatus(review),
          ipAddress: review.ipAddress,
          antifraud: ((review.metadata as { antifraud?: string[] }).antifraud ?? []) as string[],
          createdAt: review.createdAt,
          publishedAt: review.publishedAt,
          response: review.response?.body ?? null,
          case: review.case,
          reports: review.reports.map((report) => ({
            id: report.id,
            reason: report.reason?.label ?? null,
            comment: report.comment,
            byOrganization: report.reporterOrganizationId !== null,
            createdAt: report.createdAt,
          })),
          history: review.moderationActions.map((action) => ({
            action: action.action,
            fromStatus: action.fromStatus,
            toStatus: action.toStatus,
            reason: action.reason,
            byModerator: action.moderatorId !== null,
            createdAt: action.createdAt,
          })),
        })),
        total,
        page,
        pageSize,
        queue: { underReview, reported },
      };
    });
  }

  async setReviewVerification(
    actorId: string,
    reviewId: string,
    dto: ReviewVerificationDto,
  ) {
    return this.prisma.withContext({ isPlatformAdmin: true }, async (tx) => {
      const review = await tx.review.findFirst({
        where: { id: reviewId, deletedAt: null },
      });
      if (!review) throw new NotFoundException('Reseña no encontrada');
      if (!review.emailConfirmedAt) {
        throw new BadRequestException('El autor debe confirmar su correo antes de verificarla');
      }
      if (dto.status === 'verified') {
        if (!review.projectId) {
          throw new BadRequestException('La opinión debe estar vinculada a un proyecto');
        }
        if (!dto.methodology?.trim()) {
          throw new BadRequestException('Indica la metodología de revisión');
        }
        const project = await tx.verificationProject.findFirst({
          where: {
            id: review.projectId,
            organizationId: review.organizationId,
            request: { status: 'approved' },
          },
          select: { id: true },
        });
        if (!project) {
          throw new BadRequestException('El proyecto vinculado no está verificado');
        }
      }
      const previousStatus = review.verificationStatus;
      const updated = await tx.review.update({
        where: { id: reviewId },
        data: {
          verificationStatus: dto.status,
          verificationMethodology: dto.methodology?.trim() || null,
          verifiedAt: dto.status === 'verified' ? new Date() : null,
        },
        select: { id: true, verificationStatus: true, verifiedAt: true },
      });
      if (review.projectId) {
        await tx.verificationProject.update({
          where: { id: review.projectId },
          data: {
            clientStatus:
              dto.status === 'verified'
                ? 'verified'
                : dto.status === 'confirmed'
                  ? 'confirmed'
                  : 'identified',
            ...(dto.status === 'verified'
              ? {
                  verifiedAt: new Date(),
                  methodology: dto.methodology?.trim(),
                  verificationScope: 'Opinión vinculada a proyecto revisada por FIVERTEN',
                }
              : {}),
          },
        });
      }
      const actor = await tx.user.findUnique({
        where: { id: actorId },
        select: { isSuperAdmin: true },
      });
      await tx.verificationEvent.create({
        data: {
          organizationId: review.organizationId,
          entityType: 'review',
          entityId: reviewId,
          actorId,
          actorType: actor?.isSuperAdmin ? 'fiverten_admin' : 'fiverten_verifier',
          action: 'review_verification',
          previousStatus,
          newStatus: dto.status,
          reason: dto.reason?.trim() || dto.methodology?.trim() || 'Cambio de estado de opinión',
          source: 'FIVERTEN review',
          evidence: `review:${reviewId}`,
          dataOrigin: 'fiverten_verified',
        },
      });
      return updated;
    });
  }

  async moderate(
    actorId: string,
    reviewId: string,
    action: ModerationActionName,
    dto: ModerateReviewDto,
  ) {
    const result = await this.prisma.withContext({ isPlatformAdmin: true }, async (tx) => {
      const review = await tx.review.findFirst({ where: { id: reviewId, deletedAt: null } });
      if (!review) {
        throw new NotFoundException('Reseña no encontrada');
      }
      const openCase = await tx.reviewCase.findFirst({
        where: { reviewId, status: { not: 'closed' } },
        select: { id: true },
      });
      if (openCase) {
        throw new BadRequestException(
          'Esta reseña tiene un caso de evidencias abierto. Decide desde la sección Casos.',
        );
      }
      const from = reviewStatus(review);
      const transition = assertTransition(action, from, dto.reason);
      if (transition.to === 'published' && !review.emailConfirmedAt) {
        throw new BadRequestException('El autor no ha confirmado su correo');
      }

      // Condicionado al estado leído: si otro moderador actuó a la vez, no se pisa.
      const updated = await tx.review.updateMany({
        where: {
          id: reviewId,
          moderationStatus: review.moderationStatus,
          visibility: review.visibility,
        },
        data: dataForStatus(transition.to, review),
      });
      if (updated.count !== 1) {
        throw new BadRequestException('La reseña ha cambiado mientras tanto. Recarga la página.');
      }

      if (transition.reports) {
        await tx.reviewReport.updateMany({
          where: { reviewId, status: 'open' },
          data: { status: transition.reports, handledBy: actorId, handledAt: new Date() },
        });
      }
      await tx.moderationAction.create({
        data: {
          reviewId,
          moderatorId: actorId,
          action,
          fromStatus: from,
          toStatus: transition.to,
          reason: dto.reason?.trim() || null,
        },
      });
      // Solo la primera publicación avisa a la empresa (no al restaurarla).
      const firstPublication = transition.to === 'published' && !review.publishedAt;
      return { id: reviewId, status: transition.to, review: firstPublication ? review : null };
    });

    const { review, ...response } = result;
    if (review) {
      void this.notifications.reviewPublished(review);
    }
    return response;
  }
}
