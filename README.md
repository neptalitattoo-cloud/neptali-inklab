# Neptali InkLab

Herramienta local para preparar una sesión de tatuaje por capas y zonas. Carga un dibujo, indica qué tintas tienes a mano y consulta el mapa en grises o en color. El navegador guarda en IndexedDB el inventario disponible y un proyecto activo con la imagen original, las zonas, los caps, el progreso y la última selección.

## Arrancar en el ordenador

Necesitas Node.js 22.12 o posterior de la rama 22, o Node.js 24.

```bash
npm ci
npm run dev
```

Abre `http://localhost:5173`. Con **Automático**, **Cargar ejemplo** abre la [payasa](src/assets/payasa_chicana.jpg) y **Ejemplo a color** abre el [osito](src/assets/osito_color.jpg).

## Preparar la imagen, las tintas y las capas

1. En **Imagen del proyecto**, elige una imagen o carga uno de los dos ejemplos. El modo **Automático** abre la payasa en **Grises** y el osito en **Color**.
2. Abre **Mis tintas** y marca los productos que tienes a mano. El inventario empieza con los botes y diluyentes de Killer Ink. Busca `RADEVO30-BARRED`, `barred` o `Barcelona Red` para encontrar el mismo bote. Puedes marcarlo en la lista o usar **Añadir tinta por SKU**. Si el código falta en el catálogo, el botón abre una ficha con ese código listo para completar. **Por comprar** contiene las recomendaciones de compra en un desplegable propio. La disponibilidad se conserva al recargar o empezar otro proyecto y se aplica a las sugerencias y a los nuevos caps.
3. En **Configurar capas**, elige **Automático**, **Grises** o **Color**. La cantidad automática parte de un máximo de 5 tonos o 10 colores. El mapa cuenta las capas con zonas después de cuantizar y limpiar. Puedes elegir otro máximo y volver a la cantidad automática. Las capas aparecen debajo del mapa, de oscuro a claro, con su muestra, porcentaje del dibujo, número de zonas y estado. Una capa se muestra como **Hecha** cuando todas sus zonas están terminadas.

## Recorrido en cinco pasos

1. **Cargar dibujo.** Admite PNG, JPEG y WebP. Cada proyecto nuevo empieza en **Automático**. Si prefieres **Grises** o **Color**, elígelo antes de cargar la imagen o cámbialo después. El ancho inicial de **7 cm** corresponde a la imagen completa tras aplicar la orientación EXIF. Recorta los márgenes antes de cargar si quieres medir solo el dibujo.
2. **Elegir grises o color.** Grises ofrece 2, 3, 5, 7 u 11 tonos. En la ficha de zona, 0 es el gris más claro y 10 el más oscuro. Color permite de **2 a 40** colores y fusiona los que tienen una diferencia perceptual ΔE2000 menor que 3. Toca **Elegir una zona** para continuar.
3. **Tocar una zona.** La ficha muestra su identificador, tono o color y superficie en mm². Alterna **Dibujo original** y **Mapa** para comparar con el mismo encuadre.
4. **Asignar cap/tinta.** Elige una tinta de **Mis tintas** (los botes que ya tienes de Killer Ink, las mezclas de lavado o una tinta que hayas añadido). Las sugerencias de color usan ΔE2000 con las referencias digitales del catálogo. Si hay una opción cercana para comprar, aparece en **Por comprar en Killer Ink**, con un enlace de búsqueda a killerinktattoo.de. Puedes **Añadir tinta** o **Importar ficha** (JSON o CSV). El **Registro de esta sesión** guarda zona, tinta y hora. Toca **Nuevo cap** si preparas un recipiente. **Reserva de piel** deja la zona sin tinta. Las referencias del catálogo son aproximaciones por nombre. [Detalle del catálogo](docs/CATALOGO.md).
5. **Marcar terminado.** Elige **Pendiente**, **Trabajando** o **Terminado** para la zona seleccionada. Mira el recuento y la superficie terminada en la barra superior. **Siguiente zona pendiente** selecciona otra zona pendiente.

Cuando veas **Guardado en este dispositivo**, puedes recargar para continuar con el mapa, el modo, el aviso de detección y el progreso. Una elección manual se aplica al proyecto actual. Si la detección difiere, **Usar Color** o **Usar Grises** aplica la sugerencia. Se pide confirmación si el cambio descartaría asignaciones o estados. Las acciones que reemplazan el proyecto también piden confirmación. Si cancelas, se conserva la sesión. Los mapas guardados antes del selector Automático se abren en su modo original.

La detección se ejecuta en segundo plano sobre una miniatura de hasta 256 px por lado. Estima la dominante de color del papel a partir del borde y excluye el fondo conectado al borde para analizar el dibujo. Las fotos sepia y otros virados de un solo tono suelen abrirse en Grises. En Automático, una mancha de color de al menos 1 mm² puede conservarse dentro del mapa gris si el color ocupa entre el 0,3 % y menos del 4 % del dibujo.

## Más opciones

El suavizado de Grises empieza desactivado. En Color, **Ignorar blanco del papel** excluye fondos claros y casi neutros conectados al borde y conserva el blanco encerrado en el dibujo. Automático activa esta opción al detectar papel claro en una imagen a color. Los píxeles con alfa menor que 128 quedan fuera de ambos mapas. Para repetir el control de color, importa `test-assets/Control_tres_colores.png`, elige 3 colores y activa la opción de papel. A 7 cm, el punto carbón mide **2,64 mm²** y queda como zona propia.

La limpieza de motas está disponible en ambos modos y se activa en proyectos nuevos con un mínimo de **0,25 mm²** (un cuadrado de 0,5 mm de lado). Las zonas menores se integran en la vecina con la que comparten más borde. El cálculo usa los cuatro lados de cada píxel, desempata por el índice de paleta más bajo y repite las fusiones hasta estabilizar el mapa. Conserva las zonas aisladas y los píxeles transparentes o excluidos. En Grises se protege el valor **0** para conservar detalles claros como el brillo de un ojo o una reserva de piel. Estas zonas pueden absorber motas vecinas.

**Desactivado** equivale a 0 mm². Los proyectos guardados antes de introducir la limpieza se abren con su mapa original y la limpieza desactivada. Cambiar el ancho actualiza la superficie de las zonas. Si la limpieza o la recuperación de acentos dependen de la escala, también se recalcula el mapa. Se pide confirmación si se perderían asignaciones o estados.

En **Más opciones** también puedes ampliar, reducir o restablecer el zoom. Arrastra el dibujo cuando esté ampliado para cambiar el encuadre. El encuadre se guarda por separado de la imagen y del mapa y se recupera al recargar.

## Probar en el iPad (web publicada)

Abre **https://neptalitattoo-cloud.github.io/neptali-inklab/** en Safari. Puedes añadirla a la pantalla de inicio desde el botón de compartir. Las imágenes se quedan en el iPad.

Si prefieres no usar internet, sigue la prueba local de abajo.

## Probar en Safari en el iPad

1. Conecta el iPad y el ordenador a la misma Wi‑Fi.
2. En el ordenador, ejecuta `npm run dev -- --host`.
3. Abre `http://<IP-del-ordenador>:5173` en Safari en el iPad y recorre los cinco pasos en vertical y horizontal.
4. Para probar los archivos compilados, detén el servidor de desarrollo, ejecuta `npm run build` y luego `npm run preview -- --host`. Abre la misma dirección y puerto. Detén el servidor con Ctrl+C al terminar.

El navegador guarda el proyecto por origen. Al cambiar de dirección o puerto, abrirás otro espacio local. Las imágenes se procesan y guardan en el dispositivo donde abres la herramienta.

## Cómo probar

```bash
npm run typecheck
npm test
npx playwright install chromium webkit
npm run e2e:all
npm run build
```

Playwright prueba Chromium y WebKit en iPad (834 × 1194), iPhone (390 × 844) y Android (412 × 915), en vertical y horizontal, además de escritorio (1440 × 900). WebKit usa un perfil temporal persistente por prueba para comprobar IndexedDB. `npm run e2e` y `npm run e2e:webkit` ejecutan solo los tamaños de iPad en Chromium o WebKit, respectivamente. Define `INKLAB_SCREENSHOTS` para guardar las capturas en una carpeta concreta.

Para probar el flujo de imagen, tintas y capas en iPad, iPhone y escritorio, ejecuta:

```bash
INKLAB_SCREENSHOTS=/workspace/inklab/screenshots-cuentagotas npm run e2e:all -- --project=vertical --project=webkit-iphone-vertical --project=escritorio
```

## Estado

- **Hecho.** Guía de cinco pasos, imágenes modelo (payasa en Grises, osito en Color), orientación EXIF, mapas de grises y color, limpieza por tamaño real, inventario Killer Ink, recomendaciones de botes propios y de tintas por comprar, alta e importación de fichas, registro de sesión, caps, calculadora por volumen, progreso y autoguardado local. La calculadora muestra gotas aproximadas cuando se indica la calibración del componente.
- **Pendiente.** Pantalla completa con cuentagotas, sugerencias de mezcla por capa y marcado de capas con superposición roja, deshacer y registro. También quedan la validación en un iPad físico, el recorte y edición manual, la guía de volumen, las exportaciones y las sugerencias basadas en muestras medidas. [Plan de color](docs/COLOR_PLAN.md). [Catálogo](docs/CATALOGO.md).
- **Límites de la demo.** Un proyecto activo por origen y navegador. Las imágenes grandes se reducen para el mapa a un máximo de 4 megapíxeles y 4096 px por lado. Se conserva el archivo original.
