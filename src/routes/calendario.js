// ── Ruta Calendario tributario — obligaciones por empresa ──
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
async function empresaPermitida(user, empresaId) {
  if (!user) return false;
  if (user.rol === 'admin') return true;
  if (!empresaId) return false;
  const { data } = await supabase.from('edian_empresas').select('id').eq('id', empresaId).eq('usuario_id', user.id).maybeSingle();
  return !!data;
}

// GET /api/calendario?empresa=<id>
router.get('/', async (req, res) => {
  try {
    const user = userFromReq(req);
    if (!user) return res.status(401).json({ ok: false, message: 'Inicia sesión.' });
    const empresa = req.query.empresa || null;
    if (!(await empresaPermitida(user, empresa))) return res.status(403).json({ ok: false, message: 'Empresa no válida.' });
    const { data, error } = await supabase.from('edian_calendario').select('*').eq('empresa_id', empresa).order('fecha', { ascending: true });
    if (error) throw error;
    res.json({ ok: true, eventos: data || [] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// POST /api/calendario
router.post('/', async (req, res) => {
  try {
    const user = userFromReq(req);
    if (!user) return res.status(401).json({ ok: false, message: 'Inicia sesión.' });
    const b = req.body || {};
    if (!(await empresaPermitida(user, b.empresa_id))) return res.status(403).json({ ok: false, message: 'Empresa no válida.' });
    if (!b.titulo || !b.fecha) return res.status(400).json({ ok: false, message: 'Faltan título y fecha.' });
    const { data, error } = await supabase.from('edian_calendario').insert({
      empresa_id: b.empresa_id, usuario_id: user.id,
      titulo: String(b.titulo).trim(), tipo: b.tipo || 'Otro', fecha: b.fecha,
      periodicidad: b.periodicidad || 'unica', notas: (b.notas || '').trim(), cumplido: false
    }).select('*').single();
    if (error) throw error;
    res.json({ ok: true, evento: data });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// PUT /api/calendario/:id
router.put('/:id', async (req, res) => {
  try {
    const user = userFromReq(req);
    if (!user) return res.status(401).json({ ok: false, message: 'Inicia sesión.' });
    const b = req.body || {};
    const upd = {};
    ['titulo', 'tipo', 'fecha', 'periodicidad', 'notas'].forEach(k => { if (b[k] !== undefined) upd[k] = b[k]; });
    if (b.cumplido !== undefined) upd.cumplido = !!b.cumplido;
    const { data: ev } = await supabase.from('edian_calendario').select('empresa_id').eq('id', req.params.id).maybeSingle();
    if (!ev) return res.status(404).json({ ok: false, message: 'No encontrado.' });
    if (!(await empresaPermitida(user, ev.empresa_id))) return res.status(403).json({ ok: false, message: 'No autorizado.' });
    const { data, error } = await supabase.from('edian_calendario').update(upd).eq('id', req.params.id).select('*').single();
    if (error) throw error;
    res.json({ ok: true, evento: data });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// DELETE /api/calendario/:id
router.delete('/:id', async (req, res) => {
  try {
    const user = userFromReq(req);
    if (!user) return res.status(401).json({ ok: false, message: 'Inicia sesión.' });
    const { data: ev } = await supabase.from('edian_calendario').select('empresa_id').eq('id', req.params.id).maybeSingle();
    if (!ev) return res.status(404).json({ ok: false, message: 'No encontrado.' });
    if (!(await empresaPermitida(user, ev.empresa_id))) return res.status(403).json({ ok: false, message: 'No autorizado.' });
    const { error } = await supabase.from('edian_calendario').delete().eq('id', req.params.id);
    if (error) throw error;
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

module.exports = router;
