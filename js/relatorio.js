/* Relatório de campo (PDF via impressão): estrutura A4, mapa de localização, fichas por ponto, fotos padronizadas e textos automáticos */
const Relatorio = (() => {
  const esc = s => App.esc(s);
  const ROT = { Point: 'Ponto', LineString: 'Linha', Polygon: 'Polígono' };
  const dataBR = d => d ? new Date(String(d).length <= 10 ? d + 'T12:00:00' : d).toLocaleDateString('pt-BR') : '';
  const horaBR = d => d ? new Date(d).toTimeString().slice(0, 5) : '';
  const diaDe = iso => { const d = new Date(iso); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const txtSobre = hex => { const n = parseInt(String(hex).slice(1, 7), 16); const l = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)); return l > 160 ? '#1b2735' : '#fff'; };
  const para = t => String(t || '').split(/\n{2,}|\r\n\r\n/).map(x => x.trim()).filter(Boolean).map(x => `<p>${esc(x).replace(/\n/g, '<br>')}</p>`).join('');

  /* ---------------- opções ---------------- */
  async function abrirOpcoes() {
    const D = App.dadosRelatorio();
    const datas = [...D.caderneta.map(c => c.data), ...D.feicoes.map(f => diaDe(f.criadoEm)), ...D.fotos.map(f => diaDe(f.dataHora))].filter(Boolean).sort();
    const semLegenda = D.fotos.filter(f => !f.legenda).length;
    App.modal(`
      <div class="modal-cab"><h2>Relatório de campo (PDF)</h2><button class="fechar" onclick="App.fecharModal()">✕</button></div>
      <div class="grade2">
        <label>Período – de<input type="date" id="r-ini" value="${datas[0] || ''}"></label>
        <label>até<input type="date" id="r-fim" value="${datas[datas.length - 1] || ''}"></label>
      </div>
      <label>Título do relatório<input id="r-titulo" value="Relatório de Atividades de Campo"></label>
      <h3>Conteúdo</h3>
      <label class="chk"><input type="checkbox" id="r-mapa" checked> Mapa de localização dos pontos (imagem de satélite)</label>
      <label class="chk"><input type="checkbox" id="r-crono" checked> Cronologia das atividades (caderneta)</label>
      <label class="chk"><input type="checkbox" id="r-fichas" checked> Fichas dos pontos, linhas e polígonos com fotos</label>
      <label class="chk"><input type="checkbox" id="r-todos" checked> Incluir todos os pontos do projeto (mapa, tabela e fichas), mesmo os de outras datas</label>
      <label class="chk"><input type="checkbox" id="r-fotoscad" checked> Registro fotográfico das anotações da caderneta</label>
      <h3>Textos automáticos</h3>
      <label class="chk"><input type="checkbox" id="r-ia" checked> Usar IA para redigir a síntese e o andamento das atividades, analisando as fotos</label>
      <label class="chk"><input type="checkbox" id="r-legendas" checked> Gerar legendas para as fotos sem legenda (${semLegenda}) e salvá-las no projeto</label>
      <h3>Saída</h3>
      <label class="chk"><input type="checkbox" id="r-drive" checked> Salvar o PDF automaticamente na pasta do projeto no Drive (06 - Relatórios)</label>
      <p class="mudo" style="font-size:.8rem">Sem IA, o app monta os textos a partir das anotações e registros. No relatório aberto, você pode clicar em qualquer texto para editar antes de salvar em PDF.</p>
      <div id="r-prog" class="caixa-info" hidden></div>
      <div class="linha-btns fim"><button class="btn" onclick="App.fecharModal()">Cancelar</button>
        <button class="btn primario" id="r-gerar" onclick="Relatorio.gerar()">Gerar relatório</button></div>`);
  }

  /* ---------------- imagens ---------------- */
  function carregarImg(src) { return new Promise((res, rej) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = rej; i.src = src; }); }
  async function blobParaDataURL(blob, max = 1400, q = 0.85) {
    const u = URL.createObjectURL(blob);
    try {
      const img = await carregarImg(u);
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const cv = document.createElement('canvas'); cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      return { url: cv.toDataURL('image/jpeg', q), w: cv.width, h: cv.height };
    } finally { URL.revokeObjectURL(u); }
  }

  // compõe a foto inteira dentro de uma moldura 4:3 (nada é cortado, todas com o mesmo tamanho)
  async function quadro43(blob, W = 1200, H = 900) {
    const u = URL.createObjectURL(blob);
    try {
      const img = await carregarImg(u);
      const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
      const cx = cv.getContext('2d'); cx.fillStyle = '#eef2f7'; cx.fillRect(0, 0, W, H);
      const k = Math.min(W / img.naturalWidth, H / img.naturalHeight), w = img.naturalWidth * k, h = img.naturalHeight * k;
      cx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
      return { url: cv.toDataURL('image/jpeg', 0.86), w: W, h: H };
    } finally { URL.revokeObjectURL(u); }
  }

  /* ---------------- mapa de localização (Esri World Imagery) ---------------- */
  async function mapaLocalizacao(feicoes, W = 1600, H = 1000) {
    const coords = [];
    const rec = c => typeof c[0] === 'number' ? coords.push(c) : c.forEach(rec);
    feicoes.forEach(f => f.geometria && rec(f.geometria.coordinates));
    if (!coords.length) return null;
    let [x1, y1, x2, y2] = [Math.min(...coords.map(c => c[0])), Math.min(...coords.map(c => c[1])), Math.max(...coords.map(c => c[0])), Math.max(...coords.map(c => c[1]))];
    const px = (lon, lat, z) => { const s = 256 * 2 ** z; return [(lon + 180) / 360 * s, (1 - Math.log(Math.tan(lat * Math.PI / 180) + 1 / Math.cos(lat * Math.PI / 180)) / Math.PI) / 2 * s]; };
    let z = 19;
    for (; z > 3; z--) { const a = px(x1, y2, z), b = px(x2, y1, z); if (b[0] - a[0] < W * 0.8 && b[1] - a[1] < H * 0.8) break; }
    z = Math.min(z, 18);
    const c1 = px(x1, y2, z), c2 = px(x2, y1, z);
    const ox = (c1[0] + c2[0]) / 2 - W / 2, oy = (c1[1] + c2[1]) / 2 - H / 2;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const cx = cv.getContext('2d');
    cx.fillStyle = '#dfe7f1'; cx.fillRect(0, 0, W, H);
    const tiles = [];
    for (let tx = Math.floor(ox / 256); tx <= Math.floor((ox + W) / 256); tx++)
      for (let ty = Math.floor(oy / 256); ty <= Math.floor((oy + H) / 256); ty++) tiles.push([tx, ty]);
    let base = 'Esri World Imagery';
    await Promise.all(tiles.map(async ([tx, ty]) => {
      try { const im = await carregarImg(`https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${ty}/${tx}`); cx.drawImage(im, tx * 256 - ox, ty * 256 - oy); }
      catch (e) { base = 'sem imagem de fundo (offline)'; }
    }));
    const P = (lon, lat) => { const p = px(lon, lat, z); return [p[0] - ox, p[1] - oy]; };
    const desenhar = (f) => {
      const cor = App.corDe(f), g = f.geometria;
      cx.lineJoin = 'round'; cx.lineCap = 'round';
      if (g.type === 'Polygon') {
        cx.beginPath(); g.coordinates.forEach(anel => anel.forEach((c, i) => { const [a, b] = P(c[0], c[1]); i ? cx.lineTo(a, b) : cx.moveTo(a, b); }));
        cx.closePath(); cx.fillStyle = cor + '44'; cx.fill(); cx.lineWidth = 4; cx.strokeStyle = '#fff'; cx.stroke(); cx.lineWidth = 2.5; cx.strokeStyle = cor; cx.stroke();
      } else if (g.type === 'LineString') {
        cx.beginPath(); g.coordinates.forEach((c, i) => { const [a, b] = P(c[0], c[1]); i ? cx.lineTo(a, b) : cx.moveTo(a, b); });
        cx.lineWidth = 6; cx.strokeStyle = '#fff'; cx.stroke(); cx.lineWidth = 3.5; cx.strokeStyle = cor; cx.stroke();
      } else if (g.type === 'Point') {
        const [a, b] = P(g.coordinates[0], g.coordinates[1]);
        cx.beginPath(); cx.arc(a, b, 9, 0, 7); cx.fillStyle = cor; cx.fill(); cx.lineWidth = 3; cx.strokeStyle = '#fff'; cx.stroke();
      }
    };
    const ordem = { Polygon: 0, LineString: 1, Point: 2 };
    [...feicoes].sort((a, b) => ordem[a.geometria.type] - ordem[b.geometria.type]).forEach(desenhar);
    // rótulos
    cx.font = '700 22px Arial, sans-serif'; cx.textBaseline = 'middle';
    feicoes.forEach(f => {
      const m = Geo.medidas(f.geometria); if (!m.centro) return;
      const [a, b] = P(m.centro[0], m.centro[1]);
      const t = f.codigo, w = cx.measureText(t).width;
      const lx = f.geometria.type === 'Point' ? a + 14 : a - w / 2 - 6;
      cx.fillStyle = 'rgba(255,255,255,.92)'; cx.fillRect(lx, b - 14, w + 12, 28);
      cx.fillStyle = '#083a73'; cx.fillText(t, lx + 6, b + 1);
    });
    // barra de escala
    const latC = (y1 + y2) / 2, mpp = 156543.03392 * Math.cos(latC * Math.PI / 180) / 2 ** z;
    const alvo = mpp * W * 0.2, pot = 10 ** Math.floor(Math.log10(alvo)), passo = [1, 2, 5, 10].map(k => k * pot).filter(v => v <= alvo).pop() || pot;
    const bw = passo / mpp, bx = 30, by = H - 40;
    cx.fillStyle = 'rgba(255,255,255,.9)'; cx.fillRect(bx - 12, by - 34, bw + 120, 56);
    cx.fillStyle = '#000'; cx.fillRect(bx, by, bw / 2, 10); cx.fillStyle = '#fff'; cx.fillRect(bx + bw / 2, by, bw / 2, 10);
    cx.strokeStyle = '#000'; cx.lineWidth = 2; cx.strokeRect(bx, by, bw, 10);
    cx.fillStyle = '#000'; cx.font = '600 20px Arial'; cx.fillText(passo >= 1000 ? passo / 1000 + ' km' : passo + ' m', bx + bw + 10, by + 6);
    cx.fillText('0', bx - 4, by - 14);
    // norte
    const nx = W - 60, ny = 70;
    cx.fillStyle = 'rgba(255,255,255,.9)'; cx.beginPath(); cx.arc(nx, ny, 40, 0, 7); cx.fill();
    cx.fillStyle = '#083a73'; cx.beginPath(); cx.moveTo(nx, ny - 30); cx.lineTo(nx + 14, ny + 18); cx.lineTo(nx, ny + 8); cx.lineTo(nx - 14, ny + 18); cx.closePath(); cx.fill();
    cx.font = '800 20px Arial'; cx.textAlign = 'center'; cx.fillText('N', nx, ny + 30); cx.textAlign = 'left';
    return { url: cv.toDataURL('image/jpeg', 0.88), base };
  }

  /* ---------------- IA ---------------- */
  async function legendaIA(ft, ref, blob) {
    const mini = await blobParaDataURL(blob, 800, 0.7);
    const ctx = ref ? (ref.codigo ? `${ROT[ref.tipo] || 'Registro'} ${ref.codigo} – ${ref.categoria || ''} ${ref.titulo || ''}. Descrição de campo: ${ref.descricao || '—'}` : `Atividade "${ref.atividade}" de ${dataBR(ref.data)}: ${ref.titulo || ''}. ${ref.descricao || ''}`) : '';
    const prompt = `Escreva a legenda técnica de uma foto para relatório de campo, em português, com 1 frase (no máximo 25 palavras), descrevendo objetivamente o que aparece na imagem (feição, material, estrutura, condição, elemento construtivo etc.). Use o contexto apenas para identificar o assunto; não invente medidas nem conclusões. Não comece com "Foto" nem "Imagem". Responda só com a legenda.\nContexto: ${ctx}`;
    return (await API.ia(prompt, 'livre', '', { mime: 'image/jpeg', base64: mini.url.split(',')[1] })).replace(/^["“]|["”]$/g, '').trim();
  }

  async function textosIA(D, fotosLeg, periodo) {
    const linhas = [];
    linhas.push(`Projeto: ${D.projeto.nome}. Cliente: ${D.projeto.cliente || '—'}. Município: ${D.projeto.municipio || '—'}. Objetivo/descrição: ${D.projeto.descricao || '—'}. Período: ${periodo}.`);
    linhas.push('\nANOTAÇÕES DA CADERNETA (ordem cronológica):');
    D.caderneta.forEach(c => linhas.push(`- ${dataBR(c.data)} ${c.horaInicio || ''}${c.horaFim ? '–' + c.horaFim : ''} | ${c.atividade} | ${c.titulo || ''} | Equipe: ${c.equipe || '—'} | Clima: ${c.clima || '—'} | ${c.descricao || ''}`));
    linhas.push('\nFEIÇÕES LEVANTADAS:');
    D.feicoes.forEach(f => {
      const m = Geo.medidas(f.geometria);
      linhas.push(`- ${f.codigo} (${ROT[f.tipo]}, ${f.categoria || 'sem categoria'}) ${f.titulo || ''} | ${dataBR(f.criadoEm)} ${horaBR(f.criadoEm)} | ${m.area ? 'Área ' + Geo.fmtArea(m.area) + ' | ' : ''}${m.comprimento ? 'Extensão ' + Geo.fmtDist(m.comprimento) + ' | ' : ''}${(f.atributos || []).map(a => a.k + ': ' + a.v).join('; ')} | Descrição: ${f.descricao || '—'}`);
    });
    linhas.push('\nFOTOS (legendas):');
    fotosLeg.forEach(x => linhas.push(`- Foto ${x.n} (${x.ref}): ${x.legenda}`));
    const prompt = `Com base EXCLUSIVAMENTE nos dados abaixo, redija os textos de um relatório técnico de atividades de campo da StenGEO, em português, com linguagem técnica, objetiva e afirmações diretas (sem frases defensivas).
Entregue exatamente duas seções, cada uma iniciada pelo marcador indicado em linha própria:
### SINTESE
2 a 4 parágrafos: objetivo do trabalho de campo e o andamento das atividades em sequência cronológica (o que foi feito, onde e o que foi observado), citando os códigos dos pontos e o número das fotos entre parênteses quando pertinente (ex.: "(Foto 3)").
### CONSIDERACOES
1 a 3 parágrafos: principais constatações observadas e as próximas etapas/pendências que decorrem dos registros. Se os dados não indicarem próximas etapas, descreva a situação ao final do período.
Não invente dados, medidas, nomes ou resultados que não estejam abaixo. Não use markdown além dos marcadores.

DADOS:
${linhas.join('\n')}`;
    const t = await API.ia(prompt, 'livre');
    const m1 = t.split(/###\s*CONSIDERA[CÇ][OÕ]ES/i);
    return { sintese: (m1[0] || '').replace(/###\s*S[IÍ]NTESE/i, '').trim(), consideracoes: (m1[1] || '').trim() };
  }

  function textosAuto(D, periodo) {
    const n = t => D.feicoes.filter(f => f.tipo === t).length;
    const dias = [...new Set([...D.caderneta.map(c => c.data), ...D.feicoes.map(f => diaDe(f.criadoEm))])].sort();
    const ativ = [...new Set(D.caderneta.map(c => c.atividade))];
    let s = `O presente relatório apresenta as atividades de campo realizadas no âmbito do projeto ${D.projeto.nome}${D.projeto.cliente ? ', para ' + D.projeto.cliente : ''}${D.projeto.municipio ? ', em ' + D.projeto.municipio : ''}, no período de ${periodo}.${D.projeto.descricao ? ' ' + D.projeto.descricao.replace(/\.?$/, '.') : ''}`;
    s += `\n\nOs trabalhos ocorreram em ${dias.length} dia(s)${ativ.length ? ' e compreenderam as seguintes atividades: ' + ativ.join(', ').toLowerCase() : ''}. Foram registrados ${n('Point')} ponto(s), ${n('LineString')} linha(s) e ${n('Polygon')} polígono(s), além de ${D.fotos.length} fotografia(s) georreferenciada(s).`;
    dias.forEach(d => {
      const cs = D.caderneta.filter(c => c.data === d), fs = D.feicoes.filter(f => diaDe(f.criadoEm) === d);
      const partes = cs.map(c => `${c.horaInicio ? 'às ' + c.horaInicio + ', ' : ''}${(c.titulo || c.atividade).replace(/\.$/, '')}`);
      if (fs.length) partes.push(`levantamento de ${fs.map(f => f.codigo).join(', ')}`);
      if (partes.length) s += `\n\nEm ${dataBR(d)}: ${partes.join('; ')}.`;
    });
    return { sintese: s, consideracoes: 'As informações levantadas encontram-se detalhadas nas fichas dos pontos e no registro fotográfico deste relatório.' };
  }

  /* ---------------- geração ---------------- */
  function lerOpcoes() {
    return {
      ini: $v('r-ini'), fim: $v('r-fim'), titulo: $v('r-titulo') || 'Relatório de Atividades de Campo',
      mapa: $c('r-mapa'), crono: $c('r-crono'), fichas: $c('r-fichas'), fotoscad: $c('r-fotoscad'), ia: $c('r-ia'), legendas: $c('r-legendas'), drive: $c('r-drive'), todos: $c('r-todos')
    };
  }

  /** Monta o HTML completo do relatório. Retorna { html, nome, iaErro } */
  async function montar(op, P = () => {}) {
    const T = App.dadosRelatorio();
    const dentro = d => (!op.ini || d >= op.ini) && (!op.fim || d <= op.fim);
    const D = {
      projeto: T.projeto, usuario: T.usuario,
      caderneta: T.caderneta.filter(c => dentro(c.data)).sort((a, b) => (a.data + (a.horaInicio || '')).localeCompare(b.data + (b.horaInicio || ''))),
      feicoes: T.feicoes.filter(f => f.geometria && (op.todos || dentro(diaDe(f.criadoEm)))).sort((a, b) => ({ Point: 0, LineString: 1, Polygon: 2 }[a.tipo] - { Point: 0, LineString: 1, Polygon: 2 }[b.tipo]) || String(a.codigo).localeCompare(String(b.codigo), 'pt', { numeric: true }))
    };
    const ids = new Set([...D.caderneta.map(c => c.id), ...D.feicoes.map(f => f.id)]);
    D.fotos = T.fotos.filter(f => ids.has(f.refId));
    D.doPeriodo = new Set(D.feicoes.filter(f => dentro(diaDe(f.criadoEm))).map(f => f.id));
    const periodo = op.ini && op.fim ? (op.ini === op.fim ? dataBR(op.ini) : `${dataBR(op.ini)} a ${dataBR(op.fim)}`) : 'todo o projeto';
    const ordemFotos = [];
    D.comFicha = D.feicoes.filter(f => !op.fichasPeriodo || D.doPeriodo.has(f.id));
    if (op.fichas) D.comFicha.forEach(f => D.fotos.filter(x => x.refId === f.id).sort((a, b) => String(a.dataHora).localeCompare(b.dataHora)).forEach(x => ordemFotos.push({ ft: x, ref: f })));
    if (op.fotoscad) D.caderneta.forEach(c => D.fotos.filter(x => x.refId === c.id).sort((a, b) => String(a.dataHora).localeCompare(b.dataHora)).forEach(x => ordemFotos.push({ ft: x, ref: c })));
    const img = {}, leg = {};
    let iaOk = op.ia || op.legendas, iaErro = '';
    for (let i = 0; i < ordemFotos.length; i++) {
      const { ft, ref } = ordemFotos[i];
      P(`Preparando foto ${i + 1} de ${ordemFotos.length}…`);
      let b = null; try { b = await API.obterBlob(ft); } catch (e) {}
      if (b) img[ft.id] = await quadro43(b);
      leg[ft.id] = ft.legenda || '';
      if (!leg[ft.id] && b && op.legendas && iaOk) {
        try { P(`IA descrevendo a foto ${i + 1} de ${ordemFotos.length}…`); leg[ft.id] = await legendaIA(ft, ref, b); await App.salvarLegenda(ft.id, leg[ft.id]); }
        catch (e) { iaOk = false; iaErro = e.message; }
      }
      if (!leg[ft.id]) leg[ft.id] = ref.codigo ? `${ref.codigo}${ref.titulo ? ' – ' + ref.titulo : ''}` : `${ref.atividade}${ref.titulo ? ' – ' + ref.titulo : ''}`;
    }
    const num = {}; ordemFotos.forEach((o, i) => num[o.ft.id] = i + 1);
    let textos = null;
    if (op.ia && iaOk) {
      try { P('IA redigindo a síntese e o andamento das atividades…'); textos = await textosIA(D, ordemFotos.map(o => ({ n: num[o.ft.id], ref: o.ref.codigo || o.ref.atividade, legenda: leg[o.ft.id] })), periodo); if (!textos.sintese) textos = null; }
      catch (e) { iaErro = e.message; }
    }
    textos = textos || textosAuto(D, periodo);
    let mapa = null;
    if (op.mapa && D.feicoes.length) { P('Montando mapa de localização…'); try { mapa = await mapaLocalizacao(D.feicoes); } catch (e) { console.warn(e); } }
    P('Diagramando…');
    const logo = await (async () => { try { const b = await (await fetch('img/logo.png')).blob(); return await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.onerror = () => r(''); fr.readAsDataURL(b); }); } catch (e) { return ''; } })();
    const sufixo = op.ini && op.fim ? (op.ini === op.fim ? op.ini : `${op.ini} a ${op.fim}`) : new Date().toISOString().slice(0, 10);
    const nome = `${op.titulo} - ${D.projeto.nome} - ${sufixo}`.replace(/[\\/:*?"<>|]+/g, '-') + '.pdf';
    return { html: html(D, op, { textos, mapa, img, leg, num, periodo, logo, iaErro, ordemFotos, nome }), nome, iaErro, vazio: !D.feicoes.length && !D.caderneta.length };
  }

  // injeta o gerador de PDF (html2pdf) como script embutido na janela/iframe do relatório
  let libPDF = null;
  async function injetarPDF(win, nome, rodape) {
    if (!libPDF) libPDF = fetch('lib/html2pdf.bundle.min.js').then(r => { if (!r.ok) throw new Error('gerador de PDF indisponível'); return r.text(); });
    const lib = await libPDF;
    const doc = win.document;
    win.APP_GEO = App;
    const sc = doc.createElement('script');
    sc.textContent = lib + `\n;const NOME = ${JSON.stringify(nome)}, RODAPE = ${JSON.stringify(rodape)};\n` + CODIGO_PDF;
    doc.body.appendChild(sc);
    if (typeof win.gerarPDF !== 'function') throw new Error('gerador de PDF não iniciou');
  }
  const CODIGO_PDF = `
async function gerarPDF() {
  document.body.classList.add('capturando');
  try {
    await Promise.all([...document.images].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })));
    const w = html2pdf().set({
      margin: [14, 14, 16, 14], filename: NOME, image: { type: 'jpeg', quality: 0.9 },
      html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff', logging: false },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
      pagebreak: { mode: ['css', 'legacy'], before: '.ficha', avoid: ['.linha-fotos', 'tr', '.dados', '.ficha-cab', '.desc', '.mapa', '.assin', '.resumo', '.capa', '.ident', '.bloco-cad h3'] }
    }).from(document.querySelector('.folha')).toPdf();
    const pdf = await w.get('pdf');
    const n = pdf.internal.getNumberOfPages();
    for (let i = 1; i <= n; i++) {
      pdf.setPage(i); pdf.setFontSize(7.5); pdf.setTextColor(91, 107, 127);
      pdf.setDrawColor(11, 79, 156); pdf.setLineWidth(0.3); pdf.line(14, 286, 196, 286);
      pdf.text(RODAPE, 14, 290); pdf.text('Página ' + i + ' de ' + n, 196, 290, { align: 'right' });
    }
    return pdf.output('blob');
  } finally { document.body.classList.remove('capturando'); }
}
function status(t) { const s = document.getElementById('st'); if (s) s.textContent = t; }
async function salvarDrive() {
  status('Gerando PDF…');
  try { const b = await gerarPDF(); status('Enviando para o Drive…'); const r = await (window.APP_GEO || (window.opener || window.parent).App).salvarRelatorioPDF(b, NOME); status(r); }
  catch (e) { status('Erro: ' + e.message); }
}
async function baixarPDF() { status('Gerando PDF…'); const b = await gerarPDF(); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = NOME; a.click(); status('PDF baixado.'); }
`;

  async function gerar() {
    const op = lerOpcoes();
    const w = window.open('', '_blank');
    if (!w) return App.toast('Permita pop-ups para gerar o relatório.', true);
    w.document.write('<p style="font-family:Arial;padding:30px;color:#0b4f9c">Gerando relatório…</p>');
    const btn = document.getElementById('r-gerar'); btn.disabled = true;
    const prog = document.getElementById('r-prog'); prog.hidden = false;
    const P = t => { prog.textContent = t; try { w.document.body.innerHTML = `<p style="font-family:Arial;padding:30px;color:#0b4f9c">${esc(t)}</p>`; } catch (e) {} };
    try {
      const r = await montar(op, P);
      const rodape = `${App.dadosRelatorio().projeto.nome} · ${op.titulo}`;
      w.document.open(); w.document.write(r.html); w.document.close();
      App.fecharModal();
      await injetarPDF(w, r.nome, rodape);
      if (op.drive) w.salvarDrive();
      if (r.iaErro) App.toast('IA indisponível (' + r.iaErro + '). Textos gerados automaticamente sem IA.', true);
    } catch (e) { console.error(e); App.toast('Erro ao gerar relatório: ' + e.message, true); try { w.close(); } catch (x) {} }
    finally { if (btn) btn.disabled = false; }
  }

  /** Gera e salva o relatório em segundo plano (iframe oculto), sem abrir janela */
  async function gerarSilencioso(op) {
    const r = await montar(op);
    if (r.vazio) return null;
    const rodape = `${App.dadosRelatorio().projeto.nome} · ${op.titulo}`;
    const ifr = document.createElement('iframe');
    ifr.style.cssText = 'position:fixed;left:-10000px;top:0;width:900px;height:1200px;border:0;';
    document.body.appendChild(ifr);
    try {
      ifr.contentDocument.open(); ifr.contentDocument.write(r.html); ifr.contentDocument.close();
      await injetarPDF(ifr.contentWindow, r.nome, rodape);
      const blob = await ifr.contentWindow.gerarPDF();
      return await App.salvarRelatorioPDF(blob, r.nome, { dia: op.ini === op.fim ? op.ini : null, auto: true });
    } finally { ifr.remove(); }
  }

  const $v = id => (document.getElementById(id) || {}).value;
  const $c = id => !!(document.getElementById(id) || {}).checked;

  /* ---------------- HTML do relatório ---------------- */
  function figuras(lista, ctx) {
    if (!lista.length) return '';
    const fig = ft => {
      const im = ctx.img[ft.id];
      return `<figure><div class="quadro">${im ? `<img src="${im.url}">` : '<div class="sem">Foto indisponível neste aparelho</div>'}</div>
        <figcaption><b>Foto ${ctx.num[ft.id]}</b> – <span class="ed" contenteditable="true">${esc(ctx.leg[ft.id])}</span><br><small>${new Date(ft.dataHora).toLocaleString('pt-BR')}${ft.lat != null ? ' · ' + Geo.fmtCoordTxt(ft.lat, ft.lon).split(' | ')[1] : ''}</small></figcaption></figure>`;
    };
    const linhas = [];
    for (let i = 0; i < lista.length; i += 2) linhas.push(`<div class="linha-fotos">${fig(lista[i])}${lista[i + 1] ? fig(lista[i + 1]) : '<figure class="vazia"></figure>'}</div>`);
    return `<div class="fotos">${linhas.join('')}</div>`;
  }

  function html(D, op, ctx) {
    const p = D.projeto, n = t => D.feicoes.filter(f => f.tipo === t).length;
    let sec = 0; const S = t => `<h2><span>${++sec}.</span> ${t}</h2>`;
    const linhasResumo = D.feicoes.map(f => {
      const m = Geo.medidas(f.geometria), c = m.centro, u = c ? Geo.paraUTM(c[1], c[0]) : null;
      return `<tr><td><b>${esc(f.codigo)}</b></td><td>${ROT[f.tipo]}</td><td>${esc(f.categoria || '—')}</td><td>${esc(f.titulo || '—')}</td><td>${dataBR(f.criadoEm)}</td>
        <td class="num">${u ? u.e.toFixed(2) : ''}</td><td class="num">${u ? u.n.toFixed(2) : ''}</td><td class="num">${m.area ? Geo.fmtArea(m.area) : m.comprimento ? Geo.fmtDist(m.comprimento) : '—'}</td></tr>`;
    }).join('');
    const zona = (() => { const f = D.feicoes.find(x => Geo.medidas(x.geometria).centro); if (!f) return ''; const c = Geo.medidas(f.geometria).centro; return Geo.paraUTM(c[1], c[0]).zona; })();
    const fichas = D.comFicha.map((f, iF) => {
      const m = Geo.medidas(f.geometria), c = m.centro, u = c ? Geo.paraUTM(c[1], c[0]) : null;
      const linhas = [
        ['Tipo', ROT[f.tipo]], ['Categoria', f.categoria || '—'],
        ['Coordenadas UTM', u ? `${u.zona} · E ${Geo.n(u.e, 2)} · N ${Geo.n(u.n, 2)} (SIRGAS 2000)` : '—'],
        ['Coordenadas geográficas', c ? Geo.fmtDMS(c[1], c[0]) : '—'],
        m.area ? ['Área / perímetro', `${Geo.fmtArea(m.area)} · ${Geo.fmtDist(m.perimetro)}`] : null,
        m.comprimento ? ['Extensão', Geo.fmtDist(m.comprimento)] : null,
        f.precisao ? ['Precisão GPS', `±${f.precisao} m${f.altitude != null ? ' · altitude ' + Math.round(f.altitude) + ' m' : ''}`] : null,
        ['Data / hora', `${dataBR(f.criadoEm)} ${horaBR(f.criadoEm)}`], ['Responsável', f.autorNome || f.autor || '—'],
        ...(f.atributos || []).filter(a => a.k).map(a => [a.k, a.v]),
        f.tags ? ['Tags', f.tags] : null
      ].filter(Boolean);
      const fts = D.fotos.filter(x => x.refId === f.id).sort((a, b) => String(a.dataHora).localeCompare(b.dataHora));
      return `<section class="ficha">
        <div class="ficha-topo">Ficha de campo ${iF + 1} de ${D.comFicha.length}</div>
        <div class="ficha-cab"><span class="cod" style="background:${App.corDe(f)};color:${txtSobre(App.corDe(f))}">${esc(f.codigo)}</span><div><b>${esc(f.titulo || f.categoria || ROT[f.tipo])}</b><small>${esc(f.categoria || '')}${f.categoria ? ' · ' : ''}${ROT[f.tipo]}</small></div></div>
        <table class="dados">${linhas.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>
        <div class="desc"><h4>Descrição</h4><div class="ed" contenteditable="true">${para(f.descricao) || '<p class="mudo">Sem descrição registrada.</p>'}</div></div>
        ${figuras(fts, ctx)}
      </section>`;
    }).join('');
    const fotosCad = D.caderneta.map(c => {
      const fts = D.fotos.filter(x => x.refId === c.id).sort((a, b) => String(a.dataHora).localeCompare(b.dataHora));
      return fts.length ? `<section class="bloco-cad"><h3>${dataBR(c.data)} · ${esc(c.atividade)}${c.titulo ? ' – ' + esc(c.titulo) : ''}</h3>${figuras(fts, ctx)}</section>` : '';
    }).join('');
    return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(op.titulo)} - ${esc(p.nome)}</title><style>
@page { size: A4; margin: 16mm 14mm 18mm 14mm;
  @bottom-left { content: "${esc(p.nome).replace(/"/g, '')} · ${esc(op.titulo).replace(/"/g, '')}"; font: 8pt Arial; color: #5b6b7f; }
  @bottom-right { content: "Página " counter(page) " de " counter(pages); font: 8pt Arial; color: #5b6b7f; } }
* { box-sizing: border-box; }
body { font-family: Arial, Helvetica, sans-serif; color: #1b2735; margin: 0; font-size: 10.5pt; line-height: 1.45; background: #e9eef5; }
.folha { background: #fff; max-width: 210mm; margin: 0 auto; padding: 0 0 10mm; }
@media screen { .folha { margin: 20px auto; box-shadow: 0 4px 20px rgba(0,0,0,.15); padding: 14mm; } }
@media print { body { background: #fff; } .nao { display: none !important; } .ed:hover { outline: none !important; } }
body.capturando { background: #fff; } body.capturando .nao { display: none !important; }
body.capturando .folha { margin: 0 !important; padding: 0 !important; box-shadow: none !important; max-width: none; }
body.capturando .ed { outline: none !important; } body.capturando .ficha { margin-top: 0; }
.barra { position: sticky; top: 0; z-index: 9; background: #083a73; color: #fff; padding: 10px 16px; display: flex; gap: 12px; align-items: center; font-size: 10pt; }
.barra button { background: #fff; color: #0b4f9c; border: 0; border-radius: 6px; padding: 8px 16px; font-weight: 700; cursor: pointer; }
.capa { background: linear-gradient(135deg, #0b4f9c, #083a73); color: #fff; border-radius: 6px; padding: 18px 22px; display: flex; align-items: center; gap: 20px; }
.capa .lg { background: #fff; border-radius: 6px; padding: 6px 10px; } .capa img { height: 62px; display: block; }
.capa h1 { margin: 0; font-size: 18pt; } .capa p { margin: 3px 0 0; color: #d6e4f7; font-size: 11pt; }
h2 { color: #0b4f9c; font-size: 13pt; border-bottom: 2.5px solid #0b4f9c; padding-bottom: 4px; margin: 22px 0 10px; break-after: avoid; }
h2 span { display: inline-block; min-width: 22px; }
h3 { color: #083a73; font-size: 11pt; margin: 14px 0 6px; break-after: avoid; } h4 { color: #083a73; font-size: 10pt; margin: 8px 0 4px; }
p { margin: 0 0 7px; text-align: justify; }
table { border-collapse: collapse; width: 100%; }
.ident td, .ident th { border: 1px solid #c9d6e8; padding: 5px 8px; font-size: 9.5pt; text-align: left; vertical-align: top; }
.ident th { background: #e8f0fb; color: #083a73; width: 22%; font-weight: 700; }
.tab th { background: #0b4f9c; color: #fff; font-size: 9pt; padding: 5px 6px; text-align: left; }
.tab td { border-bottom: 1px solid #d7e0ec; padding: 5px 6px; font-size: 9pt; vertical-align: top; }
.tab tr:nth-child(even) td { background: #f5f8fc; } .tab tr { break-inside: avoid; } .num { text-align: right; white-space: nowrap; }
.resumo { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; margin: 8px 0 4px; }
.resumo div { background: #e8f0fb; border-radius: 6px; padding: 7px; text-align: center; } .resumo b { display: block; font-size: 15pt; color: #0b4f9c; } .resumo small { font-size: 8pt; color: #5b6b7f; }
.mapa { break-inside: avoid; } .mapa img { width: 100%; display: block; border: 1px solid #9fb3cc; border-radius: 4px; }
.legenda-mapa { font-size: 8.5pt; color: #5b6b7f; margin-top: 4px; }
.ficha { padding: 0; margin: 0 0 14px; break-before: page; page-break-before: always; }
.ficha-topo { font-size: 8.5pt; color: #0b4f9c; font-weight: 700; text-transform: uppercase; letter-spacing: .5px; margin-bottom: 6px; }
@media screen { .ficha { margin-top: 18px; } }
.bloco-cad { break-inside: auto; } .bloco-cad h3 { margin-top: 10px; }
.ficha-cab { display: flex; align-items: center; gap: 10px; border-bottom: 2.5px solid #0b4f9c; padding-bottom: 8px; margin-bottom: 8px; break-after: avoid; }
.ficha-cab .cod { color: #fff; font-weight: 800; border-radius: 5px; padding: 6px 10px; font-size: 11pt; min-width: 64px; text-align: center; }
.ficha-cab b { display: block; color: #083a73; font-size: 11pt; } .ficha-cab small { color: #5b6b7f; }
.dados { break-inside: avoid; } .dados th, .dados td { border-bottom: 1px solid #e3e9f2; padding: 3px 6px; font-size: 9pt; text-align: left; vertical-align: top; }
.dados th { width: 30%; color: #083a73; font-weight: 700; background: #f5f8fc; }
.desc { margin-top: 6px; } .mudo { color: #8a97a8; }
.fotos { margin-top: 10px; }
.linha-fotos { display: flex; gap: 12px; margin-bottom: 12px; break-inside: avoid; page-break-inside: avoid; }
.linha-fotos figure { flex: 1 1 0; min-width: 0; } figure { margin: 0; }
.quadro { width: 100%; background: #eef2f7; border: 1px solid #c9d6e8; border-radius: 4px; overflow: hidden; }
.quadro img { width: 100%; height: auto; display: block; }
.quadro .sem { color: #8a97a8; font-size: 9pt; height: 0; padding-top: 37.5%; padding-bottom: 37.5%; text-align: center; line-height: 0; }
figcaption { font-size: 8.8pt; margin-top: 4px; line-height: 1.35; text-align: left; } figcaption small { color: #5b6b7f; }
.ed { outline: none; } @media screen { .ed:hover { outline: 1px dashed #8fb0dc; } .ed:focus { outline: 2px solid #3b7fd0; } }
.assin { margin-top: 40px; text-align: center; break-inside: avoid; } .assin .linha { width: 60%; margin: 0 auto 4px; border-top: 1px solid #1b2735; }
</style></head><body>
<div class="barra nao"><b>Pré-visualização</b><span style="flex:1">Clique em qualquer texto para editar. <span id="st"></span>${ctx.iaErro ? ' · IA indisponível: textos automáticos.' : ''}</span>
  <button onclick="salvarDrive()">☁ Salvar PDF no Drive</button><button onclick="baixarPDF()">⇩ Baixar PDF</button><button onclick="print()">🖨 Imprimir</button></div>
<div class="folha">
  <div class="capa">${ctx.logo ? `<div class="lg"><img src="${ctx.logo}"></div>` : ''}<div><h1>${esc(op.titulo)}</h1><p>${esc(p.nome)}</p></div></div>
  ${S('Identificação')}
  <table class="ident">
    <tr><th>Projeto</th><td>${esc(p.nome)}</td><th>Cliente</th><td>${esc(p.cliente || '—')}</td></tr>
    <tr><th>Município / UF</th><td>${esc(p.municipio || '—')}</td><th>Contrato / proposta</th><td>${esc(p.contrato || '—')}</td></tr>
    <tr><th>Período</th><td>${esc(ctx.periodo)}</td><th>Responsável técnico</th><td>${esc(p.responsavel || D.usuario.nome)}</td></tr>
    <tr><th>Sistema de referência</th><td>SIRGAS 2000${zona ? ' / UTM ' + zona : ''}</td><th>Emissão</th><td>${new Date().toLocaleDateString('pt-BR')}</td></tr>
  </table>
  <div class="resumo"><div><b>${n('Point')}</b><small>pontos</small></div><div><b>${n('LineString')}</b><small>linhas</small></div><div><b>${n('Polygon')}</b><small>polígonos</small></div><div><b>${ctx.ordemFotos.length}</b><small>fotos</small></div><div><b>${D.caderneta.length}</b><small>anotações</small></div></div>
  ${S('Síntese e andamento das atividades')}<div class="ed" contenteditable="true">${para(ctx.textos.sintese)}</div>
  ${op.mapa && ctx.mapa ? `<div class="mapa">${S('Mapa de localização')}<img src="${ctx.mapa.url}"><div class="legenda-mapa">Figura 1 – Localização das feições levantadas (${D.feicoes.length}). Base: ${esc(ctx.mapa.base)}. Coordenadas SIRGAS 2000.</div></div>` : ''}
  ${op.crono && D.caderneta.length ? `${S('Cronologia das atividades')}<table class="tab"><thead><tr><th style="width:12%">Data</th><th style="width:11%">Horário</th><th style="width:17%">Atividade</th><th>Descrição</th><th style="width:15%">Equipe</th></tr></thead><tbody>
    ${D.caderneta.map(c => `<tr><td>${dataBR(c.data)}</td><td>${esc(c.horaInicio || '')}${c.horaFim ? '–' + esc(c.horaFim) : ''}</td><td>${esc(c.atividade)}</td><td><b>${esc(c.titulo || '')}</b>${c.titulo && c.descricao ? '<br>' : ''}<span class="ed" contenteditable="true">${esc(c.descricao || '').replace(/\n/g, '<br>')}</span>${c.clima ? `<br><small class="mudo">Clima: ${esc(c.clima)}</small>` : ''}</td><td>${esc(c.equipe || '')}</td></tr>`).join('')}</tbody></table>` : ''}
  ${op.fichas && D.feicoes.length ? `${S('Feições levantadas')}<table class="tab"><thead><tr><th>Código</th><th>Tipo</th><th>Categoria</th><th>Identificação</th><th>Data</th><th class="num">E (m)</th><th class="num">N (m)</th><th class="num">Medida</th></tr></thead><tbody>${linhasResumo}</tbody></table>
    ${fichas}` : ''}
  ${op.fotoscad && fotosCad ? `${S('Registro fotográfico das atividades')}${fotosCad}` : ''}
  ${S('Considerações e próximas etapas')}<div class="ed" contenteditable="true">${para(ctx.textos.consideracoes)}</div>
  <div class="assin"><div class="linha"></div><b>${esc(p.responsavel || D.usuario.nome)}</b><br><small>Responsável técnico · StenGEO</small></div>
</div></body></html>`;
  }

  return { abrirOpcoes, gerar, gerarSilencioso };
})();
