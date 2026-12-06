import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { PdvAuthService } from '@/modules/pdv-mobile/application/use-cases/pdv-auth.service';

/** Exige a sessão do PDV mobile (Bearer) e coloca o usuário em `req.pdvUser`. */
@Injectable()
export class PdvSessionGuard implements CanActivate {
  constructor(private readonly auth: PdvAuthService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers['authorization'];
    const token = header?.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) throw new UnauthorizedException('Faça login.');
    req.pdvUser = await this.auth.verifySession(token);
    return true;
  }
}
