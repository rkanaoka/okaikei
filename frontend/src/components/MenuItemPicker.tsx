import { useEffect, useMemo, useRef, useState } from 'react';

// Seletor de itens do cardápio usado no "Adicionar itens" do Caixa e do Garçom.
// - Lista única com TODOS os itens, agrupados por categoria do cardápio (em vez de trocar o
//   conteúdo a cada categoria, o que fazia a janela mudar de tamanho).
// - Os botões de categoria são âncoras: tocar rola até a seção ("Todas" volta ao topo) e o
//   botão ativo acompanha a rolagem (scroll-spy).
// - Busca global por nome.
// O componente ocupa 100% da altura do contêiner pai: o pai define a altura FIXA.

const BRAND = { navy:'#0D1B2A', yellow:'#FFD60A', orange:'#FF6B2B', navyLight:'#1A2E44' };
const fmtBRL = (v: any) => `R$ ${parseFloat(v || 0).toFixed(2).replace('.', ',')}`;

type Theme = 'light' | 'dark';

const THEMES: Record<Theme, {
  text: string; muted: string; card: string; cardBorder: string; inputBg: string; inputBorder: string; inputText: string;
  chip: string; chipText: string; chipBorder: string; chipActive: string; chipActiveText: string; header: string; bar: string;
}> = {
  light: {
    text: BRAND.navy, muted: '#999', card: '#fff', cardBorder: '#ddd', inputBg: '#fff', inputBorder: '#ddd', inputText: BRAND.navy,
    chip: '#fff', chipText: BRAND.navy, chipBorder: '#ddd', chipActive: BRAND.navy, chipActiveText: BRAND.yellow, header: BRAND.navy, bar: '#FFF8F0',
  },
  dark: {
    text: '#fff', muted: '#fff8', card: BRAND.navyLight, cardBorder: 'transparent', inputBg: 'rgba(255,255,255,0.08)', inputBorder: '#fff3', inputText: '#fff',
    chip: 'transparent', chipText: '#fffc', chipBorder: '#fff3', chipActive: BRAND.yellow, chipActiveText: BRAND.navy, header: BRAND.yellow, bar: BRAND.navy,
  },
};

interface Props {
  items: any[];                          // itens do cardápio (já filtrados por disponibilidade)
  countOf: (itemId: string) => number;   // quantidade já no carrinho (selo laranja)
  onPick: (item: any) => void;
  theme?: Theme;
  columns?: number;
}

const ALL = '__all__';

export default function MenuItemPicker({ items, countOf, onPick, theme = 'light', columns = 4 }: Props) {
  const t = THEMES[theme];
  const [search, setSearch] = useState('');
  const [active, setActive] = useState<string>(ALL);
  const scrollRef = useRef<HTMLDivElement>(null);
  const sectionRefs = useRef(new Map<string, HTMLDivElement>());
  const chipRefs = useRef(new Map<string, HTMLButtonElement>());
  const programmatic = useRef<number | null>(null);

  // Seções na ordem do cardápio (sortOrder da categoria); itens sem categoria vão para "Outros"
  const sections = useMemo(() => {
    const map = new Map<string, { id: string; name: string; sortOrder: number; items: any[] }>();
    for (const i of items) {
      const c = i.menuCategory;
      const id = c?.id ?? '__other__';
      if (!map.has(id)) map.set(id, { id, name: c?.name ?? 'Outros', sortOrder: c?.sortOrder ?? 9999, items: [] });
      map.get(id)!.items.push(i);
    }
    return [...map.values()]
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
      .map((s) => ({ ...s, items: [...s.items].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name)) }));
  }, [items]);

  const term = search.trim().toLowerCase();
  const results = term ? items.filter((i) => i.name.toLowerCase().includes(term)) : [];

  // Scroll-spy: a categoria ativa é a última seção cujo topo já passou do topo da lista
  function onScroll() {
    if (programmatic.current !== null || term) return;
    const el = scrollRef.current;
    if (!el) return;
    if (el.scrollTop < 8) { setActive(ALL); return; }
    let current = ALL;
    for (const s of sections) {
      const sec = sectionRefs.current.get(s.id);
      if (sec && sec.offsetTop - el.scrollTop <= 12) current = s.id;
    }
    setActive(current);
  }

  // Mantém o botão ativo visível na barra de categorias
  useEffect(() => {
    chipRefs.current.get(active)?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  }, [active]);

  function jumpTo(id: string) {
    const el = scrollRef.current;
    if (!el) return;
    setActive(id);
    setSearch('');
    // offsetTop é relativo ao contêiner rolável (position: relative)
    const top = id === ALL ? 0 : Math.max(0, (sectionRefs.current.get(id)?.offsetTop ?? 0) - 4);
    // Durante a rolagem animada o scroll-spy fica pausado (senão "pula" pelas categorias do caminho)
    if (programmatic.current !== null) window.clearTimeout(programmatic.current);
    programmatic.current = window.setTimeout(() => { programmatic.current = null; }, 600);
    el.scrollTo({ top, behavior: 'smooth' });
  }

  const chip = (id: string, label: string) => {
    const on = active === id && !term;
    return (
      <button key={id} ref={(b) => { if (b) chipRefs.current.set(id, b); else chipRefs.current.delete(id); }}
        onClick={() => jumpTo(id)} aria-current={on ? 'true' : undefined}
        style={{
          flexShrink: 0, padding: '7px 16px', borderRadius: 999, cursor: 'pointer', fontWeight: 700, fontSize: 13, fontFamily: 'inherit',
          border: `1.5px solid ${on ? t.chipActive : t.chipBorder}`, background: on ? t.chipActive : t.chip, color: on ? t.chipActiveText : t.chipText,
          transition: 'background .15s, color .15s',
        }}>
        {label}
      </button>
    );
  };

  const grid = (list: any[]) => (
    <div style={{ display: 'grid', gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gap: 10 }}>
      {list.map((item) => {
        const inCart = countOf(item.id);
        return (
          <button key={item.id} onClick={() => onPick(item)} style={{
            position: 'relative', background: t.card, border: `2px solid ${inCart ? BRAND.orange : t.cardBorder}`, borderRadius: 12,
            padding: '12px 10px', textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit', minHeight: 74,
          }}>
            {inCart > 0 && (
              <span style={{ position: 'absolute', top: -7, right: -7, background: BRAND.orange, color: '#fff', borderRadius: 999, minWidth: 22, height: 22,
                display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 900, padding: '0 5px' }}>{inCart}</span>
            )}
            <div style={{ fontWeight: 700, fontSize: 13, color: t.text, lineHeight: 1.3 }}>{item.name}</div>
            <div style={{ fontWeight: 900, fontSize: 13, color: theme === 'dark' ? BRAND.yellow : BRAND.orange, marginTop: 6 }}>{fmtBRL(item.price)}</div>
          </button>
        );
      })}
    </div>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      {/* Busca + categorias (fixas no topo) */}
      <div style={{ flexShrink: 0, background: t.bar, paddingBottom: 8 }}>
        <div style={{ position: 'relative', marginBottom: 10 }}>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="🔍 Buscar item do cardápio…"
            style={{ width: '100%', boxSizing: 'border-box', border: `1.5px solid ${t.inputBorder}`, borderRadius: 10, padding: '10px 36px 10px 12px',
              fontSize: 14, outline: 'none', fontFamily: 'inherit', background: t.inputBg, color: t.inputText }} />
          {search && (
            <button onClick={() => setSearch('')} aria-label="Limpar busca" style={{ position: 'absolute', top: '50%', right: 10, transform: 'translateY(-50%)',
              background: 'none', border: 'none', color: t.muted, fontSize: 18, cursor: 'pointer', lineHeight: 1 }}>×</button>
          )}
        </div>
        <div style={{ display: 'flex', gap: 6, overflowX: 'auto', scrollbarWidth: 'thin', paddingBottom: 2, opacity: term ? 0.45 : 1 }}>
          {chip(ALL, 'Todas')}
          {sections.map((s) => chip(s.id, s.name))}
        </div>
      </div>

      {/* Lista rolável (altura vem do pai) */}
      <div ref={scrollRef} onScroll={onScroll} style={{ position: 'relative', flex: 1, minHeight: 0, overflowY: 'auto', padding: '6px 6px 24px 2px' }}>
        {term ? (
          results.length ? (
            <>
              <div style={{ fontSize: 12, fontWeight: 800, color: t.muted, textTransform: 'uppercase', letterSpacing: 1, margin: '6px 0 10px' }}>
                {results.length} resultado(s) para "{search.trim()}"
              </div>
              {grid(results)}
            </>
          ) : (
            <p style={{ color: t.muted, fontSize: 14, fontWeight: 600, textAlign: 'center', padding: '40px 0' }}>Nenhum item encontrado para "{search.trim()}"</p>
          )
        ) : sections.length === 0 ? (
          <p style={{ color: t.muted, fontSize: 14, textAlign: 'center', padding: '40px 0' }}>Carregando cardápio…</p>
        ) : (
          <>
          {sections.map((s) => (
            <div key={s.id} ref={(d) => { if (d) sectionRefs.current.set(s.id, d); else sectionRefs.current.delete(s.id); }} style={{ marginBottom: 18 }}>
              <div style={{ fontSize: 13, fontWeight: 900, color: t.header, textTransform: 'uppercase', letterSpacing: 1, margin: '6px 0 10px',
                display: 'flex', alignItems: 'center', gap: 8 }}>
                {s.name}
                <span style={{ fontSize: 11, fontWeight: 700, color: t.muted, textTransform: 'none', letterSpacing: 0 }}>{s.items.length}</span>
              </div>
              {grid(s.items)}
            </div>
          ))}
          {/* Respiro no fim: permite que as últimas categorias também encostem no topo ao serem escolhidas */}
          <div aria-hidden="true" style={{ height: '55%' }} />
          </>
        )}
      </div>
    </div>
  );
}
