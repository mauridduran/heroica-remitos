-- =====================================================================
--  Módulo COMPRAS centralizadas (15/12/2026)
--  Circuito: el local pide insumos → Administración genera la orden de compra
--  (a la razón social del local, entrega en el galpón) → el galpón recibe →
--  el galpón despacha al local → el local controla la recepción.
--  Galpones: Rosario = Galpón Logística Rosario (nuevo) · Buenos Aires = Palermo.
--  Ejecutar completo en Supabase → SQL Editor. Después correr seed_compras.sql.
-- =====================================================================

-- ---------------------------------------------------------------------
--  Sedes: nuevo tipo "galpon", galpón que abastece a cada sede y razón social
-- ---------------------------------------------------------------------
alter table locations drop constraint if exists locations_tipo_check;
alter table locations add constraint locations_tipo_check check (tipo in ('obrador','local','galpon'));

create table if not exists razones_sociales (
  id         uuid primary key default gen_random_uuid(),
  nombre     text not null unique,
  cuit       text,
  condicion_iva text,
  notas      text,
  activo     boolean not null default true,
  created_at timestamptz not null default now()
);

alter table locations add column if not exists galpon_id       uuid references locations;  -- galpón que le compra y le despacha
alter table locations add column if not exists razon_social_id uuid references razones_sociales;
alter table locations add column if not exists direccion       text;

-- Rol para quien opera el galpón (recibe compras y despacha). Palermo lo opera su obrador.
alter table profiles drop constraint if exists profiles_rol_check;
alter table profiles add constraint profiles_rol_check check (rol in ('admin','obrador','local','galpon','pendiente'));

insert into locations (nombre, tipo, activo) values ('Galpón Logística Rosario', 'galpon', true)
on conflict (nombre) do nothing;

-- Rosario: Obrador Güemes y los locales que abastece compran por el galpón de Rosario
update locations set galpon_id = (select id from locations where nombre = 'Galpón Logística Rosario')
where galpon_id is null and (
  (tipo = 'obrador' and nombre ilike '%guemes%')
  or obrador_id = (select id from locations where tipo = 'obrador' and nombre ilike '%guemes%' limit 1)
  or nombre = 'Galpón Logística Rosario');
-- Buenos Aires: Palermo centraliza (es galpón de sí mismo) y despacha a DOT
update locations set galpon_id = (select id from locations where tipo = 'obrador' and nombre ilike '%palermo%' limit 1)
where galpon_id is null and (
  (tipo = 'obrador' and nombre ilike '%palermo%')
  or obrador_id = (select id from locations where tipo = 'obrador' and nombre ilike '%palermo%' limit 1));

-- ---------------------------------------------------------------------
--  Maestros: proveedores e insumos (catálogo por galpón)
-- ---------------------------------------------------------------------
create table if not exists proveedores (
  id         uuid primary key default gen_random_uuid(),
  nombre     text not null unique,
  cuit       text,
  contacto   text,
  telefono   text,       -- WhatsApp para mandarle la orden
  email      text,
  notas      text,
  activo     boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists insumos (
  id           uuid primary key default gen_random_uuid(),
  galpon_id    uuid not null references locations,
  nombre       text not null,
  unidad       text not null default 'u',
  rubro        text,
  proveedor_id uuid references proveedores,
  frecuente    boolean not null default false,
  precio_ref   numeric(14,2) not null default 0,   -- último precio de compra (se actualiza solo al comprar)
  notas        text,
  activo       boolean not null default true,
  created_at   timestamptz not null default now(),
  unique (galpon_id, nombre)
);
create index if not exists insumos_galpon_idx on insumos (galpon_id, activo);

-- ---------------------------------------------------------------------
--  Pedidos de los locales
-- ---------------------------------------------------------------------
create table if not exists compra_pedidos (
  id              uuid primary key default gen_random_uuid(),
  numero          bigint generated always as identity unique,
  location_id     uuid not null references locations,     -- quién pide (y a quién se le despacha)
  galpon_id       uuid not null references locations,
  fecha_necesaria date,
  notas           text,
  estado          text not null default 'pendiente'
                  check (estado in ('pendiente','en_proceso','completo','cancelado')),
  creado_por      uuid references profiles,
  creado_at       timestamptz not null default now()
);
create index if not exists compra_pedidos_loc_idx on compra_pedidos (location_id, creado_at);
create index if not exists compra_pedidos_galpon_idx on compra_pedidos (galpon_id, estado);

-- Estado de cada renglón:
--  pendiente → comprado (en una OC) → en_galpon (llegó al galpón) → despachado → recibido
--  (o rechazado por Administración). "en_galpon" también si sale del stock del galpón.
create table if not exists compra_pedido_items (
  id          uuid primary key default gen_random_uuid(),
  pedido_id   uuid not null references compra_pedidos on delete cascade,
  insumo_id   uuid references insumos,
  descripcion text,                   -- para lo que no está en el catálogo
  unidad      text,
  cantidad    numeric(12,3) not null check (cantidad > 0),
  obs         text,
  estado      text not null default 'pendiente'
              check (estado in ('pendiente','comprado','en_galpon','despachado','recibido','rechazado')),
  motivo      text,                   -- rechazo / desde stock
  check (insumo_id is not null or coalesce(descripcion, '') <> '')
);
create index if not exists compra_pedido_items_pedido_idx on compra_pedido_items (pedido_id);
create index if not exists compra_pedido_items_estado_idx on compra_pedido_items (estado);

-- ---------------------------------------------------------------------
--  Órdenes de compra (una por proveedor + razón social + galpón)
-- ---------------------------------------------------------------------
create table if not exists ordenes_compra (
  id               uuid primary key default gen_random_uuid(),
  numero           bigint generated always as identity unique,
  proveedor_id     uuid references proveedores,
  galpon_id        uuid not null references locations,          -- dónde entrega el proveedor
  razon_social_id  uuid references razones_sociales,            -- a quién factura
  estado           text not null default 'enviada'
                   check (estado in ('enviada','recibida','con_diferencias','anulada')),
  fecha_entrega    date,
  obs              text,
  nro_factura      text,
  monto_factura    numeric(14,2),
  facturada_at     timestamptz,
  obs_recepcion    text,
  anulada_motivo   text,
  creado_por       uuid references profiles,
  creado_at        timestamptz not null default now(),
  recibida_por     uuid references profiles,
  recibida_at      timestamptz
);
create index if not exists ordenes_compra_galpon_idx on ordenes_compra (galpon_id, estado);

create table if not exists oc_items (
  id                uuid primary key default gen_random_uuid(),
  oc_id             uuid not null references ordenes_compra on delete cascade,
  pedido_item_id    uuid unique references compra_pedido_items, -- null = compra para stock del galpón
  location_id       uuid references locations,                  -- destino final del renglón
  insumo_id         uuid references insumos,
  descripcion       text,
  unidad            text,
  cantidad          numeric(12,3) not null check (cantidad > 0),
  precio            numeric(14,2) not null default 0,
  cantidad_recibida numeric(12,3),
  obs               text
);
create index if not exists oc_items_oc_idx on oc_items (oc_id);

-- ---------------------------------------------------------------------
--  Despachos galpón → sede
-- ---------------------------------------------------------------------
create table if not exists compra_despachos (
  id             uuid primary key default gen_random_uuid(),
  numero         bigint generated always as identity unique,
  galpon_id      uuid not null references locations,
  destino_id     uuid not null references locations,
  estado         text not null default 'en_transito'
                 check (estado in ('en_transito','recibido','con_diferencias','anulado')),
  entregado_por  text,
  obs            text,
  obs_recepcion  text,
  despachado_por uuid references profiles,
  despachado_at  timestamptz not null default now(),
  recibido_por   uuid references profiles,
  recibido_at    timestamptz
);
create index if not exists compra_despachos_dest_idx on compra_despachos (destino_id, estado);

create table if not exists despacho_items (
  id                uuid primary key default gen_random_uuid(),
  despacho_id       uuid not null references compra_despachos on delete cascade,
  pedido_item_id    uuid references compra_pedido_items,
  insumo_id         uuid references insumos,
  descripcion       text,
  unidad            text,
  cantidad_enviada  numeric(12,3) not null check (cantidad_enviada > 0),
  cantidad_recibida numeric(12,3),
  obs               text
);
create index if not exists despacho_items_desp_idx on despacho_items (despacho_id);

-- ---------------------------------------------------------------------
--  Historial (trazabilidad + tiempo real)
-- ---------------------------------------------------------------------
create table if not exists compra_eventos (
  id             bigint generated always as identity primary key,
  doc            text not null check (doc in ('pedido','oc','despacho')),
  doc_id         uuid not null,
  doc_label      text,            -- P-0012, OC-0034, D-0007
  galpon_id      uuid,
  location_id    uuid,            -- sede involucrada (para que la vea)
  tipo           text not null,
  detalle        text,
  usuario_id     uuid references profiles,
  usuario_nombre text,
  created_at     timestamptz not null default now()
);
create index if not exists compra_eventos_doc_idx on compra_eventos (doc, doc_id);

-- ---------------------------------------------------------------------
--  Helpers
-- ---------------------------------------------------------------------
create or replace function opera_galpon(p_galpon uuid) returns boolean
language sql stable security definer set search_path = public as
$$ select mi_rol() = 'admin' or (mi_rol() in ('galpon','obrador') and mi_local() = p_galpon) $$;

create or replace function compra_evento(p_doc text, p_id uuid, p_label text, p_galpon uuid, p_loc uuid, p_tipo text, p_detalle text)
returns void language sql security definer set search_path = public as
$$ insert into compra_eventos (doc, doc_id, doc_label, galpon_id, location_id, tipo, detalle, usuario_id, usuario_nombre)
   values (p_doc, p_id, p_label, p_galpon, p_loc, p_tipo, p_detalle, auth.uid(), mi_nombre()) $$;

create or replace function compra_lbl(p_pref text, p_n bigint) returns text
language sql immutable as $$ select p_pref || '-' || lpad(p_n::text, 4, '0') $$;

-- Recalcula el estado del pedido según sus renglones
create or replace function actualizar_estado_pedido(p_pedido uuid) returns void
language plpgsql security definer set search_path = public as
$$
declare v_total int; v_pend int; v_fin int;
begin
  select count(*) filter (where estado <> 'rechazado'),
         count(*) filter (where estado = 'pendiente'),
         count(*) filter (where estado = 'recibido')
    into v_total, v_pend, v_fin
  from compra_pedido_items where pedido_id = p_pedido;
  update compra_pedidos set estado = case
      when estado = 'cancelado' then 'cancelado'
      when v_total = 0 then 'cancelado'
      when v_fin = v_total then 'completo'
      when v_pend = v_total then 'pendiente'
      else 'en_proceso' end
  where id = p_pedido;
end;
$$;

-- ---------------------------------------------------------------------
--  Operaciones (RPC)
-- ---------------------------------------------------------------------

-- p: { location_id, fecha_necesaria, notas, items: [{insumo_id | descripcion, unidad, cantidad, obs}] }
create or replace function crear_pedido_compra(p jsonb) returns uuid
language plpgsql security definer set search_path = public as
$$
declare v_loc uuid := (p->>'location_id')::uuid; v_galpon uuid; v_id uuid; v_num bigint; v_n int;
begin
  if mi_rol() = 'admin' then null;
  elsif mi_rol() in ('local','obrador','galpon') and v_loc = mi_local() then null;
  else raise exception 'Solo podés pedir insumos para tu sede'; end if;
  select galpon_id into v_galpon from locations where id = v_loc;
  if v_galpon is null then raise exception 'La sede no tiene galpón de compras asignado (Compras → Catálogo → Sedes)'; end if;

  insert into compra_pedidos (location_id, galpon_id, fecha_necesaria, notas, creado_por)
  values (v_loc, v_galpon, nullif(p->>'fecha_necesaria','')::date, nullif(p->>'notas',''), auth.uid())
  returning id, numero into v_id, v_num;

  insert into compra_pedido_items (pedido_id, insumo_id, descripcion, unidad, cantidad, obs)
  select v_id, x.insumo_id, nullif(trim(x.descripcion),''), coalesce(nullif(x.unidad,''), i.unidad), x.cantidad, nullif(x.obs,'')
  from jsonb_to_recordset(p->'items') as x(insumo_id uuid, descripcion text, unidad text, cantidad numeric, obs text)
  left join insumos i on i.id = x.insumo_id
  where x.cantidad > 0 and (x.insumo_id is not null or coalesce(trim(x.descripcion),'') <> '');
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'El pedido no tiene insumos'; end if;

  perform compra_evento('pedido', v_id, compra_lbl('P', v_num), v_galpon, v_loc, 'pedido', v_n || ' insumos');
  return v_id;
end;
$$;

-- El que pidió (mientras nada se compró) o Administración cancela el pedido
create or replace function cancelar_pedido_compra(p_id uuid, p_motivo text) returns void
language plpgsql security definer set search_path = public as
$$
declare r compra_pedidos;
begin
  select * into r from compra_pedidos where id = p_id for update;
  if not found then raise exception 'Pedido inexistente'; end if;
  if not (mi_rol() = 'admin' or r.location_id = mi_local()) then raise exception 'No tenés permiso'; end if;
  if exists (select 1 from compra_pedido_items where pedido_id = p_id and estado not in ('pendiente','rechazado')) then
    raise exception 'Ya hay insumos comprados de este pedido: rechazá solo los renglones que falten';
  end if;
  update compra_pedido_items set estado = 'rechazado', motivo = coalesce(nullif(p_motivo,''), 'Pedido cancelado') where pedido_id = p_id;
  update compra_pedidos set estado = 'cancelado' where id = p_id;
  perform compra_evento('pedido', p_id, compra_lbl('P', r.numero), r.galpon_id, r.location_id, 'cancelado', nullif(p_motivo,''));
end;
$$;

-- Administración rechaza renglones pendientes, o los marca "sale del stock del galpón"
-- p_accion: 'rechazar' | 'stock'
create or replace function resolver_items_pedido(p_items uuid[], p_accion text, p_motivo text) returns void
language plpgsql security definer set search_path = public as
$$
declare r record;
begin
  for r in select i.id, i.pedido_id, p.galpon_id, p.location_id, p.numero
           from compra_pedido_items i join compra_pedidos p on p.id = i.pedido_id where i.id = any(p_items) loop
    if not opera_galpon(r.galpon_id) then raise exception 'No tenés permiso'; end if;
    if p_accion = 'rechazar' and mi_rol() <> 'admin' then raise exception 'Solo Administración rechaza pedidos'; end if;
    update compra_pedido_items set
      estado = case when p_accion = 'rechazar' then 'rechazado'
                    when r.location_id = r.galpon_id then 'recibido' else 'en_galpon' end,
      motivo = coalesce(nullif(p_motivo,''), case when p_accion = 'rechazar' then 'Rechazado' else 'Sale del stock del galpón' end)
    where id = r.id and estado = 'pendiente';
    perform actualizar_estado_pedido(r.pedido_id);
    perform compra_evento('pedido', r.pedido_id, compra_lbl('P', r.numero), r.galpon_id, r.location_id,
      case when p_accion = 'rechazar' then 'rechazado' else 'stock' end, nullif(p_motivo,''));
  end loop;
end;
$$;

-- p: { proveedor_id, galpon_id, razon_social_id, fecha_entrega, obs,
--      items: [{ pedido_item_id?, location_id?, insumo_id | descripcion, unidad, cantidad, precio }] }
create or replace function crear_orden_compra(p jsonb) returns uuid
language plpgsql security definer set search_path = public as
$$
declare v_id uuid; v_num bigint; v_galpon uuid := (p->>'galpon_id')::uuid; v_n int; r record;
begin
  if mi_rol() <> 'admin' then raise exception 'Solo Administración genera órdenes de compra'; end if;
  if v_galpon is null then raise exception 'Falta el galpón de entrega'; end if;

  insert into ordenes_compra (proveedor_id, galpon_id, razon_social_id, fecha_entrega, obs, creado_por)
  values (nullif(p->>'proveedor_id','')::uuid, v_galpon, nullif(p->>'razon_social_id','')::uuid,
          nullif(p->>'fecha_entrega','')::date, nullif(p->>'obs',''), auth.uid())
  returning id, numero into v_id, v_num;

  -- Renglones de pedidos: tienen que estar pendientes
  if exists (select 1 from jsonb_to_recordset(p->'items') as x(pedido_item_id uuid)
             join compra_pedido_items i on i.id = x.pedido_item_id where i.estado <> 'pendiente') then
    raise exception 'Algún insumo ya fue comprado o rechazado: actualizá la pantalla';
  end if;

  insert into oc_items (oc_id, pedido_item_id, location_id, insumo_id, descripcion, unidad, cantidad, precio)
  select v_id, x.pedido_item_id, coalesce(pd.location_id, x.location_id, v_galpon),
         coalesce(x.insumo_id, pi.insumo_id), coalesce(nullif(x.descripcion,''), pi.descripcion),
         coalesce(nullif(x.unidad,''), pi.unidad, ins.unidad), x.cantidad, coalesce(x.precio, 0)
  from jsonb_to_recordset(p->'items') as x(pedido_item_id uuid, location_id uuid, insumo_id uuid, descripcion text, unidad text, cantidad numeric, precio numeric)
  left join compra_pedido_items pi on pi.id = x.pedido_item_id
  left join compra_pedidos pd on pd.id = pi.pedido_id
  left join insumos ins on ins.id = coalesce(x.insumo_id, pi.insumo_id)
  where x.cantidad > 0;
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'La orden no tiene renglones'; end if;

  update compra_pedido_items set estado = 'comprado'
  where id in (select pedido_item_id from oc_items where oc_id = v_id and pedido_item_id is not null);

  -- último precio de referencia
  update insumos s set precio_ref = o.precio
  from oc_items o where o.oc_id = v_id and o.insumo_id = s.id and o.precio > 0;

  for r in select distinct pi.pedido_id, pd.numero, pd.location_id from oc_items o
           join compra_pedido_items pi on pi.id = o.pedido_item_id join compra_pedidos pd on pd.id = pi.pedido_id
           where o.oc_id = v_id loop
    perform actualizar_estado_pedido(r.pedido_id);
    perform compra_evento('pedido', r.pedido_id, compra_lbl('P', r.numero), v_galpon, r.location_id, 'comprado', 'En ' || compra_lbl('OC', v_num));
  end loop;
  perform compra_evento('oc', v_id, compra_lbl('OC', v_num), v_galpon, null, 'oc_creada', v_n || ' renglones');
  return v_id;
end;
$$;

create or replace function anular_orden_compra(p_id uuid, p_motivo text) returns void
language plpgsql security definer set search_path = public as
$$
declare o ordenes_compra; r record;
begin
  select * into o from ordenes_compra where id = p_id for update;
  if not found then raise exception 'Orden inexistente'; end if;
  if mi_rol() <> 'admin' then raise exception 'Solo Administración anula órdenes'; end if;
  if o.estado <> 'enviada' then raise exception 'Solo se anula una orden que el galpón todavía no recibió'; end if;
  update ordenes_compra set estado = 'anulada', anulada_motivo = p_motivo where id = p_id;
  update compra_pedido_items set estado = 'pendiente'
  where id in (select pedido_item_id from oc_items where oc_id = p_id and pedido_item_id is not null);
  for r in select distinct pi.pedido_id from oc_items x join compra_pedido_items pi on pi.id = x.pedido_item_id where x.oc_id = p_id loop
    perform actualizar_estado_pedido(r.pedido_id);
  end loop;
  perform compra_evento('oc', p_id, compra_lbl('OC', o.numero), o.galpon_id, null, 'anulada', p_motivo);
end;
$$;

-- El galpón controla lo que entregó el proveedor.
-- p_items: [{ id (oc_item), cantidad_recibida, obs }]
create or replace function recibir_orden_compra(p_id uuid, p_items jsonb, p_obs text, p_nro_factura text default null, p_monto numeric default null) returns text
language plpgsql security definer set search_path = public as
$$
declare o ordenes_compra; v_dif int; v_estado text; r record;
begin
  select * into o from ordenes_compra where id = p_id for update;
  if not found then raise exception 'Orden inexistente'; end if;
  if not opera_galpon(o.galpon_id) then raise exception 'Solo el galpón de entrega o Administración reciben esta orden'; end if;
  if o.estado <> 'enviada' then raise exception 'La orden ya fue recibida o está anulada'; end if;

  update oc_items i set cantidad_recibida = x.cantidad_recibida, obs = nullif(x.obs,'')
  from jsonb_to_recordset(p_items) as x(id uuid, cantidad_recibida numeric, obs text)
  where i.id = x.id and i.oc_id = p_id;
  if exists (select 1 from oc_items where oc_id = p_id and cantidad_recibida is null) then
    raise exception 'Falta cargar la cantidad recibida de algún renglón';
  end if;

  select count(*) into v_dif from oc_items where oc_id = p_id and cantidad_recibida <> cantidad;
  v_estado := case when v_dif > 0 then 'con_diferencias' else 'recibida' end;
  update ordenes_compra set estado = v_estado, recibida_at = now(), recibida_por = auth.uid(), obs_recepcion = nullif(p_obs,''),
         nro_factura = coalesce(nullif(p_nro_factura,''), nro_factura), monto_factura = coalesce(p_monto, monto_factura),
         facturada_at = case when coalesce(nullif(p_nro_factura,''), nro_factura) is not null then coalesce(facturada_at, now()) end
  where id = p_id;

  -- Lo que llegó (aunque sea parcial) queda en el galpón para despachar; lo que no llegó vuelve a pendiente.
  -- Si el pedido es del propio galpón (Palermo), queda recibido directamente.
  for r in select x.pedido_item_id, x.cantidad_recibida, x.cantidad as cant_oc, pi.pedido_id, pd.location_id, pd.numero,
                  pi.insumo_id, pi.descripcion, pi.unidad
           from oc_items x join compra_pedido_items pi on pi.id = x.pedido_item_id join compra_pedidos pd on pd.id = pi.pedido_id
           where x.oc_id = p_id loop
    update compra_pedido_items set
      estado = case when r.cantidad_recibida <= 0 then 'pendiente'
                    when r.location_id = o.galpon_id then 'recibido' else 'en_galpon' end,
      cantidad = case when r.cantidad_recibida > 0 then r.cantidad_recibida else cantidad end,
      motivo = case when r.cantidad_recibida <= 0 then 'No llegó en ' || compra_lbl('OC', o.numero) else motivo end
    where id = r.pedido_item_id;
    -- Si el proveedor no lo entregó, el renglón se libera para volver a comprarlo
    if r.cantidad_recibida <= 0 then update oc_items set pedido_item_id = null where oc_id = p_id and pedido_item_id = r.pedido_item_id; end if;
    -- Entrega parcial: lo que faltó queda como renglón pendiente nuevo para volver a comprarlo
    if r.cantidad_recibida > 0 and r.cantidad_recibida < r.cant_oc then
      insert into compra_pedido_items (pedido_id, insumo_id, descripcion, unidad, cantidad, estado, motivo)
      values (r.pedido_id, r.insumo_id, r.descripcion, r.unidad, r.cant_oc - r.cantidad_recibida, 'pendiente', 'Faltó en ' || compra_lbl('OC', o.numero));
    end if;
    perform actualizar_estado_pedido(r.pedido_id);
    perform compra_evento('pedido', r.pedido_id, compra_lbl('P', r.numero), o.galpon_id, r.location_id,
      case when r.cantidad_recibida <= 0 then 'no_llego' when r.location_id = o.galpon_id then 'recibido' else 'en_galpon' end, compra_lbl('OC', o.numero));
  end loop;

  perform compra_evento('oc', p_id, compra_lbl('OC', o.numero), o.galpon_id, null, v_estado,
    case when v_dif > 0 then v_dif || ' renglones con diferencia' else 'Todo OK' end);
  return v_estado;
end;
$$;

create or replace function facturar_orden_compra(p_id uuid, p_nro text, p_monto numeric) returns void
language plpgsql security definer set search_path = public as
$$
declare o ordenes_compra;
begin
  select * into o from ordenes_compra where id = p_id for update;
  if mi_rol() <> 'admin' then raise exception 'Solo Administración carga facturas'; end if;
  if o.estado = 'anulada' then raise exception 'La orden está anulada'; end if;
  update ordenes_compra set nro_factura = nullif(p_nro,''), monto_factura = p_monto, facturada_at = now() where id = p_id;
  perform compra_evento('oc', p_id, compra_lbl('OC', o.numero), o.galpon_id, null, 'facturada', 'Factura ' || coalesce(p_nro,'') );
end;
$$;

-- p: { galpon_id, destino_id, entregado_por, obs, items: [{ pedido_item_id? , insumo_id | descripcion, unidad, cantidad }] }
create or replace function crear_despacho_compra(p jsonb) returns uuid
language plpgsql security definer set search_path = public as
$$
declare v_g uuid := (p->>'galpon_id')::uuid; v_d uuid := (p->>'destino_id')::uuid; v_id uuid; v_num bigint; v_n int; r record;
begin
  if not opera_galpon(v_g) then raise exception 'Solo el galpón o Administración despachan'; end if;
  if v_d = v_g then raise exception 'El destino tiene que ser otra sede'; end if;
  if exists (select 1 from jsonb_to_recordset(p->'items') as x(pedido_item_id uuid)
             join compra_pedido_items i on i.id = x.pedido_item_id
             join compra_pedidos pd on pd.id = i.pedido_id
             where i.estado <> 'en_galpon' or pd.location_id <> v_d or pd.galpon_id <> v_g) then
    raise exception 'Algún insumo no está en el galpón o es de otra sede: actualizá la pantalla';
  end if;

  insert into compra_despachos (galpon_id, destino_id, entregado_por, obs, despachado_por)
  values (v_g, v_d, nullif(p->>'entregado_por',''), nullif(p->>'obs',''), auth.uid())
  returning id, numero into v_id, v_num;

  insert into despacho_items (despacho_id, pedido_item_id, insumo_id, descripcion, unidad, cantidad_enviada)
  select v_id, x.pedido_item_id, coalesce(x.insumo_id, pi.insumo_id), coalesce(nullif(x.descripcion,''), pi.descripcion),
         coalesce(nullif(x.unidad,''), pi.unidad, ins.unidad), x.cantidad
  from jsonb_to_recordset(p->'items') as x(pedido_item_id uuid, insumo_id uuid, descripcion text, unidad text, cantidad numeric)
  left join compra_pedido_items pi on pi.id = x.pedido_item_id
  left join insumos ins on ins.id = coalesce(x.insumo_id, pi.insumo_id)
  where x.cantidad > 0;
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'El despacho no tiene insumos'; end if;

  update compra_pedido_items set estado = 'despachado'
  where id in (select pedido_item_id from despacho_items where despacho_id = v_id and pedido_item_id is not null);
  for r in select distinct pi.pedido_id, pd.numero from despacho_items x
           join compra_pedido_items pi on pi.id = x.pedido_item_id join compra_pedidos pd on pd.id = pi.pedido_id where x.despacho_id = v_id loop
    perform actualizar_estado_pedido(r.pedido_id);
    perform compra_evento('pedido', r.pedido_id, compra_lbl('P', r.numero), v_g, v_d, 'despachado', 'En ' || compra_lbl('D', v_num));
  end loop;
  perform compra_evento('despacho', v_id, compra_lbl('D', v_num), v_g, v_d, 'despachado', v_n || ' insumos');
  return v_id;
end;
$$;

-- La sede destino controla lo que llegó. p_items: [{ id (despacho_item), cantidad_recibida, obs }]
create or replace function recibir_despacho_compra(p_id uuid, p_items jsonb, p_obs text) returns text
language plpgsql security definer set search_path = public as
$$
declare d compra_despachos; v_dif int; v_estado text; r record;
begin
  select * into d from compra_despachos where id = p_id for update;
  if not found then raise exception 'Despacho inexistente'; end if;
  if not (mi_rol() = 'admin' or d.destino_id = mi_local()) then raise exception 'Solo la sede destino recibe este despacho'; end if;
  if d.estado <> 'en_transito' then raise exception 'El despacho ya fue recibido o está anulado'; end if;

  update despacho_items i set cantidad_recibida = x.cantidad_recibida, obs = nullif(x.obs,'')
  from jsonb_to_recordset(p_items) as x(id uuid, cantidad_recibida numeric, obs text)
  where i.id = x.id and i.despacho_id = p_id;
  if exists (select 1 from despacho_items where despacho_id = p_id and cantidad_recibida is null) then
    raise exception 'Falta cargar la cantidad recibida de algún insumo';
  end if;
  select count(*) into v_dif from despacho_items where despacho_id = p_id and cantidad_recibida <> cantidad_enviada;
  v_estado := case when v_dif > 0 then 'con_diferencias' else 'recibido' end;
  update compra_despachos set estado = v_estado, recibido_at = now(), recibido_por = auth.uid(), obs_recepcion = nullif(p_obs,'') where id = p_id;

  update compra_pedido_items set estado = 'recibido'
  where id in (select pedido_item_id from despacho_items where despacho_id = p_id and pedido_item_id is not null);
  for r in select distinct pi.pedido_id, pd.numero from despacho_items x
           join compra_pedido_items pi on pi.id = x.pedido_item_id join compra_pedidos pd on pd.id = pi.pedido_id where x.despacho_id = p_id loop
    perform actualizar_estado_pedido(r.pedido_id);
    perform compra_evento('pedido', r.pedido_id, compra_lbl('P', r.numero), d.galpon_id, d.destino_id, 'recibido', compra_lbl('D', d.numero));
  end loop;
  perform compra_evento('despacho', p_id, compra_lbl('D', d.numero), d.galpon_id, d.destino_id, v_estado,
    case when v_dif > 0 then v_dif || ' insumos con diferencia' else 'Todo OK' end);
  return v_estado;
end;
$$;

create or replace function anular_despacho_compra(p_id uuid, p_motivo text) returns void
language plpgsql security definer set search_path = public as
$$
declare d compra_despachos; r record;
begin
  select * into d from compra_despachos where id = p_id for update;
  if not found then raise exception 'Despacho inexistente'; end if;
  if not opera_galpon(d.galpon_id) then raise exception 'No tenés permiso'; end if;
  if d.estado <> 'en_transito' then raise exception 'Solo se anula un despacho que todavía no se recibió'; end if;
  update compra_despachos set estado = 'anulado', obs = concat_ws(' · ', obs, 'Anulado: ' || p_motivo) where id = p_id;
  update compra_pedido_items set estado = 'en_galpon'
  where id in (select pedido_item_id from despacho_items where despacho_id = p_id and pedido_item_id is not null);
  for r in select distinct pi.pedido_id from despacho_items x join compra_pedido_items pi on pi.id = x.pedido_item_id where x.despacho_id = p_id loop
    perform actualizar_estado_pedido(r.pedido_id);
  end loop;
  perform compra_evento('despacho', p_id, compra_lbl('D', d.numero), d.galpon_id, d.destino_id, 'anulado', p_motivo);
end;
$$;

-- ---------------------------------------------------------------------
--  Seguridad (RLS): las modificaciones pasan por las RPC de arriba
-- ---------------------------------------------------------------------
alter table razones_sociales    enable row level security;
alter table proveedores         enable row level security;
alter table insumos             enable row level security;
alter table compra_pedidos      enable row level security;
alter table compra_pedido_items enable row level security;
alter table ordenes_compra      enable row level security;
alter table oc_items            enable row level security;
alter table compra_despachos    enable row level security;
alter table despacho_items      enable row level security;
alter table compra_eventos      enable row level security;

-- Maestros: todos los usuarios activos leen; Administración edita
drop policy if exists rs_read on razones_sociales;   create policy rs_read on razones_sociales for select to authenticated using (mi_rol() <> 'pendiente');
drop policy if exists rs_admin on razones_sociales;  create policy rs_admin on razones_sociales for all to authenticated using (mi_rol() = 'admin') with check (mi_rol() = 'admin');
drop policy if exists prov_read on proveedores;      create policy prov_read on proveedores for select to authenticated using (mi_rol() <> 'pendiente');
drop policy if exists prov_admin on proveedores;     create policy prov_admin on proveedores for all to authenticated using (mi_rol() = 'admin') with check (mi_rol() = 'admin');
drop policy if exists ins_read on insumos;           create policy ins_read on insumos for select to authenticated using (mi_rol() <> 'pendiente');
drop policy if exists ins_admin on insumos;          create policy ins_admin on insumos for all to authenticated using (mi_rol() = 'admin') with check (mi_rol() = 'admin');

-- Pedidos: Administración todo; el galpón los suyos; la sede los propios
drop policy if exists cped_read on compra_pedidos;
create policy cped_read on compra_pedidos for select to authenticated using (opera_galpon(galpon_id) or location_id = mi_local());
drop policy if exists cpit_read on compra_pedido_items;
create policy cpit_read on compra_pedido_items for select to authenticated using (exists (select 1 from compra_pedidos p where p.id = pedido_id));

-- Órdenes de compra (con precios): Administración y el galpón de entrega
drop policy if exists oc_read on ordenes_compra;
create policy oc_read on ordenes_compra for select to authenticated using (opera_galpon(galpon_id));
drop policy if exists oci_read on oc_items;
create policy oci_read on oc_items for select to authenticated using (exists (select 1 from ordenes_compra o where o.id = oc_id));

-- Despachos: Administración, el galpón y la sede destino
drop policy if exists cdes_read on compra_despachos;
create policy cdes_read on compra_despachos for select to authenticated using (opera_galpon(galpon_id) or destino_id = mi_local());
drop policy if exists dit_read on despacho_items;
create policy dit_read on despacho_items for select to authenticated using (exists (select 1 from compra_despachos d where d.id = despacho_id));

drop policy if exists cev_read on compra_eventos;
create policy cev_read on compra_eventos for select to authenticated using (
  opera_galpon(galpon_id) or (location_id is not null and location_id = mi_local()));

grant select, insert, update, delete on razones_sociales, proveedores, insumos, compra_pedidos, compra_pedido_items,
  ordenes_compra, oc_items, compra_despachos, despacho_items, compra_eventos to authenticated;
grant all on razones_sociales, proveedores, insumos, compra_pedidos, compra_pedido_items,
  ordenes_compra, oc_items, compra_despachos, despacho_items, compra_eventos to service_role;
grant execute on all functions in schema public to authenticated;

-- Tiempo real
do $$
begin
  begin alter publication supabase_realtime add table compra_eventos; exception when duplicate_object then null; end;
end $$;
