-- Facturación (16/12/2026)
--  · Código de cada producto en OpenWings (el sistema de facturación)
--  · N° de cliente de cada local en OpenWings (en la empresa del obrador que le factura)
--  · Marcar varios remitos como facturados con un mismo N° de factura

alter table products  add column if not exists codigo_openwings  text;
alter table locations add column if not exists cliente_openwings text;

create or replace function marcar_facturado_lote(p_ids uuid[], p_nro text) returns int
language plpgsql security definer set search_path = public as
$$
declare
  v_nro text := nullif(trim(coalesce(p_nro, '')), '');
  v_mal int;
  v_id  uuid;
  v_n   int := 0;
begin
  if mi_rol() <> 'admin' then raise exception 'Solo administración puede marcar la facturación'; end if;
  if v_nro is null then raise exception 'Cargá el N° de factura'; end if;
  if coalesce(array_length(p_ids, 1), 0) = 0 then raise exception 'No elegiste remitos'; end if;

  perform 1 from remitos where id = any(p_ids) for update;
  select count(*) into v_mal from remitos
  where id = any(p_ids) and (estado not in ('recibido', 'con_diferencias') or facturado_at is not null);
  if v_mal > 0 then
    raise exception '% remito(s) ya estaban facturados o todavía no los recibió el local. Actualizá la pantalla.', v_mal;
  end if;

  for v_id in select id from remitos where id = any(p_ids) loop
    update remitos set facturado_at = now(), facturado_por = auth.uid(), nro_factura = v_nro where id = v_id;
    perform registrar_evento(v_id, 'facturado', 'Factura ' || v_nro);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

grant execute on function marcar_facturado_lote(uuid[], text) to authenticated;
