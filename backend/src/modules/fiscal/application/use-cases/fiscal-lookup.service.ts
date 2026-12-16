import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { FOCUS_NFE_PORT, FocusNfePort, FocusResponse } from '@/modules/fiscal/application/contracts/focus-nfe.port';
import { cestsForNcm, cestSource, formatCest, searchCest, CestEntry } from '@/modules/fiscal/domain/value-objects/cest-catalog';

const CACHE_TTL_MS = 12 * 60 * 60 * 1000; // tabelas mudam raramente
const CACHE_MAX = 500;

const digits = (v?: string | null) => String(v ?? '').replace(/\D/g, '');
const isCode = (q: string) => /^[\d.\s-]+$/.test(q.trim());

/**
 * Busca de NCM e CFOP (API da Focus NFe: /v2/ncms, /v2/cfops) e de CEST (tabela oficial embutida —
 * a Focus não tem API de CEST) para os campos de Admin › Fiscal › Dados fiscais.
 */
@Injectable()
export class FiscalLookupService {
  private cache = new Map<string, { at: number; value: any }>();

  constructor(@Inject(FOCUS_NFE_PORT) private readonly focus: FocusNfePort) {}

  private async cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value as T;
    const value = await load();
    if (this.cache.size >= CACHE_MAX) this.cache.delete(this.cache.keys().next().value as string);
    this.cache.set(key, { at: Date.now(), value });
    return value;
  }

  private fail(r: FocusResponse, what: string): never {
    if (r.kind === 'config') throw new BadRequestException(`${r.mensagem}. Configure o token em Admin › Fiscal › Configuração para buscar ${what}.`);
    if (r.kind === 'auth') throw new BadRequestException(`Token da Focus NFe recusado ao buscar ${what}.`);
    if (r.kind === 'timeout' || r.kind === 'network') throw new BadRequestException(`Sem resposta da Focus NFe ao buscar ${what} — verifique a internet e tente de novo.`);
    throw new BadRequestException(r.mensagem || `Não foi possível buscar ${what} na Focus NFe.`);
  }

  private cestInfo(ncm: string) {
    const list = cestsForNcm(ncm);
    return { temCest: list.length > 0, cests: list.map((c) => this.cestOut(c)) };
  }

  private cestOut(c: CestEntry) {
    return { codigo: c.cest, formatado: formatCest(c.cest), descricao: c.descricao, segmento: c.segmento, ncms: c.ncms };
  }

  // ── NCM ───────────────────────────────────────────────────────────────────
  async searchNcm(q: string, offset = 0) {
    const query = (q ?? '').trim();
    if (!query) return { items: [], total: 0 };
    const params = isCode(query) ? { codigo: digits(query).slice(0, 8) } : { descricao: query };
    if (!isCode(query) && query.length < 3) return { items: [], total: 0 };
    return this.cached(`ncm:${JSON.stringify(params)}:${offset}`, async () => {
      const r = await this.focus.consultarNcms({ ...params, offset });
      if (!r.ok) {
        if (r.kind === 'not_found') return { items: [], total: 0 };
        this.fail(r, 'NCM');
      }
      const rows: any[] = Array.isArray(r.data) ? r.data : [];
      return {
        total: r.total ?? rows.length,
        items: rows.map((n) => ({ codigo: String(n.codigo), descricao: String(n.descricao_completa ?? n.descricao ?? ''), temCest: cestsForNcm(n.codigo).length > 0 })),
      };
    });
  }

  /** NCM exato + CESTs vinculados (validação do campo). */
  async ncm(codigo: string) {
    const c = digits(codigo);
    if (c.length !== 8) throw new BadRequestException('NCM deve ter 8 dígitos');
    return this.cached(`ncm1:${c}`, async () => {
      const r = await this.focus.consultarNcm(c);
      if (!r.ok) {
        if (r.kind === 'not_found') return { codigo: c, existe: false, descricao: null, ...this.cestInfo(c) };
        this.fail(r, 'o NCM');
      }
      return { codigo: c, existe: true, descricao: String(r.data?.descricao_completa ?? ''), ...this.cestInfo(c) };
    });
  }

  // ── CFOP ──────────────────────────────────────────────────────────────────
  async searchCfop(q: string, offset = 0) {
    const query = (q ?? '').trim();
    if (!query) return { items: [], total: 0 };
    const params = isCode(query) ? { codigo: digits(query).slice(0, 4) } : { descricao: query };
    if (!isCode(query) && query.length < 3) return { items: [], total: 0 };
    return this.cached(`cfop:${JSON.stringify(params)}:${offset}`, async () => {
      const r = await this.focus.consultarCfops({ ...params, offset });
      if (!r.ok) {
        if (r.kind === 'not_found') return { items: [], total: 0 };
        this.fail(r, 'CFOP');
      }
      const rows: any[] = Array.isArray(r.data) ? r.data : [];
      return {
        total: r.total ?? rows.length,
        // A Focus devolve "5101 - Venda de ..." — tira o código repetido da descrição
        items: rows.map((c) => ({ codigo: String(c.codigo), descricao: String(c.descricao ?? '').replace(/^\s*\d{4}\s*-\s*/, '') })),
      };
    });
  }

  // ── CEST (tabela oficial embutida) ────────────────────────────────────────
  searchCest(q: string, ncm?: string) {
    const r = searchCest(q ?? '', { ncm, limit: 50 });
    return { total: r.total, items: r.items.map((c) => this.cestOut(c)), fonte: cestSource };
  }
}
