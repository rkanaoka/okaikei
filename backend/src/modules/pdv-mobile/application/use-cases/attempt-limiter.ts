import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Limitador simples de tentativas erradas, em memória (o backend local roda em uma instância).
 * Protege senha de login, código de 3 dígitos do garçom e senha de voucher contra força bruta —
 * o PDV mobile é acessível pela internet.
 */
export class AttemptLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  constructor(private readonly max: number, private readonly windowMs: number, private readonly message: string) {}

  assertAllowed(key: string, now = Date.now()) {
    const h = this.hits.get(key);
    if (!h) return;
    if (now >= h.resetAt) { this.hits.delete(key); return; }
    if (h.count >= this.max) {
      const min = Math.ceil((h.resetAt - now) / 60_000);
      throw new HttpException(`${this.message} Tente novamente em ${min} min.`, HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  fail(key: string, now = Date.now()) {
    const h = this.hits.get(key);
    if (!h || now >= h.resetAt) this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
    else h.count += 1;
    if (this.hits.size > 5000) for (const [k, v] of this.hits) if (now >= v.resetAt) this.hits.delete(k);
  }

  reset(key: string) { this.hits.delete(key); }
}
