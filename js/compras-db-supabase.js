// Compras con Supabase: lecturas por RLS y modificaciones por las RPC de
// supabase/migracion_2026-12-15_compras.sql.
export function comprasSupabaseAPI(sb, ok, all) {
  const ini = (d) => new Date(d + 'T00:00:00').toISOString();
  const fin = (d) => new Date(d + 'T23:59:59.999').toISOString();
  const upsert = async (tabla, row) => {
    const { id, ...rest } = row;
    return ok(id ? await sb.from(tabla).update(rest).eq('id', id).select('id').single() : await sb.from(tabla).insert(rest).select('id').single())?.id;
  };
  const rango = (q, col, { desde, hasta } = {}) => { if (desde) q = q.gte(col, ini(desde)); if (hasta) q = q.lte(col, fin(hasta)); return q; };
  const evs = (doc, id) => sb.from('compra_eventos').select('*').eq('doc', doc).eq('doc_id', id).order('id');

  return {
    // ---- maestros
    async listRazones() { return ok(await sb.from('razones_sociales').select('*').order('nombre')); },
    async saveRazon(r) { return upsert('razones_sociales', r); },
    async listProveedores() { return ok(await sb.from('proveedores').select('*').order('nombre')); },
    async saveProveedor(p) { return upsert('proveedores', p); },
    async listInsumos() { return all(() => sb.from('insumos').select('*').order('nombre')); },
    async saveInsumo(i) { return upsert('insumos', i); },

    // ---- pedidos
    async listPedidos(f) { return ok(await rango(sb.from('compra_pedidos').select('*, items:compra_pedido_items(*)'), 'creado_at', f).order('numero', { ascending: false }).limit(500)); },
    async getPedido(id) {
      const p = ok(await sb.from('compra_pedidos').select('*, items:compra_pedido_items(*)').eq('id', id).maybeSingle());
      if (p) p.eventos = ok(await evs('pedido', id));
      return p;
    },
    async crearPedido(p) { return ok(await sb.rpc('crear_pedido_compra', { p })); },
    async cancelarPedido(id, motivo) { ok(await sb.rpc('cancelar_pedido_compra', { p_id: id, p_motivo: motivo || '' })); },
    async resolverItems(ids, accion, motivo) { ok(await sb.rpc('resolver_items_pedido', { p_items: ids, p_accion: accion, p_motivo: motivo || '' })); },

    // ---- órdenes de compra
    async listOrdenes(f) { return ok(await rango(sb.from('ordenes_compra').select('*, items:oc_items(*)'), 'creado_at', f).order('numero', { ascending: false }).limit(500)); },
    async getOrden(id) {
      const o = ok(await sb.from('ordenes_compra').select('*, items:oc_items(*)').eq('id', id).maybeSingle());
      if (o) o.eventos = ok(await evs('oc', id));
      return o;
    },
    async listPendientes() {
      const rows = await all(() => sb.from('compra_pedido_items').select('*, pedido:compra_pedidos!inner(*)').in('estado', ['pendiente', 'comprado', 'en_galpon']).order('id'));
      return rows;
    },
    async crearOrden(p) { return ok(await sb.rpc('crear_orden_compra', { p })); },
    async anularOrden(id, motivo) { ok(await sb.rpc('anular_orden_compra', { p_id: id, p_motivo: motivo })); },
    async recibirOrden(id, items, obs, nro, monto) {
      return ok(await sb.rpc('recibir_orden_compra', { p_id: id, p_items: items.map((i) => ({ id: i.id, cantidad_recibida: i.cantidad_recibida === '' ? null : Number(i.cantidad_recibida), obs: i.obs || '' })), p_obs: obs || '', p_nro_factura: nro || null, p_monto: monto ?? null }));
    },
    async facturarOrden(id, nro, monto) { ok(await sb.rpc('facturar_orden_compra', { p_id: id, p_nro: nro || '', p_monto: monto ?? null })); },

    // ---- despachos
    async listDespachos(f) { return ok(await rango(sb.from('compra_despachos').select('*, items:despacho_items(*)'), 'despachado_at', f).order('numero', { ascending: false }).limit(500)); },
    async getDespacho(id) {
      const d = ok(await sb.from('compra_despachos').select('*, items:despacho_items(*)').eq('id', id).maybeSingle());
      if (d) d.eventos = ok(await evs('despacho', id));
      return d;
    },
    async crearDespacho(p) { return ok(await sb.rpc('crear_despacho_compra', { p })); },
    async recibirDespacho(id, items, obs) {
      return ok(await sb.rpc('recibir_despacho_compra', { p_id: id, p_items: items.map((i) => ({ id: i.id, cantidad_recibida: i.cantidad_recibida === '' ? null : Number(i.cantidad_recibida), obs: i.obs || '' })), p_obs: obs || '' }));
    },
    async anularDespacho(id, motivo) { ok(await sb.rpc('anular_despacho_compra', { p_id: id, p_motivo: motivo })); },
    async listEventosCompras(limit = 30) { return ok(await sb.from('compra_eventos').select('*').order('id', { ascending: false }).limit(limit)); },

    // ---- conteos de stock y parámetros de pedido por sede
    async listParametros(locId) { return all(() => { let q = sb.from('insumo_parametros').select('*'); if (locId) q = q.eq('location_id', locId); return q.order('id'); }); },
    async saveParametro(row) {
      const { id, ...rest } = row;
      return ok(id ? await sb.from('insumo_parametros').update({ ...rest, updated_at: new Date().toISOString() }).eq('id', id).select('id').single()
        : await sb.from('insumo_parametros').upsert(rest, { onConflict: 'location_id,insumo_id' }).select('id').single())?.id;
    },
    async registrarConteo(p) { return ok(await sb.rpc('registrar_conteo_compra', { p })); },
    async listConteos(f = {}) {
      let q = sb.from('compra_conteos').select('*, items:compra_conteo_items(*)');
      if (f.location_id) q = q.eq('location_id', f.location_id);
      if (f.desde) q = q.gte('fecha', f.desde);
      if (f.hasta) q = q.lte('fecha', f.hasta);
      return ok(await q.order('fecha', { ascending: false }).order('numero', { ascending: false }).limit(f.limit || 200));
    },
  };
}
