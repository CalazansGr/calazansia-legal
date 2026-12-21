// Palco 3D dos videos (Three.js). Peças prontas: robo, pessoa, cidade a noite, escritorio, salao neon,
// moedas, caixa, chip, particulas, onda de choque e trilho de camera. Tudo depende so do tempo (quadro a quadro).
//
// No video.html (pasta producao/<data>/<nome>/), antes do script das cenas:
//   <script src="../../../render/3d/three3d.js"></script>   (gerar uma vez: node render/3d/build.js)
//   <script src="../../../render/3d/palco.js"></script>
// e troque fundo() por:  function fundo(){ atualizar3D(T); P.desenhar(ctx) }   (P = PALCO.criar({...}))
// O 2D do modelo (legendas, titulos, CTA) continua por cima.
(function () {
  const T3 = window.THREE;
  if (!T3) throw new Error('three3d.js nao carregou (node render/3d/build.js)');
  const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
  const seg = (t, a, b) => clamp((t - a) / (b - a));
  const suave = t => { t = clamp(t); return t * t * (3 - 2 * t); };
  const eio = t => { t = clamp(t); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
  const eb = t => { t = clamp(t); const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
  const rnd = i => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  const quique = (t, t0, d) => { const k = seg(t, t0, t0 + (d || 0.5)); return k <= 0 ? 0 : 1 - Math.abs(Math.cos(k * Math.PI * 2.5)) * (1 - k); };

  // ---------------- materiais ----------------
  function mat(cor, o = {}) {
    const m = new T3.MeshStandardMaterial({ color: cor, roughness: o.rough ?? 0.5, metalness: o.metal ?? 0.05,
      flatShading: !!o.flat, transparent: !!o.transp, opacity: o.opac ?? 1 });
    if (o.brilho) { m.emissive = new T3.Color(o.brilho); m.emissiveIntensity = o.forca ?? 2; }
    return m;
  }
  const luzMat = (cor, forca) => { const m = new T3.MeshBasicMaterial({ color: new T3.Color(cor).multiplyScalar(forca || 1) }); m.toneMapped = false; return m; };
  function malha(geo, m, sombra = true) { const x = new T3.Mesh(geo, m); x.castShadow = sombra; x.receiveShadow = true; return x; }
  const caixa = (w, h, d, r, m, seg) => malha(new T3.RoundedBoxGeometry(w, h, d, seg || 4, r), m);
  const bola = (r, m, s) => malha(new T3.SphereGeometry(r, s || 32, Math.round((s || 32) * 0.75)), m);
  const capsula = (r, l, m) => malha(new T3.CapsuleGeometry(r, l, 8, 16), m);
  const cilindro = (r1, r2, h, m, s) => malha(new T3.CylinderGeometry(r1, r2, h, s || 24), m);
  const em = (o, x, y, z) => { o.position.set(x, y, z); return o; };
  function texCanvas(w, h, f) { const c = document.createElement('canvas'); c.width = w; c.height = h; f(c.getContext('2d'), w, h);
    const t = new T3.CanvasTexture(c); t.colorSpace = T3.SRGBColorSpace; t.anisotropy = 8; return t; }

  // ---------------- palco ----------------
  function criar(o = {}) {
    const W = 1080, H = 1920;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const r = new T3.WebGLRenderer({ canvas: cv, antialias: true, preserveDrawingBuffer: true });
    r.setPixelRatio(1); r.setSize(W, H, false);
    r.outputColorSpace = T3.SRGBColorSpace; r.toneMapping = T3.ACESFilmicToneMapping; r.toneMappingExposure = o.exposicao ?? 1;
    r.shadowMap.enabled = true; r.shadowMap.type = T3.PCFSoftShadowMap;
    const cena = new T3.Scene();
    if (o.ceu) cena.background = ceu(o.ceu); else cena.background = new T3.Color(o.fundo || '#0b1030');
    if (o.nevoa) cena.fog = new T3.Fog(o.nevoa[2] || o.fundo || '#0b1030', o.nevoa[0], o.nevoa[1]);
    const pm = new T3.PMREMGenerator(r);
    cena.environment = pm.fromScene(new T3.RoomEnvironment(), 0.04).texture; cena.environmentIntensity = o.ambiente ?? 0.35;
    const cam = new T3.PerspectiveCamera(o.fov || 35, W / H, 0.05, 400);
    const comp = new T3.EffectComposer(r); comp.setSize(W, H);
    comp.addPass(new T3.RenderPass(cena, cam));
    const bloom = new T3.UnrealBloomPass(new T3.Vector2(W, H), o.bloom ?? 0.55, 0.45, o.limiar ?? 0.85);
    comp.addPass(bloom); comp.addPass(new T3.OutputPass());
    return { cv, r, cena, cam, bloom, comp,
      add(...x) { x.forEach(i => cena.add(i)); return x[0]; },
      pose(p) { cam.position.set(...p.p); cam.fov = p.f || cam.fov; cam.updateProjectionMatrix(); cam.lookAt(...p.a); if (p.rz) cam.rotateZ(p.rz); },
      desenhar(ctx) { comp.render(); ctx.drawImage(cv, 0, 0); } };
  }

  // ceu: gradiente + estrelas (fundo da cena)
  function ceu(o) {
    const t = texCanvas(512, 1024, (g, w, h) => {
      const gr = g.createLinearGradient(0, 0, 0, h); (o.cores || ['#060a24', '#16245e', '#2c3f8f']).forEach((c, i, a) => gr.addColorStop(i / (a.length - 1), c));
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 260; i++) { const y = rnd(i * 3.1) * h * 0.75, a = 0.25 + rnd(i * 7.7) * 0.75;
        g.fillStyle = `rgba(255,255,255,${a * (1 - y / h)})`; g.fillRect(rnd(i * 1.3) * w, y, rnd(i) < 0.9 ? 1.5 : 2.5, rnd(i) < 0.9 ? 1.5 : 2.5); }
    });
    return t;
  }

  // ---------------- cidade a noite (predios com janelas acesas) ----------------
  function cidade(o = {}) {
    const g = new T3.Group();
    const jan = texCanvas(128, 256, (c, w, h) => { c.fillStyle = '#0c1438'; c.fillRect(0, 0, w, h);
      for (let y = 0; y < 16; y++) for (let x = 0; x < 6; x++) { const k = rnd(x * 13 + y * 7.3);
        c.fillStyle = k < 0.32 ? `rgba(255,${190 + (k * 160 | 0)},110,${0.6 + k})` : (k < 0.4 ? 'rgba(140,190,255,0.7)' : 'rgba(30,45,95,0.9)');
        c.fillRect(8 + x * 20, 8 + y * 15.5, 11, 8); } });
    const n = o.n || 46;
    for (let i = 0; i < n; i++) {
      const w = 2 + rnd(i * 2.3) * 3.5, h = 5 + Math.pow(rnd(i * 5.1), 1.6) * (o.alt || 22), d = 2 + rnd(i * 9.9) * 3;
      const tx = jan.clone(); tx.needsUpdate = true; tx.wrapS = tx.wrapT = T3.RepeatWrapping; tx.repeat.set(Math.round(w / 1.6), Math.round(h / 3));
      const m = new T3.MeshStandardMaterial({ color: '#1a2556', roughness: 0.8, emissive: '#ffffff', emissiveMap: tx, emissiveIntensity: o.luz ?? 1.3 });
      const b = new T3.Mesh(new T3.BoxGeometry(w, h, d), m);
      const fila = i % 3;
      b.position.set(((i / n) - 0.5) * (o.largura || 70) + (rnd(i * 3.7) - 0.5) * 4, h / 2 - 2, -(o.z || 16) - fila * 9 - rnd(i) * 4);
      g.add(b);
    }
    return g;
  }

  // ---------------- escritorio: chao, mesa lilas, vidros com a cidade ----------------
  function escritorio(o = {}) {
    const g = new T3.Group();
    const chao = malha(new T3.PlaneGeometry(40, 30), mat(o.chao || '#2b2550', { rough: 0.85 }), false); chao.rotation.x = -Math.PI / 2; g.add(chao);
    const lil = mat(o.mesa || '#9a8fe0', { rough: 0.55 }), lil2 = mat(o.mesa2 || '#7c71c6', { rough: 0.6 });
    const tampo = em(caixa(6.4, 0.16, 2.0, 0.06, lil), 0, 1.0, 0.3); g.add(tampo);
    g.add(em(caixa(6.2, 0.95, 0.12, 0.04, lil2), 0, 0.48, 1.22));
    // caneca e planta
    const can = em(cilindro(0.13, 0.12, 0.3, mat('#f2efe8', { rough: 0.35 })), 2.1, 1.23, 0.6); g.add(can);
    g.add(em(cilindro(0.2, 0.15, 0.35, mat('#d9764a', { rough: 0.7 })), -2.4, 1.25, 0.0));
    for (let i = 0; i < 5; i++) { const f = malha(new T3.IcosahedronGeometry(0.2 + rnd(i) * 0.1, 0), mat('#3fae6a', { flat: true, rough: 0.6 }));
      f.position.set(-2.4 + (rnd(i * 4) - 0.5) * 0.35, 1.55 + rnd(i * 2) * 0.35, (rnd(i * 6) - 0.5) * 0.3); f.rotation.set(rnd(i) * 3, rnd(i * 2) * 3, 0); g.add(f); }
    // caixilhos da janela de vidro
    const mc = mat('#141a33', { rough: 0.6, metal: 0.3 });
    for (let i = -3; i <= 3; i++) g.add(em(new T3.Mesh(new T3.BoxGeometry(0.12, 14, 0.12), mc), i * 3.2, 7, -4.5));
    g.add(em(new T3.Mesh(new T3.BoxGeometry(24, 0.14, 0.14), mc), 0, 0.9, -4.5));
    g.add(em(new T3.Mesh(new T3.BoxGeometry(24, 0.14, 0.14), mc), 0, 4.6, -4.5));
    return g;
  }

  // ---------------- salao neon (palco da equipe) ----------------
  function salao(o = {}) {
    const g = new T3.Group(), cor = o.cor || '#b6ff3b';
    const chao = malha(new T3.CircleGeometry(16, 64), mat('#0d1020', { rough: 0.35, metal: 0.4 }), false); chao.rotation.x = -Math.PI / 2; g.add(chao);
    const linha = luzMat(cor, 1.6);
    for (let i = 1; i <= 4; i++) { const a = new T3.Mesh(new T3.TorusGeometry(i * 2.6, 0.025, 6, 128), linha); a.rotation.x = Math.PI / 2; a.position.y = 0.01; g.add(a); }
    // degraus (fileiras de tras)
    const dm = mat('#171b33', { rough: 0.5, metal: 0.2 });
    [[-2.6, 0.35, 0.7], [-4.8, 0.75, 1.5]].forEach(([z, h]) => {
      g.add(em(caixa(11, h, 1.8, 0.08, dm), 0, h / 2, z));
      g.add(em(new T3.Mesh(new T3.BoxGeometry(11, 0.04, 0.04), linha), 0, h + 0.01, z + 0.9));
    });
    // fachos de luz verticais
    for (let i = 0; i < 7; i++) { const f = new T3.Mesh(new T3.CylinderGeometry(0.03, 0.03, 18, 6), luzMat(cor, 0.9));
      f.position.set((i - 3) * 2.4, 9, -8.5); g.add(f); }
    return g;
  }

  // ---------------- robo (o Claude) ----------------
  function robo(o = {}) {
    const raiz = new T3.Group(), g = new T3.Group(); raiz.add(g);
    const laranja = mat(o.cor || '#ff8a3d', { rough: 0.38 }), escuro = mat('#2c2f3a', { rough: 0.5, metal: 0.4 });
    const tela = mat('#0a0d18', { rough: 0.12, metal: 0.2 });
    const corOlho = new T3.Color(o.olhos || '#ffffff'), mOlho = luzMat(corOlho, 1.1);
    // pernas e pes
    [-1, 1].forEach(s => { g.add(em(capsula(0.1, 0.16, escuro), s * 0.22, 0.24, 0)); g.add(em(caixa(0.3, 0.13, 0.38, 0.06, laranja), s * 0.22, 0.07, 0.04)); });
    // corpo + encaixe do chip
    const corpo = em(caixa(0.92, 0.74, 0.68, 0.2, laranja), 0, 0.72, 0); g.add(corpo);
    const enc = em(caixa(0.38, 0.28, 0.05, 0.04, tela), 0, 0.72, 0.34); g.add(enc);
    const encLuz = em(new T3.Mesh(new T3.PlaneGeometry(0.3, 0.2), luzMat('#4a5266', 1)), 0, 0.72, 0.368); g.add(encLuz);
    g.add(em(cilindro(0.14, 0.16, 0.14, escuro), 0, 1.12, 0));
    // bracos (pivo no ombro)
    const bracos = [-1, 1].map(s => { const p = new T3.Group(); p.position.set(s * 0.53, 0.96, 0);
      p.add(em(capsula(0.085, 0.3, escuro), 0, -0.2, 0)); p.add(em(bola(0.12, laranja), 0, -0.42, 0)); g.add(p); return p; });
    // cabeca
    const cab = new T3.Group(); cab.position.y = 1.55; g.add(cab);
    cab.add(caixa(1.28, 0.98, 0.92, 0.28, laranja));
    cab.add(em(caixa(1.04, 0.72, 0.08, 0.13, tela), 0, -0.01, 0.44));
    [-1, 1].forEach(s => { const e = em(cilindro(0.14, 0.14, 0.12, escuro), s * 0.67, 0, 0); e.rotation.z = Math.PI / 2; cab.add(e); });
    cab.add(em(cilindro(0.025, 0.025, 0.3, escuro), 0, 0.62, 0));
    const lamp = em(bola(0.085, luzMat(o.antena || '#ff6b5a', 1.8)), 0, 0.8, 0); cab.add(lamp);
    // olhos (pilula / feliz ^ ^) e boca (sorriso / falando)
    const olhos = [-1, 1].map(s => { const ol = em(new T3.Mesh(new T3.CapsuleGeometry(0.068, 0.13, 6, 12), mOlho), s * 0.21, 0.06, 0.49); cab.add(ol); return ol; });
    const felizes = [-1, 1].map(s => { const f = em(new T3.Mesh(new T3.TorusGeometry(0.085, 0.026, 8, 20, Math.PI), mOlho), s * 0.21, 0.03, 0.49); f.visible = false; cab.add(f); return f; });
    const sorriso = em(new T3.Mesh(new T3.TorusGeometry(0.11, 0.024, 8, 20, Math.PI), mOlho), 0, -0.13, 0.49); sorriso.rotation.z = Math.PI; cab.add(sorriso);
    const boca = em(new T3.Mesh(new T3.CapsuleGeometry(0.05, 0.12, 6, 12), mOlho), 0, -0.17, 0.49); boca.rotation.z = Math.PI / 2; cab.add(boca);
    const R = { raiz, g, cab, corpo, bracos, olhos, felizes, sorriso, boca, lamp, mOlho, enc, encLuz, laranja,
      cor(c) { mOlho.color.set(c).multiplyScalar(1.1); },
      antena(c) { lamp.material.color.set(c).multiplyScalar(1.3); },
      // estado: fala 0..1 (abertura), piscar 0..1, feliz, bracoE/bracoD [x,z] em radianos, pulo (altura), inclina, olhar [x,y]
      set(s = {}) {
        const f = s.fala || 0, pis = 1 - (s.piscar || 0) * 0.9;
        olhos.forEach(ol => { ol.visible = !s.feliz; ol.scale.set(1, pis * (s.olhoY || 1), 1); });
        felizes.forEach(x => x.visible = !!s.feliz);
        boca.visible = f > 0.04; sorriso.visible = !boca.visible; boca.scale.set(1 + f * 1.6, 1, 1); boca.scale.x = 0.6 + f * 1.4;
        boca.scale.y = 1 + f * 0.6;
        const [ex, ez] = s.bracoE || [0, 0.12], [dx, dz] = s.bracoD || [0, -0.12];
        bracos[0].rotation.set(ex, 0, -ez); bracos[1].rotation.set(dx, 0, dz);
        g.position.y = s.pulo || 0; g.rotation.z = s.inclina || 0;
        cab.rotation.set((s.olhar ? -s.olhar[1] : 0) * 0.4, (s.olhar ? s.olhar[0] : 0) * 0.5, s.cabZ || 0);
        const esm = s.amassa || 0; g.scale.set(1 + esm * 0.12, 1 - esm * 0.15, 1 + esm * 0.12);
      } };
    R.set({});
    return R;
  }

  // ---------------- pessoa (o chefe) ----------------
  function pessoa(o = {}) {
    const raiz = new T3.Group(), g = new T3.Group(); raiz.add(g);
    const pele = mat(o.pele || '#c98b5e', { rough: 0.55 }), roupa = mat(o.roupa || '#1f9d8a', { rough: 0.8 });
    const cabelo = mat(o.cabelo || '#3a2317', { rough: 0.7, flat: true }), escuro = mat('#1a1010', { rough: 0.4 });
    const tronco = em(capsula(0.58, 0.55, roupa), 0, 1.2, 0); tronco.scale.z = 0.72; g.add(tronco);
    const gola = em(malha(new T3.TorusGeometry(0.36, 0.11, 12, 32), mat(o.gola || '#178473', { rough: 0.8 })), 0, 1.8, 0.02); gola.rotation.x = Math.PI / 2; g.add(gola);
    [-1, 1].forEach(s => g.add(em(cilindro(0.018, 0.018, 0.32, mat('#f1f1f1')), s * 0.1, 1.6, 0.4)));
    g.add(em(cilindro(0.16, 0.18, 0.22, pele), 0, 1.88, 0));
    const bracos = [-1, 1].map(s => { const p = new T3.Group(); p.position.set(s * 0.62, 1.62, 0);
      p.add(em(capsula(0.15, 0.5, roupa), 0, -0.32, 0)); const m = em(bola(0.14, pele), 0, -0.7, 0); p.add(m); g.add(p); p.mao = m; return p; });
    const cab = new T3.Group(); cab.position.y = 2.42; g.add(cab);
    const crânio = bola(0.5, pele, 48); crânio.scale.set(1, 1.1, 0.95); cab.add(crânio);
    [-1, 1].forEach(s => { const e = em(bola(0.12, pele), s * 0.49, 0, 0); e.scale.z = 0.6; cab.add(e); });
    const nariz = em(bola(0.075, pele), 0, -0.06, 0.48); nariz.scale.set(1, 1.15, 0.9); cab.add(nariz);
    const cab1 = em(malha(new T3.IcosahedronGeometry(0.56, 1), cabelo), 0, 0.2, -0.06); cab1.scale.set(1.0, 0.72, 0.98); cab.add(cab1);
    for (let i = 0; i < 5; i++) { const m = malha(new T3.IcosahedronGeometry(0.16, 0), cabelo);
      m.position.set((i - 2) * 0.17, 0.42 - Math.abs(i - 2) * 0.03, 0.33); m.rotation.set(rnd(i) * 2, rnd(i * 3) * 2, 0); m.scale.set(1.2, 0.8, 0.9); cab.add(m); }
    const branco = mat('#b9b3aa', { rough: 0.85 }); branco.envMapIntensity = 0.2;
    const olhos = [-1, 1].map(s => { const ol = new T3.Group(); ol.position.set(s * 0.18, 0.08, 0.42);
      const b = bola(0.115, branco); b.scale.z = 0.55; ol.add(b); const p = em(bola(0.07, escuro), 0, 0, 0.055); p.scale.z = 0.5; ol.add(p); ol.pupila = p; cab.add(ol); return ol; });
    const sobr = [-1, 1].map(s => { const b = em(caixa(0.2, 0.05, 0.05, 0.02, mat(o.cabelo || '#3a2317', { rough: 0.7 })), s * 0.18, 0.27, 0.46); cab.add(b); return b; });
    const boca = em(bola(0.1, mat('#5b1c1c', { rough: 0.5 })), 0, -0.25, 0.43); boca.scale.set(1.3, 0.3, 0.45); cab.add(boca);
    const P = { raiz, g, cab, bracos, olhos, sobr, boca,
      // estado: fala 0..1, boca (abertura base), sobr 'pre'|'bravo'|'surp'|'neutro', olhar [x,y], piscar, bracoE/bracoD [x,z], inclina, cabX
      set(s = {}) {
        const ab = clamp((s.boca || 0) + (s.fala || 0) * 0.7);
        boca.scale.set(1.3 - ab * 0.4, 0.25 + ab * 1.1, 0.45);
        const pis = 1 - (s.piscar || 0) * 0.92;
        olhos.forEach(ol => { ol.scale.y = pis * (s.arregala || 1); ol.pupila.position.x = (s.olhar ? s.olhar[0] : 0) * 0.04; ol.pupila.position.y = (s.olhar ? s.olhar[1] : 0) * 0.04; });
        const sb = { pre: [0.32, 0.31], bravo: [-0.4, 0.24], surp: [0, 0.34], neutro: [0, 0.27] }[s.sobr || 'neutro'];
        sobr.forEach((b, i) => { b.rotation.z = (i ? -1 : 1) * sb[0]; b.position.y = sb[1]; });
        const [ex, ez] = s.bracoE || [0, 0.08], [dx, dz] = s.bracoD || [0, -0.08];
        bracos[0].rotation.set(ex, 0, -ez); bracos[1].rotation.set(dx, 0, dz);
        cab.rotation.set(s.cabX || 0, s.cabY || 0, s.cabZ || 0); g.rotation.z = s.inclina || 0; g.position.z = s.frente || 0;
      } };
    P.set({});
    return P;
  }

  // ---------------- objetos ----------------
  function chip(o = {}) {
    const g = new T3.Group();
    g.add(caixa(0.3, 0.22, 0.05, 0.02, mat('#1f6b3a', { rough: 0.4 })));
    g.add(em(caixa(0.14, 0.1, 0.03, 0.01, luzMat(o.cor || '#b6ff3b', 2.2)), 0, 0, 0.03));
    const ouro = mat('#e8b64c', { metal: 0.9, rough: 0.25 });
    for (let i = 0; i < 5; i++) [-1, 1].forEach(s => g.add(em(new T3.Mesh(new T3.BoxGeometry(0.02, 0.05, 0.01), ouro), -0.1 + i * 0.05, s * 0.125, 0)));
    return g;
  }
  function moeda() { const g = new T3.Group(); const m = cilindro(0.16, 0.16, 0.045, mat('#ffc83d', { metal: 0.85, rough: 0.28 }), 32);
    g.add(m); return g; }
  function presente(o = {}) {
    const g = new T3.Group(), c = mat(o.cor || '#ff6b5a', { rough: 0.45 }), fita = mat(o.fita || '#b6ff3b', { rough: 0.3, brilho: o.fita || '#b6ff3b', forca: 0.6 });
    g.add(em(caixa(0.6, 0.5, 0.6, 0.05, c), 0, 0.25, 0));
    const tampa = em(caixa(0.68, 0.14, 0.68, 0.05, c), 0, 0.55, 0); g.add(tampa);
    g.add(em(new T3.Mesh(new T3.BoxGeometry(0.1, 0.52, 0.62), fita), 0, 0.26, 0)); g.add(em(new T3.Mesh(new T3.BoxGeometry(0.62, 0.52, 0.1), fita), 0, 0.26, 0));
    [-1, 1].forEach(s => { const l = em(malha(new T3.TorusGeometry(0.1, 0.035, 8, 20), fita), s * 0.1, 0.68, 0); l.rotation.y = s * 0.6; g.add(l); });
    g.tampa = tampa; return g;
  }
  // placa com texto (canvas) para botoes e cartazes 3D
  function placa(w, h, desenhar, o = {}) {
    const t = texCanvas(Math.round(512 * w / h), 512, desenhar);
    const m = new T3.MeshStandardMaterial({ map: t, roughness: o.rough ?? 0.5, emissive: '#ffffff', emissiveMap: t, emissiveIntensity: o.luz ?? 0.25 });
    return malha(new T3.PlaneGeometry(w, h), m, false);
  }

  // ---------------- particulas (estouro e confete) ----------------
  function estouro(n, cores, o = {}) {
    const geo = o.geo || new T3.BoxGeometry(0.06, 0.06, 0.06);
    const m = o.luz ? new T3.MeshBasicMaterial({ toneMapped: false }) : new T3.MeshStandardMaterial({ roughness: 0.5 });
    const im = new T3.InstancedMesh(geo, m, n); im.frustumCulled = false;
    const c = new T3.Color(), dummy = new T3.Object3D();
    for (let i = 0; i < n; i++) { c.set(cores[i % cores.length]); if (o.luz) c.multiplyScalar(o.luz); im.setColorAt(i, c); }
    im.visible = false;
    im.tocar = (t, t0, origem, f = {}) => { // f: vel, grav, dur, cone (para cima), espalha
      const d = t - t0; im.visible = d >= 0 && d < (f.dur || 1.6); if (!im.visible) return;
      for (let i = 0; i < n; i++) {
        const a = rnd(i * 1.7) * Math.PI * 2, b = f.cone ? rnd(i * 2.9) * f.cone : (rnd(i * 2.9) - 0.5) * Math.PI;
        const v = (f.vel || 4) * (0.5 + rnd(i * 4.3) * 0.7);
        const dir = [Math.cos(a) * Math.cos(b), Math.sin(b) + (f.cone ? 0.6 : 0), Math.sin(a) * Math.cos(b) * (f.z ?? 1)];
        const esp = f.espalha || [0, 0, 0];
        dummy.position.set(origem[0] + dir[0] * v * d + (rnd(i * 8.1) - 0.5) * esp[0], origem[1] + dir[1] * v * d - 0.5 * (f.grav ?? 6) * d * d + (rnd(i * 6.6) - 0.5) * esp[1], origem[2] + dir[2] * v * d + (rnd(i * 5.5) - 0.5) * esp[2]);
        dummy.rotation.set(d * 6 * rnd(i), d * 5 * rnd(i * 2), d * 4);
        const s = (1 - seg(d, (f.dur || 1.6) * 0.6, f.dur || 1.6)) * (o.tam || 1) * (0.6 + rnd(i * 9) * 0.8);
        dummy.scale.set(s, s * (o.chato ? 0.25 : 1), s); dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix);
      }
      im.instanceMatrix.needsUpdate = true;
    };
    return im;
  }
  // onda de choque (anel que cresce e some)
  function onda(cor) { const m = new T3.MeshBasicMaterial({ color: new T3.Color(cor).multiplyScalar(2), transparent: true, toneMapped: false, side: T3.DoubleSide });
    const a = new T3.Mesh(new T3.TorusGeometry(1, 0.035, 8, 96), m); a.visible = false;
    a.tocar = (t, t0, dur = 0.7, max = 5) => { const k = seg(t, t0, t0 + dur); a.visible = t >= t0 && k < 1; const s = 0.2 + (1 - Math.pow(1 - k, 3)) * max; a.scale.set(s, s, s); m.opacity = 1 - k; };
    return a; }

  // ---------------- trilho de camera ----------------
  // chaves: [{t, p:[x,y,z], a:[x,y,z], f:fov, d:duracao do movimento (0 = corte seco), v:[deriva por segundo], rz}]
  function trilho(chaves) {
    const add = (x, y, k) => x.map((v, i) => v + y[i] * k);
    function pose(i, t) { const k = chaves[i]; let p = k.p, a = k.a, f = k.f || 35, rz = k.rz || 0;
      if (i > 0 && (k.d || 0) > 0) { const pr = pose(i - 1, k.t), e = eio(seg(t, k.t, k.t + k.d));
        p = pr.p.map((v, j) => v + (p[j] - v) * e); a = pr.a.map((v, j) => v + (a[j] - v) * e); f = pr.f + (f - pr.f) * e; rz = pr.rz + (rz - pr.rz) * e; }
      if (k.v) { const dt = Math.max(0, t - k.t); p = add(p, k.v, dt); a = add(a, k.va || [0, 0, 0], dt); }
      return { p, a, f, rz }; }
    return t => { let i = 0; for (let j = 0; j < chaves.length; j++) if (chaves[j].t <= t) i = j; return pose(i, t); };
  }
  // balanco de camera na mao + tremida de impacto
  function balanco(p, t, a = 1) { return { ...p, p: [p.p[0] + Math.sin(t * 0.9) * 0.03 * a, p.p[1] + Math.sin(t * 1.3 + 1) * 0.02 * a, p.p[2]] }; }
  function tremida(p, t, t0, forca = 0.08) { const d = t - t0; if (d < 0 || d > 0.4) return p; const k = (1 - d / 0.4) * forca;
    return { ...p, p: [p.p[0] + Math.sin(d * 90) * k, p.p[1] + Math.cos(d * 77) * k, p.p[2]] }; }

  window.PALCO = { THREE: T3, criar, mat, luzMat, malha, caixa, bola, capsula, cilindro, em, texCanvas, ceu, cidade, escritorio, salao,
    robo, pessoa, chip, moeda, presente, placa, estouro, onda, trilho, balanco, tremida, util: { clamp, seg, suave, eio, eb, rnd, quique } };
})();
