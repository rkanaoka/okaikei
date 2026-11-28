import { useEffect, useState } from 'react';
import { printersApi, PrinterRow } from '@/services/api';
import { BRAND, Card, PageHeader, Btn, Field, inputStyle } from './shared';

type Draft = { ip: string; port: string; label: string; enabled: boolean };
type Result = { ok: boolean; text: string } | null;

const ICONS: Record<string, string> = { cashier: '💰', kitchen: '🍱', bar: '🍺' };
const USES: Record<string, string> = {
  cashier: 'Recibos, conferência de conta e DANFE da NFC-e',
  kitchen: 'Pedidos dos itens marcados para a cozinha',
  bar: 'Pedidos dos itens marcados para o bar',
};

function toDraft(p: PrinterRow): Draft {
  return { ip: p.ip, port: String(p.port || 9100), label: p.label, enabled: p.configured ? p.enabled : true };
}

export default function Impressoras() {
  const [printers, setPrinters] = useState<PrinterRow[]>([]);
  const [drafts, setDrafts]     = useState<Record<string, Draft>>({});
  const [busy, setBusy]         = useState<Record<string, 'save' | 'test' | null>>({});
  const [results, setResults]   = useState<Record<string, Result>>({});
  const [loading, setLoading]   = useState(true);
  const [err, setErr]           = useState('');

  async function load() {
    setLoading(true);
    try {
      const list = await printersApi.list();
      setPrinters(list);
      setDrafts(Object.fromEntries(list.map((p) => [p.category, toDraft(p)])));
      setErr('');
    } catch (e: any) { setErr(e.message); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);

  const setDraft = (cat: string, patch: Partial<Draft>) =>
    setDrafts((d) => ({ ...d, [cat]: { ...d[cat], ...patch } }));

  async function save(cat: string) {
    const d = drafts[cat];
    setBusy((b) => ({ ...b, [cat]: 'save' })); setResults((r) => ({ ...r, [cat]: null }));
    try {
      await printersApi.save(cat, { ip: d.ip.trim(), port: Number(d.port) || 9100, label: d.label, enabled: d.enabled });
      setResults((r) => ({ ...r, [cat]: { ok: true, text: 'Salvo.' } }));
      await load();
    } catch (e: any) { setResults((r) => ({ ...r, [cat]: { ok: false, text: e.message } })); }
    finally { setBusy((b) => ({ ...b, [cat]: null })); }
  }

  // Testa o IP/porta digitados (mesmo sem salvar): imprime um cupom curto de teste
  async function test(cat: string) {
    const d = drafts[cat];
    if (!d.ip.trim()) { setResults((r) => ({ ...r, [cat]: { ok: false, text: 'Informe o IP antes de testar.' } })); return; }
    setBusy((b) => ({ ...b, [cat]: 'test' })); setResults((r) => ({ ...r, [cat]: null }));
    try {
      const res = await printersApi.test(cat, { ip: d.ip.trim(), port: Number(d.port) || 9100 });
      setResults((r) => ({ ...r, [cat]: res.ok
        ? { ok: true, text: `Teste enviado para ${d.ip}:${d.port}. Confira se saiu o papel na impressora certa.` }
        : { ok: false, text: friendlyError(res.error, d) } }));
    } catch (e: any) { setResults((r) => ({ ...r, [cat]: { ok: false, text: e.message } })); }
    finally { setBusy((b) => ({ ...b, [cat]: null })); }
  }

  if (loading && printers.length === 0) return <p style={{ color: '#aaa', fontSize: 13 }}>Carregando...</p>;

  return (
    <div>
      <PageHeader title="Impressoras" subtitle="Impressoras térmicas de rede usadas pelo PDV (ESC/POS, porta 9100)" />
      {err && <p style={{ color: BRAND.red, fontSize: 13 }}>{err}</p>}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16 }}>
        {printers.map((p) => {
          const d = drafts[p.category];
          if (!d) return null;
          const r = results[p.category];
          const dirty = !p.configured || d.ip !== p.ip || Number(d.port) !== p.port || d.label !== p.label || d.enabled !== p.enabled;
          return (
            <Card key={p.category}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
                <span style={{ fontSize: 24 }} aria-hidden="true">{ICONS[p.category] ?? '🖨️'}</span>
                <span style={{ fontWeight: 900, fontSize: 16, color: BRAND.navy, flex: 1 }}>{p.name}</span>
                <span style={{
                  fontSize: 11, fontWeight: 800, padding: '3px 10px', borderRadius: 20,
                  background: !p.configured ? '#FEF3F2' : p.enabled ? '#2DC65318' : '#F2F4F7',
                  color: !p.configured ? BRAND.red : p.enabled ? BRAND.green : '#667085',
                }}>
                  {!p.configured ? 'Não cadastrada' : p.enabled ? 'Ativa' : 'Desativada'}
                </span>
              </div>
              <p style={{ margin: '0 0 14px', fontSize: 12, color: '#888' }}>{USES[p.category]}</p>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px', gap: 10 }}>
                <Field label="IP da impressora">
                  <input style={inputStyle} value={d.ip} placeholder="10.5.103.24" inputMode="decimal"
                    onChange={(e) => setDraft(p.category, { ip: e.target.value })} />
                </Field>
                <Field label="Porta">
                  <input style={inputStyle} value={d.port} inputMode="numeric"
                    onChange={(e) => setDraft(p.category, { port: e.target.value.replace(/\D/g, '').slice(0, 5) })} />
                </Field>
              </div>
              <Field label="Nome (aparece nos testes e logs)">
                <input style={inputStyle} value={d.label} maxLength={60} onChange={(e) => setDraft(p.category, { label: e.target.value })} />
              </Field>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#666', marginBottom: 14, cursor: 'pointer' }}>
                <input type="checkbox" checked={d.enabled} onChange={(e) => setDraft(p.category, { enabled: e.target.checked })} />
                Ativa (desmarque para o sistema não tentar imprimir nela)
              </label>

              {r && <p role="status" style={{ fontSize: 12, fontWeight: 700, margin: '0 0 12px', color: r.ok ? BRAND.green : BRAND.red }}>{r.ok ? '✓' : '✕'} {r.text}</p>}

              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <Btn small variant="ghost" onClick={() => test(p.category)} disabled={!!busy[p.category]}>
                  {busy[p.category] === 'test' ? 'Testando...' : 'Imprimir teste'}
                </Btn>
                <Btn small onClick={() => save(p.category)} disabled={!!busy[p.category] || !dirty}>
                  {busy[p.category] === 'save' ? 'Salvando...' : p.configured ? 'Salvar' : 'Cadastrar'}
                </Btn>
              </div>
            </Card>
          );
        })}
      </div>

      <p style={{ fontSize: 12, color: '#999', marginTop: 16 }}>
        Dica: use “Imprimir teste” para confirmar qual aparelho está em cada IP antes de salvar.
        As variáveis <code>PRINTER_*_IP</code> do <code>.env</code> só preenchem impressoras ainda não cadastradas aqui.
      </p>
    </div>
  );
}

/** Traduz erros de rede do Node em orientações para quem está no restaurante. */
function friendlyError(error: string | undefined, d: Draft): string {
  const e = error ?? '';
  if (/ETIMEDOUT|timeout/i.test(e)) return `A impressora em ${d.ip}:${d.port} não respondeu. Verifique se está ligada, com cabo de rede e se o IP está correto (imprima a autoconfiguração da impressora para ver o IP).`;
  if (/ECONNREFUSED/i.test(e)) return `O aparelho em ${d.ip} recusou a conexão na porta ${d.port}. Talvez não seja uma impressora ou use outra porta.`;
  if (/EHOSTUNREACH|ENETUNREACH/i.test(e)) return `A rede não alcança ${d.ip}. Confira se o IP está na mesma rede do servidor.`;
  return e || 'Falha ao imprimir o teste.';
}
