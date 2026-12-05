# Catálogo de tintas (Killer Ink)

## Qué hay en la app

- **Mis tintas:** botes y diluyentes que constan en los pedidos de Killer Ink (junio 2023–agosto 2026). Están en `src/core/tintas-killer-ink.json`. En el repositorio público no se guardan números de pedido ni precios.
- **Mezclas:** lavados claro, medio y oscuro a partir de Dynamic Union Black y Radiant Shading Solution. No son botes comprados; la interfaz lo indica.
- **Por comprar en Killer Ink:** sugerencias aparte, nunca mezcladas con el inventario propio, con enlace de búsqueda a [killerinktattoo.de](https://www.killerinktattoo.de/). Lista versionada en `src/core/catalogo-proveedor.json`.
- **Añadidas o importadas:** se guardan en este dispositivo (IndexedDB) y se marcan como *manual* o *importada*.

Los colores de referencia de **Mis tintas** son aproximados por el nombre. Los del **catálogo completo** llevan su fuente (carta oficial, foto oficial o estimado; ver abajo). Ninguno es una lectura de laboratorio ni una muestra sobre piel.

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
3. Catálogo completo: colores y pigmentos de fuentes oficiales en `scripts/fuentes-oficiales.json` (ver «Fuentes oficiales»). La app no descarga nada de la web.

## Catálogo completo de Killer Ink (para comparar)

Archivo versionado: `src/core/catalogo-killer-ink-completo.json`. Contiene las tintas sueltas **que aparecen en los listados de color leídos** de killerinktattoo.de (sin sets ni colecciones). No se comprobó si algún listado tiene más páginas (`?p=…`, que robots.txt no permite leer), así que puede faltar alguna tinta. La app lo usa solo para la vista «Catálogo Killer Ink» y las sugerencias «Por comprar». La vista **Catálogo** combina tus botes y las tintas del catálogo, cada una etiquetada, y **nunca marca una tinta propia como Por comprar**.

### Cómo lo usa la app

- Se carga de forma diferida (`src/core/catalog-full.ts`, import dinámico): Vite lo separa en su propio archivo y no pesa en el arranque. Se descarga al abrir el cuentagotas o al entrar en **Mis tintas** o **Catálogo** en la mesa de dibujo. Si la descarga falla, la tarjeta y la línea de puntuación muestran el error y se reintenta al volver a entrar.
- El cálculo está en `src/core/compare.ts` (sin DOM, con pruebas en `tests/compare.test.ts` y `tests/compare-store.test.ts`): mejor tinta por ΔE00 sobre `approxLab`, filtro de marcas, puntuación ponderada por píxeles y recoloreado con una tabla capa → color.
- **Tintas propias:** una tinta del catálogo es «tuya» si su marca (primera palabra: «Quantum» = «Quantum Gold Label», «Dynamic» = «Dynamic Color») y su nombre sin marca, tamaño ni palabras como «Ink» o «Tattoofarbe» coinciden con cualquier ítem de Mis tintas que no esté en la lista de deseos: botes con o sin color de referencia, tintas importadas o añadidas a mano y diluyentes («Dynamic Union Black Ink» = «Dynamic Union Black»). Entonces nunca aparece como **Por comprar**. Un bote desmarcado en Mis tintas vuelve a ser **Por comprar**.
- **Una sola referencia de color por tinta:** un bote propio sin color de referencia (negros, blancos, tintas importadas sin hex) toma el `approxHex` de su equivalente en el catálogo. Un negro o un blanco solo lo toma si en el catálogo también es negro o blanco; si no hay equivalente, vale `#151515` (negro) o `#F6F6F2` (blanco), los mismos valores que da el script a «black» y «white». Así Union Black vale lo mismo en Mis tintas y en el catálogo y no aparecen mejoras falsas en las capas negras.
- **Margen mínimo:** la vista **Catálogo** parte de la elección de Mis tintas y solo la cambia si otro bote propio o una tinta del catálogo la mejora en **2 ΔE00 o más** (`MIN_GAIN`). Una tinta por comprar además tiene que ganar por ese margen al mejor bote propio. Los colores propios (tabla a mano) y los del catálogo (palabras clave) se estiman de forma distinta y diferencias menores no significan nada. La tarjeta lo explica: «Mejora con el catálogo», «Otro bote tuyo se acerca más», «Prácticamente igual» o «Sin tinta disponible».
- **Filtro de marcas:** se guarda la lista de marcas desactivadas en `localStorage` (`neptali-inklab:catalogo-marcas-excluidas`), no en el proyecto. Una marca nueva del catálogo aparece activada.
- `source`: `carta-oficial`, `foto-oficial` o `estimado`; `sourceUrl` enlaza la carta o la página del producto. `pigments` (códigos CI de la ficha de ingredientes) con `pigmentsStatus: "publicados"`, o `null` con `"desconocido"`. `reach: "ue-killer-ink"` en todo lo que vende Killer Ink DE (versión UE). `line` (Limitless, Imperial…) y `productUrl` cuando se conocen. `sets`: sets de fábrica con `inkIds` cuando el nombre del set permite deducir sus tintas (si no, lista vacía).
- `confidence: "baja"` se muestra como **confianza baja** e `inStock: false` como **sin stock**. El enlace **Ver en la tienda** usa `searchUrl`.
- `families`: todas las familias de color en las que la tienda lista la tinta; la primera es la principal (aquella en la que cabe el color estimado).

### Pendiente de confirmar: Quantum «Heavy Flow»

Mis tintas trata Quantum Gold Label **Heavy Flow** como un **negro** (`src/core/inventory.ts`, por el nombre), pero la tienda lo lista en la familia **roja** (`rot`; en el catálogo tiene confianza baja y el rojo típico de la familia). La app no cambia el rol: para comparar usa el negro de referencia y no hereda el rojo del catálogo. **Hay que mirar el bote real**: si es rojo, corregir su rol y darle un color de referencia en `inventory.ts`.

### Cómo se construyó (2026-12-04)

1. Se leyeron, una a una y sin cuenta, las 11 páginas públicas «Nach Farbe suchen»: `schwarz`, `weiss`, `grau`, `braun`, `rot`, `gelb`, `orange`, `rosa`, `violett`, `blau`, `grun` (`https://www.killerinktattoo.de/tattoo-farben/nach-farbe-suchen/<familia>`). No se usaron URL con `?` (robots.txt las prohíbe).
2. De cada producto se guarda: marca, nombre, tamaño, si está en stock y la familia de color de la tienda. Los sets y colecciones se apartan.
3. **Color aproximado:** sale del nombre del producto (p. ej. «Crimson Red», «Light Pink 2», «Skintone 6») y de la familia de color de la tienda:
   - Gana la palabra clave **más específica**: un modificador o color compuesto gana al color base («Mint Green» → menta, «Blue Sky» → celeste, «Lemon Yellow» → limón, «Lime Green» → lima). A igualdad, la más larga.
   - Se prefiere una palabra cuyo color **quepa en alguna familia** de la tienda (tono a menos de 90° del color típico de la familia; croma bajo en negro y gris). Si ninguna cabe, el color se **mezcla a medias hacia la familia** y la confianza baja («Mizu Blue» en verde).
   - Si la tienda lista la tinta en varias familias, la principal es la primera en la que cabe el color, no la primera por orden alfabético.
4. **Confianza:** `media` si hay una palabra de color específica que cabe en la familia (o «black»/«white» en las familias negra/blanca, donde el color base ya es el tono). `baja` si el nombre no dice nada del color («Hi Papi», «Baja Blast»: color típico de la familia), si solo coincide un color base genérico («Red», «Dark Purple 2») o si la palabra contradice la familia. En la regeneración del 2026-12-05 son **254 de 665** con confianza baja (antes 70: la versión anterior marcaba «media» cualquier coincidencia).
5. Se calcula también el Lab (D65) de ese color.

### Fuentes oficiales (2026-12-05)

Prioridad por tinta: **carta oficial** del fabricante > **foto oficial (aprox.)** > **estimado** por el nombre. Solo páginas y documentos públicos, a ritmo lento, respetando robots.txt y sin saltar ninguna comprobación anti-bots.

| Fuente | Marca | Qué se tomó | Confianza |
|---|---|---|---|
| World Famous Limitless Color Book (marzo 2024, PDF oficial publicado por Nordic Tattoo Supplies) | WFL | Color de la ficha de cada tinta en la carta | alta |
| WF Limitless Ingredient Listings (11.04.2025) | WFL | Pigmentos CI | — |
| unistarink.com (hex publicados por el fabricante) | Unistar | Hex | alta |
| Kuro Sumi Imperial ColorWheel (abril 2023, enlazada en la base REACH de Nordic) | Kuro Sumi Imperial | Relleno del punto de cada tinta; nombre asignado a mano por su etiqueta | media |
| KS Imperial Ingredient Listings (11.04.2025) | Kuro Sumi Imperial | Pigmentos CI | — |
| Fotos de producto de nordictattoosupplies.com | Kuro Sumi Imperial (las que no están en la rueda) | Color del bote: «Foto oficial (aprox.) vía distribuidor» | baja |
| Fotos de producto de las webs oficiales (kokkaisumi.com, rawpigments.co, dynamiccolor.com, intenzetattooink.com) | Kokkai, Raw, Dynamic Platinum, Viking, Intenze | Color del bote | media (baja si se aleja mucho del nombre) |

**Cobertura (665 tintas):** 244 carta oficial · 128 foto oficial · 293 estimado. 217 tintas con pigmentos publicados. 134 con confianza baja (antes 254).

| Marca | Carta | Foto | Estimado |
|---|---:|---:|---:|
| World Famous Limitless (151) | 109 | 0 | 42 |
| Unistar Colours (94) | 94 | 0 | 0 |
| Kuro Sumi Imperial (66) | 41 | 10 | 15 |
| Kokkai Sumi (60) | 0 | 35 | 25 |
| Raw Platinum Pigments (54) | 0 | 40 | 14 |
| Dynamic Color Platinum (33) | 0 | 27 | 6 |
| Intenze (39) | 0 | 15 | 24 |
| Viking Ink by Dynamic (12) | 0 | 1 | 11 |
| Radiant Evolved, Quantum, The Inked Army, Panthera, Premier y marcas pequeñas | 0 | 0 | todas |

**Cómo se mide una foto** (`catalogo/tools/photo_swatch.py`, fuera del repo): se quita el fondo (color de las esquinas), tapones y etiquetas negras, blancos y metales grises; solo cuenta la franja central donde está el bote; los píxeles restantes se agrupan en CIELAB (k-means, 4 grupos) y se toma el grupo más grande. Las muestras se revisaron a ojo en hojas de miniaturas. Si el color se aleja más de ΔE 35 de lo que sugiere el nombre, la confianza baja y la nota lo dice.

**Reglas:**
- Negros, blancos y grises se quedan como **Estimado** cuando solo hay foto: el bote oscuro o la etiqueta no dicen nada fiable del tono.
- **Radiant Evolved se descartó:** la etiqueta ilustrada tapa el bote y las muestras no eran fiables.
- Algunas fotos son de la **versión no UE con el mismo nombre** (Kokkai, Raw, parte de Intenze): la nota de la tinta lo indica. El color debería ser parecido, pero no es seguro.
- Las cartas son colores de diseño impresos o de pantalla: dicen el tono del fabricante, no cómo queda en la piel.
- Algunos códigos CI de las fichas parecen erratas del documento (p. ej. «CI 173995»); se guardan tal como se publicaron.

**Webs que bloquean o no responden** (se apuntó y se siguió): killerinktattoo.de, worldfamoustattooink.com, kurosumi.com, dynamiccolor.com, kokkaisumi.com e intenzetattooink.com responden con una comprobación anti-bots a clientes sin navegador (solo se leyeron sus sitemaps públicos con un lector de páginas y las imágenes del CDN público); manuals.plus 403; radiantcolorsink.com, theinkedarmy.com y vbrntink.com no responden; vikingink.com es un dominio aparcado. kurosumi.com solo vende la línea clásica, no Imperial.

### Limitaciones conocidas

- killerinktattoo.de responde con un reto de Cloudflare a clientes sin navegador, también para sus imágenes: no se usan fotos de la tienda ni se saltó la protección. Las fotos medidas son las de los fabricantes (ver «Fuentes oficiales»).
- 293 tintas siguen con el color estimado por el nombre (sobre todo Radiant, Quantum, Inked Army y los negros, blancos y grises).
- El texto del listado no incluye SKU, URL de producto ni imagen: cada tinta lleva un enlace de búsqueda en la tienda.
- Precios: solo en el archivo completo fuera del repositorio; el archivo versionado no lleva precios.
- Puede faltar alguna tinta si un listado tiene varias páginas (ver arriba).

### Cómo actualizarlo

1. Abre cada página de familia en un navegador (o un lector de texto) y guarda el texto de la página en `<carpeta fuera del repositorio>/raw/<familia>.txt` (por ejemplo `/ruta/catalogo/raw/rot.txt`). También vale el formato compacto `Nombre;precio;1|0` por línea. **El texto lleva precios**: no lo guardes dentro del repositorio (`.gitignore` excluye `raw/` y `*catalogo-completo*.json` por si acaso).
2. Ejecuta:

   ```bash
   node scripts/catalogo-killer-ink.mjs /ruta/catalogo/raw /ruta/catalogo/killer-ink-catalogo-completo.json src/core/catalogo-killer-ink-completo.json
   ```

   Un cuarto argumento opcional indica otro archivo de fuentes oficiales; por defecto se lee `scripts/fuentes-oficiales.json`. Ese archivo se genera fuera del repositorio con `python3 catalogo/tools/build_overrides.py` (une cartas, hex, fichas de ingredientes y fotos medidas por marca y nombre).

   La salida completa (segundo argumento) lleva `priceEur`: el script se niega a escribirla dentro del repositorio. La recortada (tercer argumento) no lleva precios.
3. Revisa el recuento por marca y de confianza baja por marca que imprime el script, ejecuta `npm test` y sube un commit.

El script no descarga nada de la web.
