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

## Catálogo completo de Killer Ink (para comparar)

Archivo versionado: `src/core/catalogo-killer-ink-completo.json`. Contiene **todas las tintas sueltas** que aparecen en los listados públicos de color de killerinktattoo.de (sin sets ni colecciones). La app lo usa solo para la vista «Catálogo Killer Ink» y las sugerencias «Por comprar»; **nunca se mezcla con Mis tintas**.

### Cómo se construyó (2026-12-04)

1. Se leyeron, una a una y sin cuenta, las 11 páginas públicas «Nach Farbe suchen»: `schwarz`, `weiss`, `grau`, `braun`, `rot`, `gelb`, `orange`, `rosa`, `violett`, `blau`, `grun` (`https://www.killerinktattoo.de/tattoo-farben/nach-farbe-suchen/<familia>`). No se usaron URL con `?` (robots.txt las prohíbe).
2. De cada producto se guarda: marca, nombre, tamaño, si está en stock y la familia de color de la tienda. Los sets y colecciones se apartan.
3. **Color aproximado:** sale del nombre del producto (p. ej. «Crimson Red», «Light Pink 2», «Skintone 6») y de la familia de color de la tienda. Cuando el nombre no dice nada del color («Hi Papi», «Baja Blast»), se usa el color típico de la familia y la tinta queda marcada con `confidence: "baja"`.
4. Se calcula también el Lab (D65) de ese color.

### Limitaciones conocidas

- El servidor responde con un reto de Cloudflare (HTTP 403 «Just a moment...») a clientes sin navegador, también para las imágenes de muestra. Por eso **no se muestrean colores de las fotos** y no se saltó la protección.
- La tienda no publica códigos hex del fabricante.
- El texto del listado no incluye SKU, URL de producto ni imagen: cada tinta lleva un enlace de búsqueda en la tienda.
- Precios: solo en el archivo completo fuera del repositorio; el archivo versionado no lleva precios.

### Cómo actualizarlo

1. Abre cada página de familia en un navegador (o un lector de texto) y guarda el texto de la página en `raw/<familia>.txt` (por ejemplo `raw/rot.txt`). También vale el formato compacto `Nombre;precio;1|0` por línea.
2. Ejecuta:

   ```bash
   node scripts/catalogo-killer-ink.mjs raw /ruta/killer-ink-catalogo-completo.json src/core/catalogo-killer-ink-completo.json
   ```

3. Revisa el recuento por marca que imprime el script, ejecuta `npm test` y sube un commit.

El script no descarga nada de la web.
