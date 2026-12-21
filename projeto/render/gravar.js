// Grava os quadros de <pasta>/video.html (feito a partir de render/modelo.html).
// Uso:  node render/gravar.js <pasta>                  -> <pasta>/frames/00000.jpg ... (30 fps, ate window.DUR)
//       node render/gravar.js <pasta> --teste 0,3,7.5  -> <pasta>/teste/t_3.jpg ... com a zona segura desenhada
// Depois: python tools/montar.py <pasta> <nome>
const { chromium } = require('playwright-core');
const fs = require('fs');
const path = require('path');

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const FPS = 30;

(async () => {
  const pasta = path.resolve(process.argv[2] || '');
  const html = path.join(pasta, 'video.html');
  if (!process.argv[2] || !fs.existsSync(html)) { console.error('uso: node render/gravar.js <pasta> [--teste 0,3,7.5]'); process.exit(1); }
  const iTeste = process.argv.indexOf('--teste');
  const teste = iTeste > 0 ? process.argv[iTeste + 1].split(',').map(Number) : null;

  // GPU ligada (cenas 3D com Three.js ficam rapidas; no 2D nao muda nada)
  const browser = await chromium.launch({ executablePath: CHROME, headless: true,
    args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11'] });
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
  const erros = [];
  page.on('pageerror', e => erros.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') erros.push(m.text()); });
  await page.goto('file:///' + html.replace(/\\/g, '/'));
  await page.evaluate(() => document.fonts.ready);

  const dur = await page.evaluate(() => window.DUR ?? (typeof DUR !== 'undefined' ? DUR : null));
  const tempos = teste || Array.from({ length: Math.round(dur * FPS) }, (_, i) => i / FPS);
  const saida = path.join(pasta, teste ? 'teste' : 'frames');
  fs.rmSync(saida, { recursive: true, force: true });
  fs.mkdirSync(saida, { recursive: true });
  if (teste) await page.evaluate(() => { MOSTRAR_ZONA = true; });

  for (let i = 0; i < tempos.length; i++) {
    const data = await page.evaluate(t => { draw(t); return document.getElementById('c').toDataURL('image/jpeg', 0.93); }, tempos[i]);
    const nome = teste ? `t_${String(tempos[i]).replace('.', '_')}.jpg` : `${String(i).padStart(5, '0')}.jpg`;
    fs.writeFileSync(path.join(saida, nome), Buffer.from(data.split(',')[1], 'base64'));
    if (!teste && i % 300 === 0) console.log('quadro', i, '/', tempos.length);
  }
  console.log(tempos.length, 'quadros em', saida, '| erros:', erros.length ? erros.slice(0, 5) : 'nenhum');
  await browser.close();
  if (erros.length) process.exit(2);
})();
