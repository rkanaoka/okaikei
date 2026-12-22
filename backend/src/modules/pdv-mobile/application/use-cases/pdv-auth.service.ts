import { ForbiddenException, HttpException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHmac } from 'crypto';
import { AuthService } from '@/modules/auth/application/use-cases/auth.service';
import { AttemptLimiter } from '@/modules/pdv-mobile/application/use-cases/attempt-limiter';

/** Sessão do PDV mobile: 60 minutos fixos a partir do login (não é renovada pelo uso). */
export const PDV_SESSION_MINUTES = 60;
/** Permissão exigida (Admin › Configurações › Usuários). ADMIN sempre tem. */
export const PDV_PERMISSION = 'pdvmobile';
/** Aba "Cardápio" do app (itens, categorias, modelos). Soma-se a PDV_PERMISSION. ADMIN sempre tem. */
export const PDV_MENU_PERMISSION = 'pdvmobile-cardapio';

export interface PdvUser { id: string; name: string; email: string; role: string; canEditMenu: boolean }

/**
 * Autenticação do pdvmobile-app com os MESMOS usuários do servidor local (usuário/senha do Admin ou
 * conta Google já cadastrada). O token é assinado com um segredo derivado, próprio do PDV mobile:
 * não serve no painel Admin e um token do Admin não serve aqui.
 */
@Injectable()
export class PdvAuthService {
  private readonly byUser = new AttemptLimiter(5, 15 * 60_000, 'Muitas tentativas de login.');
  private readonly byIp   = new AttemptLimiter(20, 15 * 60_000, 'Muitas tentativas de login neste endereço.');

  constructor(private readonly auth: AuthService, private readonly jwt: JwtService) {}

  private secret(): string {
    const base = process.env.JWT_SECRET;
    if (!base) throw new UnauthorizedException('JWT_SECRET não configurado no servidor.');
    return createHmac('sha256', base).update('pdvmobile-session').digest('hex');
  }

  async loginPassword(username: string, password: string, ip: string) {
    const name = String(username ?? '').trim();
    const userKey = `${ip}|${name.toLowerCase()}`;
    return this.guarded(ip, userKey, () => this.auth.authenticatePassword(name, String(password ?? '')));
  }

  async loginGoogle(idToken: string, ip: string) {
    return this.guarded(ip, `${ip}|google`, () => this.auth.authenticateGoogle(String(idToken ?? '')));
  }

  private async guarded(ip: string, userKey: string, check: () => Promise<{ id: string; name: string; email: string; role: string; active: boolean; permissions: string[] }>) {
    this.byIp.assertAllowed(ip);
    this.byUser.assertAllowed(userKey);
    let user: Awaited<ReturnType<typeof check>>;
    try {
      user = await check();
    } catch (err) {
      if (!(err instanceof HttpException) || err.getStatus() < 500) { this.byIp.fail(ip); this.byUser.fail(userKey); }
      throw err;
    }
    this.assertAccess(user);
    this.byUser.reset(userKey);

    const token = this.jwt.sign({ sub: user.id, scope: 'pdvmobile' }, { secret: this.secret(), expiresIn: `${PDV_SESSION_MINUTES}m` });
    return {
      token,
      expiresAt: new Date(Date.now() + PDV_SESSION_MINUTES * 60_000).toISOString(),
      user: this.toPublic(user),
    };
  }

  private assertAccess(u: { role: string; active: boolean; permissions: string[] }) {
    if (u.role === 'ADMIN') return;
    if (!u.active || !u.permissions.includes(PDV_PERMISSION)) {
      throw new ForbiddenException('Seu usuário não tem acesso ao PDV mobile. Peça a permissão "PDV Mobile" a um administrador.');
    }
  }

  private toPublic(u: { id: string; name: string; email: string; role: string; permissions: string[] }): PdvUser {
    return {
      id: u.id, name: u.name, email: u.email, role: u.role,
      canEditMenu: u.role === 'ADMIN' || u.permissions.includes(PDV_MENU_PERMISSION),
    };
  }

  /** Valida o token e relê o usuário no banco (desativar ou tirar a permissão derruba o acesso na hora). */
  async verifySession(token: string): Promise<PdvUser & { expiresAt: string }> {
    let payload: any;
    try {
      payload = this.jwt.verify(token, { secret: this.secret() });
    } catch {
      throw new UnauthorizedException('Sessão expirada. Entre novamente.');
    }
    if (payload?.scope !== 'pdvmobile') throw new UnauthorizedException('Sessão inválida.');
    const user = await this.auth.findAccount(payload.sub);
    this.assertAccess(user);
    return { ...this.toPublic(user), expiresAt: new Date(payload.exp * 1000).toISOString() };
  }
}
