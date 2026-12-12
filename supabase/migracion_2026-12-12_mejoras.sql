-- Mejoras 12/12/2026
--  1. Fecha de cada remito (la del papel), elegible al cargarlo.
--  2. Productos por peso en gramos en vez de kilos (se convierten costos, precios y remitos ya cargados).
--  3. Editar un remito ya enviado mientras el local no lo haya recibido (agregar lo que faltó, corregir cantidades).

-- ---------- 1. Fecha del remito ----------
alter table remitos add column if not exists fecha date;
update remitos set fecha = (coalesce(despachado_at, creado_at) at time zone 'America/Argentina/Buenos_Aires')::date where fecha is null;
alter table remitos alter column fecha set default (now() at time zone 'America/Argentina/Buenos_Aires')::date;
alter table remitos alter column fecha set not null;
create index if not exists remitos_fecha_idx on remitos (fecha);

-- ---------- 2. Kilos → gramos ----------
-- Más decimales en los precios para que el costo por gramo no se redondee a cero
alter table products alter column precio_costo      type numeric(14,4);
alter table products alter column precio_venta      type numeric(14,4);
alter table products alter column precio_franquicia type numeric(14,4);

do $$
declare v_prods uuid[];
begin
  select array_agg(id) into v_prods from products where lower(trim(unidad)) in ('kg', 'kgs', 'kilo', 'kilos', 'kilogramo', 'kilogramos');
  if v_prods is not null then
    update remito_items set cantidad_enviada = cantidad_enviada * 1000,
                            cantidad_recibida = cantidad_recibida * 1000
    where product_id = any(v_prods);
    update products set unidad = 'g',
                        precio_costo = precio_costo / 1000,
                        precio_venta = precio_venta / 1000,
                        precio_franquicia = precio_franquicia / 1000,
                        factor_hiopos = case when factor_hiopos = 1 then 0.001 else factor_hiopos / 1000 end
    where id = any(v_prods);
  end if;
  -- renglones libres cargados en kg
  update remito_items set cantidad_enviada = cantidad_enviada * 1000, cantidad_recibida = cantidad_recibida * 1000, unidad = 'g'
  where product_id is null and lower(trim(unidad)) in ('kg', 'kgs', 'kilo', 'kilos');
end $$;
alter table products alter column factor_hiopos type numeric(14,6);

-- ---------- crear_remito: ahora recibe la fecha ----------
create or replace function crear_remito(p jsonb, p_despachar boolean default true) returns uuid
language plpgsql security definer set search_path = public as
$$
declare
  v_id uuid;
  v_n  int;
  v_origen  uuid := (p->>'origen_id')::uuid;
  v_destino uuid := (p->>'destino_id')::uuid;
  v_area    uuid := nullif(p->>'area_id', '')::uuid;
  v_nro     int;
  v_pref    text;
  v_fecha   date;
begin
  if mi_rol() not in ('admin','obrador') then
    raise exception 'No tenés permiso para crear remitos';
  end if;
  if mi_rol() = 'obrador' and v_origen is distinct from mi_local() then
    raise exception 'Solo podés crear remitos desde tu obrador';
  end if;
  if not exists (select 1 from locations where id = v_origen and tipo = 'obrador') then
    raise exception 'El origen debe ser un obrador';
  end if;
  if not exists (select 1 from locations where id = v_destino and tipo = 'local') then
    raise exception 'El destino debe ser un local';
  end if;
  if jsonb_array_length(coalesce(p->'items', '[]'::jsonb)) = 0 then
    raise exception 'El remito no tiene productos';
  end if;

  begin
    v_nro := nullif(regexp_replace(coalesce(p->>'nro_area', ''), '\D', '', 'g'), '')::int;
  exception when others then v_nro := null;
  end;
  if v_nro is null or v_nro <= 0 then
    raise exception 'Cargá el N° del remito de papel (talonario)';
  end if;
  begin
    v_fecha := coalesce(nullif(p->>'fecha', '')::date, (now() at time zone 'America/Argentina/Buenos_Aires')::date);
  exception when others then raise exception 'La fecha del remito no es válida';
  end;
  if v_fecha > (now() at time zone 'America/Argentina/Buenos_Aires')::date + 7 then
    raise exception 'La fecha del remito está demasiado adelante';
  end if;
  select prefijo into v_pref from areas where id = v_area;
  v_pref := coalesce(v_pref, '0000');

  perform pg_advisory_xact_lock(hashtext(v_origen::text || coalesce(v_area::text, '')));
  if exists (select 1 from remitos where origen_id = v_origen and area_id is not distinct from v_area
             and nro_area = v_nro and estado <> 'anulado') then
    raise exception 'El remito %-% ya está cargado', v_pref, lpad(v_nro::text, 4, '0');
  end if;

  insert into remitos (origen_id, destino_id, area_id, nro_area, nro_papel, fecha, entregado_por, bultos, observaciones, creado_por)
  values (v_origen, v_destino, v_area, v_nro, v_pref || '-' || lpad(v_nro::text, 4, '0'), v_fecha, nullif(p->>'entregado_por', ''),
          coalesce(p->'bultos', '{}'::jsonb), nullif(p->>'observaciones', ''), auth.uid())
  returning id into v_id;

  insert into remito_items (remito_id, product_id, descripcion, unidad, cantidad_enviada, cortesia, especial)
  select v_id, x.product_id, nullif(x.descripcion, ''), nullif(x.unidad, ''), x.cantidad,
         coalesce(x.cortesia, false), coalesce(x.especial, false)
  from jsonb_to_recordset(p->'items')
       as x(product_id uuid, descripcion text, unidad text, cantidad numeric, cortesia boolean, especial boolean)
  where x.cantidad > 0 and (x.product_id is not null or coalesce(x.descripcion, '') <> '');

  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'El remito no tiene cantidades válidas'; end if;

  perform registrar_evento(v_id, 'creado', v_n || ' productos');

  if p_despachar then
    perform despachar_remito(v_id);
  end if;
  return v_id;
end;
$$;

-- ---------- 3. Editar un remito enviado (antes de que el local lo reciba) ----------
-- p: { fecha, nro_area, destino_id (solo borrador), entregado_por, observaciones, bultos,
--      items: [{ id (si ya existía), product_id, descripcion, unidad, cantidad, cortesia, especial }] }
create or replace function editar_remito(p_id uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as
$$
declare
  r remitos;
  v_nro int;
  v_fecha date;
  v_pref text;
  v_quit int; v_mod int; v_add int;
  v_det text[] := '{}';
begin
  select * into r from remitos where id = p_id for update;
  if not found then raise exception 'Remito inexistente'; end if;
  if not (mi_rol() = 'admin' or (mi_rol() = 'obrador' and r.origen_id = mi_local())) then
    raise exception 'No tenés permiso para editar este remito';
  end if;
  if r.estado not in ('borrador', 'en_transito') then
    raise exception 'Solo se puede editar un remito que el local todavía no recibió';
  end if;

  -- encabezado
  begin
    v_nro := nullif(regexp_replace(coalesce(p->>'nro_area', ''), '\D', '', 'g'), '')::int;
  exception when others then v_nro := null;
  end;
  if v_nro is null or v_nro <= 0 then raise exception 'Cargá el N° del remito de papel (talonario)'; end if;
  begin
    v_fecha := coalesce(nullif(p->>'fecha', '')::date, r.fecha);
  exception when others then raise exception 'La fecha del remito no es válida';
  end;
  select prefijo into v_pref from areas where id = r.area_id;
  v_pref := coalesce(v_pref, '0000');
  if v_nro <> r.nro_area then
    perform pg_advisory_xact_lock(hashtext(r.origen_id::text || coalesce(r.area_id::text, '')));
    if exists (select 1 from remitos where origen_id = r.origen_id and area_id is not distinct from r.area_id
               and nro_area = v_nro and estado <> 'anulado' and id <> p_id) then
      raise exception 'El remito %-% ya está cargado', v_pref, lpad(v_nro::text, 4, '0');
    end if;
    v_det := v_det || ('N° ' || v_pref || '-' || lpad(r.nro_area::text, 4, '0') || ' → ' || lpad(v_nro::text, 4, '0'));
  end if;
  if v_fecha <> r.fecha then v_det := v_det || ('fecha ' || to_char(v_fecha, 'DD/MM/YYYY')); end if;

  update remitos set
    nro_area = v_nro,
    nro_papel = v_pref || '-' || lpad(v_nro::text, 4, '0'),
    fecha = v_fecha,
    destino_id = case when r.estado = 'borrador' and nullif(p->>'destino_id', '') is not null
                      and exists (select 1 from locations where id = (p->>'destino_id')::uuid and tipo = 'local')
                      then (p->>'destino_id')::uuid else destino_id end,
    entregado_por = nullif(p->>'entregado_por', ''),
    observaciones = nullif(p->>'observaciones', ''),
    bultos = coalesce(p->'bultos', bultos)
  where id = p_id;

  -- renglones
  create temp table _it on commit drop as
  select x.id, x.product_id, nullif(x.descripcion, '') as descripcion, nullif(x.unidad, '') as unidad, x.cantidad,
         coalesce(x.cortesia, false) as cortesia, coalesce(x.especial, false) as especial
  from jsonb_to_recordset(coalesce(p->'items', '[]'::jsonb))
       as x(id uuid, product_id uuid, descripcion text, unidad text, cantidad numeric, cortesia boolean, especial boolean)
  where x.cantidad > 0 and (x.product_id is not null or coalesce(x.descripcion, '') <> '');
  if not exists (select 1 from _it) then raise exception 'El remito tiene que tener al menos un producto'; end if;

  delete from remito_items i where i.remito_id = p_id and not exists (select 1 from _it where _it.id = i.id);
  get diagnostics v_quit = row_count;

  update remito_items i set cantidad_enviada = t.cantidad, descripcion = coalesce(t.descripcion, i.descripcion),
         unidad = coalesce(t.unidad, i.unidad), cortesia = t.cortesia, especial = t.especial
  from _it t where t.id = i.id and i.remito_id = p_id
    and (i.cantidad_enviada <> t.cantidad or i.cortesia <> t.cortesia or i.especial <> t.especial
         or coalesce(i.descripcion, '') <> coalesce(t.descripcion, i.descripcion, '') or coalesce(i.unidad, '') <> coalesce(t.unidad, i.unidad, ''));
  get diagnostics v_mod = row_count;

  insert into remito_items (remito_id, product_id, descripcion, unidad, cantidad_enviada, cortesia, especial)
  select p_id, t.product_id, t.descripcion, t.unidad, t.cantidad, t.cortesia, t.especial
  from _it t where t.id is null or not exists (select 1 from remito_items i where i.id = t.id and i.remito_id = p_id);
  get diagnostics v_add = row_count;

  if v_add > 0 then v_det := v_det || ('+' || v_add || ' producto' || case when v_add > 1 then 's' else '' end); end if;
  if v_mod > 0 then v_det := v_det || (v_mod || ' cantidad' || case when v_mod > 1 then 'es' else '' end || ' corregida' || case when v_mod > 1 then 's' else '' end); end if;
  if v_quit > 0 then v_det := v_det || (v_quit || ' quitado' || case when v_quit > 1 then 's' else '' end); end if;

  perform registrar_evento(p_id, 'editado', coalesce(nullif(array_to_string(v_det, ' · '), ''), 'Datos del remito actualizados'));
end;
$$;

grant execute on function crear_remito(jsonb, boolean) to authenticated;
grant execute on function editar_remito(uuid, jsonb) to authenticated;

select 'ok' as resultado,
  (select count(*) from products where unidad = 'g') as productos_en_gramos,
  (select count(*) from remitos where fecha is null) as remitos_sin_fecha;
