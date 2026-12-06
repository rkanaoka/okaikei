// Separa a observação de um item de comanda em OPÇÕES escolhidas e OBSERVAÇÕES livres,
// para o ticket da cozinha/bar imprimir uma opção por linha, sem a pergunta do grupo.
//
// As opções chegam gravadas como texto em `ComandaItem.notes`, no formato montado pelo
// Caixa, Garçom e cardápio digital:
//   "Grupo: Opção1, Opção2; Outro grupo: Opção3"          (+ " | observação" no Caixa)
// O cliente do cardápio digital pode editar esse texto livremente, então só é tratado como
// opção o trecho cujo prefixo é o nome de um grupo cadastrado — o resto é observação.

export interface NotesGroup {
  name: string;
  options: string[];
}

export interface ParsedItemNotes {
  options: string[];
  observations: string[];
}

const norm = (s: string) => s.trim().replace(/:+$/, '').trim().toLowerCase();

/** Quebra "A, B, C" em opções, respeitando nomes de opção que contêm vírgula ("Arroz, feijão"). */
function splitOptions(value: string, known: string[]): string[] {
  const tokens = value.split(/,\s*/).map((t) => t.trim()).filter(Boolean);
  if (!known.length) return tokens;
  const names = new Set(known.map((o) => o.trim().toLowerCase()));
  const out: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    let cur = tokens[i];
    let j = i;
    // Junta tokens seguintes enquanto isso formar o nome de uma opção conhecida
    while (!names.has(cur.toLowerCase()) && j + 1 < tokens.length) {
      const next = `${cur}, ${tokens[j + 1]}`;
      if (![...names].some((n) => n.startsWith(next.toLowerCase()))) break;
      cur = next;
      j++;
    }
    if (names.has(cur.toLowerCase())) {
      out.push(cur);
      i = j;
    } else {
      out.push(tokens[i]);
    }
  }
  return out;
}

export function parseItemNotes(notes: string | null | undefined, groups: NotesGroup[]): ParsedItemNotes {
  const result: ParsedItemNotes = { options: [], observations: [] };
  const text = (notes ?? '').trim();
  if (!text) return result;

  // Nomes mais longos primeiro: "Escolha o molho extra" antes de "Escolha o molho"
  const sorted = [...groups].filter((g) => norm(g.name)).sort((a, b) => norm(b.name).length - norm(a.name).length);

  for (const segment of text.split(/\s+\|\s+/)) {
    for (const rawPart of segment.split(/;\s*/)) {
      const part = rawPart.trim();
      if (!part) continue;
      const lower = part.toLowerCase();
      const group = sorted.find((g) => {
        const n = norm(g.name);
        return lower.startsWith(n) && /^:+/.test(part.slice(n.length).trimStart());
      });
      if (group) {
        const value = part.slice(norm(group.name).length).trimStart().replace(/^:+\s*/, '');
        result.options.push(...splitOptions(value, group.options));
      } else {
        result.observations.push(part);
      }
    }
  }
  return result;
}

/** Quebra um texto em linhas de até `width` colunas, com recuo nas continuações. */
export function wrapLine(prefix: string, text: string, width: number): string[] {
  const indent = ' '.repeat(prefix.length);
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = prefix;
  for (const w of words) {
    const candidate = cur.trim() === prefix.trim() && cur.length === prefix.length ? cur + w : `${cur} ${w}`;
    if (candidate.length > width && cur.length > indent.length && cur !== prefix) {
      lines.push(cur);
      cur = indent + w;
    } else {
      cur = candidate;
    }
  }
  lines.push(cur);
  return lines;
}
