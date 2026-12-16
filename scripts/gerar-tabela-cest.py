#!/usr/bin/env python3
"""Gera backend/src/modules/fiscal/domain/value-objects/cest-table.data.ts a partir do
Convênio ICMS 142/2018 (CONFAZ) — tabela oficial CEST x NCM/SH.

Uso:  python scripts/gerar-tabela-cest.py            (baixa a página oficial)
      python scripts/gerar-tabela-cest.py pagina.html (usa um HTML já baixado)

Regras de extração:
  - só linhas da redação vigente (classe "A7-2..."); redações anteriores (verde, "A9-...") são ignoradas;
  - itens com descrição "REVOGADO" são ignorados;
  - vários NCM por célula; "Ex 01" (destaque) não é NCM;
  - CEST repetido em anexos finais (escala não relevante / porta a porta): mantém o segmento da 1ª ocorrência
    e só soma NCM.
"""
import datetime, html, json, os, re, sys, urllib.request

URL = 'https://www.confaz.fazenda.gov.br/legislacao/convenios/2018/CV142_18'
OUT = os.path.join(os.path.dirname(__file__), '..', 'backend', 'src', 'modules', 'fiscal', 'domain', 'value-objects', 'cest-table.data.ts')


def text(x):
    return html.unescape(re.sub(r'<[^>]+>', '', x)).replace('\xa0', ' ').strip()


def main():
    if len(sys.argv) > 1:
        raw = open(sys.argv[1], 'rb').read()
    else:
        raw = urllib.request.urlopen(URL, timeout=120).read()
    page = raw.decode('utf-8', errors='replace')

    tokens = re.split(r'(<p class="A6-1Subtitulo">.*?</p>|<tr>.*?</tr>)', page, flags=re.S)
    anexo, titulo, pend, rows = '', '', False, []
    for t in tokens:
        if t.startswith('<p class="A6-1Subtitulo"'):
            v = text(t)
            if re.match(r'^ANEXO [IVXL]+$', v, re.I):
                anexo, pend = v.upper(), True
            elif pend and v:
                titulo, pend = v, False
            continue
        if not t.startswith('<tr>'):
            continue
        cells = re.findall(r'<td[^>]*>(.*?)</td>', t, re.S)
        if len(cells) < 4 or 'A7-2' not in cells[1]:
            continue
        cest = text(cells[1])
        if not re.match(r'^\d{2}\.\d{3}\.\d{2}$', cest):
            continue
        # descrição = última célula preenchida (algumas linhas têm células vazias no fim)
        desc = next((text(c) for c in reversed(cells[3:]) if text(c)), '')
        if re.match(r'^revogad', desc, re.I):
            continue
        cell = re.sub(r'\bex\.?\s*\d+', '', text(re.sub(r'</p>', ' ', cells[2])), flags=re.I)
        ncms = []
        for m in re.findall(r'(?<![\d.])(\d{4}(?:\.\d{1,2}){0,2}|\d{2})(?![\d.])', cell):
            d = m.replace('.', '')
            if d not in ncms:
                ncms.append(d)
        rows.append({'cest': cest.replace('.', ''), 'ncms': ncms, 'descricao': desc,
                     'segmento': titulo.title() if titulo else anexo})

    by = {}
    for r in rows:
        if r['cest'] in by:
            by[r['cest']]['ncms'] += [n for n in r['ncms'] if n not in by[r['cest']]['ncms']]
        else:
            by[r['cest']] = r
    final = sorted(by.values(), key=lambda r: r['cest'])
    segs = []
    for r in final:
        if r['segmento'] not in segs:
            segs.append(r['segmento'])

    hoje = datetime.date.today().isoformat()
    out = [
        '// GERADO por scripts/gerar-tabela-cest.py — não editar à mão.',
        '// Convênio ICMS 142/2018 (CONFAZ), redação vigente, sem itens revogados.',
        f'// Fonte: {URL}',
        '// Formato: [CEST (7 dígitos), NCM/SH (prefixos, separados por vírgula), descrição, índice do segmento]',
        '/* eslint-disable */',
        f"export const CEST_SOURCE = {{ convenio: 'Convênio ICMS 142/2018', extraidoEm: '{hoje}', total: {len(final)} }};",
        'export const CEST_SEGMENTS: string[] = ' + json.dumps(segs, ensure_ascii=False) + ';',
        'export const CEST_ROWS: Array<[string, string, string, number]> = [',
    ]
    out += ['  ' + json.dumps([r['cest'], ','.join(r['ncms']), r['descricao'], segs.index(r['segmento'])], ensure_ascii=False) + ','
            for r in final]
    out.append('];')
    open(OUT, 'w', encoding='utf-8').write('\n'.join(out) + '\n')
    print(f'{len(final)} CEST em {len(segs)} segmentos -> {os.path.normpath(OUT)}')


if __name__ == '__main__':
    main()
