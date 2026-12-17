-- Conteo de stock y pedido sugerido (17/12/2026)
-- A partir del informe «Sistema de pedidos de Heroica» (Guía Compras, 16/12/2026):
--  · Parámetros de pedido por local e insumo: stock necesario domingo / miércoles, pedido fijo
--    («si no se cuenta, pedir»), consumo semanal, frecuencia de conteo y confianza del cálculo.
--  · Conteos de stock (domingo general, miércoles refuerzo de perecederos) que generan el pedido.
--  · Queda registrado qué se contó, qué sugería el sistema y qué se pidió, para medir consumo real.

create table if not exists insumo_parametros (
  id                        uuid primary key default gen_random_uuid(),
  location_id               uuid not null references locations on delete cascade,
  insumo_id                 uuid not null references insumos on delete cascade,
  stock_necesario_domingo   numeric(12,3),          -- lo que tiene que haber después de recibir el pedido del domingo
  stock_necesario_miercoles numeric(12,3),          -- solo artículos del refuerzo del miércoles
  pedido_fijo               numeric(12,3),          -- se pide aunque no se cuente (artículos frecuentes)
  consumo_semanal           numeric(12,3),
  frecuencia                text check (frecuencia in ('domingo','dom_mie','solo_domingo','quincenal','fijo_externo')),
  confianza                 text check (confianza in ('alta','media','baja','sin_datos','provisoria')),
  frecuente                 boolean not null default false,
  pedido_fijo_externo       text,                   -- ej. «Xavia»: entra con pedido fijo, no se pide
  insumo_produccion         boolean not null default false,
  alerta_falta              numeric(4,2) not null default 0.6,  -- «falta pedir» si stock + pedido < este % del stock necesario
  ultimo_stock              numeric(12,3),
  fecha_ultimo_stock        date,
  activo                    boolean not null default true,
  nota                      text,
  updated_at                timestamptz not null default now(),
  unique (location_id, insumo_id)
);
create index if not exists insumo_parametros_loc_idx on insumo_parametros (location_id);

create table if not exists compra_conteos (
  id          uuid primary key default gen_random_uuid(),
  numero      bigint generated always as identity unique,
  location_id uuid not null references locations,
  tipo        text not null check (tipo in ('domingo','miercoles','otro')),
  fecha       date not null default current_date,
  pedido_id   uuid references compra_pedidos,
  notas       text,
  creado_por  uuid references profiles,
  creado_at   timestamptz not null default now()
);
create index if not exists compra_conteos_loc_idx on compra_conteos (location_id, fecha);

create table if not exists compra_conteo_items (
  id              uuid primary key default gen_random_uuid(),
  conteo_id       uuid not null references compra_conteos on delete cascade,
  insumo_id       uuid not null references insumos,
  stock           numeric(12,3),        -- null = no se contó
  stock_necesario numeric(12,3),
  sugerido        numeric(12,3),
  pedido          numeric(12,3),
  estado          text                  -- ok, falta, de_mas, sin_contar, pedido_sin_contar, revisar_unidad, sin_stock_necesario
);
create index if not exists compra_conteo_items_conteo_idx on compra_conteo_items (conteo_id);
create index if not exists compra_conteo_items_insumo_idx on compra_conteo_items (insumo_id);

-- p: { location_id, tipo, fecha, notas, fecha_necesaria,
--      items: [{ insumo_id, stock, stock_necesario, sugerido, pedido, estado }] }
-- Guarda el conteo y, si hay algo para pedir, crea el pedido de compra.
create or replace function registrar_conteo_compra(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as
$$
declare
  v_loc  uuid := (p->>'location_id')::uuid;
  v_tipo text := coalesce(nullif(p->>'tipo', ''), 'domingo');
  v_id   uuid;
  v_ped  uuid;
  v_n    int;
  v_items jsonb;
begin
  if mi_rol() = 'admin' then null;
  elsif mi_rol() in ('local','obrador','galpon') and v_loc = mi_local() then null;
  else raise exception 'Solo podés cargar el conteo de tu sede'; end if;

  insert into compra_conteos (location_id, tipo, fecha, notas, creado_por)
  values (v_loc, v_tipo, coalesce(nullif(p->>'fecha', '')::date, current_date), nullif(p->>'notas', ''), auth.uid())
  returning id into v_id;

  insert into compra_conteo_items (conteo_id, insumo_id, stock, stock_necesario, sugerido, pedido, estado)
  select v_id, x.insumo_id, x.stock, x.stock_necesario, x.sugerido, x.pedido, nullif(x.estado, '')
  from jsonb_to_recordset(coalesce(p->'items', '[]'::jsonb))
       as x(insumo_id uuid, stock numeric, stock_necesario numeric, sugerido numeric, pedido numeric, estado text)
  where x.insumo_id is not null and (x.stock is not null or coalesce(x.pedido, 0) > 0 or coalesce(x.estado, '') <> '');
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'El conteo está vacío'; end if;

  -- Último stock conocido en los parámetros del local
  update insumo_parametros ip set ultimo_stock = ci.stock, fecha_ultimo_stock = c.fecha, updated_at = now()
  from compra_conteo_items ci join compra_conteos c on c.id = ci.conteo_id
  where ci.conteo_id = v_id and ci.stock is not null and ip.location_id = v_loc and ip.insumo_id = ci.insumo_id;

  select jsonb_agg(jsonb_build_object('insumo_id', x->>'insumo_id', 'cantidad', (x->>'pedido')::numeric))
  into v_items
  from jsonb_array_elements(coalesce(p->'items', '[]'::jsonb)) x
  where coalesce((x->>'pedido')::numeric, 0) > 0;

  -- Lo que no está en el catálogo va como renglón libre del pedido
  v_items := coalesce(v_items, '[]'::jsonb) || coalesce(p->'extras', '[]'::jsonb);

  if jsonb_array_length(v_items) > 0 then
    v_ped := crear_pedido_compra(jsonb_build_object(
      'location_id', v_loc, 'fecha_necesaria', p->>'fecha_necesaria',
      'notas', concat_ws(' · ', 'Conteo del ' || case v_tipo when 'domingo' then 'domingo' when 'miercoles' then 'miércoles (refuerzo)' else 'día' end, nullif(p->>'notas', '')),
      'items', v_items));
    update compra_conteos set pedido_id = v_ped where id = v_id;
  end if;
  return jsonb_build_object('conteo_id', v_id, 'pedido_id', v_ped);
end;
$$;

alter table insumo_parametros   enable row level security;
alter table compra_conteos      enable row level security;
alter table compra_conteo_items enable row level security;

drop policy if exists ip_read on insumo_parametros;
create policy ip_read on insumo_parametros for select to authenticated using (mi_rol() <> 'pendiente');
drop policy if exists ip_admin on insumo_parametros;
create policy ip_admin on insumo_parametros for all to authenticated using (mi_rol() = 'admin') with check (mi_rol() = 'admin');

drop policy if exists cc_read on compra_conteos;
create policy cc_read on compra_conteos for select to authenticated
  using (mi_rol() = 'admin' or location_id = mi_local() or opera_galpon((select galpon_id from locations where id = location_id)));
drop policy if exists cci_read on compra_conteo_items;
create policy cci_read on compra_conteo_items for select to authenticated
  using (exists (select 1 from compra_conteos c where c.id = conteo_id
                 and (mi_rol() = 'admin' or c.location_id = mi_local() or opera_galpon((select galpon_id from locations where id = c.location_id)))));

grant select on insumo_parametros, compra_conteos, compra_conteo_items to authenticated;
grant insert, update, delete on insumo_parametros to authenticated;
grant execute on function registrar_conteo_compra(jsonb) to authenticated;
