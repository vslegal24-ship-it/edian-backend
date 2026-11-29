// ── Ruta IA (Grok / xAI) — apoyo a la contabilización automática ──
// La API key NUNCA va en el código ni en el navegador: se lee de la variable
// de entorno GROK_API_KEY (se configura en Railway → Variables).
const express = require('express');
const jwt = require('jsonwebtoken');
const router = express.Router();

const JWT_SECRET = process.env.JWT_SECRET || 'edian_jwt_secret_2025';
const GROK_URL   = process.env.GROK_URL   || 'https://api.x.ai/v1/chat/completions';
const GROK_MODEL = process.env.GROK_MODEL || 'grok-3-mini';

function userFromReq(req) {
  try { const t = (req.headers.authorization || '').replace('Bearer ', ''); return t ? jwt.verify(t, JWT_SECRET) : null; }
  catch (e) { return null; }
}

// GET /api/ia/estado → dice si la IA está configurada (sin exponer la key)
router.get('/estado', (req, res) => {
  res.json({ ok: true, configurada: !!process.env.GROK_API_KEY, modelo: GROK_MODEL });
});

// POST /api/ia/contabilizar  { docs:[...], contexto:{ultimoComprobante:{...}} }
router.post('/contabilizar', async (req, res) => {
  try {
    const user = userFromReq(req);
    if (!user) return res.status(401).json({ ok: false, message: 'Inicia sesión.' });
    const KEY = process.env.GROK_API_KEY;
    if (!KEY) return res.status(400).json({ ok: false, message: 'Falta configurar GROK_API_KEY en el servidor (Railway → Variables).' });

    const b = req.body || {};
    const docs = Array.isArray(b.docs) ? b.docs.slice(0, 120) : [];   // límite por llamada (costo/tokens)
    if (!docs.length) return res.status(400).json({ ok: false, message: 'No hay documentos para analizar.' });
    const contexto = b.contexto || {};

    const sys = [
      'Eres un contador público colombiano experto en el PUC y en importación de comprobantes a Siigo.',
      'Te paso facturas (DIAN) pendientes de causar y, por cada tercero, el historial de cuentas contables que la empresa ya usó con ese NIT.',
      'Para cada factura propón el asiento contable balanceado (débitos = créditos) usando preferentemente las cuentas del historial del tercero; si no hay historial, usa una cuenta razonable del PUC.',
      'El "consecutivo" debe continuar la numeración del último comprobante entregado en el contexto, por tipo (FV ventas / FC compras-gastos).',
      'Responde ÚNICAMENTE con JSON válido, sin texto adicional, con esta forma exacta:',
      '{"resultados":[{"folio":"...","tipo":"FV|FC","consecutivo":123,"lineas":[{"cuenta":"5195","nombre":"...","debito":0,"credito":0}],"nota":"motivo breve","confianza":"alta|media|baja"}]}'
    ].join(' ');

    const userMsg = JSON.stringify({
      ultimo_comprobante_por_tipo: contexto.ultimoComprobante || {},
      facturas: docs.map(d => ({
        folio: d.folio, tipo: d.grupo === 'Emitido' ? 'FV' : 'FC',
        nit: d.nit, tercero: d.nombre,
        subtotal: d.sub, iva: d.iva, total: d.total,
        cuentas_historial_del_tercero: d.cuentasHist || []
      }))
    });

    const r = await fetch(GROK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + KEY },
      body: JSON.stringify({
        model: GROK_MODEL,
        temperature: 0.2,
        messages: [ { role: 'system', content: sys }, { role: 'user', content: userMsg } ]
      })
    });

    if (!r.ok) {
      const txt = await r.text().catch(() => '');
      console.error('[IA] xAI', r.status, txt.slice(0, 300));
      return res.status(502).json({ ok: false, message: 'La IA respondió con error ' + r.status + '. Revisa la key o el modelo.' });
    }
    const data = await r.json();
    let content = (((data.choices || [])[0] || {}).message || {}).content || '';
    content = String(content).replace(/^```json/i, '').replace(/^```/, '').replace(/```$/, '').trim();
    let parsed = null;
    try { parsed = JSON.parse(content); }
    catch (e) {
      const m = content.match(/\{[\s\S]*\}/);
      if (m) { try { parsed = JSON.parse(m[0]); } catch (e2) {} }
    }
    if (!parsed) return res.status(200).json({ ok: false, message: 'La IA respondió pero no en JSON. Intenta de nuevo.', crudo: content.slice(0, 500) });

    res.json({ ok: true, resultados: parsed.resultados || parsed, modelo: GROK_MODEL });
  } catch (e) {
    console.error('[IA] contabilizar:', e.message);
    res.status(500).json({ ok: false, message: e.message });
  }
});

module.exports = router;
