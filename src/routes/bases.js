// ── Ruta Bases de datos POR EMPRESA (PUC, movimientos/libro diario, historial de lotes) ──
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
async function guard(req, res) {
  const user = userFromReq(req);
  if (!user) { res.status(401).json({ ok: false, message: 'Inicia sesión.' }); return null; }
  const empresa = req.body && req.body.empresa_id ? req.body.empresa_id : req.query.empresa;
  if (!(await empresaPermitida(user, empresa))) { res.status(403).json({ ok: false, message: 'Empresa no válida.' }); return null; }
  return { user, empresa };
}
async function insertarPorLotes(tabla, filas) {
  for (let i = 0; i < filas.length; i += 500) {
    const { error } = await supabase.from(tabla).insert(filas.slice(i, i + 500));
    if (error) throw error;
  }
}

// GET /api/bases/resumen?empresa=  → qué hay cargado
router.get('/resumen', async (req, res) => {
  try {
    const g = await guard(req, res); if (!g) return;
    const [puc, mov] = await Promise.all([
      supabase.from('edian_emp_puc').select('id', { count: 'exact', head: true }).eq('empresa_id', g.empresa),
      supabase.from('edian_emp_movimientos').select('id', { count: 'exact', head: true }).eq('empresa_id', g.empresa),
    ]);
    res.json({ ok: true, puc: puc.count || 0, movimientos: mov.count || 0 });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// POST /api/bases/puc  { empresa_id, filas:[{codigo,nombre}] }
router.post('/puc', async (req, res) => {
  try {
    const g = await guard(req, res); if (!g) return;
    const filas = (Array.isArray(req.body.filas) ? req.body.filas : []).slice(0, 60000)
      .map(f => ({ empresa_id: g.empresa, codigo: String(f.codigo || '').slice(0, 30), nombre: String(f.nombre || '').slice(0, 200) }))
      .filter(f => f.codigo);
    await supabase.from('edian_emp_puc').delete().eq('empresa_id', g.empresa);
    await insertarPorLotes('edian_emp_puc', filas);
    res.json({ ok: true, guardados: filas.length });
  } catch (e) { console.error('[BASES] puc:', e.message); res.status(500).json({ ok: false, message: e.message }); }
});

// POST /api/bases/movimientos  { empresa_id, filas:[{nit,comprobante,codigo_cuenta,nombre_cuenta,detalle,debito,credito,fecha}] }
router.post('/movimientos', async (req, res) => {
  try {
    const g = await guard(req, res); if (!g) return;
    const filas = (Array.isArray(req.body.filas) ? req.body.filas : []).slice(0, 100000).map(f => ({
      empresa_id: g.empresa,
      nit: String(f.nit || '').slice(0, 30),
      comprobante: String(f.comprobante || '').slice(0, 60),
      codigo_cuenta: String(f.codigo_cuenta || '').slice(0, 30),
      nombre_cuenta: String(f.nombre_cuenta || '').slice(0, 200),
      detalle: String(f.detalle || '').slice(0, 200),
      debito: Number(f.debito) || 0,
      credito: Number(f.credito) || 0,
      fecha: String(f.fecha || '').slice(0, 20),
    }));
    await supabase.from('edian_emp_movimientos').delete().eq('empresa_id', g.empresa);
    await insertarPorLotes('edian_emp_movimientos', filas);
    res.json({ ok: true, guardados: filas.length });
  } catch (e) { console.error('[BASES] movimientos:', e.message); res.status(500).json({ ok: false, message: e.message }); }
});

// POST /api/bases/libro-raw  { empresa_id, cols:[...], filas:[[...]] }  → libro COMPLETO (todas las columnas)
router.post('/libro-raw', async (req, res) => {
  try {
    const g = await guard(req, res); if (!g) return;
    const cols = Array.isArray(req.body.cols) ? req.body.cols.slice(0, 80) : [];
    const filas = Array.isArray(req.body.filas) ? req.body.filas.slice(0, 40000) : [];
    await supabase.from('edian_emp_libro').delete().eq('empresa_id', g.empresa);
    const { error } = await supabase.from('edian_emp_libro').insert({ empresa_id: g.empresa, cols, filas });
    if (error) throw error;
    res.json({ ok: true, guardados: filas.length });
  } catch (e) { console.error('[BASES] libro-raw POST:', e.message); res.status(500).json({ ok: false, message: e.message }); }
});

// GET /api/bases/libro-raw?empresa=  → libro COMPLETO guardado
router.get('/libro-raw', async (req, res) => {
  try {
    const g = await guard(req, res); if (!g) return;
    const { data, error } = await supabase.from('edian_emp_libro').select('cols,filas').eq('empresa_id', g.empresa).maybeSingle();
    if (error) throw error;
    res.json({ ok: true, cols: (data && data.cols) || [], filas: (data && data.filas) || [] });
  } catch (e) { console.error('[BASES] libro-raw GET:', e.message); res.status(500).json({ ok: false, message: e.message }); }
});

// GET /api/bases/movimientos?empresa=  → libro diario guardado (para cruzar sin re-subir)
router.get('/movimientos', async (req, res) => {
  try {
    const g = await guard(req, res); if (!g) return;
    const out = [];
    const PAGE = 1000;
    for (let desde = 0; desde < 120000; desde += PAGE) {
      const { data, error } = await supabase.from('edian_emp_movimientos')
        .select('nit,comprobante,codigo_cuenta,nombre_cuenta,detalle,debito,credito,fecha')
        .eq('empresa_id', g.empresa).order('id', { ascending: true }).range(desde, desde + PAGE - 1);
      if (error) throw error;
      if (!data || !data.length) break;
      for (const r of data) out.push(r);
      if (data.length < PAGE) break;
    }
    res.json({ ok: true, movimientos: out });
  } catch (e) { console.error('[BASES] movimientos GET:', e.message); res.status(500).json({ ok: false, message: e.message }); }
});

// GET /api/bases/puc-lista?empresa=  → PUC guardado (para sugerir cuentas)
router.get('/puc-lista', async (req, res) => {
  try {
    const g = await guard(req, res); if (!g) return;
    const { data, error } = await supabase.from('edian_emp_puc')
      .select('codigo,nombre').eq('empresa_id', g.empresa).limit(60000);
    if (error) throw error;
    res.json({ ok: true, puc: data || [] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// POST /api/bases/dian  { empresa_id, filas:[{folio,grupo,tipo_doc,nit,nombre,subtotal,iva,total,fecha,cufe}] }
router.post('/dian', async (req, res) => {
  try {
    const g = await guard(req, res); if (!g) return;
    const filas = (Array.isArray(req.body.filas) ? req.body.filas : []).slice(0, 50000).map(f => ({
      empresa_id: g.empresa,
      folio: String(f.folio || '').slice(0, 60), grupo: String(f.grupo || '').slice(0, 20),
      tipo_doc: String(f.tipo_doc || '').slice(0, 60), nit: String(f.nit || '').slice(0, 30),
      nombre: String(f.nombre || '').slice(0, 200),
      subtotal: Number(f.subtotal) || 0, iva: Number(f.iva) || 0, total: Number(f.total) || 0,
      fecha: String(f.fecha || '').slice(0, 20), cufe: String(f.cufe || '').slice(0, 120),
    })).filter(f => f.folio);
    await supabase.from('edian_emp_dian').delete().eq('empresa_id', g.empresa);
    await insertarPorLotes('edian_emp_dian', filas);
    res.json({ ok: true, guardados: filas.length });
  } catch (e) { console.error('[BASES] dian POST:', e.message); res.status(500).json({ ok: false, message: e.message }); }
});

// GET /api/bases/dian?empresa=  → facturas DIAN guardadas (para cruzar sin re-subir el Excel)
router.get('/dian', async (req, res) => {
  try {
    const g = await guard(req, res); if (!g) return;
    const out = []; const PAGE = 1000;
    for (let desde = 0; desde < 60000; desde += PAGE) {
      const { data, error } = await supabase.from('edian_emp_dian')
        .select('folio,grupo,tipo_doc,nit,nombre,subtotal,iva,total,fecha,cufe')
        .eq('empresa_id', g.empresa).order('id', { ascending: true }).range(desde, desde + PAGE - 1);
      if (error) throw error;
      if (!data || !data.length) break;
      for (const r of data) out.push(r);
      if (data.length < PAGE) break;
    }
    res.json({ ok: true, facturas: out });
  } catch (e) { console.error('[BASES] dian GET:', e.message); res.status(500).json({ ok: false, message: e.message }); }
});

// GET /api/bases/cuentas-tercero?empresa=&nit=  → cuentas que ese NIT ya usó (para la IA)
router.get('/cuentas-tercero', async (req, res) => {
  try {
    const g = await guard(req, res); if (!g) return;
    const nit = String(req.query.nit || '');
    const { data } = await supabase.from('edian_emp_movimientos')
      .select('codigo_cuenta,nombre_cuenta').eq('empresa_id', g.empresa).eq('nit', nit).limit(3000);
    const map = {};
    (data || []).forEach(r => { const c = r.codigo_cuenta; if (!c) return; if (!map[c]) map[c] = { cuenta: c, nombre: r.nombre_cuenta, veces: 0 }; map[c].veces++; });
    const cuentas = Object.keys(map).map(k => map[k]).sort((a, b) => b.veces - a.veces).slice(0, 10);
    res.json({ ok: true, cuentas });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// POST /api/bases/lote  { empresa_id, tipo, n_docs, causado, por_causar, revisar, nota, payload? }  (historial)
router.post('/lote', async (req, res) => {
  try {
    const g = await guard(req, res); if (!g) return;
    const b = req.body || {};
    const row = {
      empresa_id: g.empresa, usuario_id: g.user.id,
      tipo: (b.tipo === 'plano' ? 'plano' : 'cruce'),
      n_docs: Number(b.n_docs) || 0, causado: Number(b.causado) || 0,
      por_causar: Number(b.por_causar) || 0, revisar: Number(b.revisar) || 0,
      nota: String(b.nota || '').slice(0, 300),
      payload: (b.payload && typeof b.payload === 'object') ? b.payload : null,
    };
    if (b.id) {   // actualizar un lote existente (guardar el avance al retomar)
      const { data, error } = await supabase.from('edian_cont_lotes').update(row)
        .eq('id', b.id).eq('empresa_id', g.empresa).select('id').maybeSingle();
      if (error) throw error;
      return res.json({ ok: true, id: (data && data.id) || b.id });
    }
    const { data, error } = await supabase.from('edian_cont_lotes').insert(row).select('id').maybeSingle();
    if (error) throw error;
    res.json({ ok: true, id: data && data.id });
  } catch (e) { console.error('[BASES] lote:', e.message); res.status(500).json({ ok: false, message: e.message }); }
});

// GET /api/bases/lotes?empresa=  → historial (sin el payload, para que la lista sea liviana)
router.get('/lotes', async (req, res) => {
  try {
    const g = await guard(req, res); if (!g) return;
    const { data, error } = await supabase.from('edian_cont_lotes')
      .select('id,tipo,n_docs,causado,por_causar,revisar,nota,created_at,payload')
      .eq('empresa_id', g.empresa).order('created_at', { ascending: false }).limit(50);
    if (error) throw error;
    // Marca si el lote se puede retomar, pero NO manda el payload completo en la lista
    const lotes = (data || []).map(l => { const r = Object.assign({}, l); r.retomable = !!(l.payload && l.payload.docs); delete r.payload; return r; });
    res.json({ ok: true, lotes });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// GET /api/bases/lote?empresa=&id=  → estado completo de un lote para RETOMARLO
router.get('/lote', async (req, res) => {
  try {
    const g = await guard(req, res); if (!g) return;
    const id = req.query.id;
    const { data, error } = await supabase.from('edian_cont_lotes')
      .select('payload').eq('empresa_id', g.empresa).eq('id', id).maybeSingle();
    if (error) throw error;
    res.json({ ok: true, payload: (data && data.payload) || null });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

module.exports = router;
