// ── Ruta Plantillas/Parámetros universales (admin, sirven a todas las empresas) ──
const express = require('express');
const jwt = require('jsonwebtoken');
const router = express.Router();
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
const JWT_SECRET = process.env.JWT_SECRET || 'edian_jwt_secret_2025';

function userFromReq(req) {
  try { const t = (req.headers.authorization || '').replace('Bearer ', ''); return t ? jwt.verify(t, JWT_SECRET) : null; }
  catch (e) { return null; }
}
function requireAdmin(req, res, next) {
  const u = userFromReq(req);
  if (!u || u.rol !== 'admin') return res.status(403).json({ ok: false, message: 'Solo administradores.' });
  req.usuario = u; next();
}

// GET /api/plantillas  → resumen de parámetros cargados (sin las filas)
router.get('/', requireAdmin, async (req, res) => {
  try {
    const { data, error } = await supabase.from('edian_parametros')
      .select('tipo, nombre, n_filas, version, updated_at').order('tipo');
    if (error) throw error;
    res.json({ ok: true, items: data || [] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// GET /api/plantillas/:tipo  → datos completos de un parámetro
router.get('/:tipo', requireAdmin, async (req, res) => {
  try {
    const { data, error } = await supabase.from('edian_parametros').select('*').eq('tipo', req.params.tipo).maybeSingle();
    if (error) throw error;
    res.json({ ok: true, item: data || null });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// POST /api/plantillas/guardar  { tipo, nombre, columnas:[...], filas:[[...]] }
router.post('/guardar', requireAdmin, async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.tipo) return res.status(400).json({ ok: false, message: 'Falta el tipo de plantilla.' });
    const columnas = Array.isArray(b.columnas) ? b.columnas : [];
    const filas = Array.isArray(b.filas) ? b.filas.slice(0, 60000) : [];
    const { data: prev } = await supabase.from('edian_parametros').select('version').eq('tipo', b.tipo).maybeSingle();
    const version = (prev && prev.version ? prev.version : 0) + 1;
    const fila = { tipo: b.tipo, nombre: String(b.nombre || '').slice(0, 200), columnas, filas, n_filas: filas.length, version, updated_at: new Date().toISOString() };
    const { error } = await supabase.from('edian_parametros').upsert(fila, { onConflict: 'tipo' });
    if (error) throw error;
    res.json({ ok: true, mensaje: 'Plantilla guardada.', n_filas: filas.length, version });
  } catch (e) {
    console.error('[PLANTILLAS] guardar:', e.message);
    res.status(500).json({ ok: false, message: e.message });
  }
});

module.exports = router;
