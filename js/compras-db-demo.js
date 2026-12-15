// Compras en MODO DEMO: misma lógica que las RPC de supabase/migracion_2026-12-15_compras.sql,
// guardada dentro de los datos de demo del navegador.
import { PROVEEDORES, INSUMOS } from './insumos.js';

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now());
const clone = (o) => JSON.parse(JSON.stringify(o));
const lbl = (p, n) => p + '-' + String(n).padStart(4, '0');

// Agrega galpones, razones sociales, proveedores e insumos a los datos de demo (una sola vez)
export function seedCompras(data) {
  if (data.compras) return false;
  const L = data.locations;
  const guemes = L.find((l) => l.tipo === 'obrador' && /guemes/i.test(l.nombre));
  const palermo = L.find((l) => l.tipo === 'obrador' && /palermo/i.test(l.nombre));
  let galpon = L.find((l) => l.tipo === 'galpon');
  if (!galpon) { galpon = { id: uid(), nombre: 'Galpón Logística Rosario', tipo: 'galpon', codigo_hiopos: '', activo: true }; L.push(galpon); }
  const rs = [];
  for (const l of L) {
    if (l === galpon || l === guemes || l.obrador_id === guemes?.id) l.galpon_id = galpon.id;
    if (l === palermo || l.obrador_id === palermo?.id) l.galpon_id = palermo.id;
    if (l.tipo !== 'galpon') { const r = { id: uid(), nombre: 'Razón social ' + l.nombre.replace(/\s*\(.*\)/, '').replace(/^Obrador /, ''), cuit: '', activo: true }; rs.push(r); l.razon_social_id = r.id; }
  }
  const proveedores = PROVEEDORES.map((nombre) => ({ id: uid(), nombre, cuit: '', contacto: '', telefono: '', email: '', notas: '', activo: true }));
  const provId = (n) => proveedores.find((p) => p.nombre === n)?.id || null;
  const insumos = [];
  for (const [reg, g] of [['rosario', galpon], ['bsas', palermo]]) {
    for (const i of INSUMOS[reg]) insumos.push({ id: uid(), galpon_id: g.id, nombre: i.nombre, unidad: i.unidad, rubro: '', proveedor_id: provId(i.proveedor), frecuente: i.frecuente, precio_ref: 0, notas: i.nota, activo: true });
  }
  data.profiles.push({ id: 'u-galpon', nombre: 'Encargado Galpón Rosario', email: 'galpon@demo', rol: 'galpon', location_id: galpon.id });
  data.compras = { razones: rs, proveedores, insumos, pedidos: [], pitems: [], ocs: [], ocitems: [], despachos: [], ditems: [], eventos: [], n: { P: 1, OC: 1, D: 1 } };
  return true;
}

export function comprasDemoAPI({ getData, getMe, save, fail }) {
  const C = () => getData().compras;
  const me = () => getMe();
  const loc = (id) => getData().locations.find((l) => l.id === id);
  const now = () => new Date().toISOString();
  const opera = (g) => me().rol === 'admin' || (['galpon', 'obrador'].includes(me().rol) && me().location_id === g);
  const ev = (doc, id, label, galpon_id, location_id, tipo, detalle) => {
    const e = { id: C().eventos.length + 1, doc, doc_id: id, doc_label: label, galpon_id, location_id, tipo, detalle: detalle || null, usuario_id: me().id, usuario_nombre: me().nombre, created_at: now() };
    C().eventos.push(e);
    return { compras: true, ...e };
  };
  const estadoPedido = (pid) => {
    const p = C().pedidos.find((x) => x.id === pid);
    const its = C().pitems.filter((i) => i.pedido_id === pid && i.estado !== 'rechazado');
    if (p.estado === 'cancelado') return;
    p.estado = !its.length ? 'cancelado' : its.every((i) => i.estado === 'recibido') ? 'completo' : its.every((i) => i.estado === 'pendiente') ? 'pendiente' : 'en_proceso';
  };
  const verPedido = (p) => opera(p.galpon_id) || p.location_id === me().location_id;
  const pedidoDe = (item) => C().pedidos.find((p) => p.id === item.pedido_id);

  return {
    // ---- maestros
    async listRazones() { return clone(C().razones); },
    async saveRazon(r) { if (me().rol !== 'admin') fail('Solo admin'); if (r.id) Object.assign(C().razones.find((x) => x.id === r.id), r); else C().razones.push({ ...r, id: uid(), activo: true }); save({ tipo: 'maestros' }); },
    async listProveedores() { return clone(C().proveedores).sort((a, b) => a.nombre.localeCompare(b.nombre)); },
    async saveProveedor(p) {
      if (me().rol !== 'admin') fail('Solo admin');
      if (C().proveedores.some((x) => x.nombre.toLowerCase() === p.nombre.trim().toLowerCase() && x.id !== p.id)) fail('Ya existe un proveedor con ese nombre');
      if (p.id) Object.assign(C().proveedores.find((x) => x.id === p.id), p); else { p = { ...p, id: uid(), activo: true }; C().proveedores.push(p); }
      save({ tipo: 'maestros' }); return p.id;
    },
    async listInsumos() { return clone(C().insumos); },
    async saveInsumo(i) {
      if (me().rol !== 'admin') fail('Solo admin');
      if (C().insumos.some((x) => x.galpon_id === i.galpon_id && x.nombre.toLowerCase() === i.nombre.trim().toLowerCase() && x.id !== i.id)) fail('Ya existe ese insumo en el catálogo de ese galpón');
      if (i.id) Object.assign(C().insumos.find((x) => x.id === i.id), i); else C().insumos.push({ ...i, id: uid(), activo: true });
      save({ tipo: 'maestros' });
    },

    // ---- pedidos
    async listPedidos({ desde, hasta } = {}) {
      return clone(C().pedidos.filter((p) => verPedido(p) && (!desde || p.creado_at.slice(0, 10) >= desde) && (!hasta || p.creado_at.slice(0, 10) <= hasta))
        .map((p) => ({ ...p, items: C().pitems.filter((i) => i.pedido_id === p.id) })).sort((a, b) => b.numero - a.numero));
    },
    async getPedido(id) {
      const p = C().pedidos.find((x) => x.id === id);
      if (!p || !verPedido(p)) return null;
      return clone({ ...p, items: C().pitems.filter((i) => i.pedido_id === id), eventos: C().eventos.filter((e) => e.doc === 'pedido' && e.doc_id === id) });
    },
    async crearPedido({ location_id, fecha_necesaria, notas, items }) {
      if (!(me().rol === 'admin' || (['local', 'obrador', 'galpon'].includes(me().rol) && me().location_id === location_id))) fail('Solo podés pedir insumos para tu sede');
      const galpon_id = loc(location_id)?.galpon_id;
      if (!galpon_id) fail('La sede no tiene galpón de compras asignado (Compras → Catálogo → Sedes)');
      const its = items.filter((i) => Number(i.cantidad) > 0 && (i.insumo_id || (i.descripcion || '').trim()));
      if (!its.length) fail('El pedido no tiene insumos');
      const p = { id: uid(), numero: C().n.P++, location_id, galpon_id, fecha_necesaria: fecha_necesaria || null, notas: notas || '', estado: 'pendiente', creado_por: me().id, creado_at: now() };
      C().pedidos.push(p);
      its.forEach((i) => C().pitems.push({ id: uid(), pedido_id: p.id, insumo_id: i.insumo_id || null, descripcion: i.insumo_id ? null : i.descripcion.trim(), unidad: i.unidad || C().insumos.find((x) => x.id === i.insumo_id)?.unidad || 'u', cantidad: Number(i.cantidad), obs: i.obs || '', estado: 'pendiente', motivo: '' }));
      save(ev('pedido', p.id, lbl('P', p.numero), galpon_id, location_id, 'pedido', its.length + ' insumos'));
      return p.id;
    },
    async cancelarPedido(id, motivo) {
      const p = C().pedidos.find((x) => x.id === id);
      if (!(me().rol === 'admin' || p.location_id === me().location_id)) fail('No tenés permiso');
      const its = C().pitems.filter((i) => i.pedido_id === id);
      if (its.some((i) => !['pendiente', 'rechazado'].includes(i.estado))) fail('Ya hay insumos comprados de este pedido: rechazá solo los renglones que falten');
      its.forEach((i) => { i.estado = 'rechazado'; i.motivo = motivo || 'Pedido cancelado'; });
      p.estado = 'cancelado';
      save(ev('pedido', id, lbl('P', p.numero), p.galpon_id, p.location_id, 'cancelado', motivo));
    },
    async resolverItems(ids, accion, motivo) {
      let last;
      for (const id of ids) {
        const i = C().pitems.find((x) => x.id === id); const p = pedidoDe(i);
        if (!opera(p.galpon_id)) fail('No tenés permiso');
        if (accion === 'rechazar' && me().rol !== 'admin') fail('Solo Administración rechaza pedidos');
        if (i.estado !== 'pendiente') continue;
        i.estado = accion === 'rechazar' ? 'rechazado' : p.location_id === p.galpon_id ? 'recibido' : 'en_galpon';
        i.motivo = motivo || (accion === 'rechazar' ? 'Rechazado' : 'Sale del stock del galpón');
        estadoPedido(p.id);
        last = ev('pedido', p.id, lbl('P', p.numero), p.galpon_id, p.location_id, accion === 'rechazar' ? 'rechazado' : 'stock', motivo);
      }
      save(last);
    },

    // ---- órdenes de compra
    async listOrdenes({ desde, hasta } = {}) {
      return clone(C().ocs.filter((o) => opera(o.galpon_id) && (!desde || o.creado_at.slice(0, 10) >= desde) && (!hasta || o.creado_at.slice(0, 10) <= hasta))
        .map((o) => ({ ...o, items: C().ocitems.filter((i) => i.oc_id === o.id) })).sort((a, b) => b.numero - a.numero));
    },
    async getOrden(id) {
      const o = C().ocs.find((x) => x.id === id);
      if (!o || !opera(o.galpon_id)) return null;
      return clone({ ...o, items: C().ocitems.filter((i) => i.oc_id === id), eventos: C().eventos.filter((e) => e.doc === 'oc' && e.doc_id === id) });
    },
    // Renglones pendientes de comprar (con su pedido) para la consolidación
    async listPendientes() {
      const out = [];
      for (const i of C().pitems) {
        if (!['pendiente', 'en_galpon', 'comprado'].includes(i.estado)) continue;
        const p = pedidoDe(i);
        if (opera(p.galpon_id)) out.push({ ...i, pedido: p });
      }
      return clone(out);
    },
    async crearOrden({ proveedor_id, galpon_id, razon_social_id, fecha_entrega, obs, items }) {
      if (me().rol !== 'admin') fail('Solo Administración genera órdenes de compra');
      const its = items.filter((i) => Number(i.cantidad) > 0);
      if (!its.length) fail('La orden no tiene renglones');
      for (const x of its) if (x.pedido_item_id && C().pitems.find((i) => i.id === x.pedido_item_id)?.estado !== 'pendiente') fail('Algún insumo ya fue comprado o rechazado: actualizá la pantalla');
      const o = { id: uid(), numero: C().n.OC++, proveedor_id: proveedor_id || null, galpon_id, razon_social_id: razon_social_id || null, estado: 'enviada', fecha_entrega: fecha_entrega || null, obs: obs || '', nro_factura: null, monto_factura: null, facturada_at: null, creado_por: me().id, creado_at: now(), recibida_at: null };
      C().ocs.push(o);
      const peds = new Set();
      for (const x of its) {
        const pi = x.pedido_item_id ? C().pitems.find((i) => i.id === x.pedido_item_id) : null;
        const ped = pi && pedidoDe(pi);
        const ins = C().insumos.find((s) => s.id === (x.insumo_id || pi?.insumo_id));
        C().ocitems.push({ id: uid(), oc_id: o.id, pedido_item_id: pi?.id || null, location_id: ped?.location_id || x.location_id || galpon_id, insumo_id: ins?.id || null, descripcion: x.descripcion || pi?.descripcion || null, unidad: x.unidad || pi?.unidad || ins?.unidad, cantidad: Number(x.cantidad), precio: Number(x.precio) || 0, cantidad_recibida: null, obs: '' });
        if (pi) { pi.estado = 'comprado'; peds.add(ped); }
        if (ins && Number(x.precio) > 0) ins.precio_ref = Number(x.precio);
      }
      for (const p of peds) { estadoPedido(p.id); ev('pedido', p.id, lbl('P', p.numero), galpon_id, p.location_id, 'comprado', 'En ' + lbl('OC', o.numero)); }
      save(ev('oc', o.id, lbl('OC', o.numero), galpon_id, null, 'oc_creada', its.length + ' renglones'));
      return o.id;
    },
    async anularOrden(id, motivo) {
      const o = C().ocs.find((x) => x.id === id);
      if (me().rol !== 'admin') fail('Solo Administración anula órdenes');
      if (o.estado !== 'enviada') fail('Solo se anula una orden que el galpón todavía no recibió');
      o.estado = 'anulada'; o.anulada_motivo = motivo;
      for (const x of C().ocitems.filter((i) => i.oc_id === id && i.pedido_item_id)) { const pi = C().pitems.find((i) => i.id === x.pedido_item_id); pi.estado = 'pendiente'; estadoPedido(pi.pedido_id); }
      save(ev('oc', id, lbl('OC', o.numero), o.galpon_id, null, 'anulada', motivo));
    },
    async recibirOrden(id, items, obs, nro, monto) {
      const o = C().ocs.find((x) => x.id === id);
      if (!opera(o.galpon_id)) fail('Solo el galpón de entrega o Administración reciben esta orden');
      if (o.estado !== 'enviada') fail('La orden ya fue recibida o está anulada');
      const mine = C().ocitems.filter((i) => i.oc_id === id);
      for (const i of mine) { const x = items.find((y) => y.id === i.id); if (!x || x.cantidad_recibida === '' || x.cantidad_recibida == null || isNaN(Number(x.cantidad_recibida))) fail('Falta cargar la cantidad recibida de algún renglón'); }
      let dif = 0;
      for (const i of mine) {
        const x = items.find((y) => y.id === i.id);
        i.cantidad_recibida = Number(x.cantidad_recibida); i.obs = x.obs || '';
        if (i.cantidad_recibida !== i.cantidad) dif++;
        if (!i.pedido_item_id) continue;
        const pi = C().pitems.find((y) => y.id === i.pedido_item_id); const p = pedidoDe(pi);
        if (i.cantidad_recibida <= 0) { pi.estado = 'pendiente'; pi.motivo = 'No llegó en ' + lbl('OC', o.numero); i.pedido_item_id = null; }
        else {
          pi.estado = p.location_id === o.galpon_id ? 'recibido' : 'en_galpon'; pi.cantidad = i.cantidad_recibida;
          if (i.cantidad_recibida < i.cantidad) C().pitems.push({ id: uid(), pedido_id: p.id, insumo_id: pi.insumo_id, descripcion: pi.descripcion, unidad: pi.unidad, cantidad: i.cantidad - i.cantidad_recibida, obs: '', estado: 'pendiente', motivo: 'Faltó en ' + lbl('OC', o.numero) });
        }
        estadoPedido(p.id);
        ev('pedido', p.id, lbl('P', p.numero), o.galpon_id, p.location_id, i.cantidad_recibida <= 0 ? 'no_llego' : p.location_id === o.galpon_id ? 'recibido' : 'en_galpon', lbl('OC', o.numero));
      }
      Object.assign(o, { estado: dif ? 'con_diferencias' : 'recibida', recibida_at: now(), recibida_por: me().id, obs_recepcion: obs || '' });
      if (nro) Object.assign(o, { nro_factura: nro, monto_factura: monto ?? o.monto_factura, facturada_at: o.facturada_at || now() });
      save(ev('oc', id, lbl('OC', o.numero), o.galpon_id, null, o.estado, dif ? dif + ' renglones con diferencia' : 'Todo OK'));
      return o.estado;
    },
    async facturarOrden(id, nro, monto) {
      const o = C().ocs.find((x) => x.id === id);
      if (me().rol !== 'admin') fail('Solo Administración carga facturas');
      Object.assign(o, { nro_factura: nro || null, monto_factura: monto, facturada_at: now() });
      save(ev('oc', id, lbl('OC', o.numero), o.galpon_id, null, 'facturada', 'Factura ' + (nro || '')));
    },

    // ---- despachos
    async listDespachos({ desde, hasta } = {}) {
      return clone(C().despachos.filter((d) => (opera(d.galpon_id) || d.destino_id === me().location_id) && (!desde || d.despachado_at.slice(0, 10) >= desde) && (!hasta || d.despachado_at.slice(0, 10) <= hasta))
        .map((d) => ({ ...d, items: C().ditems.filter((i) => i.despacho_id === d.id) })).sort((a, b) => b.numero - a.numero));
    },
    async getDespacho(id) {
      const d = C().despachos.find((x) => x.id === id);
      if (!d || !(opera(d.galpon_id) || d.destino_id === me().location_id)) return null;
      return clone({ ...d, items: C().ditems.filter((i) => i.despacho_id === id), eventos: C().eventos.filter((e) => e.doc === 'despacho' && e.doc_id === id) });
    },
    async crearDespacho({ galpon_id, destino_id, entregado_por, obs, items }) {
      if (!opera(galpon_id)) fail('Solo el galpón o Administración despachan');
      const its = items.filter((i) => Number(i.cantidad) > 0);
      if (!its.length) fail('El despacho no tiene insumos');
      for (const x of its) {
        if (!x.pedido_item_id) continue;
        const pi = C().pitems.find((i) => i.id === x.pedido_item_id); const p = pedidoDe(pi);
        if (pi.estado !== 'en_galpon' || p.location_id !== destino_id || p.galpon_id !== galpon_id) fail('Algún insumo no está en el galpón o es de otra sede: actualizá la pantalla');
      }
      const d = { id: uid(), numero: C().n.D++, galpon_id, destino_id, estado: 'en_transito', entregado_por: entregado_por || '', obs: obs || '', obs_recepcion: '', despachado_por: me().id, despachado_at: now(), recibido_at: null };
      C().despachos.push(d);
      const peds = new Set();
      for (const x of its) {
        const pi = x.pedido_item_id ? C().pitems.find((i) => i.id === x.pedido_item_id) : null;
        C().ditems.push({ id: uid(), despacho_id: d.id, pedido_item_id: pi?.id || null, insumo_id: x.insumo_id || pi?.insumo_id || null, descripcion: x.descripcion || pi?.descripcion || null, unidad: x.unidad || pi?.unidad, cantidad_enviada: Number(x.cantidad), cantidad_recibida: null, obs: '' });
        if (pi) { pi.estado = 'despachado'; peds.add(pedidoDe(pi)); }
      }
      for (const p of peds) { estadoPedido(p.id); ev('pedido', p.id, lbl('P', p.numero), galpon_id, destino_id, 'despachado', 'En ' + lbl('D', d.numero)); }
      save(ev('despacho', d.id, lbl('D', d.numero), galpon_id, destino_id, 'despachado', its.length + ' insumos'));
      return d.id;
    },
    async recibirDespacho(id, items, obs) {
      const d = C().despachos.find((x) => x.id === id);
      if (!(me().rol === 'admin' || d.destino_id === me().location_id)) fail('Solo la sede destino recibe este despacho');
      if (d.estado !== 'en_transito') fail('El despacho ya fue recibido o está anulado');
      const mine = C().ditems.filter((i) => i.despacho_id === id);
      for (const i of mine) { const x = items.find((y) => y.id === i.id); if (!x || x.cantidad_recibida === '' || x.cantidad_recibida == null || isNaN(Number(x.cantidad_recibida))) fail('Falta cargar la cantidad recibida de algún insumo'); }
      let dif = 0; const peds = new Set();
      for (const i of mine) {
        const x = items.find((y) => y.id === i.id);
        i.cantidad_recibida = Number(x.cantidad_recibida); i.obs = x.obs || '';
        if (i.cantidad_recibida !== i.cantidad_enviada) dif++;
        if (i.pedido_item_id) { const pi = C().pitems.find((y) => y.id === i.pedido_item_id); pi.estado = 'recibido'; peds.add(pedidoDe(pi)); }
      }
      Object.assign(d, { estado: dif ? 'con_diferencias' : 'recibido', recibido_at: now(), recibido_por: me().id, obs_recepcion: obs || '' });
      for (const p of peds) { estadoPedido(p.id); ev('pedido', p.id, lbl('P', p.numero), d.galpon_id, d.destino_id, 'recibido', lbl('D', d.numero)); }
      save(ev('despacho', id, lbl('D', d.numero), d.galpon_id, d.destino_id, d.estado, dif ? dif + ' insumos con diferencia' : 'Todo OK'));
      return d.estado;
    },
    async anularDespacho(id, motivo) {
      const d = C().despachos.find((x) => x.id === id);
      if (!opera(d.galpon_id)) fail('No tenés permiso');
      if (d.estado !== 'en_transito') fail('Solo se anula un despacho que todavía no se recibió');
      d.estado = 'anulado'; d.obs = [d.obs, 'Anulado: ' + motivo].filter(Boolean).join(' · ');
      for (const x of C().ditems.filter((i) => i.despacho_id === id && i.pedido_item_id)) { const pi = C().pitems.find((i) => i.id === x.pedido_item_id); pi.estado = 'en_galpon'; estadoPedido(pi.pedido_id); }
      save(ev('despacho', id, lbl('D', d.numero), d.galpon_id, d.destino_id, 'anulado', motivo));
    },
    async listEventosCompras(limit = 30) {
      return clone(C().eventos.filter((e) => opera(e.galpon_id) || (e.location_id && e.location_id === me().location_id)).sort((a, b) => b.id - a.id).slice(0, limit));
    },
  };
}
