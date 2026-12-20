import { ensureDecodable } from './util.js';
// Eenvoudige fotobewerker: bijsnijden, een kwartslag draaien en scheve foto's rechtzetten.
// Gebruik: const file = await editImage(fileOfDataUrl); geeft null terug bij annuleren.

const MAX_SOURCE = 2400; // groter heeft geen zin voor tekstherkenning of receptfoto's
const MIN_CROP = 0.05;   // kleinste uitsnede (als deel van de breedte/hoogte)

async function loadSource(input) {
  let blob = input;
  if (typeof input === 'string') blob = await (await fetch(input)).blob();
  else blob = await ensureDecodable(blob);
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' }).catch(() => createImageBitmap(blob));
  const scale = Math.min(1, MAX_SOURCE / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close && bmp.close();
  return c;
}

// Tekent de bron gedraaid (kwartslagen + fijne hoek in graden) op een nieuw canvas.
function rotated(src, quarter, fine) {
  const angle = (quarter * 90 + fine) * Math.PI / 180;
  const cos = Math.abs(Math.cos(angle));
  const sin = Math.abs(Math.sin(angle));
  const w = Math.round(src.width * cos + src.height * sin);
  const h = Math.round(src.width * sin + src.height * cos);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.translate(w / 2, h / 2);
  ctx.rotate(angle);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}

export function editImage(input, { title = 'Foto bewerken', crop: startCrop = null, hint = '' } = {}) {
  return new Promise(async (resolve) => {
    let src;
    try { src = await loadSource(input); } catch (e) { resolve(null); return; }
    let quarter = 0;
    let fine = 0;
    let work = rotated(src, 0, 0);
    let crop = startCrop ? { ...startCrop } : { x: 0, y: 0, w: 1, h: 1 }; // als fracties van het gedraaide beeld

    const overlay = document.createElement('div');
    overlay.className = 'img-editor';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', title);
    overlay.innerHTML = `
      <div class="ie-top">
        <button type="button" class="btn" data-act="cancel">Annuleren</button>
        <strong>${title}</strong>
        <button type="button" class="btn primary" data-act="done">Klaar</button>
      </div>
      ${hint ? `<p class="ie-hint">${hint}</p>` : ''}
      <div class="ie-stage">
        <div class="ie-frame">
          <canvas class="ie-canvas"></canvas>
          <div class="ie-crop">
            <span class="ie-h" data-h="nw"></span><span class="ie-h" data-h="ne"></span>
            <span class="ie-h" data-h="sw"></span><span class="ie-h" data-h="se"></span>
            <span class="ie-h edge" data-h="n"></span><span class="ie-h edge" data-h="s"></span>
            <span class="ie-h edge" data-h="w"></span><span class="ie-h edge" data-h="e"></span>
          </div>
        </div>
      </div>
      <div class="ie-tools">
        <button type="button" class="btn" data-act="left" aria-label="Linksom draaien">⟲ Draai</button>
        <label class="ie-fine">Rechtzetten <input type="range" min="-20" max="20" step="0.5" value="0" aria-label="Rechtzetten in graden"><span class="ie-deg">0°</span></label>
        <button type="button" class="btn" data-act="right" aria-label="Rechtsom draaien">Draai ⟳</button>
        <button type="button" class="btn link" data-act="reset">Herstel</button>
      </div>
      <p class="ie-hint">Sleep de hoeken of randen om bij te snijden. Sleep in het kader om het te verplaatsen.</p>`;
    document.body.appendChild(overlay);
    document.body.classList.add('no-scroll');

    const canvas = overlay.querySelector('.ie-canvas');
    const frame = overlay.querySelector('.ie-frame');
    const stage = overlay.querySelector('.ie-stage');
    const box = overlay.querySelector('.ie-crop');
    const range = overlay.querySelector('input[type=range]');
    const deg = overlay.querySelector('.ie-deg');

    function layout() {
      // Canvas passend in het beschikbare vlak, met behoud van verhouding.
      const maxW = stage.clientWidth - 24;
      const maxH = stage.clientHeight - 24;
      const s = Math.min(maxW / work.width, maxH / work.height, 1.5);
      const w = Math.max(1, Math.round(work.width * s));
      const h = Math.max(1, Math.round(work.height * s));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = w + 'px';
      canvas.style.height = h + 'px';
      frame.style.width = w + 'px';
      frame.style.height = h + 'px';
      canvas.getContext('2d').drawImage(work, 0, 0, canvas.width, canvas.height);
      drawCrop();
    }
    function drawCrop() {
      box.style.left = crop.x * 100 + '%';
      box.style.top = crop.y * 100 + '%';
      box.style.width = crop.w * 100 + '%';
      box.style.height = crop.h * 100 + '%';
    }
    function rerotate(keepCrop = false) {
      work = rotated(src, quarter, fine);
      if (!keepCrop) crop = { x: 0, y: 0, w: 1, h: 1 };
      layout();
    }

    // ---------- Slepen ----------
    let drag = null;
    frame.addEventListener('pointerdown', e => {
      const handle = e.target.dataset.h;
      if (!handle && !e.target.closest('.ie-crop')) return;
      e.preventDefault();
      frame.setPointerCapture(e.pointerId);
      drag = { mode: handle || 'move', x: e.clientX, y: e.clientY, start: { ...crop } };
    });
    frame.addEventListener('pointermove', e => {
      if (!drag) return;
      const r = frame.getBoundingClientRect();
      const dx = (e.clientX - drag.x) / r.width;
      const dy = (e.clientY - drag.y) / r.height;
      const s = drag.start;
      let { x, y, w, h } = s;
      if (drag.mode === 'move') {
        x = Math.min(Math.max(0, s.x + dx), 1 - s.w);
        y = Math.min(Math.max(0, s.y + dy), 1 - s.h);
      } else {
        const m = drag.mode;
        if (m.includes('w')) { x = Math.min(Math.max(0, s.x + dx), s.x + s.w - MIN_CROP); w = s.x + s.w - x; }
        if (m.includes('e')) { w = Math.min(Math.max(MIN_CROP, s.w + dx), 1 - s.x); }
        if (m.includes('n')) { y = Math.min(Math.max(0, s.y + dy), s.y + s.h - MIN_CROP); h = s.y + s.h - y; }
        if (m.includes('s')) { h = Math.min(Math.max(MIN_CROP, s.h + dy), 1 - s.y); }
      }
      crop = { x, y, w, h };
      drawCrop();
    });
    const endDrag = () => { drag = null; };
    frame.addEventListener('pointerup', endDrag);
    frame.addEventListener('pointercancel', endDrag);

    // ---------- Knoppen ----------
    range.addEventListener('input', () => {
      fine = Number(range.value);
      deg.textContent = `${fine.toString().replace('.', ',')}°`;
      work = rotated(src, quarter, fine);
      layout();
    });

    function close(result) {
      window.removeEventListener('resize', layout);
      document.removeEventListener('keydown', onKey);
      document.body.classList.remove('no-scroll');
      overlay.remove();
      resolve(result);
    }
    function onKey(e) { if (e.key === 'Escape') close(null); }
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', layout);

    overlay.addEventListener('click', async e => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (!act) return;
      if (act === 'cancel') return close(null);
      // Bij een kwartslag draait de uitsnede mee.
      if (act === 'left') { quarter = (quarter + 3) % 4; crop = { x: crop.y, y: 1 - crop.x - crop.w, w: crop.h, h: crop.w }; rerotate(true); }
      if (act === 'right') { quarter = (quarter + 1) % 4; crop = { x: 1 - crop.y - crop.h, y: crop.x, w: crop.h, h: crop.w }; rerotate(true); }
      if (act === 'reset') { quarter = 0; fine = 0; range.value = 0; deg.textContent = '0°'; rerotate(); }
      if (act === 'done') {
        const sx = Math.round(crop.x * work.width);
        const sy = Math.round(crop.y * work.height);
        const sw = Math.max(1, Math.round(crop.w * work.width));
        const sh = Math.max(1, Math.round(crop.h * work.height));
        const out = document.createElement('canvas');
        out.width = sw; out.height = sh;
        out.getContext('2d').drawImage(work, sx, sy, sw, sh, 0, 0, sw, sh);
        const blob = await new Promise(r => out.toBlob(r, 'image/jpeg', 0.92));
        close(new File([blob], 'foto.jpg', { type: 'image/jpeg' }));
      }
    });

    requestAnimationFrame(layout);
  });
}
