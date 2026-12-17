#!/usr/bin/env python3
"""Carga los parámetros de pedido de cada local (informe de la Guía Compras, 16/12/2026).

Entrada: datos/compras/informe-2026-12-16/articulos_por_local.csv (+ articulos_maestro.csv)
Salidas:
  supabase/seed_parametros.sql   rubro de cada insumo, insumos que faltaban (Xavia) y stock necesario por local
  js/parametros.js               lo mismo para el modo demo

Uso:  python3 tools/generar_parametros.py
Volver a correr el seed actualiza los parámetros (on conflict do update): lo que se haya
editado a mano en la app para esos artículos se pisa con los valores del informe.
"""
import csv, json, re
from collections import Counter, defaultdict
from pathlib import Path

import generar_insumos as G

BASE = G.BASE
DIR = BASE / 'datos/compras/informe-2026-12-16'
# Nombre del local en el informe -> sede en la app
SEDE = {'Palermo': 'Obrador Palermo (Buenos Aires)', 'Dot': 'DOT', 'Güemes': 'Obrador Guemes (Rosario)',
        'Alto Rosario': 'Alto Rosario', 'Funes': 'Funes', 'Florida': 'Florida', 'Centro': 'Centro'}
REG = {'Rosario': 'rosario', 'Buenos Aires': 'bsas'}
FRECUENCIA = {'domingo': 'domingo', 'dom. y mier.': 'dom_mie', 'domingo y miercoles': 'dom_mie', 'solo domingo': 'solo_domingo',
              'solo domingo (poco consumo)': 'solo_domingo', 'semanal (la planilla dice sabado)': 'domingo',
              'cada 15 dias (la planilla dice sabado)': 'quincenal', 'pedido fijo xavia': 'fijo_externo'}
CONFIANZA = {'alta': 'alta', 'media': 'media', 'baja': 'baja', 'sin datos': 'sin_datos', 'provisoria': 'provisoria'}
# Rubros con nombre lindo (las planillas los escriben de mil formas)
RUBRO = {'verduleria': 'Verdulería', 'almacen': 'Almacén', 'cleanpel - limpieza': 'Limpieza', 'limpieza': 'Limpieza',
         'papeleria': 'Papelería', 'papelera': 'Papelería', 'papelera logueada': 'Papelería', 'lacteos y embutidos': 'Lácteos y embutidos',
         'cafeteria': 'Cafetería', 'congelados': 'Congelados', 'frutos secos y semillas': 'Frutos secos y semillas',
         'productos no enlistados de consumo frecuente': 'No enlistados', 'no enlistados': 'No enlistados', 'chocolates': 'Chocolates',
         'carniceria': 'Carnicería', 'sin tacc': 'Sin TACC', 'harinas - granel': 'Harinas', 'harinas': 'Harinas',
         'reposteria': 'Repostería', 'seiton - rollos termicos': 'Papelería', 'bebidas': 'Bebidas', 'panificados': 'Panificados'}

def key(s):
    return re.sub(r'[^a-z0-9]', '', G.norm(s or ''))

def num(v):
    v = (v or '').strip()
    return None if v == '' else round(float(v), 3)

def sql(v):
    if v is None:
        return 'null'
    if isinstance(v, bool):
        return 'true' if v else 'false'
    if isinstance(v, (int, float)):
        return repr(v)
    return "'" + str(v).replace("'", "''") + "'"

def main():
    filas = list(csv.DictReader(open(DIR / 'articulos_por_local.csv', encoding='utf-8')))
    cat = {reg: G.parse(p) for reg, p in G.FUENTES.items()}
    nombres = {reg: {key(i['nombre']): i['nombre'] for i in items} for reg, items in cat.items()}
    provs = {key(p) for items in cat.values() for p in (i['proveedor'] for i in items) if p}

    # Insumos que están en el informe y no en el catálogo (lechuga y rúcula de Xavia)
    nuevos = {}
    for f in filas:
        reg = REG[f['region']]
        if key(f['articulo']) not in nombres[reg]:
            nombres[reg][key(f['articulo'])] = f['articulo']
            nuevos[(reg, f['articulo'])] = {'nombre': f['articulo'], 'unidad': G.unidad(f['articulo']),
                                             'proveedor': 'Xavia' if 'xavia' in G.norm(f['proveedor']) else (f['proveedor'] or None),
                                             'frecuente': f['es_pedido_frecuente'] == 'si',
                                             'nota': 'Entra con pedido fijo de Xavia: no se pide' if f['pedido_fijo_externo'] else ''}

    # Rubro de cada insumo: el más común entre los locales, sin contar las secciones que son nombres de proveedor
    votos = defaultdict(Counter)
    for f in filas:
        s = G.norm(f['seccion']).strip()
        if s and key(s) not in provs and s in RUBRO:
            votos[(REG[f['region']], nombres[REG[f['region']]][key(f['articulo'])])][RUBRO[s]] += 1
    rubros = {k: c.most_common(1)[0][0] for k, c in votos.items()}

    params, sin = [], Counter()
    for f in filas:
        reg = REG[f['region']]
        nombre = nombres[reg][key(f['articulo'])]
        frec = FRECUENCIA.get(G.norm(f['frecuencia_conteo']).strip())
        if f['pedido_fijo_externo']:
            frec = 'fijo_externo'
        # Güemes: lo que se cuenta solo el domingo avisa "falta pedir" si no llega a 1,3 semanas (87% del stock necesario)
        alerta = 0.87 if f['local'] == 'Güemes' and frec == 'domingo' else 0.6
        params.append({
            'sede': SEDE[f['local']], 'reg': reg, 'insumo': nombre,
            'dom': num(f['stock_necesario_domingo']), 'mie': num(f['stock_necesario_miercoles']), 'fijo': num(f['pedido_si_no_se_cuenta']),
            'consumo': num(f['consumo_semanal']), 'frecuencia': frec, 'confianza': CONFIANZA.get(G.norm(f['confianza']).strip()),
            'frecuente': f['es_pedido_frecuente'] == 'si', 'externo': f['pedido_fijo_externo'] or None,
            'produccion': bool(f['insumo_produccion'].strip()), 'alerta': alerta,
            'ultimo': num(f['ultimo_stock']), 'fecha_ultimo': f['fecha_ultimo_stock'] or None, 'nota': f['nota'].strip() or None,
        })
        if frec is None and f['frecuencia_conteo']:
            sin[f['frecuencia_conteo']] += 1
    # Sin repetir (mismo artículo dos veces en una planilla): gana el de mayor stock necesario
    unicos = {}
    for p in params:
        k = (p['sede'], p['insumo'])
        if k not in unicos or (p['dom'] or 0) > (unicos[k]['dom'] or 0):
            unicos[k] = p
    params = list(unicos.values())

    galpon = {'rosario': "(select id from locations where nombre = 'Galpón Logística Rosario')",
              'bsas': "(select id from locations where tipo = 'obrador' and nombre ilike '%palermo%' limit 1)"}
    out = ['-- Generado por tools/generar_parametros.py a partir de datos/compras/informe-2026-12-16 (Guía Compras, 16/12/2026).',
           '-- Requiere migracion_2026-12-17_conteos.sql. Se puede volver a correr.', '',
           "insert into proveedores (nombre) values ('Xavia') on conflict (nombre) do nothing;", '']
    for reg in ('rosario', 'bsas'):
        nv = [n for (r, _), n in nuevos.items() if r == reg]
        if nv:
            out.append('insert into insumos (galpon_id, nombre, unidad, proveedor_id, frecuente, notas)')
            out.append(f"select {galpon[reg]}, v.nombre, v.unidad, (select id from proveedores p where p.nombre = v.prov), v.frecuente, v.nota from (values")
            out.append(',\n'.join(f"  ({sql(n['nombre'])}, {sql(n['unidad'])}, {sql(n['proveedor'])}, {sql(n['frecuente'])}, {sql(n['nota'])})" for n in nv))
            out.append(') as v(nombre, unidad, prov, frecuente, nota)\non conflict (galpon_id, nombre) do nothing;\n')
        rs = sorted((n, r) for (rg, n), r in rubros.items() if rg == reg)
        out.append(f"update insumos i set rubro = v.rubro from (values\n" + ',\n'.join(f'  ({sql(n)}, {sql(r)})' for n, r in rs)
                   + f"\n) as v(nombre, rubro) where i.galpon_id = {galpon[reg]} and i.nombre = v.nombre and i.rubro is null;\n")
    cols = ['sede', 'insumo', 'dom', 'mie', 'fijo', 'consumo', 'frecuencia', 'confianza', 'frecuente', 'externo', 'produccion', 'alerta', 'ultimo', 'fecha_ultimo', 'nota']
    for reg in ('rosario', 'bsas'):
        ps = [p for p in params if p['reg'] == reg]
        out.append('insert into insumo_parametros (location_id, insumo_id, stock_necesario_domingo, stock_necesario_miercoles, pedido_fijo, consumo_semanal,')
        out.append('  frecuencia, confianza, frecuente, pedido_fijo_externo, insumo_produccion, alerta_falta, ultimo_stock, fecha_ultimo_stock, nota)')
        out.append('select l.id, i.id, v.dom, v.mie, v.fijo, v.consumo, v.frecuencia, v.confianza, v.frecuente, v.externo, v.produccion, v.alerta, v.ultimo, v.fecha_ultimo::date, v.nota')
        out.append('from (values')
        out.append(',\n'.join('  (' + ', '.join(sql(p[c]) for c in cols) + ')' for p in ps))
        out.append(') as v(' + ', '.join(cols) + ')')
        out.append(f'join locations l on l.nombre = v.sede\njoin insumos i on i.galpon_id = {galpon[reg]} and i.nombre = v.insumo')
        out.append('on conflict (location_id, insumo_id) do update set stock_necesario_domingo = excluded.stock_necesario_domingo,')
        out.append('  stock_necesario_miercoles = excluded.stock_necesario_miercoles, pedido_fijo = excluded.pedido_fijo, consumo_semanal = excluded.consumo_semanal,')
        out.append('  frecuencia = excluded.frecuencia, confianza = excluded.confianza, frecuente = excluded.frecuente, pedido_fijo_externo = excluded.pedido_fijo_externo,')
        out.append('  insumo_produccion = excluded.insumo_produccion, alerta_falta = excluded.alerta_falta, ultimo_stock = excluded.ultimo_stock,')
        out.append('  fecha_ultimo_stock = excluded.fecha_ultimo_stock, nota = excluded.nota, updated_at = now();\n')
    (BASE / 'supabase/seed_parametros.sql').write_text('\n'.join(out), encoding='utf-8')

    # Demo: compacto, por sede
    js = {'rubros': {f'{r}|{n}': v for (r, n), v in rubros.items()},
          'nuevos': {r: [n['nombre'] for (rg, _), n in nuevos.items() if rg == r] for r in ('rosario', 'bsas')},
          'params': defaultdict(list)}
    for p in params:
        js['params'][p['sede']].append([p[c] for c in cols[1:]])
    (BASE / 'js/parametros.js').write_text('// Generado por tools/generar_parametros.py. No editar a mano.\n'
                                           f'export const PARAM_COLS = {json.dumps(cols[1:])};\n'
                                           f'export const PARAMETROS = {json.dumps(js, ensure_ascii=False, separators=(",", ":"))};\n', encoding='utf-8')
    print('parámetros:', len(params), Counter(p['sede'] for p in params))
    print('insumos nuevos:', [n['nombre'] for n in nuevos.values()])
    print('con rubro:', len(rubros), '| frecuencias sin mapear:', dict(sin))

if __name__ == '__main__':
    main()
