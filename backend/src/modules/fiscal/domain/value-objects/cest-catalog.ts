import { CEST_ROWS, CEST_SEGMENTS, CEST_SOURCE } from './cest-table.data';

/**
 * Tabela oficial CEST × NCM (Convênio ICMS 142/2018), embutida no sistema — a Focus NFe não tem
 * API de CEST. Usada na busca do admin e na validação: NCM sem CEST vinculado não exige CEST.
 * Os NCM da tabela são PREFIXOS (posição "2203", subposição "220210", item "22021000").
 */
export interface CestEntry {
  cest: string;        // 7 dígitos
  ncms: string[];      // prefixos de NCM
  descricao: string;
  segmento: string;
}

const ENTRIES: CestEntry[] = CEST_ROWS.map(([cest, ncms, descricao, seg]) => ({
  cest, ncms: ncms ? ncms.split(',') : [], descricao, segmento: CEST_SEGMENTS[seg] ?? '',
}));
const BY_CEST = new Map(ENTRIES.map((e) => [e.cest, e]));

export const cestSource = CEST_SOURCE;

const digits = (v?: string | null) => String(v ?? '').replace(/\D/g, '');
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** "0302100" → "03.021.00" */
export function formatCest(cest: string): string {
  const d = digits(cest);
  return d.length === 7 ? `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5)}` : cest;
}

/** CESTs vinculados a um NCM completo (8 dígitos), pelos prefixos da tabela. */
export function cestsForNcm(ncm?: string | null): CestEntry[] {
  const n = digits(ncm);
  if (n.length !== 8) return [];
  return ENTRIES.filter((e) => e.ncms.some((p) => n.startsWith(p)));
}

/** NCM tem algum CEST vinculado? (só faz sentido com NCM de 8 dígitos) */
export function ncmHasCest(ncm?: string | null): boolean {
  return cestsForNcm(ncm).length > 0;
}

export function findCest(cest?: string | null): CestEntry | undefined {
  return BY_CEST.get(digits(cest));
}

/**
 * Busca por código (início do CEST) ou por palavras da descrição/segmento; com `ncm`, só os
 * CESTs vinculados a ele.
 */
export function searchCest(q: string, opts: { ncm?: string | null; limit?: number } = {}): { total: number; items: CestEntry[] } {
  const base = digits(opts.ncm).length === 8 ? cestsForNcm(opts.ncm) : ENTRIES;
  const query = q.trim();
  let items = base;
  if (query) {
    const qd = digits(query);
    if (qd && qd.length === query.replace(/[\s.]/g, '').length) {
      items = base.filter((e) => e.cest.startsWith(qd) || e.ncms.some((p) => p.startsWith(qd) || qd.startsWith(p)));
    } else {
      const words = fold(query).split(/\s+/).filter(Boolean);
      // Palavra na descrição vale mais que só no nome do segmento ("Bebidas… exceto cerveja")
      const scored = base.map((e) => {
        const desc = fold(e.descricao);
        const hay = `${desc} ${fold(e.segmento)}`;
        if (!words.every((w) => hay.includes(w))) return null;
        return { e, score: words.filter((w) => desc.includes(w)).length };
      }).filter((x): x is { e: CestEntry; score: number } => !!x);
      scored.sort((a, b) => b.score - a.score || a.e.cest.localeCompare(b.e.cest));
      items = scored.map((x) => x.e);
    }
  }
  return { total: items.length, items: items.slice(0, opts.limit ?? 50) };
}
