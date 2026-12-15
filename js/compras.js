// ======================================================================
//  Módulo COMPRAS centralizadas
//  Sede pide → Administración compra (OC por proveedor + razón social, entrega
//  en el galpón) → galpón recibe → galpón despacha → sede controla recepción.
// ======================================================================
let h, db, me;
let $, $$, esc, toast, err, modalForm, fmtN, fmtQ, fmt$, fmtFH, fmtD, hoy, haceDias, okFecha, hace, parseQty, qtyOk, downloadXLSX, S;

export function initCompras(ctx) {
  h = ctx;
  ({ $, $$, esc, toast, err, modalForm, fmtN, fmtQ, fmt$, fmtFH, fmtD, hoy, haceDias, okFecha, hace, parseQty, qtyOk, downloadXLSX, S } = ctx);
}

// ---------------------------------------------------------------- datos
const cache = { m: null };
export function invalidarCompras() { cache.m = null; }
async function M() {
  if (!cache.m) {
    const [insumos, proveedores, razones] = await Promise.all([db.listInsumos(), db.listProveedores(), db.listRazones()]);
    cache.m = { insumos, proveedores, razones, ins: new Map(insumos.map((i) => [i.id, i])), prov: new Map(proveedores.map((p) => [p.id, p])), rs: new Map(razones.map((r) => [r.id, r])) };
  }
  return cache.m;
}
const locs = () => h.locs();
const loc = (id) => locs().find((l) => l.id === id);
const locName = (id) => loc(id)?.nombre || '—';
const corto = (id) => locName(id).replace(/\s*\(.*\)\s*$/, '');
const galpones = () => [...new Set(locs().filter((l) => l.galpon_id && l.activo !== false).map((l) => l.galpon_id))].map(loc).filter(Boolean);
const esGalpon = (id) => galpones().some((g) => g.id === id);
const sedesCompra = () => locs().filter((l) => l.galpon_id && l.activo !== false && l.tipo !== 'galpon');
const sedesDe = (g) => sedesCompra().filter((l) => l.galpon_id === g);
const lbl = (p, n) => p + '-' + String(n).padStart(4, '0');
const qtxt = (n) => fmtQ(n);
const itemNombre = (i, m) => (i.insumo_id ? m.ins.get(i.insumo_id)?.nombre || '(insumo eliminado)' : i.descripcion);
const itemUnidad = (i, m) => i.unidad || m.ins.get(i.insumo_id)?.unidad || '';
const provName = (id, m) => (id ? m.prov.get(id)?.nombre || '—' : 'Sin proveedor');
const rsDe = (locId, m) => m.rs.get(loc(locId)?.razon_social_id);

const can = {
  admin: () => me.rol === 'admin',
  operaGalpon: (g) => me.rol === 'admin' || (['galpon', 'obrador'].includes(me.rol) && me.location_id === g),
  esOperador: () => me.rol === 'admin' || (['galpon', 'obrador'].includes(me.rol) && esGalpon(me.location_id)),
  pedir: () => me.rol === 'admin' || (['local', 'obrador'].includes(me.rol) && !!loc(me.location_id)?.galpon_id),
};
const misGalpones = () => (me.rol === 'admin' ? galpones() : galpones().filter((g) => g.id === me.location_id));

// ---------------------------------------------------------------- estados
const EST_PED = { pendiente: ['Pendiente', 'amber'], en_proceso: ['En proceso', 'blue'], completo: ['Completo', 'green'], cancelado: ['Cancelado', 'muted'] };
const EST_ITEM = { pendiente: ['Por comprar', 'amber'], comprado: ['Comprado · esperando proveedor', 'blue'], en_galpon: ['En el galpón', 'blue'], despachado: ['En camino', 'amber'], recibido: ['Recibido', 'green'], rechazado: ['Rechazado', 'muted'] };
const EST_OC = { enviada: ['Esperando entrega', 'amber'], recibida: ['Recibida', 'green'], con_diferencias: ['Recibida con diferencias', 'red'], anulada: ['Anulada', 'muted'] };
const EST_DES = { en_transito: ['En camino', 'amber'], recibido: ['Recibido', 'green'], con_diferencias: ['Recibido con diferencias', 'red'], anulado: ['Anulado', 'muted'] };
const bdg = (map, k) => { const [l, c] = map[k] || [k, 'gray']; return `<span class="badge b-${c}">${esc(l)}</span>`; };
const EVT = {
  pedido: ['Pedido nuevo', '🛒', 'blue'], cancelado: ['Pedido cancelado', '✕', 'gray'], rechazado: ['Renglón rechazado', '✕', 'gray'], stock: ['Sale del stock del galpón', '📦', 'blue'],
  comprado: ['Comprado', '🧾', 'blue'], oc_creada: ['Orden de compra generada', '🧾', 'blue'], anulada: ['Anulada', '✕', 'gray'], facturada: ['Factura cargada', '$', 'green'],
  recibida: ['Recibida en el galpón', '✓', 'green'], en_galpon: ['Llegó al galpón', '📦', 'blue'], no_llego: ['No llegó del proveedor', '!', 'red'],
  despachado: ['Despachado', '🚚', 'amber'], recibido: ['Recibido', '✓', 'green'], con_diferencias: ['Recibido con diferencias', '±', 'red'], anulado: ['Anulado', '✕', 'gray'],
};
const docHref = (e) => '#/compras/' + ({ pedido: 'pedidos', oc: 'ordenes', despacho: 'despachos' }[e.doc]) + '/' + e.doc_id;

// ---------------------------------------------------------------- navegación
export function comprasNav() {
  db = h.db(); me = h.me();
  if (!me) return [];
  const items = [['compras', '🛒', 'Compras']];
  if (can.pedir()) items.push(['compras/pedir', '+', 'Pedir insumos']);
  if (can.admin()) items.push(['compras/comprar', '🧾', 'Comprar']);
  if (can.esOperador()) items.push(['compras/despachar', '🚚', 'Despachar']);
  if (can.admin()) items.push(['compras/catalogo', '▦', 'Catálogo de insumos']);
  return items;
}
export function setComprasUser(dbx, mex) { db = dbx; me = mex; }

function subnav(active) {
  const t = [['compras', 'Tablero'], ['compras/pedidos', 'Pedidos']];
  if (can.esOperador()) t.push(['compras/ordenes', 'Órdenes de compra']);
  t.push(['compras/despachos', 'Despachos']);
  return `<div class="tabs no-print">${t.map(([href, l]) => `<button onclick="location.hash='#/${href}'" class="${active === href ? 'active' : ''}">${l}</button>`).join('')}</div>`;
}
const segGalpon = (sel, id = 'seg-g') => (misGalpones().length > 1 ? `<div class="seg" id="${id}">${misGalpones().map((g) => `<button data-g="${g.id}" class="${sel === g.id ? 'on' : ''}">${esc(g.nombre)} <span class="small">→ ${esc(sedesDe(g.id).filter((s) => s.id !== g.id).map((s) => corto(s.id)).join(', ') || '—')}</span></button>`).join('')}</div>` : '');
const bindSeg = (key, redraw, id = 'seg-g') => $$(`#${id} [data-g]`).forEach((b) => (b.onclick = () => { S[key] = b.dataset.g; redraw(); }));

export async function comprasRoute(path, v) {
  db = h.db(); me = h.me();
  if (!path.startsWith('compras')) return false;
  const p = path.split('/');
  if (path === 'compras') await viewTablero(v);
  else if (path === 'compras/pedir') await viewPedir(v);
  else if (path === 'compras/comprar') await viewComprar(v);
  else if (path === 'compras/despachar') await viewDespachar(v);
  else if (path === 'compras/catalogo') await viewCatalogo(v);
  else if (path === 'compras/pedidos') await viewListaPedidos(v);
  else if (path === 'compras/ordenes') await viewListaOrdenes(v);
  else if (path === 'compras/despachos') await viewListaDespachos(v);
  else if (p[1] === 'pedidos' && p[2]) await viewPedido(v, p[2]);
  else if (p[1] === 'ordenes' && p[2]) await viewOrden(v, p[2]);
  else if (p[1] === 'despachos' && p[2]) await viewDespacho(v, p[2]);
  else v.innerHTML = '<div class="empty">Página no encontrada</div>';
  return true;
}

export function comprasOnLive(evt) {
  if (evt.tipo === 'maestros' || evt.tipo === 'reset') invalidarCompras();
  if (!evt.compras) return false;
  const e = EVT[evt.tipo];
  const quien = evt.location_id ? ' · ' + corto(evt.location_id) : '';
  toast(`${evt.doc_label}: ${e ? e[0] : evt.tipo}${quien}${evt.usuario_nombre ? ' · ' + evt.usuario_nombre : ''}`, { onClick: () => (location.hash = docHref(evt)) });
  return true;
}

// ---------------------------------------------------------------- tablero
async function viewTablero(v) {
  const draw = async () => {
    const m = await M();
    const op = can.esOperador();
    const desde = haceDias(60);
    const [peds, desps, evs, pend, ocs] = await Promise.all([
      db.listPedidos({ desde }), db.listDespachos({ desde }), db.listEventosCompras(25),
      op ? db.listPendientes() : [], op ? db.listOrdenes({ desde }) : [],
    ]);
    const mios = peds.filter((p) => p.location_id === me.location_id);
    const enCamino = desps.filter((d) => d.estado === 'en_transito' && d.destino_id === me.location_id);
    const gsel = S.cgTab || '';
    const enG = (gid) => !gsel || gid === gsel;
    const porComprar = pend.filter((i) => i.estado === 'pendiente' && enG(i.pedido.galpon_id));
    const paraDesp = pend.filter((i) => i.estado === 'en_galpon' && i.pedido.location_id !== i.pedido.galpon_id && enG(i.pedido.galpon_id));
    const ocAbiertas = ocs.filter((o) => o.estado === 'enviada' && enG(o.galpon_id));
    const desTrans = desps.filter((d) => d.estado === 'en_transito' && enG(d.galpon_id) && can.operaGalpon(d.galpon_id));
    const porProv = Object.entries(porComprar.reduce((acc, i) => { const k = m.ins.get(i.insumo_id)?.proveedor_id || ''; (acc[k] ||= []).push(i); return acc; }, {})).sort((a, b) => b[1].length - a[1].length);
    const porSede = Object.entries(paraDesp.reduce((acc, i) => { (acc[i.pedido.location_id] ||= []).push(i); return acc; }, {}));

    v.innerHTML = `
      <div class="page-head"><div><h1>Compras</h1><p>${me.rol === 'admin' ? 'Todas las sedes · Rosario por el Galpón de Logística, Buenos Aires por Palermo' : esc(locName(me.location_id))} · se actualiza solo</p></div>
      <div class="btn-row">${can.pedir() ? '<a class="btn primary" href="#/compras/pedir">+ Pedir insumos</a>' : ''}${can.admin() ? '<a class="btn" href="#/compras/comprar">🧾 Comprar</a>' : ''}${op ? '<a class="btn" href="#/compras/despachar">🚚 Despachar</a>' : ''}</div></div>
      ${subnav('compras')}
      ${enCamino.length ? `<div class="callout"><span>🚚 Tenés ${enCamino.length} despacho${enCamino.length > 1 ? 's' : ''} de insumos en camino</span><a class="btn" href="#/compras/despachos/${enCamino[0].id}">Controlar recepción</a></div>` : ''}
      ${op ? `
        ${me.rol === 'admin' && galpones().length > 1 ? `<div class="seg" id="seg-tab" style="margin-bottom:12px"><button data-g="" class="${!gsel ? 'on' : ''}">Todos los galpones</button>${galpones().map((g) => `<button data-g="${g.id}" class="${gsel === g.id ? 'on' : ''}">${esc(g.nombre)}</button>`).join('')}</div>` : ''}
        <div class="kpis">
          <div class="card kpi ${porComprar.length ? 'warn' : ''}"><a href="#/compras/comprar" style="color:inherit"><div class="label">Por comprar</div><div class="value">${porComprar.length}</div><div class="sub">renglones pedidos por las sedes</div></a></div>
          <div class="card kpi"><a href="#/compras/ordenes" style="color:inherit"><div class="label">Esperando proveedor</div><div class="value" style="color:var(--blue)">${ocAbiertas.length}</div><div class="sub">órdenes de compra sin recibir</div></a></div>
          <div class="card kpi ${paraDesp.length ? 'warn' : ''}"><a href="#/compras/despachar" style="color:inherit"><div class="label">En galpón para despachar</div><div class="value">${paraDesp.length}</div><div class="sub">renglones listos para salir</div></a></div>
          <div class="card kpi"><a href="#/compras/despachos" style="color:inherit"><div class="label">Despachos en camino</div><div class="value">${desTrans.length}</div><div class="sub">la sede todavía no los recibió</div></a></div>
        </div>
        <div class="grid cols-2" style="margin-bottom:16px">
          <section class="card"><div class="card-head"><h2>Por comprar, por proveedor</h2>${can.admin() ? '<a class="small" href="#/compras/comprar">Ir a comprar</a>' : ''}</div>
            <div class="list">${porProv.length ? porProv.slice(0, 10).map(([pid, its]) => `<div class="list-item"><div class="main"><div class="title">${esc(provName(pid, m))}</div><div class="small muted">${[...new Set(its.map((i) => corto(i.pedido.location_id)))].join(', ')}</div></div><span class="badge b-amber">${its.length}</span></div>`).join('') : '<div class="empty">No hay nada pendiente de comprar</div>'}</div></section>
          <section class="card"><div class="card-head"><h2>Para despachar, por sede</h2><a class="small" href="#/compras/despachar">Ir a despachar</a></div>
            <div class="list">${porSede.length ? porSede.map(([sid, its]) => `<div class="list-item"><div class="main"><div class="title">${esc(locName(sid))}</div><div class="small muted">desde ${esc(locName(its[0].pedido.galpon_id))}</div></div><span class="badge b-blue">${its.length}</span></div>`).join('') : '<div class="empty">No hay insumos esperando en el galpón</div>'}</div></section>
        </div>
        ${ocAbiertas.length ? `<section class="card" style="margin-bottom:16px"><div class="card-head"><h2>Órdenes esperando entrega del proveedor</h2><a class="small" href="#/compras/ordenes">Ver todas</a></div>
          <div class="list">${ocAbiertas.slice(0, 8).map((o) => `<a class="list-item" href="#/compras/ordenes/${o.id}" style="color:inherit"><div class="main"><div class="title">${lbl('OC', o.numero)} · ${esc(provName(o.proveedor_id, m))}</div><div class="small muted">${esc(m.rs.get(o.razon_social_id)?.nombre || 'Sin razón social')} · entrega en ${esc(locName(o.galpon_id))}${o.fecha_entrega ? ' · para el ' + fmtD(o.fecha_entrega) : ''} · ${o.items.length} renglones</div></div>${can.operaGalpon(o.galpon_id) ? '<span class="btn sm primary">Recibir</span>' : ''}</a>`).join('')}</div></section>` : ''}` : ''}
      <div class="grid cols-2">
        ${can.pedir() && me.rol !== 'admin' ? `<section class="card"><div class="card-head"><h2>Mis pedidos</h2><a class="small" href="#/compras/pedidos">Ver todos</a></div>
          <div class="list">${mios.length ? mios.slice(0, 8).map((p) => itemPedido(p)).join('') : '<div class="empty">Todavía no hiciste pedidos. <a href="#/compras/pedir">Pedir insumos</a></div>'}</div></section>` : ''}
        ${me.rol === 'admin' ? `<section class="card"><div class="card-head"><h2>Últimos pedidos de las sedes</h2><a class="small" href="#/compras/pedidos">Ver todos</a></div>
          <div class="list">${peds.length ? peds.filter((p) => enG(p.galpon_id)).slice(0, 8).map((p) => itemPedido(p, true)).join('') : '<div class="empty">Sin pedidos todavía</div>'}</div></section>` : ''}
        <section class="card"><div class="card-head"><h2>Actividad</h2><span class="live">En vivo</span></div>
          <div>${evs.length ? evs.map((e) => { const x = EVT[e.tipo] || [e.tipo, '•', 'gray']; return `<a class="feed-item" href="${docHref(e)}" style="color:inherit"><div class="feed-dot b-${x[2]}">${x[1]}</div><div><div><b>${esc(e.doc_label)}</b> ${esc(x[0])}${e.location_id ? ' · ' + esc(corto(e.location_id)) : ''}${e.detalle ? ` <span class="muted">· ${esc(e.detalle)}</span>` : ''}</div><div class="small muted">${esc(e.usuario_nombre || '')} · <span data-ago="${e.created_at}">${hace(e.created_at)}</span></div></div></a>`; }).join('') : '<div class="empty">Sin actividad todavía</div>'}</div></section>
      </div>`;
    $$('#seg-tab [data-g]').forEach((b) => (b.onclick = () => { S.cgTab = b.dataset.g; draw(); }));
  };
  await draw();
  S.refresh = draw;
}
function itemPedido(p, conSede) {
  const its = p.items.filter((i) => i.estado !== 'rechazado');
  const ok = its.filter((i) => i.estado === 'recibido').length;
  return `<a class="list-item" href="#/compras/pedidos/${p.id}" style="color:inherit"><div class="main"><div class="title">${lbl('P', p.numero)}${conSede ? ' · ' + esc(locName(p.location_id)) : ''}</div>
    <div class="small muted">${fmtFH(p.creado_at)} · ${its.length} insumos${its.length ? ` · ${ok}/${its.length} recibidos` : ''}${p.fecha_necesaria ? ' · para el ' + fmtD(p.fecha_necesaria) : ''}</div></div>${bdg(EST_PED, p.estado)}</a>`;
}

// ---------------------------------------------------------------- pedir insumos
async function viewPedir(v) {
  if (!can.pedir()) { v.innerHTML = '<div class="empty">Tu usuario no pide insumos. Si tendría que hacerlo, pedile a Administración que le asigne la sede.</div>'; return; }
  const m = await M();
  const sedes = me.rol === 'admin' ? sedesCompra() : [loc(me.location_id)];
  const st = S.pedir || (S.pedir = { loc: sedes[0]?.id, q: '', modo: 'frec' });
  if (!sedes.some((s) => s.id === st.loc)) st.loc = sedes[0]?.id;
  const KEY = () => 'compras_pedido_' + st.loc;
  const cargar = () => { try { return JSON.parse(localStorage.getItem(KEY())) || {}; } catch { return {}; } };
  let dr = Object.assign({ cant: {}, extras: [], fecha: '', notas: '' }, cargar());
  const guardar = () => { try { localStorage.setItem(KEY(), JSON.stringify(dr)); } catch {} };
  const sede = () => loc(st.loc);
  const catalogo = () => m.insumos.filter((i) => i.galpon_id === sede()?.galpon_id && i.activo !== false);
  const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  v.innerHTML = `
    <div class="page-head"><div><h1>Pedir insumos</h1><p>Cargá lo que necesitás. Administración lo compra con la razón social de tu sede y te llega desde ${esc(locName(sede()?.galpon_id))}.</p></div></div>
    ${subnav('')}
    ${me.rol === 'admin' ? `<div class="filters card card-pad"><label class="field"><span>Sede que pide</span><select id="p-loc">${sedes.map((s) => `<option value="${s.id}" ${s.id === st.loc ? 'selected' : ''}>${esc(s.nombre)}</option>`).join('')}</select></label></div>` : ''}
    <div class="filters card card-pad">
      <label class="field" style="flex:1;min-width:200px"><span>Buscar insumo</span><input id="p-q" value="${esc(st.q)}" placeholder="Ej: harina, guantes, palta…"></label>
      <div class="seg" id="p-modo"><button data-m="frec" class="${st.modo === 'frec' ? 'on' : ''}">Pedido frecuente</button><button data-m="todos" class="${st.modo === 'todos' ? 'on' : ''}">Todo el catálogo</button><button data-m="cargados" class="${st.modo === 'cargados' ? 'on' : ''}">Lo que ya cargué</button></div>
    </div>
    <div class="card"><div class="table-wrap" id="p-tbl"></div></div>
    <section class="card" style="margin-top:16px"><div class="card-head"><h2>Algo que no está en la lista</h2><button class="btn sm" id="p-add">+ Agregar renglón</button></div><div id="p-extras"></div></section>
    <div class="card card-pad sticky-foot" style="margin-top:16px"><span id="p-count" class="muted"></span><div class="btn-row"><button class="btn" id="p-clear">Vaciar</button><button class="btn primary big" id="p-send">Revisar y enviar pedido</button></div></div>`;

  const cargados = () => Object.entries(dr.cant).filter(([, q]) => qtyOk(q));
  const count = () => { const n = cargados().length + dr.extras.filter((x) => x.descripcion.trim() && qtyOk(x.cantidad)).length; $('#p-count').innerHTML = n ? `<b>${n}</b> insumo${n > 1 ? 's' : ''} en el pedido` : 'Todavía no cargaste nada'; };
  const drawTbl = () => {
    const q = norm(st.q.trim());
    let rows = catalogo();
    if (q) rows = rows.filter((i) => norm(i.nombre).includes(q) || norm(provName(i.proveedor_id, m)).includes(q));
    else if (st.modo === 'frec') rows = rows.filter((i) => i.frecuente || qtyOk(dr.cant[i.id]));
    else if (st.modo === 'cargados') rows = rows.filter((i) => qtyOk(dr.cant[i.id]));
    const grupos = Object.entries(rows.reduce((acc, i) => { (acc[provName(i.proveedor_id, m)] ||= []).push(i); return acc; }, {})).sort(([a], [b]) => (a === 'Sin proveedor') - (b === 'Sin proveedor') || a.localeCompare(b));
    $('#p-tbl').innerHTML = rows.length ? `<table><thead><tr><th>Insumo</th><th>Unidad</th><th class="num">Cantidad</th></tr></thead><tbody>${grupos.map(([pn, its]) => `<tr class="sec"><td colspan="3">${esc(pn)}</td></tr>${its.sort((a, b) => a.nombre.localeCompare(b.nombre)).map((i) => `<tr><td>${esc(i.nombre)}${i.notas ? ` <span class="small muted">· ${esc(i.notas)}</span>` : ''}</td><td class="small muted">${esc(i.unidad)}</td><td class="num"><input class="qty ${qtyOk(dr.cant[i.id]) ? 'okv' : ''}" data-i="${i.id}" inputmode="decimal" value="${esc(dr.cant[i.id] || '')}" placeholder="0"></td></tr>`).join('')}`).join('')}</tbody></table>`
      : `<div class="empty">${q ? 'No hay insumos con ese nombre. Agregalo abajo en "Algo que no está en la lista".' : st.modo === 'cargados' ? 'Todavía no cargaste nada' : 'El catálogo de esta sede está vacío'}</div>`;
    $$('#p-tbl [data-i]').forEach((inp) => (inp.oninput = () => {
      const val = inp.value.trim();
      if (val) dr.cant[inp.dataset.i] = val; else delete dr.cant[inp.dataset.i];
      inp.classList.toggle('okv', qtyOk(val)); inp.classList.toggle('dif', !!val && !qtyOk(val));
      guardar(); count();
    }));
  };
  const drawExtras = () => {
    $('#p-extras').innerHTML = dr.extras.length ? `<table><thead><tr><th>Descripción</th><th>Unidad</th><th class="num">Cantidad</th><th></th></tr></thead><tbody>${dr.extras.map((x, k) => `<tr><td><input data-x="${k}" data-f="descripcion" value="${esc(x.descripcion)}" placeholder="Qué necesitás" style="width:100%"></td><td><input data-x="${k}" data-f="unidad" value="${esc(x.unidad)}" placeholder="kg, u, caja…" style="width:100px"></td><td class="num"><input class="qty" data-x="${k}" data-f="cantidad" value="${esc(x.cantidad)}" inputmode="decimal"></td><td class="num"><button class="btn sm danger" data-del="${k}">Quitar</button></td></tr>`).join('')}</tbody></table>`
      : '<div class="empty small">Si necesitás algo que no figura en el catálogo, agregalo acá y Administración lo suma.</div>';
    $$('#p-extras [data-x]').forEach((inp) => (inp.oninput = () => { dr.extras[inp.dataset.x][inp.dataset.f] = inp.value; guardar(); count(); }));
    $$('#p-extras [data-del]').forEach((b) => (b.onclick = () => { dr.extras.splice(Number(b.dataset.del), 1); guardar(); drawExtras(); count(); }));
  };
  drawTbl(); drawExtras(); count();
  $('#p-q').oninput = (e) => { st.q = e.target.value; drawTbl(); };
  $$('#p-modo [data-m]').forEach((b) => (b.onclick = () => { st.modo = b.dataset.m; $$('#p-modo button').forEach((x) => x.classList.toggle('on', x === b)); drawTbl(); }));
  if ($('#p-loc')) $('#p-loc').onchange = (e) => { st.loc = e.target.value; viewPedir(v); };
  $('#p-add').onclick = () => { dr.extras.push({ descripcion: '', unidad: '', cantidad: '' }); guardar(); drawExtras(); $(`#p-extras [data-x="${dr.extras.length - 1}"]`)?.focus(); };
  $('#p-clear').onclick = () => { if (!confirm('¿Vaciar el pedido que estabas cargando?')) return; dr = { cant: {}, extras: [], fecha: '', notas: '' }; guardar(); drawTbl(); drawExtras(); count(); };
  $('#p-send').onclick = async () => {
    const malos = Object.values(dr.cant).filter((q) => !qtyOk(q)).length + dr.extras.filter((x) => x.descripcion.trim() && x.cantidad && !qtyOk(x.cantidad)).length;
    if (malos) return toast('Hay cantidades que no se entienden (marcadas en rojo). Usá números como 2, 1,5 o 1/2.', { err: true });
    const items = [
      ...cargados().map(([id, q]) => ({ insumo_id: id, cantidad: parseQty(q), unidad: m.ins.get(id)?.unidad })),
      ...dr.extras.filter((x) => x.descripcion.trim() && qtyOk(x.cantidad)).map((x) => ({ descripcion: x.descripcion.trim(), unidad: x.unidad.trim() || 'u', cantidad: parseQty(x.cantidad) })),
    ];
    if (!items.length) return toast('Cargá al menos un insumo', { err: true });
    const lista = items.map((i) => `<tr><td>${esc(i.insumo_id ? m.ins.get(i.insumo_id)?.nombre : i.descripcion)}</td><td class="num">${qtxt(i.cantidad)} ${esc(i.unidad || '')}</td></tr>`).join('');
    const r = await modalForm({ title: `Pedido de ${sede().nombre}`, submit: 'Enviar pedido',
      html: `<div class="table-wrap" style="max-height:40vh;overflow:auto"><table><tbody>${lista}</tbody></table></div>`,
      fields: [{ name: 'fecha', label: 'Para cuándo lo necesitás (opcional)', type: 'date', value: dr.fecha }, { name: 'notas', label: 'Comentarios para Administración (opcional)', type: 'textarea', value: dr.notas }] });
    if (!r) return;
    try {
      const id = await db.crearPedido({ location_id: st.loc, fecha_necesaria: r.fecha || null, notas: r.notas || '', items });
      localStorage.removeItem(KEY());
      toast('Pedido enviado a Administración');
      location.hash = '#/compras/pedidos/' + id;
    } catch (e) { err(e); }
  };
}

// ---------------------------------------------------------------- listados
function filtrosBase(key, extra = {}) {
  const f = S[key] || (S[key] = { desde: haceDias(30), hasta: hoy(), ...extra });
  if (!okFecha(f.desde)) f.desde = haceDias(30);
  if (!okFecha(f.hasta)) f.hasta = hoy();
  return f;
}
const fechasHTML = (f) => `<label class="field"><span>Desde</span><input type="date" id="f-desde" value="${f.desde}"></label><label class="field"><span>Hasta</span><input type="date" id="f-hasta" value="${f.hasta}"></label>`;
function bindFiltros(f, draw, ids) {
  for (const [id, key] of ids) { const el = $(id); if (el) el.oninput = () => { if (el.type === 'date' && !okFecha(el.value)) return; f[key] = el.value; draw(); }; }
}

async function viewListaPedidos(v) {
  const m = await M();
  const f = filtrosBase('cpF', { sede: '', estado: '' });
  const sedes = me.rol === 'admin' ? sedesCompra() : can.esOperador() ? sedesDe(me.location_id) : [];
  v.innerHTML = `<div class="page-head"><div><h1>Pedidos de insumos</h1><p>Lo que pidió cada sede y en qué quedó cada renglón</p></div><div class="btn-row">${can.pedir() ? '<a class="btn primary" href="#/compras/pedir">+ Pedir insumos</a>' : ''}<button class="btn" id="xls">Exportar Excel</button></div></div>
    ${subnav('compras/pedidos')}
    <div class="filters card card-pad">${fechasHTML(f)}
      ${sedes.length > 1 ? `<label class="field"><span>Sede</span><select id="f-sede"><option value="">Todas</option>${sedes.map((s) => `<option value="${s.id}" ${f.sede === s.id ? 'selected' : ''}>${esc(s.nombre)}</option>`).join('')}</select></label>` : ''}
      <label class="field"><span>Estado</span><select id="f-estado"><option value="">Todos</option>${Object.entries(EST_PED).map(([k, [l]]) => `<option value="${k}" ${f.estado === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
    <div class="card"><div class="table-wrap" id="tbl"></div></div>`;
  let rows = [];
  const draw = async () => {
    rows = (await db.listPedidos(f)).filter((p) => (!f.sede || p.location_id === f.sede) && (!f.estado || p.estado === f.estado));
    const cuenta = (p, e) => p.items.filter((i) => i.estado === e).length;
    $('#tbl').innerHTML = rows.length ? `<table><thead><tr><th>N°</th><th>Fecha</th><th>Sede</th><th>Galpón</th><th class="num">Insumos</th><th class="num">Por comprar</th><th class="num">En galpón / camino</th><th class="num">Recibidos</th><th>Para el</th><th>Estado</th></tr></thead>
      <tbody>${rows.map((p) => `<tr class="click" data-id="${p.id}"><td><b>${lbl('P', p.numero)}</b></td><td class="small nowrap">${fmtFH(p.creado_at)}</td><td>${esc(locName(p.location_id))}</td><td class="small">${esc(locName(p.galpon_id))}</td><td class="num">${p.items.filter((i) => i.estado !== 'rechazado').length}</td><td class="num">${cuenta(p, 'pendiente') || '—'}</td><td class="num">${cuenta(p, 'comprado') + cuenta(p, 'en_galpon') + cuenta(p, 'despachado') || '—'}</td><td class="num">${cuenta(p, 'recibido') || '—'}</td><td class="small">${fmtD(p.fecha_necesaria)}</td><td>${bdg(EST_PED, p.estado)}</td></tr>`).join('')}</tbody></table>`
      : '<div class="empty">No hay pedidos con estos filtros</div>';
    $$('#tbl tr[data-id]').forEach((tr) => (tr.onclick = () => (location.hash = '#/compras/pedidos/' + tr.dataset.id)));
  };
  bindFiltros(f, draw, [['#f-desde', 'desde'], ['#f-hasta', 'hasta'], ['#f-sede', 'sede'], ['#f-estado', 'estado']]);
  $('#xls').onclick = () => downloadXLSX('pedidos-insumos.xlsx', { Renglones: [['Pedido', 'Fecha', 'Sede', 'Galpón', 'Insumo', 'Proveedor', 'Unidad', 'Cantidad', 'Estado', 'Motivo'],
    ...rows.flatMap((p) => p.items.map((i) => [lbl('P', p.numero), fmtFH(p.creado_at), locName(p.location_id), locName(p.galpon_id), itemNombre(i, m), provName(m.ins.get(i.insumo_id)?.proveedor_id, m), itemUnidad(i, m), Number(i.cantidad), EST_ITEM[i.estado]?.[0] || i.estado, i.motivo || '']))] });
  await draw();
  S.refresh = draw;
}

async function viewListaOrdenes(v) {
  if (!can.esOperador()) { v.innerHTML = '<div class="empty">Solo Administración y el galpón</div>'; return; }
  const m = await M();
  const f = filtrosBase('coF', { galpon: '', prov: '', estado: '' });
  v.innerHTML = `<div class="page-head"><div><h1>Órdenes de compra</h1><p>Una por proveedor y razón social, con entrega en el galpón</p></div><div class="btn-row">${can.admin() ? '<a class="btn primary" href="#/compras/comprar">🧾 Comprar</a>' : ''}<button class="btn" id="xls">Exportar Excel</button></div></div>
    ${subnav('compras/ordenes')}
    <div class="filters card card-pad">${fechasHTML(f)}
      ${misGalpones().length > 1 ? `<label class="field"><span>Galpón</span><select id="f-g"><option value="">Todos</option>${misGalpones().map((g) => `<option value="${g.id}" ${f.galpon === g.id ? 'selected' : ''}>${esc(g.nombre)}</option>`).join('')}</select></label>` : ''}
      <label class="field"><span>Proveedor</span><select id="f-p"><option value="">Todos</option>${m.proveedores.map((p) => `<option value="${p.id}" ${f.prov === p.id ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('')}</select></label>
      <label class="field"><span>Estado</span><select id="f-estado"><option value="">Todos</option><option value="sinfact" ${f.estado === 'sinfact' ? 'selected' : ''}>Recibida sin factura</option>${Object.entries(EST_OC).map(([k, [l]]) => `<option value="${k}" ${f.estado === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
    <div class="card"><div class="table-wrap" id="tbl"></div></div>`;
  let rows = [];
  const total = (o) => o.items.reduce((s, i) => s + Number(i.cantidad_recibida ?? i.cantidad) * Number(i.precio || 0), 0);
  const draw = async () => {
    rows = (await db.listOrdenes(f)).filter((o) => (!f.galpon || o.galpon_id === f.galpon) && (!f.prov || o.proveedor_id === f.prov)
      && (!f.estado || (f.estado === 'sinfact' ? ['recibida', 'con_diferencias'].includes(o.estado) && !o.nro_factura : o.estado === f.estado)));
    $('#tbl').innerHTML = rows.length ? `<table><thead><tr><th>N°</th><th>Fecha</th><th>Proveedor</th><th>Razón social</th><th>Entrega en</th><th class="num">Renglones</th><th class="num">Total estimado</th><th>Factura</th><th>Estado</th></tr></thead>
      <tbody>${rows.map((o) => `<tr class="click ${o.estado === 'con_diferencias' ? 'row-dif' : ''}" data-id="${o.id}"><td><b>${lbl('OC', o.numero)}</b></td><td class="small nowrap">${fmtFH(o.creado_at)}</td><td>${esc(provName(o.proveedor_id, m))}</td><td class="small">${esc(m.rs.get(o.razon_social_id)?.nombre || '—')}</td><td class="small">${esc(locName(o.galpon_id))}</td><td class="num">${o.items.length}</td><td class="num">${total(o) ? fmt$(total(o)) : '—'}</td><td class="small">${o.nro_factura ? esc(o.nro_factura) + (o.monto_factura ? ' · ' + fmt$(o.monto_factura) : '') : '—'}</td><td>${bdg(EST_OC, o.estado)}</td></tr>`).join('')}</tbody></table>`
      : '<div class="empty">No hay órdenes con estos filtros</div>';
    $$('#tbl tr[data-id]').forEach((tr) => (tr.onclick = () => (location.hash = '#/compras/ordenes/' + tr.dataset.id)));
  };
  bindFiltros(f, draw, [['#f-desde', 'desde'], ['#f-hasta', 'hasta'], ['#f-g', 'galpon'], ['#f-p', 'prov'], ['#f-estado', 'estado']]);
  $('#xls').onclick = () => downloadXLSX('ordenes-compra.xlsx', {
    Órdenes: [['OC', 'Fecha', 'Proveedor', 'Razón social', 'CUIT', 'Entrega en', 'Estado', 'Total estimado', 'N° factura', 'Monto factura'], ...rows.map((o) => [lbl('OC', o.numero), fmtFH(o.creado_at), provName(o.proveedor_id, m), m.rs.get(o.razon_social_id)?.nombre || '', m.rs.get(o.razon_social_id)?.cuit || '', locName(o.galpon_id), EST_OC[o.estado][0], total(o), o.nro_factura || '', o.monto_factura ?? ''])],
    Renglones: [['OC', 'Proveedor', 'Razón social', 'Destino', 'Insumo', 'Unidad', 'Pedido', 'Recibido', 'Precio', 'Subtotal'], ...rows.flatMap((o) => o.items.map((i) => [lbl('OC', o.numero), provName(o.proveedor_id, m), m.rs.get(o.razon_social_id)?.nombre || '', locName(i.location_id), itemNombre(i, m), itemUnidad(i, m), Number(i.cantidad), i.cantidad_recibida ?? '', Number(i.precio || 0), Number(i.cantidad_recibida ?? i.cantidad) * Number(i.precio || 0)]))],
  });
  await draw();
  S.refresh = draw;
}

async function viewListaDespachos(v) {
  const m = await M();
  const f = filtrosBase('cdF', { destino: '', estado: '' });
  const sedes = me.rol === 'admin' ? sedesCompra() : can.esOperador() ? sedesDe(me.location_id) : [];
  v.innerHTML = `<div class="page-head"><div><h1>Despachos de insumos</h1><p>Lo que salió del galpón hacia cada sede</p></div>${can.esOperador() ? '<a class="btn primary" href="#/compras/despachar">🚚 Despachar</a>' : ''}</div>
    ${subnav('compras/despachos')}
    <div class="filters card card-pad">${fechasHTML(f)}
      ${sedes.length > 1 ? `<label class="field"><span>Sede</span><select id="f-d"><option value="">Todas</option>${sedes.map((s) => `<option value="${s.id}" ${f.destino === s.id ? 'selected' : ''}>${esc(s.nombre)}</option>`).join('')}</select></label>` : ''}
      <label class="field"><span>Estado</span><select id="f-estado"><option value="">Todos</option>${Object.entries(EST_DES).map(([k, [l]]) => `<option value="${k}" ${f.estado === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
    <div class="card"><div class="table-wrap" id="tbl"></div></div>`;
  const draw = async () => {
    const rows = (await db.listDespachos(f)).filter((d) => (!f.destino || d.destino_id === f.destino) && (!f.estado || d.estado === f.estado));
    $('#tbl').innerHTML = rows.length ? `<table><thead><tr><th>N°</th><th>Salió</th><th>Desde</th><th>Hacia</th><th class="num">Insumos</th><th>Lleva</th><th>Recibido</th><th>Estado</th></tr></thead>
      <tbody>${rows.map((d) => `<tr class="click ${d.estado === 'con_diferencias' ? 'row-dif' : ''}" data-id="${d.id}"><td><b>${lbl('D', d.numero)}</b></td><td class="small nowrap">${fmtFH(d.despachado_at)}</td><td class="small">${esc(locName(d.galpon_id))}</td><td>${esc(locName(d.destino_id))}</td><td class="num">${d.items.length}</td><td class="small">${esc(d.entregado_por || '—')}</td><td class="small">${fmtFH(d.recibido_at)}</td><td>${bdg(EST_DES, d.estado)}</td></tr>`).join('')}</tbody></table>`
      : '<div class="empty">No hay despachos con estos filtros</div>';
    $$('#tbl tr[data-id]').forEach((tr) => (tr.onclick = () => (location.hash = '#/compras/despachos/' + tr.dataset.id)));
  };
  bindFiltros(f, draw, [['#f-desde', 'desde'], ['#f-hasta', 'hasta'], ['#f-d', 'destino'], ['#f-estado', 'estado']]);
  await draw();
  S.refresh = draw;
}

// ---------------------------------------------------------------- detalle de pedido
const timeline = (evs) => `<section class="card" style="margin-top:16px"><div class="card-head"><h2>Historial</h2></div><div>${(evs || []).length ? evs.map((e) => { const x = EVT[e.tipo] || [e.tipo, '•', 'gray']; return `<div class="feed-item"><div class="feed-dot b-${x[2]}">${x[1]}</div><div><div><b>${esc(x[0])}</b>${e.detalle ? ` <span class="muted">· ${esc(e.detalle)}</span>` : ''}</div><div class="small muted">${esc(e.usuario_nombre || '')} · ${fmtFH(e.created_at)}</div></div></div>`; }).join('') : '<div class="empty">Sin movimientos</div>'}</div></section>`;

async function viewPedido(v, id) {
  const draw = async () => {
    const [m, p] = await Promise.all([M(), db.getPedido(id)]);
    if (!p) { v.innerHTML = '<div class="empty">Pedido no encontrado o sin permiso</div>'; return; }
    const op = can.operaGalpon(p.galpon_id);
    const pend = p.items.filter((i) => i.estado === 'pendiente');
    const cancelable = (me.rol === 'admin' || p.location_id === me.location_id) && p.estado !== 'cancelado' && p.items.every((i) => ['pendiente', 'rechazado'].includes(i.estado));
    v.innerHTML = `
      <div class="page-head"><div><a class="small" href="#/compras/pedidos">← Pedidos</a><h1 style="margin-top:6px">Pedido ${lbl('P', p.numero)} ${bdg(EST_PED, p.estado)}</h1>
        <p class="route"><b>${esc(locName(p.location_id))}</b> pide · compra y despacha <b>${esc(locName(p.galpon_id))}</b></p></div>
        <div class="btn-row">${cancelable ? '<button class="btn danger" id="cancel">Cancelar pedido</button>' : ''}${can.admin() && pend.length ? '<a class="btn primary" href="#/compras/comprar">🧾 Ir a comprar</a>' : ''}</div></div>
      <div class="meta card card-pad">
        <div><span>Pedido el</span><b>${fmtFH(p.creado_at)}</b></div>
        <div><span>Para el</span><b>${fmtD(p.fecha_necesaria)}</b></div>
        <div><span>Razón social</span><b>${esc(rsDe(p.location_id, m)?.nombre || 'Sin cargar')}</b></div>
        <div><span>Comentarios</span><b>${esc(p.notas || '—')}</b></div>
      </div>
      <div class="card"><div class="card-head"><h2>Insumos</h2>${op && pend.length ? `<div class="btn-row"><button class="btn sm" id="stock" disabled>📦 Sale del stock del galpón</button>${can.admin() ? '<button class="btn sm danger" id="rech" disabled>Rechazar</button>' : ''}</div>` : ''}</div>
        <div class="table-wrap"><table><thead><tr>${op && pend.length ? '<th></th>' : ''}<th>Insumo</th><th>Proveedor</th><th class="num">Cantidad</th><th>Estado</th><th>Detalle</th></tr></thead>
        <tbody>${p.items.map((i) => `<tr${i.estado === 'rechazado' ? ' style="opacity:.6"' : ''}>${op && pend.length ? `<td>${i.estado === 'pendiente' ? `<input type="checkbox" class="ck" data-sel="${i.id}">` : ''}</td>` : ''}<td>${esc(itemNombre(i, m))}${i.insumo_id ? '' : ' <span class="badge b-gray">fuera de catálogo</span>'}${i.obs ? `<div class="small muted">${esc(i.obs)}</div>` : ''}</td><td class="small">${esc(provName(m.ins.get(i.insumo_id)?.proveedor_id, m))}</td><td class="num">${qtxt(i.cantidad)} ${esc(itemUnidad(i, m))}</td><td>${bdg(EST_ITEM, i.estado)}</td><td class="small muted">${esc(i.motivo || '')}</td></tr>`).join('')}</tbody></table></div></div>
      ${timeline(p.eventos)}`;
    const sel = () => $$('[data-sel]').filter((c) => c.checked).map((c) => c.dataset.sel);
    $$('[data-sel]').forEach((c) => (c.onchange = () => { const n = sel().length; if ($('#stock')) $('#stock').disabled = !n; if ($('#rech')) $('#rech').disabled = !n; }));
    if ($('#stock')) $('#stock').onclick = async () => { try { await db.resolverItems(sel(), 'stock', 'Sale del stock del galpón'); toast('Marcado: sale del stock del galpón'); draw(); } catch (e) { err(e); } };
    if ($('#rech')) $('#rech').onclick = async () => {
      const r = await modalForm({ title: 'Rechazar insumos', submit: 'Rechazar', fields: [{ name: 'motivo', label: 'Motivo (la sede lo ve)', type: 'textarea', required: true }] });
      if (r) try { await db.resolverItems(sel(), 'rechazar', r.motivo); toast('Rechazado'); draw(); } catch (e) { err(e); }
    };
    if ($('#cancel')) $('#cancel').onclick = async () => {
      const r = await modalForm({ title: 'Cancelar pedido ' + lbl('P', p.numero), submit: 'Cancelar pedido', fields: [{ name: 'motivo', label: 'Motivo', type: 'textarea' }] });
      if (r) try { await db.cancelarPedido(p.id, r.motivo); toast('Pedido cancelado'); draw(); } catch (e) { err(e); }
    };
  };
  await draw();
  S.refresh = draw;
}

// ---------------------------------------------------------------- comprar (consolidación)
async function viewComprar(v) {
  if (!can.admin()) { v.innerHTML = '<div class="empty">Solo Administración</div>'; return; }
  const st = S.comprar || (S.comprar = { qty: {}, precio: {}, off: new Set(), prov: {}, fecha: {} });
  if (!galpones().some((g) => g.id === S.cmpG)) S.cmpG = galpones()[0]?.id;
  const draw = async () => {
    const m = await M();
    const g = S.cmpG;
    const all = await db.listPendientes();
    const pend = all.filter((i) => i.estado === 'pendiente' && i.pedido.galpon_id === g);
    const grupos = Object.entries(pend.reduce((acc, i) => { const k = m.ins.get(i.insumo_id)?.proveedor_id || ''; (acc[k] ||= []).push(i); return acc; }, {}))
      .sort(([a], [b]) => (!a) - (!b) || provName(a, m).localeCompare(provName(b, m)));
    const sinRS = [...new Set(pend.map((i) => i.pedido.location_id))].filter((l) => !loc(l)?.razon_social_id);

    v.innerHTML = `
      <div class="page-head"><div><h1>Comprar</h1><p>Todo lo que pidieron las sedes, agrupado por proveedor. Se genera una orden de compra por proveedor y por razón social, con entrega en el galpón.</p></div><a class="btn" href="#/compras/ordenes">Ver órdenes</a></div>
      ${subnav('')}
      ${segGalpon(g)}
      ${sinRS.length ? `<div class="callout" style="margin-top:12px"><span>Sin razón social cargada: ${sinRS.map((l) => esc(locName(l))).join(', ')}. Las órdenes saldrían sin a quién facturar.</span><a class="btn" href="#/compras/catalogo" onclick="window.__cmpTab='sedes'">Cargar razones sociales</a></div>` : ''}
      <div style="margin-top:12px">${grupos.length ? grupos.map(([pid, its]) => grupoHTML(pid, its, m)).join('') : '<div class="card empty">No hay nada pendiente de comprar para este galpón 🎉</div>'}</div>`;
    bindSeg('cmpG', draw);

    $$('[data-q]').forEach((inp) => (inp.oninput = () => { st.qty[inp.dataset.q] = inp.value; inp.classList.toggle('dif', !!inp.value && !qtyOk(inp.value)); }));
    $$('[data-pr]').forEach((inp) => (inp.oninput = () => { st.precio[inp.dataset.pr] = inp.value; }));
    $$('[data-on]').forEach((c) => (c.onchange = () => { if (c.checked) st.off.delete(c.dataset.on); else st.off.add(c.dataset.on); }));
    $$('[data-gprov]').forEach((s) => (s.onchange = () => { st.prov[s.dataset.gprov] = s.value; }));
    $$('[data-gfecha]').forEach((s) => (s.oninput = () => { st.fecha[s.dataset.gfecha] = s.value; }));
    $$('[data-act]').forEach((b) => (b.onclick = async () => {
      const [acc, iid] = b.dataset.act.split(':');
      if (acc === 'stock') { try { await db.resolverItems([iid], 'stock', 'Sale del stock del galpón'); toast('Sale del stock del galpón: queda listo para despachar'); draw(); } catch (e) { err(e); } return; }
      const r = await modalForm({ title: 'Rechazar renglón', submit: 'Rechazar', fields: [{ name: 'motivo', label: 'Motivo (la sede lo ve)', type: 'textarea', required: true }] });
      if (r) try { await db.resolverItems([iid], 'rechazar', r.motivo); toast('Rechazado'); draw(); } catch (e) { err(e); }
    }));
    $$('[data-gen]').forEach((b) => (b.onclick = async () => {
      const key = b.dataset.gen;
      const its = (grupos.find(([pid]) => (pid || 'none') === key) || [, []])[1].filter((i) => !st.off.has(i.id));
      if (!its.length) return toast('Marcá al menos un renglón', { err: true });
      const proveedor_id = st.prov[key] ?? (key === 'none' ? '' : key);
      if (!proveedor_id) return toast('Elegí a qué proveedor se le compra', { err: true });
      const malos = its.filter((i) => st.qty[i.id] != null && !qtyOk(st.qty[i.id]));
      if (malos.length) return toast('Hay cantidades que no se entienden', { err: true });
      const porRS = its.reduce((acc, i) => { const k = loc(i.pedido.location_id)?.razon_social_id || ''; (acc[k] ||= []).push(i); return acc; }, {});
      const n = Object.keys(porRS).length;
      if (!confirm(`Se ${n > 1 ? 'generan ' + n + ' órdenes de compra' : 'genera 1 orden de compra'} a ${provName(proveedor_id, m)}${n > 1 ? ' (una por razón social)' : ''}, con entrega en ${locName(g)}. ¿Seguimos?`)) return;
      b.disabled = true;
      try {
        const ids = [];
        for (const [rs, list] of Object.entries(porRS)) {
          ids.push(await db.crearOrden({ proveedor_id, galpon_id: g, razon_social_id: rs || null, fecha_entrega: st.fecha[key] || null, obs: '',
            items: list.map((i) => ({ pedido_item_id: i.id, cantidad: st.qty[i.id] != null ? parseQty(st.qty[i.id]) : Number(i.cantidad), precio: Number(String(st.precio[i.id] ?? m.ins.get(i.insumo_id)?.precio_ref ?? 0).replace(',', '.')) || 0 })) }));
        }
        its.forEach((i) => { delete st.qty[i.id]; delete st.precio[i.id]; });
        invalidarCompras();
        toast(n > 1 ? `Se generaron ${n} órdenes de compra` : 'Orden de compra generada');
        if (ids.length === 1) location.hash = '#/compras/ordenes/' + ids[0]; else draw();
      } catch (e) { err(e); b.disabled = false; }
    }));
  };
  const grupoHTML = (pid, its, m) => {
    const key = pid || 'none';
    const rss = [...new Set(its.map((i) => rsDe(i.pedido.location_id, m)?.nombre || 'Sin razón social'))];
    const prov = m.prov.get(pid);
    const consolidado = Object.values(its.reduce((acc, i) => { const k = i.insumo_id || 'x' + i.descripcion; (acc[k] ||= { n: itemNombre(i, m), u: itemUnidad(i, m), q: 0 }).q += Number(i.cantidad); return acc; }, {}));
    return `<section class="card" style="margin-bottom:16px">
      <div class="card-head" style="flex-wrap:wrap"><div><h2>${esc(provName(pid, m))} <span class="badge b-amber">${its.length}</span></h2><div class="small muted">${consolidado.length} insumos distintos · factura a: ${rss.map(esc).join(' · ')}${prov?.telefono ? ' · 📱 ' + esc(prov.telefono) : ''}</div></div>
        <div class="btn-row" style="align-items:flex-end">
          <label class="field"><span>Proveedor</span><select data-gprov="${key}"><option value="">${pid ? esc(provName(pid, m)) : '— Elegir —'}</option>${m.proveedores.filter((p) => p.id !== pid && p.activo !== false).map((p) => `<option value="${p.id}" ${st.prov[key] === p.id ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('')}</select></label>
          <label class="field"><span>Entrega</span><input type="date" data-gfecha="${key}" value="${esc(st.fecha[key] || '')}"></label>
          <button class="btn primary" data-gen="${key}">Generar orden${rss.length > 1 ? 'es (' + rss.length + ')' : ''}</button></div></div>
      <div class="table-wrap"><table><thead><tr><th></th><th>Sede</th><th>Insumo</th><th class="num">Cantidad</th><th>Unidad</th><th class="num">Precio unit.</th><th>Pedido</th><th></th></tr></thead>
      <tbody>${its.sort((a, b) => itemNombre(a, m).localeCompare(itemNombre(b, m)) || locName(a.pedido.location_id).localeCompare(locName(b.pedido.location_id))).map((i) => `<tr>
        <td><input type="checkbox" class="ck" data-on="${i.id}" ${st.off.has(i.id) ? '' : 'checked'}></td>
        <td class="nowrap"><b>${esc(corto(i.pedido.location_id))}</b></td>
        <td>${esc(itemNombre(i, m))}${i.insumo_id ? '' : ' <span class="badge b-gray">fuera de catálogo</span>'}${i.motivo ? `<div class="small" style="color:var(--amber)">${esc(i.motivo)}</div>` : ''}${i.obs ? `<div class="small muted">${esc(i.obs)}</div>` : ''}</td>
        <td class="num"><input class="qty" data-q="${i.id}" value="${esc(st.qty[i.id] ?? String(Number(i.cantidad)).replace('.', ','))}" inputmode="decimal"></td>
        <td class="small muted">${esc(itemUnidad(i, m))}</td>
        <td class="num"><input class="qty" data-pr="${i.id}" value="${esc(st.precio[i.id] ?? (m.ins.get(i.insumo_id)?.precio_ref || ''))}" placeholder="$" inputmode="decimal"></td>
        <td class="small"><a href="#/compras/pedidos/${i.pedido.id}">${lbl('P', i.pedido.numero)}</a>${i.pedido.fecha_necesaria ? `<div class="muted">para el ${fmtD(i.pedido.fecha_necesaria)}</div>` : ''}</td>
        <td class="num nowrap"><button class="btn sm" data-act="stock:${i.id}" title="Hay en el galpón: no se compra y queda listo para despachar">📦 Hay stock</button> <button class="btn sm danger" data-act="rech:${i.id}">✕</button></td></tr>`).join('')}</tbody></table></div>
      ${consolidado.length < its.length ? `<div class="card-pad small muted"><b>Total al proveedor:</b> ${consolidado.map((c) => `${esc(c.n)}: <b>${qtxt(c.q)}</b> ${esc(c.u)}`).join(' · ')}</div>` : ''}
    </section>`;
  };
  await draw();
  S.refresh = draw;
}

// ---------------------------------------------------------------- orden de compra
function textoOC(o, m) {
  const rs = m.rs.get(o.razon_social_id);
  const g = loc(o.galpon_id);
  const agg = Object.values(o.items.reduce((acc, i) => { const k = i.insumo_id || 'x' + i.descripcion; (acc[k] ||= { n: itemNombre(i, m), u: itemUnidad(i, m), q: 0 }).q += Number(i.cantidad); return acc; }, {}));
  return [`*Orden de compra ${lbl('OC', o.numero)} · Heroica*`, rs ? `Facturar a: ${rs.nombre}${rs.cuit ? ' · CUIT ' + rs.cuit : ''}` : '', `Entregar en: ${g?.nombre || ''}${g?.direccion ? ' · ' + g.direccion : ''}`, o.fecha_entrega ? `Para el: ${fmtD(o.fecha_entrega)}` : '', '',
    ...agg.map((a) => `• ${qtxt(a.q)} ${a.u} — ${a.n}`), o.obs ? '\n' + o.obs : '', '', 'Gracias!'].filter((x, k, arr) => x !== '' || arr[k - 1] !== '').join('\n');
}

async function viewOrden(v, id) {
  const draw = async () => {
    const [m, o] = await Promise.all([M(), db.getOrden(id)]);
    if (!o) { v.innerHTML = '<div class="empty">Orden no encontrada o sin permiso</div>'; return; }
    const rs = m.rs.get(o.razon_social_id);
    const prov = m.prov.get(o.proveedor_id);
    const recibir = o.estado === 'enviada' && can.operaGalpon(o.galpon_id);
    const total = o.items.reduce((s, i) => s + Number(i.cantidad_recibida ?? i.cantidad) * Number(i.precio || 0), 0);
    const tel = (prov?.telefono || '').replace(/[^\d]/g, '');
    v.innerHTML = `
      <div class="page-head"><div><a class="small no-print" href="#/compras/ordenes">← Órdenes de compra</a><h1 style="margin-top:6px">Orden de compra ${lbl('OC', o.numero)} ${bdg(EST_OC, o.estado)}</h1>
        <p class="route"><b>${esc(provName(o.proveedor_id, m))}</b><span class="arrow">→</span><b>${esc(locName(o.galpon_id))}</b></p></div>
        <div class="btn-row no-print"><button class="btn" id="copy">📋 Copiar para el proveedor</button>${tel ? `<a class="btn" target="_blank" rel="noopener" href="https://wa.me/${tel}?text=${encodeURIComponent(textoOC(o, m))}">💬 WhatsApp</a>` : ''}<button class="btn" onclick="print()">🖨 Imprimir</button>
        ${can.admin() && o.estado !== 'anulada' ? '<button class="btn" id="fact">$ Cargar factura</button>' : ''}${can.admin() && o.estado === 'enviada' ? '<button class="btn danger" id="anular">Anular</button>' : ''}</div></div>
      <div class="meta card card-pad">
        <div><span>Factura a</span><b>${esc(rs?.nombre || 'Sin razón social')}</b>${rs?.cuit ? `<div class="small muted">CUIT ${esc(rs.cuit)}</div>` : ''}</div>
        <div><span>Entrega en</span><b>${esc(locName(o.galpon_id))}</b>${loc(o.galpon_id)?.direccion ? `<div class="small muted">${esc(loc(o.galpon_id).direccion)}</div>` : ''}</div>
        <div><span>Fecha de entrega</span><b>${fmtD(o.fecha_entrega)}</b></div>
        <div><span>Generada</span><b>${fmtFH(o.creado_at)}</b></div>
        <div><span>Recibida</span><b>${fmtFH(o.recibida_at)}</b></div>
        <div><span>Factura</span><b>${esc(o.nro_factura || '—')}${o.monto_factura ? ' · ' + fmt$(o.monto_factura) : ''}</b></div>
        ${o.anulada_motivo ? `<div><span>Motivo de anulación</span><b>${esc(o.anulada_motivo)}</b></div>` : ''}
      </div>
      ${recibir ? '<div class="callout info no-print"><span>Cuando llegue la mercadería, controlá cada renglón: tildá ✓ y corregí la cantidad si vino distinta. Lo que no llegó vuelve a "por comprar".</span></div>' : ''}
      <div class="card"><div class="table-wrap"><table><thead><tr>${recibir ? '<th>✓</th>' : ''}<th>Insumo</th><th>Para</th><th class="num">Pedido</th><th>Unidad</th><th class="num">Recibido</th><th class="num">Precio</th><th class="num">Subtotal</th>${recibir ? '<th>Obs.</th>' : '<th></th>'}</tr></thead>
        <tbody>${o.items.map((i) => { const dif = i.cantidad_recibida != null && Number(i.cantidad_recibida) !== Number(i.cantidad); return `<tr class="${dif ? 'row-dif' : ''}">
          ${recibir ? `<td><input type="checkbox" class="ck" data-ok="${i.id}"></td>` : ''}
          <td>${esc(itemNombre(i, m))}</td><td class="small">${esc(corto(i.location_id))}</td><td class="num">${qtxt(i.cantidad)}</td><td class="small muted">${esc(itemUnidad(i, m))}</td>
          <td class="num">${recibir ? `<input class="qty" data-rec="${i.id}" value="${String(Number(i.cantidad)).replace('.', ',')}" inputmode="decimal">` : qtxt(i.cantidad_recibida)}</td>
          <td class="num">${i.precio ? fmt$(i.precio) : '—'}</td><td class="num">${i.precio ? fmt$(Number(i.cantidad_recibida ?? i.cantidad) * i.precio) : '—'}</td>
          <td>${recibir ? `<input data-obs="${i.id}" placeholder="opcional" style="width:130px">` : `<span class="small muted">${esc(i.obs || '')}</span>`}</td></tr>`; }).join('')}</tbody>
        ${total ? `<tfoot><tr><td colspan="${recibir ? 7 : 6}">Total estimado</td><td class="num">${fmt$(total)}</td><td></td></tr></tfoot>` : ''}</table></div></div>
      ${recibir ? `<div class="card card-pad sticky-foot no-print" style="margin-top:16px"><div class="btn-row"><label class="field"><span>N° de factura / remito del proveedor</span><input id="nro"></label><label class="field"><span>Monto factura</span><input id="monto" inputmode="decimal" placeholder="$"></label><label class="field" style="min-width:220px"><span>Observaciones</span><input id="obs"></label></div><button class="btn primary big" id="recibir">Confirmar recepción en el galpón</button></div>` : ''}
      <div class="print-only signs"><div>Recibió (galpón)</div><div>Entregó (proveedor)</div></div>
      ${timeline(o.eventos)}`;
    $('#copy').onclick = async () => { try { await navigator.clipboard.writeText(textoOC(o, m)); toast('Copiado: pegalo en el WhatsApp o mail del proveedor'); } catch { prompt('Copiá el texto:', textoOC(o, m)); } };
    if ($('#anular')) $('#anular').onclick = async () => {
      const r = await modalForm({ title: 'Anular ' + lbl('OC', o.numero), submit: 'Anular', fields: [{ name: 'motivo', label: 'Motivo', type: 'textarea', required: true }] });
      if (r) try { await db.anularOrden(o.id, r.motivo); toast('Orden anulada: los insumos vuelven a "por comprar"'); draw(); } catch (e) { err(e); }
    };
    if ($('#fact')) $('#fact').onclick = async () => {
      const r = await modalForm({ title: 'Factura de ' + lbl('OC', o.numero), fields: [{ name: 'nro', label: 'N° de factura', value: o.nro_factura || '', required: true }, { name: 'monto', label: 'Monto total', type: 'number', value: o.monto_factura ?? (total || '') }] });
      if (r) try { await db.facturarOrden(o.id, r.nro, r.monto || null); toast('Factura cargada'); draw(); } catch (e) { err(e); }
    };
    if (recibir) {
      $$('[data-rec]').forEach((inp) => (inp.oninput = () => { const it = o.items.find((x) => x.id === inp.dataset.rec); inp.classList.toggle('dif', !qtyOk(inp.value) && inp.value.trim() !== '0' || (qtyOk(inp.value) && parseQty(inp.value) !== Number(it.cantidad))); }));
      $('#recibir').onclick = async () => {
        if ($$('[data-ok]').some((c) => !c.checked)) return toast('Tildá ✓ cada renglón a medida que lo controlás', { err: true });
        const items = o.items.map((i) => { const val = $(`[data-rec="${i.id}"]`).value.trim(); return { id: i.id, cantidad_recibida: val === '0' ? 0 : parseQty(val), obs: $(`[data-obs="${i.id}"]`).value }; });
        if (items.some((i) => !isFinite(i.cantidad_recibida))) return toast('Hay cantidades que no se entienden', { err: true });
        try {
          const est = await db.recibirOrden(o.id, items, $('#obs').value, $('#nro').value.trim(), $('#monto').value ? Number($('#monto').value.replace(/\./g, '').replace(',', '.')) : null);
          toast(est === 'recibida' ? 'Recibida completa: los insumos quedan listos para despachar' : 'Recibida con diferencias: lo que faltó vuelve a "por comprar"');
          draw();
        } catch (e) { err(e); }
      };
    }
  };
  await draw();
  S.refresh = draw;
}

// ---------------------------------------------------------------- despachar
async function viewDespachar(v) {
  if (!can.esOperador()) { v.innerHTML = '<div class="empty">Solo el galpón y Administración</div>'; return; }
  const st = S.desp || (S.desp = { qty: {}, off: new Set(), quien: {} });
  if (!misGalpones().some((g) => g.id === S.despG)) S.despG = misGalpones()[0]?.id;
  const draw = async () => {
    const m = await M();
    const g = S.despG;
    const all = await db.listPendientes();
    const enG = all.filter((i) => i.estado === 'en_galpon' && i.pedido.galpon_id === g && i.pedido.location_id !== g);
    const esperando = all.filter((i) => i.estado === 'comprado' && i.pedido.galpon_id === g && i.pedido.location_id !== g);
    const porSede = Object.entries(enG.reduce((acc, i) => { (acc[i.pedido.location_id] ||= []).push(i); return acc; }, {})).sort(([a], [b]) => locName(a).localeCompare(locName(b)));
    v.innerHTML = `
      <div class="page-head"><div><h1>Despachar</h1><p>Insumos que ya están en ${esc(locName(g))}, agrupados por sede. Armá el despacho y la sede lo controla al recibirlo.</p></div><a class="btn" href="#/compras/despachos">Ver despachos</a></div>
      ${subnav('')}
      ${segGalpon(g)}
      ${esperando.length ? `<div class="callout info" style="margin-top:12px"><span>Hay ${esperando.length} renglones comprados que todavía no llegaron del proveedor.</span><a class="btn" href="#/compras/ordenes">Ver órdenes por recibir</a></div>` : ''}
      <div style="margin-top:12px">${porSede.length ? porSede.map(([sid, its]) => `<section class="card" style="margin-bottom:16px">
        <div class="card-head"><h2>${esc(locName(sid))} <span class="badge b-blue">${its.length}</span></h2></div>
        <div class="table-wrap"><table><thead><tr><th></th><th>Insumo</th><th class="num">Cantidad</th><th>Unidad</th><th>Pedido</th></tr></thead>
        <tbody>${its.sort((a, b) => itemNombre(a, m).localeCompare(itemNombre(b, m))).map((i) => `<tr><td><input type="checkbox" class="ck" data-on="${i.id}" ${st.off.has(i.id) ? '' : 'checked'}></td><td>${esc(itemNombre(i, m))}${i.motivo ? ` <span class="small muted">· ${esc(i.motivo)}</span>` : ''}</td><td class="num"><input class="qty" data-q="${i.id}" value="${esc(st.qty[i.id] ?? String(Number(i.cantidad)).replace('.', ','))}" inputmode="decimal"></td><td class="small muted">${esc(itemUnidad(i, m))}</td><td class="small"><a href="#/compras/pedidos/${i.pedido.id}">${lbl('P', i.pedido.numero)}</a></td></tr>`).join('')}</tbody></table></div>
        <div class="card-pad sticky-foot" style="position:static"><label class="field"><span>Quién lo lleva</span><input data-quien="${sid}" value="${esc(st.quien[sid] || '')}" placeholder="Chofer / flete"></label><button class="btn primary big" data-desp="${sid}">Despachar a ${esc(corto(sid))} 🚚</button></div>
      </section>`).join('') : '<div class="card empty">No hay insumos en el galpón esperando para salir</div>'}</div>`;
    bindSeg('despG', draw);
    $$('[data-q]').forEach((inp) => (inp.oninput = () => { st.qty[inp.dataset.q] = inp.value; inp.classList.toggle('dif', !!inp.value && !qtyOk(inp.value)); }));
    $$('[data-on]').forEach((c) => (c.onchange = () => { if (c.checked) st.off.delete(c.dataset.on); else st.off.add(c.dataset.on); }));
    $$('[data-quien]').forEach((inp) => (inp.oninput = () => { st.quien[inp.dataset.quien] = inp.value; }));
    $$('[data-desp]').forEach((b) => (b.onclick = async () => {
      const sid = b.dataset.desp;
      const its = porSede.find(([s]) => s === sid)[1].filter((i) => !st.off.has(i.id));
      if (!its.length) return toast('Marcá al menos un insumo', { err: true });
      if (its.some((i) => st.qty[i.id] != null && !qtyOk(st.qty[i.id]))) return toast('Hay cantidades que no se entienden', { err: true });
      b.disabled = true;
      try {
        const id = await db.crearDespacho({ galpon_id: g, destino_id: sid, entregado_por: st.quien[sid] || '', obs: '', items: its.map((i) => ({ pedido_item_id: i.id, cantidad: st.qty[i.id] != null ? parseQty(st.qty[i.id]) : Number(i.cantidad) })) });
        its.forEach((i) => delete st.qty[i.id]);
        toast(`Despacho a ${corto(sid)} en camino: la sede ya lo ve`);
        location.hash = '#/compras/despachos/' + id;
      } catch (e) { err(e); b.disabled = false; }
    }));
  };
  await draw();
  S.refresh = draw;
}

async function viewDespacho(v, id) {
  const draw = async () => {
    const [m, d] = await Promise.all([M(), db.getDespacho(id)]);
    if (!d) { v.innerHTML = '<div class="empty">Despacho no encontrado o sin permiso</div>'; return; }
    const recibir = d.estado === 'en_transito' && (me.rol === 'admin' || d.destino_id === me.location_id);
    const anulable = d.estado === 'en_transito' && can.operaGalpon(d.galpon_id);
    v.innerHTML = `
      <div class="page-head"><div><a class="small no-print" href="#/compras/despachos">← Despachos</a><h1 style="margin-top:6px">Despacho ${lbl('D', d.numero)} ${bdg(EST_DES, d.estado)}</h1>
        <p class="route"><b>${esc(locName(d.galpon_id))}</b><span class="arrow">→</span><b>${esc(locName(d.destino_id))}</b></p></div>
        <div class="btn-row no-print"><button class="btn" onclick="print()">🖨 Imprimir</button>${anulable ? '<button class="btn danger" id="anular">Anular</button>' : ''}</div></div>
      <div class="meta card card-pad">
        <div><span>Salió</span><b>${fmtFH(d.despachado_at)}</b></div><div><span>Lleva</span><b>${esc(d.entregado_por || '—')}</b></div>
        <div><span>Recibido</span><b>${fmtFH(d.recibido_at)}</b></div><div><span>Observaciones</span><b>${esc([d.obs, d.obs_recepcion].filter(Boolean).join(' · ') || '—')}</b></div>
      </div>
      ${recibir ? '<div class="callout info no-print"><span>Controlá cada insumo al recibirlo: tildá ✓ y corregí la cantidad si llegó distinta.</span></div>' : ''}
      <div class="card"><div class="table-wrap"><table><thead><tr>${recibir ? '<th>✓</th>' : ''}<th>Insumo</th><th class="num">Enviado</th><th>Unidad</th><th class="num">Recibido</th><th>Obs.</th></tr></thead>
        <tbody>${d.items.map((i) => { const dif = i.cantidad_recibida != null && Number(i.cantidad_recibida) !== Number(i.cantidad_enviada); return `<tr class="${dif ? 'row-dif' : ''}">${recibir ? `<td><input type="checkbox" class="ck" data-ok="${i.id}"></td>` : ''}<td>${esc(itemNombre(i, m))}</td><td class="num">${qtxt(i.cantidad_enviada)}</td><td class="small muted">${esc(itemUnidad(i, m))}</td>
          <td class="num">${recibir ? `<input class="qty" data-rec="${i.id}" value="${String(Number(i.cantidad_enviada)).replace('.', ',')}" inputmode="decimal">` : qtxt(i.cantidad_recibida)}</td><td>${recibir ? `<input data-obs="${i.id}" placeholder="opcional" style="width:150px">` : `<span class="small muted">${esc(i.obs || '')}</span>`}</td></tr>`; }).join('')}</tbody></table></div></div>
      ${recibir ? '<div class="card card-pad sticky-foot no-print" style="margin-top:16px"><label class="field" style="flex:1;min-width:220px"><span>Observaciones</span><input id="obs"></label><button class="btn primary big" id="recibir">Confirmar recepción</button></div>' : ''}
      <div class="print-only signs"><div>Entregó (galpón)</div><div>Recibió (sede)</div></div>
      ${timeline(d.eventos)}`;
    if ($('#anular')) $('#anular').onclick = async () => {
      const r = await modalForm({ title: 'Anular ' + lbl('D', d.numero), submit: 'Anular', fields: [{ name: 'motivo', label: 'Motivo', type: 'textarea', required: true }] });
      if (r) try { await db.anularDespacho(d.id, r.motivo); toast('Despacho anulado: los insumos vuelven al galpón'); draw(); } catch (e) { err(e); }
    };
    if (recibir) {
      $$('[data-rec]').forEach((inp) => (inp.oninput = () => { const it = d.items.find((x) => x.id === inp.dataset.rec); inp.classList.toggle('dif', parseQty(inp.value) !== Number(it.cantidad_enviada) && inp.value.trim() !== String(it.cantidad_enviada)); }));
      $('#recibir').onclick = async () => {
        if ($$('[data-ok]').some((c) => !c.checked)) return toast('Tildá ✓ cada insumo a medida que lo controlás', { err: true });
        const items = d.items.map((i) => { const val = $(`[data-rec="${i.id}"]`).value.trim(); return { id: i.id, cantidad_recibida: val === '0' ? 0 : parseQty(val), obs: $(`[data-obs="${i.id}"]`).value }; });
        if (items.some((i) => !isFinite(i.cantidad_recibida))) return toast('Hay cantidades que no se entienden', { err: true });
        try { const est = await db.recibirDespacho(d.id, items, $('#obs').value); toast(est === 'recibido' ? 'Recibido completo' : 'Recibido con diferencias: Administración lo ve'); draw(); } catch (e) { err(e); }
      };
    }
  };
  await draw();
  S.refresh = draw;
}

// ---------------------------------------------------------------- catálogo
async function viewCatalogo(v) {
  if (!can.admin()) { v.innerHTML = '<div class="empty">Solo Administración</div>'; return; }
  if (window.__cmpTab) { S.catTab = window.__cmpTab; window.__cmpTab = null; }
  const tab = S.catTab || 'insumos';
  const m = await M();
  v.innerHTML = `<div class="page-head"><div><h1>Catálogo de compras</h1><p>Insumos de cada galpón, proveedores, razones sociales y qué galpón abastece a cada sede</p></div></div>
    <div class="tabs">${[['insumos', 'Insumos'], ['prov', 'Proveedores'], ['rs', 'Razones sociales'], ['sedes', 'Sedes y galpones']].map(([k, l]) => `<button data-t="${k}" class="${tab === k ? 'active' : ''}">${l}</button>`).join('')}</div><div id="cat"></div>`;
  $$('[data-t]').forEach((b) => (b.onclick = () => { S.catTab = b.dataset.t; viewCatalogo(v); }));
  const out = $('#cat');
  const recargar = async (msg) => { invalidarCompras(); await h.loadMaestros(); toast(msg || 'Guardado'); viewCatalogo(v); };
  const yesno = (on, off) => [{ value: 'true', label: on }, { value: 'false', label: off }];
  const provOpts = [{ value: '', label: 'Sin proveedor' }, ...m.proveedores.map((p) => ({ value: p.id, label: p.nombre }))];

  if (tab === 'insumos') {
    if (!galpones().some((g) => g.id === S.catG)) S.catG = galpones()[0]?.id;
    const f = S.catF || (S.catF = { q: '', prov: '', frec: '' });
    out.innerHTML = `${segGalpon(S.catG, 'seg-cat')}
      <div class="filters card card-pad" style="margin-top:12px"><label class="field" style="flex:1;min-width:200px"><span>Buscar</span><input id="c-q" value="${esc(f.q)}"></label>
        <label class="field"><span>Proveedor</span><select id="c-p"><option value="">Todos</option><option value="none" ${f.prov === 'none' ? 'selected' : ''}>Sin proveedor</option>${m.proveedores.map((p) => `<option value="${p.id}" ${f.prov === p.id ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('')}</select></label>
        <label class="field"><span>Frecuencia</span><select id="c-f"><option value="">Todos</option><option value="1" ${f.frec === '1' ? 'selected' : ''}>Pedido frecuente</option><option value="0" ${f.frec === '0' ? 'selected' : ''}>No sabemos si se sigue pidiendo</option><option value="inact" ${f.frec === 'inact' ? 'selected' : ''}>Inactivos</option></select></label>
        <button class="btn primary" id="add">+ Agregar insumo</button><button class="btn" id="xls">Exportar Excel</button></div>
      <div class="card"><div class="table-wrap" id="c-tbl"></div></div>`;
    $$('#seg-cat [data-g]').forEach((b) => (b.onclick = () => { S.catG = b.dataset.g; viewCatalogo(v); }));
    const filas = () => m.insumos.filter((i) => i.galpon_id === S.catG && (f.frec === 'inact' ? i.activo === false : i.activo !== false)
      && (!f.q || i.nombre.toLowerCase().includes(f.q.toLowerCase())) && (!f.prov || (f.prov === 'none' ? !i.proveedor_id : i.proveedor_id === f.prov))
      && (!f.frec || f.frec === 'inact' || String(Number(!!i.frecuente)) === f.frec)).sort((a, b) => provName(a.proveedor_id, m).localeCompare(provName(b.proveedor_id, m)) || a.nombre.localeCompare(b.nombre));
    const draw = () => {
      const rows = filas();
      $('#c-tbl').innerHTML = `<table><thead><tr><th>Insumo</th><th>Unidad</th><th>Proveedor</th><th>Frecuencia</th><th class="num">Último precio</th><th></th></tr></thead><tbody>${rows.slice(0, 400).map((i) => `<tr><td>${esc(i.nombre)}${i.notas ? `<div class="small muted">${esc(i.notas)}</div>` : ''}</td><td>${esc(i.unidad)}</td><td>${i.proveedor_id ? esc(provName(i.proveedor_id, m)) : '<span class="badge b-amber">Sin proveedor</span>'}</td><td>${i.frecuente ? '<span class="badge b-green">Frecuente</span>' : '<span class="badge b-gray">Ocasional</span>'}</td><td class="num">${i.precio_ref ? fmt$(i.precio_ref) : '—'}</td><td class="num"><button class="btn sm" data-e="${i.id}">Editar</button></td></tr>`).join('')}</tbody></table>
        <div class="card-pad small muted">${rows.length} insumos${rows.length > 400 ? ' (se muestran los primeros 400: usá el buscador)' : ''}</div>`;
      $$('#c-tbl [data-e]').forEach((b) => (b.onclick = () => edit(m.ins.get(b.dataset.e))));
    };
    const edit = async (i = {}) => {
      const r = await modalForm({ title: i.id ? 'Editar insumo' : 'Nuevo insumo · ' + locName(S.catG), fields: [
        { name: 'nombre', label: 'Nombre', value: i.nombre, required: true }, { name: 'unidad', label: 'Unidad de compra (kg, u, caja, bidón…)', value: i.unidad || 'u', required: true },
        { name: 'proveedor_id', label: 'Proveedor habitual', type: 'select', value: i.proveedor_id || '', options: provOpts },
        { name: 'frecuente', label: 'Frecuencia', type: 'select', value: String(!!i.frecuente), options: yesno('Pedido frecuente (aparece primero al pedir)', 'Ocasional') },
        { name: 'precio_ref', label: 'Último precio (se actualiza solo al comprar)', type: 'number', value: i.precio_ref || 0 },
        { name: 'activo', label: 'Estado', type: 'select', value: String(i.activo !== false), options: yesno('Activo', 'Inactivo (no aparece para pedir)') },
        { name: 'notas', label: 'Notas', type: 'textarea', value: i.notas || '' },
      ] });
      if (!r) return;
      try { await db.saveInsumo({ ...(i.id ? { id: i.id } : { galpon_id: S.catG }), nombre: r.nombre.trim(), unidad: r.unidad.trim(), proveedor_id: r.proveedor_id || null, frecuente: r.frecuente === 'true', precio_ref: r.precio_ref || 0, activo: r.activo === 'true', notas: r.notas || '' }); await recargar(); } catch (e) { err(e); }
    };
    $('#c-q').oninput = (e) => { f.q = e.target.value; draw(); };
    $('#c-p').onchange = (e) => { f.prov = e.target.value; draw(); };
    $('#c-f').onchange = (e) => { f.frec = e.target.value; draw(); };
    $('#add').onclick = () => edit();
    $('#xls').onclick = () => downloadXLSX('insumos-' + corto(S.catG).toLowerCase().replace(/\s+/g, '-') + '.xlsx', { Insumos: [['Insumo', 'Unidad', 'Proveedor', 'Frecuente', 'Último precio', 'Activo', 'Notas'], ...m.insumos.filter((i) => i.galpon_id === S.catG).map((i) => [i.nombre, i.unidad, provName(i.proveedor_id, m), i.frecuente ? 'Sí' : 'No', i.precio_ref || '', i.activo !== false ? 'Sí' : 'No', i.notas || ''])] });
    draw();
  }

  if (tab === 'prov') {
    const usos = (pid) => m.insumos.filter((i) => i.proveedor_id === pid && i.activo !== false).length;
    out.innerHTML = `<div class="card"><div class="card-head"><h2>Proveedores</h2><button class="btn primary sm" id="add">+ Agregar</button></div><div class="table-wrap"><table>
      <thead><tr><th>Proveedor</th><th>CUIT</th><th>Contacto</th><th>WhatsApp / teléfono</th><th>Mail</th><th class="num">Insumos</th><th></th></tr></thead>
      <tbody>${m.proveedores.map((p) => `<tr${p.activo === false ? ' style="opacity:.55"' : ''}><td><b>${esc(p.nombre)}</b></td><td>${esc(p.cuit || '—')}</td><td>${esc(p.contacto || '—')}</td><td>${esc(p.telefono || '—')}</td><td>${esc(p.email || '—')}</td><td class="num">${usos(p.id)}</td><td class="num"><button class="btn sm" data-e="${p.id}">Editar</button></td></tr>`).join('')}</tbody></table></div></div>
      <p class="small muted" style="margin-top:10px">Con el WhatsApp cargado, cada orden de compra tiene un botón para mandársela directo al proveedor.</p>`;
    const edit = async (p = {}) => {
      const r = await modalForm({ title: p.id ? 'Editar proveedor' : 'Nuevo proveedor', fields: [
        { name: 'nombre', label: 'Nombre', value: p.nombre, required: true }, { name: 'cuit', label: 'CUIT', value: p.cuit }, { name: 'contacto', label: 'Contacto', value: p.contacto },
        { name: 'telefono', label: 'WhatsApp (con código de país, ej. +5493415551234)', value: p.telefono }, { name: 'email', label: 'Mail', value: p.email },
        { name: 'activo', label: 'Estado', type: 'select', value: String(p.activo !== false), options: yesno('Activo', 'Inactivo') }, { name: 'notas', label: 'Notas (días de entrega, mínimo de compra…)', type: 'textarea', value: p.notas },
      ] });
      if (!r) return;
      try { await db.saveProveedor({ ...(p.id ? { id: p.id } : {}), ...r, nombre: r.nombre.trim(), activo: r.activo === 'true' }); await recargar(); } catch (e) { err(e); }
    };
    $('#add').onclick = () => edit();
    $$('[data-e]').forEach((b) => (b.onclick = () => edit(m.prov.get(b.dataset.e))));
  }

  if (tab === 'rs') {
    out.innerHTML = `<div class="card"><div class="card-head"><h2>Razones sociales</h2><button class="btn primary sm" id="add">+ Agregar</button></div><div class="table-wrap"><table>
      <thead><tr><th>Razón social</th><th>CUIT</th><th>Condición IVA</th><th>Sedes</th><th></th></tr></thead>
      <tbody>${m.razones.length ? m.razones.map((r) => `<tr><td><b>${esc(r.nombre)}</b></td><td>${esc(r.cuit || '—')}</td><td>${esc(r.condicion_iva || '—')}</td><td class="small">${locs().filter((l) => l.razon_social_id === r.id).map((l) => esc(l.nombre)).join(', ') || '—'}</td><td class="num"><button class="btn sm" data-e="${r.id}">Editar</button></td></tr>`).join('') : '<tr><td colspan="5" class="empty">Cargá la razón social de cada local y después asignala en "Sedes y galpones".</td></tr>'}</tbody></table></div></div>`;
    const edit = async (x = {}) => {
      const r = await modalForm({ title: x.id ? 'Editar razón social' : 'Nueva razón social', fields: [
        { name: 'nombre', label: 'Razón social', value: x.nombre, required: true }, { name: 'cuit', label: 'CUIT', value: x.cuit },
        { name: 'condicion_iva', label: 'Condición frente al IVA', type: 'select', value: x.condicion_iva || 'Responsable Inscripto', options: ['Responsable Inscripto', 'Monotributo', 'Exento'].map((s) => ({ value: s, label: s })) },
        { name: 'notas', label: 'Notas', type: 'textarea', value: x.notas },
      ] });
      if (!r) return;
      try { await db.saveRazon({ ...(x.id ? { id: x.id } : {}), ...r, nombre: r.nombre.trim() }); await recargar(); } catch (e) { err(e); }
    };
    $('#add').onclick = () => edit();
    $$('[data-e]').forEach((b) => (b.onclick = () => edit(m.rs.get(b.dataset.e))));
  }

  if (tab === 'sedes') {
    const lista = locs().filter((l) => l.activo !== false).sort((a, b) => (a.tipo === 'galpon') - (b.tipo === 'galpon') || locName(a.galpon_id).localeCompare(locName(b.galpon_id)) || a.nombre.localeCompare(b.nombre));
    const cand = locs().filter((l) => l.activo !== false && (l.tipo === 'galpon' || l.tipo === 'obrador'));
    out.innerHTML = `<div class="card"><div class="card-head"><h2>Sedes, galpones y razón social</h2></div><div class="table-wrap"><table>
      <thead><tr><th>Sede</th><th>Compra y recibe desde</th><th>Razón social con la que compra</th><th>Dirección (va en la orden de compra)</th><th></th></tr></thead>
      <tbody>${lista.map((l) => `<tr><td><b>${esc(l.nombre)}</b> ${l.tipo === 'galpon' ? '<span class="badge b-blue">Galpón</span>' : esGalpon(l.id) ? '<span class="badge b-blue">Centraliza compras</span>' : ''}</td><td>${l.galpon_id ? (l.galpon_id === l.id ? 'Es su propio galpón' : esc(locName(l.galpon_id))) : '<span class="badge b-amber">Sin asignar</span>'}</td><td>${l.razon_social_id ? esc(m.rs.get(l.razon_social_id)?.nombre || '—') : '<span class="badge b-amber">Sin cargar</span>'}</td><td class="small">${esc(l.direccion || '—')}</td><td class="num"><button class="btn sm" data-e="${l.id}">Editar</button></td></tr>`).join('')}</tbody></table></div></div>
      <p class="small muted" style="margin-top:10px">Rosario: todas las compras llegan al Galpón de Logística y de ahí salen a Güemes, Alto Rosario, Centro, Florida y Funes. Buenos Aires: Palermo centraliza y despacha a DOT. Al usuario que opera el Galpón de Rosario asignale el rol "Galpón" en Configuración → Usuarios.</p>`;
    $$('[data-e]').forEach((b) => (b.onclick = async () => {
      const l = loc(b.dataset.e);
      const r = await modalForm({ title: l.nombre, fields: [
        { name: 'galpon_id', label: 'Compra y recibe desde', type: 'select', value: l.galpon_id || '', options: [{ value: '', label: 'No compra por el sistema' }, ...cand.map((c) => ({ value: c.id, label: c.id === l.id ? c.nombre + ' (es su propio galpón)' : c.nombre }))] },
        { name: 'razon_social_id', label: 'Razón social', type: 'select', value: l.razon_social_id || '', options: [{ value: '', label: '— Sin cargar —' }, ...m.razones.map((x) => ({ value: x.id, label: x.nombre + (x.cuit ? ' · ' + x.cuit : '') }))] },
        { name: 'direccion', label: 'Dirección', value: l.direccion || '' },
      ] });
      if (!r) return;
      try { await db.saveLocation({ id: l.id, galpon_id: r.galpon_id || null, razon_social_id: r.razon_social_id || null, direccion: r.direccion || null }); await recargar(); } catch (e) { err(e); }
    }));
  }
}
