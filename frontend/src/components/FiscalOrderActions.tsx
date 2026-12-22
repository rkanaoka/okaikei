import { useCallback, useEffect, useRef, useState } from 'react';
import { fiscalApi, FiscalDocument, FiscalIssue } from '@/services/api';
import { useAuth } from '@/store/AuthContext';
import { FISCAL_STATUS_STYLE } from '@/components/FiscalNfcePanel';
import { BRAND, Btn, Field, ModalShell, TableHead, fmtBRL, inputStyle } from '@/pages/admin/shared';

type Ambiente = 'homologacao' | 'producao';
type Dialog =
  | { kind: 'detail' }
  | { kind: 'list'; selected: string }
  | { kind: 'email'; doc: FiscalDocument }
  | { kind: 'cancel'; doc: FiscalDocument }
  | null;

const CAN_EMIT = ['REJEITADO', 'PENDENCIA_FISCAL', 'ERRO_COMUNICACAO', 'CANCELADO'];
const WAITING  = ['PROCESSANDO', 'PENDENTE', 'ERRO_COMUNICACAO'];

const flagsOf = (d: FiscalDocument) => ({
  processado: ['AUTORIZADO', 'CANCELADO', 'REJEITADO'].includes(d.status),
  autorizado: ['AUTORIZADO', 'CANCELADO'].includes(d.status),
  cancelado:  d.status === 'CANCELADO',
  erro:       ['REJEITADO', 'PENDENCIA_FISCAL', 'ERRO_COMUNICACAO'].includes(d.status),
});

const fullDate = (v: string) =>
  new Date(v).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });

/**
 * Documento fiscal de um pedido fechado (Admin › Relatórios › Pedidos): gerar a NFC-e quando não houver,
 * ou imprimir/consultar/enviar/cancelar o cupom já emitido. Não aparece com o módulo fiscal desligado.
 * Cancelar e ver o histórico de retornos exigem a permissão "fiscal" (mesma regra do backend).
 */
export default function FiscalOrderActions({ comandaId, hasItems }: { comandaId: string; hasItems: boolean }) {
  const { user } = useAuth();
  const canFiscal = !!user && (user.role === 'ADMIN' || user.permissions.includes('fiscal'));

  const [ambiente, setAmbiente] = useState<Ambiente | null>(null); // null = módulo desligado/carregando
  const [docs, setDocs]         = useState<FiscalDocument[]>([]);
  const [busy, setBusy]         = useState('');
  const [msg, setMsg]           = useState<{ ok: boolean; text: string } | null>(null);
  const [issues, setIssues]     = useState<FiscalIssue[]>([]);
  const [menu, setMenu]         = useState(false);
  const [dlg, setDlg]           = useState<Dialog>(null);
  const [text, setText]         = useState('');
  const menuRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const st = await fiscalApi.status();
      if (!st.enabled) { setAmbiente(null); return; }
      setDocs(await fiscalApi.byComanda(comandaId));
      setAmbiente(st.ambiente);
    } catch (e: any) { setMsg({ ok: false, text: e.message }); }
  }, [comandaId]);

  useEffect(() => { void load(); }, [load]);

  // Só as notas do ambiente ativo contam: uma nota de homologação não vale como cupom em produção.
  const current    = docs.filter((d) => d.ambiente === ambiente);
  const latest     = current[0] ?? null;
  const authorized = current.find((d) => d.status === 'AUTORIZADO') ?? null;
  const main       = authorized ?? latest ?? docs[0] ?? null;

  useEffect(() => {
    if (!latest || !['PROCESSANDO', 'PENDENTE'].includes(latest.status)) return;
    const t = setInterval(() => void load(), 4000);
    return () => clearInterval(t);
  }, [latest?.status, load]);

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenu(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menu]);

  if (!ambiente) return msg ? <p style={{ color: BRAND.red, fontSize: 12 }}>{msg.text}</p> : null;

  async function run(label: string, fn: () => Promise<any>, okText: string, closeDialog = false) {
    setBusy(label); setMsg(null); setIssues([]);
    try {
      const r = await fn();
      // A emissão responde 200 mesmo quando a SEFAZ rejeita: a situação vem no documento.
      const doc = r?.document as FiscalDocument | undefined;
      if (doc && ['REJEITADO', 'ERRO_COMUNICACAO'].includes(doc.status)) {
        setMsg({ ok: false, text: doc.errorMessage ?? doc.mensagemSefaz ?? 'A nota não foi autorizada' });
      } else {
        setMsg({ ok: true, text: doc?.status === 'AUTORIZADO' ? 'Documento fiscal autorizado' : okText });
      }
      if (closeDialog) closeDlg();
    } catch (e: any) {
      setMsg({ ok: false, text: e.message });
      if (label === 'emit') { try { setIssues((await fiscalApi.preview(comandaId)).issues); } catch { /* sem detalhes */ } }
    } finally {
      setBusy('');
      await load();
    }
  }

  const emit    = () => run('emit', () => fiscalApi.emit(comandaId), 'Emissão solicitada');
  const printDoc = (d: FiscalDocument) => run('print', () => fiscalApi.print(d.id), 'Cupom enviado à impressora');
  const open    = (d: Dialog) => { setMenu(false); setMsg(null); setText(''); setDlg(d); };
  function closeDlg() { setDlg(null); setText(''); }

  const canEmit = !authorized && (!latest || CAN_EMIT.includes(latest.status));
  const waiting = !authorized && latest && WAITING.includes(latest.status);
  const st = main ? FISCAL_STATUS_STYLE[main.status] ?? { label: main.status, color: '#888' } : null;

  const feedback = (
    <>
      {msg && <p style={{ margin: '8px 0 0', fontSize: 12, fontWeight: 700, color: msg.ok ? BRAND.green : BRAND.red }}>{msg.text}</p>}
      {issues.length > 0 && (
        <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 12 }}>
          {issues.map((i, k) => (
            <li key={k} style={{ color: i.severity === 'error' ? BRAND.red : BRAND.orange }}>{i.itemName ? `${i.itemName}: ` : ''}{i.message}</li>
          ))}
        </ul>
      )}
    </>
  );

  const menuItems: Array<{ label: string; show: boolean; danger?: boolean; onClick: () => void }> = main ? [
    { label: 'Detalhes do cupom',              show: true, onClick: () => open({ kind: 'detail' }) },
    { label: `Cupons dessa venda (${docs.length})`, show: true, onClick: () => open({ kind: 'list', selected: main.id }) },
    { label: 'Enviar cupom por e-mail',        show: !!authorized, onClick: () => open({ kind: 'email', doc: authorized! }) },
    { label: 'Cancelar cupom',                 show: !!authorized && canFiscal, danger: true, onClick: () => open({ kind: 'cancel', doc: authorized! }) },
  ] : [];

  return (
    <div style={{ marginBottom: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
        {st && (
          <span style={{ marginRight: 'auto', fontSize: 12, color: '#666' }}>
            NFC-e: <b style={{ color: st.color }}>{st.label}</b>
            {main!.numero && <> · nº {main!.numero} série {main!.serie}</>}
            {main!.ambiente === 'homologacao' && <span style={{ color: BRAND.orange }}> · homologação (sem valor fiscal)</span>}
          </span>
        )}
        {!docs.length && !hasItems && (
          <span style={{ marginRight: 'auto', fontSize: 12, color: '#999' }}>Pedido sem itens cobrados — não há documento fiscal a emitir.</span>
        )}
        {waiting && (
          <Btn small variant="ghost" disabled={!!busy} onClick={() => run('consult', () => fiscalApi.consult(latest!.id), 'Situação atualizada')}>
            {busy === 'consult' ? 'Consultando…' : 'Consultar situação'}
          </Btn>
        )}
        {canEmit && hasItems && (
          <Btn small disabled={!!busy} onClick={emit}>{busy === 'emit' ? 'Gerando…' : 'Gerar documento fiscal'}</Btn>
        )}
        {main && (
          <div ref={menuRef} style={{ position: 'relative', display: 'inline-flex' }}>
            {authorized && (
              <button type="button" disabled={!!busy} onClick={() => printDoc(authorized)}
                style={{ ...splitStyle, borderRadius: '8px 0 0 8px', borderRight: '1px solid rgba(255,255,255,.4)' }}>
                {busy === 'print' ? 'Imprimindo…' : '🖨 Imprimir documento fiscal'}
              </button>
            )}
            <button type="button" aria-label="Opções do documento fiscal" aria-expanded={menu} onClick={() => setMenu((m) => !m)}
              style={{ ...splitStyle, borderRadius: authorized ? '0 8px 8px 0' : 8 }}>
              {authorized ? '▾' : 'Cupons ▾'}
            </button>
            {menu && (
              <div role="menu" style={{ position: 'absolute', top: '100%', right: 0, marginTop: 4, minWidth: 220, background: '#fff',
                border: '1px solid #e8ecf0', borderRadius: 8, boxShadow: '0 8px 24px rgba(0,0,0,.14)', zIndex: 20, padding: '4px 0' }}>
                {menuItems.filter((m) => m.show).map((m) => (
                  <button key={m.label} type="button" role="menuitem" onClick={m.onClick} style={{ display: 'block', width: '100%', textAlign: 'left',
                    background: 'none', border: 'none', padding: '9px 16px', fontSize: 13, cursor: 'pointer', fontFamily: 'inherit',
                    color: m.danger ? BRAND.red : BRAND.navy }}>{m.label}</button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      {!dlg && feedback}

      {dlg?.kind === 'detail' && main && (
        <ModalShell title="Documento fiscal" width={680} onClose={closeDlg}>
          <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', marginBottom: 14 }}>
            {([['Processado', flagsOf(main).processado], ['Autorizado', flagsOf(main).autorizado],
               ['Cancelado', flagsOf(main).cancelado], ['Com erro', flagsOf(main).erro]] as const).map(([label, on]) => (
              <label key={label} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#666' }}>
                <input type="checkbox" checked={on} disabled readOnly /> {label}
              </label>
            ))}
          </div>
          <div style={{ fontSize: 13, lineHeight: 1.7, marginBottom: 14 }}>
            <div><b>Número:</b> {main.numero ?? '—'} · <b>Série:</b> {main.serie ?? '—'} · <b>Total:</b> {fmtBRL(main.total)}</div>
            {main.chaveNfe && <div><b>Chave:</b> <span style={{ fontFamily: 'monospace', fontSize: 12 }}>{main.chaveNfe}</span></div>}
            {main.protocolo && <div><b>Protocolo:</b> {main.protocolo}</div>}
            {main.errorMessage && <div style={{ color: BRAND.red }}>{main.errorMessage}</div>}
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Btn small variant="ghost" onClick={() => open({ kind: 'list', selected: main.id })}>Exibir retornos</Btn>
            {main.status === 'AUTORIZADO' && <Btn small disabled={!!busy} onClick={() => printDoc(main)}>Imprimir</Btn>}
            {main.status === 'AUTORIZADO' && canFiscal && <Btn small variant="secondary" onClick={() => open({ kind: 'cancel', doc: main })}>Cancelamento</Btn>}
          </div>
          {feedback}
          <div style={{ textAlign: 'right', marginTop: 14 }}><Btn small variant="ghost" onClick={closeDlg}>Fechar</Btn></div>
        </ModalShell>
      )}

      {dlg?.kind === 'list' && (
        <DocumentsModal docs={docs} selected={dlg.selected} canFiscal={canFiscal}
          onSelect={(id) => setDlg({ kind: 'list', selected: id })} onClose={closeDlg} />
      )}

      {dlg?.kind === 'email' && (
        <ModalShell title="Enviar cupom por e-mail" width={460} onClose={closeDlg}>
          <Field label="E-mails (separados por vírgula, no máximo 10)">
            <input value={text} onChange={(e) => setText(e.target.value)} style={inputStyle} placeholder="cliente@exemplo.com" />
          </Field>
          {feedback}
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 12 }}>
            <Btn variant="ghost" onClick={closeDlg}>Voltar</Btn>
            <Btn disabled={!!busy || !text.trim()}
              onClick={() => run('email', () => fiscalApi.email(dlg.doc.id, text.split(/[,;\s]+/).filter(Boolean)), 'Envio por e-mail solicitado', true)}>
              {busy === 'email' ? 'Enviando…' : 'Enviar'}
            </Btn>
          </div>
        </ModalShell>
      )}

      {dlg?.kind === 'cancel' && (
        <ModalShell title="Cancelar cupom" width={480} onClose={closeDlg}>
          <p style={{ fontSize: 12, color: '#888', marginTop: 0 }}>
            O cancelamento só é aceito pela SEFAZ até 30 minutos após a emissão. Ação irreversível.
          </p>
          <Field label="Justificativa (15 a 255 caracteres)">
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={255} style={{ ...inputStyle, resize: 'vertical' }} />
          </Field>
          {feedback}
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 12 }}>
            <Btn variant="ghost" onClick={closeDlg}>Voltar</Btn>
            <Btn variant="danger" disabled={!!busy || text.trim().length < 15}
              onClick={() => run('cancel', () => fiscalApi.cancel(dlg.doc.id, text.trim()), 'Cupom cancelado', true)}>
              {busy === 'cancel' ? 'Cancelando…' : 'Confirmar cancelamento'}
            </Btn>
          </div>
        </ModalShell>
      )}
    </div>
  );
}

const splitStyle: React.CSSProperties = {
  background: BRAND.navy, color: '#fff', border: 'none', padding: '7px 14px', fontSize: 12,
  fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
};

const Check = ({ on, label }: { on: boolean; label: string }) => (
  <input type="checkbox" checked={on} disabled readOnly aria-label={label} />
);

/** Todas as notas da venda e os retornos (SEFAZ/Focus) da selecionada. */
function DocumentsModal({ docs, selected, canFiscal, onSelect, onClose }:
  { docs: FiscalDocument[]; selected: string; canFiscal: boolean; onSelect: (id: string) => void; onClose: () => void }) {
  const doc = docs.find((d) => d.id === selected) ?? docs[0];
  const [history, setHistory] = useState<any[] | null>(null);
  const [error, setError]     = useState('');

  useEffect(() => {
    if (!canFiscal || !doc) return;
    let alive = true;
    setHistory(null); setError('');
    fiscalApi.document(doc.id)
      .then((d) => { if (alive) setHistory(d.historico ?? []); })
      .catch((e) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [doc?.id, canFiscal]);

  // Sem a permissão fiscal não há histórico: mostra o último retorno gravado no próprio documento.
  const rows = canFiscal
    ? (history ?? [])
        .filter((h) => ['EMIT', 'CONSULT', 'CANCEL'].includes(h.action))
        .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
        .map((h) => {
          const det = h.detail ?? {};
          const erros = (det.erros ?? det.issues ?? []).map((e: any) => (e.itemName ? `${e.itemName}: ${e.mensagem ?? e.message}` : e.mensagem ?? e.message)).filter(Boolean).join('; ');
          return {
            key: h.id, status: det.status_sefaz ?? '—',
            message: [det.mensagem ?? det.status ?? det.resultado ?? det.motivo ?? h.action, erros].filter(Boolean).join(' — '),
            date: h.createdAt, protocol: String(det.status_sefaz) === '100' ? doc?.protocolo ?? '' : '',
          };
        })
    : doc ? [{ key: doc.id, status: doc.statusSefaz ?? '—', message: doc.errorMessage ?? doc.mensagemSefaz ?? '—', date: doc.updatedAt, protocol: doc.protocolo ?? '' }] : [];

  const cell: React.CSSProperties = { padding: '9px 10px', verticalAlign: 'top' };

  return (
    <ModalShell title="Documentos fiscais" width={860} onClose={onClose}>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
          <TableHead cols={['ID', 'Número', 'Inclusão', 'Proc.', 'Aut.', 'Canc.', 'Erro', '']} />
          <tbody>
            {docs.map((d) => {
              const f = flagsOf(d);
              return (
                <tr key={d.id} style={{ borderBottom: '1px solid #f0f0f0', background: d.id === doc?.id ? '#FF6B2B0D' : 'transparent' }}>
                  <td style={{ ...cell, fontFamily: 'monospace' }} title={d.ref}>…{d.ref.slice(-10)}</td>
                  <td style={cell}>{d.numero ?? '—'}{d.ambiente === 'homologacao' && <div style={{ fontSize: 10, color: BRAND.orange }}>homologação</div>}</td>
                  <td style={cell}>{fullDate(d.createdAt)}</td>
                  <td style={cell}><Check on={f.processado} label="Processado" /></td>
                  <td style={cell}><Check on={f.autorizado} label="Autorizado" /></td>
                  <td style={cell}><Check on={f.cancelado} label="Cancelado" /></td>
                  <td style={cell}><Check on={f.erro} label="Com erro" /></td>
                  <td style={{ ...cell, textAlign: 'right' }}><Btn small variant="ghost" onClick={() => onSelect(d.id)}>Mostrar detalhes</Btn></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <h3 style={{ fontSize: 14, color: BRAND.navy, textAlign: 'center', margin: '18px 0 8px' }}>
        Retornos do documento fiscal {doc?.numero ?? `…${doc?.ref.slice(-10)}`}
      </h3>
      {!canFiscal && <p style={{ fontSize: 12, color: '#999', margin: '0 0 6px' }}>Último retorno. O histórico completo exige a permissão Fiscal.</p>}
      {error && <p style={{ color: BRAND.red, fontSize: 12 }}>{error}</p>}
      <div style={{ maxHeight: 260, overflow: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
          <TableHead cols={['Status', 'Mensagem', 'Data do recebimento', 'Protocolo']} />
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} style={{ borderBottom: '1px solid #f0f0f0' }}>
                <td style={cell}>{r.status}</td>
                <td style={{ ...cell, wordBreak: 'break-word' }}>{r.message}</td>
                <td style={{ ...cell, whiteSpace: 'nowrap' }}>{fullDate(r.date)}</td>
                <td style={{ ...cell, fontFamily: 'monospace' }}>{r.protocol}</td>
              </tr>
            ))}
            {!rows.length && (
              <tr><td colSpan={4} style={{ ...cell, textAlign: 'center', color: '#bbb' }}>{canFiscal && !history && !error ? 'Carregando…' : 'Sem retornos'}</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <div style={{ textAlign: 'right', marginTop: 14 }}><Btn small variant="ghost" onClick={onClose}>Fechar</Btn></div>
    </ModalShell>
  );
}
