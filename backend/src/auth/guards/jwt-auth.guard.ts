import { ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { ALLOW_SUSPENDED_KEY } from '../decorators/allow-suspended.decorator';
import type { AuthenticatedUser } from '../strategies/jwt.strategy';

/**
 * Exige sesión. Además, si la empresa del usuario está suspendida, bloquea las
 * rutas de empresa (`organizations/…` y las subidas `media/organization-…`) que
 * no lleven @AllowSuspended().
 */
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(private readonly reflector: Reflector) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (!(await super.canActivate(context))) {
      return false;
    }
    const { user } = context.switchToHttp().getRequest<{ user?: AuthenticatedUser }>();
    if (!user?.organizationSuspended) {
      return true;
    }
    const [controller, route] = [context.getClass(), context.getHandler()].map((target) =>
      String(this.reflector.get<string | undefined>(PATH_METADATA, target) ?? ''),
    );
    const isCompanyRoute =
      controller.startsWith('organizations') || route.startsWith('organization-');
    const allowed = this.reflector.getAllAndOverride<boolean>(ALLOW_SUSPENDED_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isCompanyRoute && !allowed) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'ORGANIZATION_SUSPENDED',
        message: 'Tu empresa está suspendida. Contacta con el soporte de FIVERTEN.',
      });
    }
    return true;
  }
}
