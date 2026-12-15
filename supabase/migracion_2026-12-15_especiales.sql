-- 15/12/2026
--  · Budín de pan pasa de Laminados a Pastelería; se agregan Chajá (Pastelería) y Pannettone (Panadería).
--  · Nueva sección "Especiales / de temporada" y carga de productos especiales desde el remito (obrador o admin).

alter table products drop constraint if exists products_seccion_check;
alter table products add constraint products_seccion_check
  check (seccion in ('terminado', 'masa_sola', 'intermedio', 'materia_prima', 'especial'));

-- Próximo código libre de un área: PAS059, PAN041…
create or replace function proximo_codigo(p_area uuid) returns text
language sql stable security definer set search_path = public as
$$
  select a.codigo || lpad((coalesce(max(nullif(regexp_replace(p.codigo, '\D', '', 'g'), '')::int), 0) + 1)::text, 3, '0')
  from areas a left join products p on p.codigo like a.codigo || '%' and p.codigo ~ ('^' || a.codigo || '\d+$')
  where a.id = p_area group by a.codigo
$$;

-- Budín de pan → Pastelería
update products set area_id = (select id from areas where codigo = 'PAS'), categoria = (select nombre from areas where codigo = 'PAS')
where nombre = 'Budín de pan' and area_id = (select id from areas where codigo = 'LAM');

-- Chajá (Pastelería) y Pannettone (Panadería, especial de temporada)
insert into products (codigo, nombre, unidad, seccion, area_id, categoria)
select proximo_codigo(a.id), 'Chajá', 'u', 'terminado', a.id, a.nombre from areas a
where a.codigo = 'PAS' and not exists (select 1 from products where lower(nombre) in ('chajá', 'chaja'));
insert into products (codigo, nombre, unidad, seccion, area_id, categoria)
select proximo_codigo(a.id), 'Pannettone', 'u', 'especial', a.id, a.nombre from areas a
where a.codigo = 'PAN' and not exists (select 1 from products where lower(nombre) in ('pannettone', 'panettone', 'pan dulce'));

-- El obrador (o admin) da de alta un producto especial desde el remito. Si ya existe con ese nombre en el área, lo reutiliza.
create or replace function crear_producto_especial(p_area uuid, p_nombre text, p_unidad text default 'u') returns uuid
language plpgsql security definer set search_path = public as
$$
declare v_id uuid; v_nombre text := trim(regexp_replace(coalesce(p_nombre, ''), '\s+', ' ', 'g'));
begin
  if mi_rol() not in ('admin', 'obrador') then raise exception 'No tenés permiso para cargar productos'; end if;
  if length(v_nombre) < 2 then raise exception 'Escribí el nombre del producto'; end if;
  if not exists (select 1 from areas where id = p_area) then raise exception 'Elegí el área'; end if;
  select id into v_id from products where area_id = p_area and lower(nombre) = lower(v_nombre) limit 1;
  if v_id is not null then
    update products set activo = true where id = v_id;
    return v_id;
  end if;
  insert into products (codigo, nombre, unidad, seccion, area_id, categoria)
  select proximo_codigo(p_area), v_nombre, coalesce(nullif(trim(p_unidad), ''), 'u'), 'especial', p_area, (select nombre from areas where id = p_area)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function proximo_codigo(uuid) from public, anon;
grant execute on function proximo_codigo(uuid) to authenticated;
grant execute on function crear_producto_especial(uuid, text, text) to authenticated;

select p.codigo, p.nombre, p.seccion, a.nombre as area from products p join areas a on a.id = p.area_id
where p.nombre in ('Budín de pan', 'Chajá', 'Pannettone') order by p.nombre;
