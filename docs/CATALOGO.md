# Catálogo de tintas (Killer Ink)

## Qué hay en la app

- **Mis tintas:** botes y diluyentes que constan en los pedidos de Killer Ink (junio 2023–agosto 2026). Están en `src/core/tintas-killer-ink.json`. En el repositorio público no se guardan números de pedido ni precios.
- **Mezclas:** lavados claro, medio y oscuro a partir de Dynamic Union Black y Radiant Shading Solution. No son botes comprados; la interfaz lo indica.
- **Por comprar en Killer Ink:** sugerencias aparte, nunca mezcladas con el inventario propio, con enlace de búsqueda a [killerinktattoo.de](https://www.killerinktattoo.de/). Lista versionada en `src/core/catalogo-proveedor.json`.
- **Añadidas o importadas:** se guardan en este dispositivo (IndexedDB) y se marcan como *manual* o *importada*.

Los colores de referencia de la paleta son **aproximados por el nombre**. No son lecturas de laboratorio ni muestras del estudio.

## Schema JSON (versión 1)

```json
{
  "version": 1,
  "updated": "2026-12-02",
  "provider": "Killer Ink",
  "items": [
    {
      "brand": "Radiant Evolved",
      "name": "Barcelona Red",
      "size": "30ml",
      "sku": "RADEVO30-BARRED",
      "role": "color",
      "origin": "imported",
      "approxHex": "#C41E3A",
      "notes": "Opcional"
    }
  ]
}
```

`role` puede ser `negro`, `blanco`, `color` o `diluyente`. `origin` en un archivo importado suele ser `imported`.

También se acepta el archivo de inventario propio (`inks` + `solutions`) o el de proveedor (`wishlist`).

## CSV

Cabecera:

```
brand,name,size,sku,role,approxHex,notes,origin
```

## Cómo actualizar

1. En la app: **Añadir tinta** o **Importar ficha (JSON o CSV)**.
2. En el repositorio: editar los JSON y subir un commit; el flujo de Pages vuelve a publicar.
3. Más adelante se puede añadir un actualizador que lea fichas técnicas oficiales. **No hay raspado automático de la web.**
