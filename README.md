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

1. En **Imagen del proyecto**, elige un PNG, JPEG o WebP o carga uno de los dos ejemplos. Antes de abrir el primer dibujo, puedes elegir **Automático**, **Grises** o **Color**. Al reemplazarlo, el nuevo dibujo se abre en **Automático**. Este modo abre la payasa en **Grises** y el osito en **Color**.
2. Abre **Mis tintas** y marca los productos que tienes a mano. El inventario empieza con los botes y diluyentes de Killer Ink. Busca `RADEVO30-BARRED`, `barred` o `Barcelona Red` para encontrar el mismo bote. Puedes marcarlo en la lista o usar **Añadir tinta por SKU**. Si el código falta en el catálogo, el botón abre una ficha con ese código listo para completar. **Por comprar** contiene las recomendaciones de compra en un desplegable propio. La disponibilidad se conserva al recargar o empezar otro proyecto y se aplica a las sugerencias y a los nuevos caps.
3. En **Configurar capas**, elige **Automático**, **Grises** o **Color**. La cantidad automática parte de un máximo de 5 tonos o 10 colores. El mapa cuenta las capas con zonas después de cuantizar y limpiar. Puedes elegir otro máximo y volver a la cantidad automática. Las capas aparecen debajo del mapa, de oscuro a claro, con su muestra, porcentaje del dibujo, número de zonas y estado. La leyenda indica el bote disponible más cercano a cada color si su ΔE2000 es como máximo 12 y muestra **sin bote cercano** en los demás casos. Una capa se muestra como **Hecha** cuando todas sus zonas están terminadas.

## Trabajar con el cuentagotas

1. Abre **Pantalla completa · Cuentagotas**. Amplía con dos dedos, el gesto de zoom del trackpad, **Ctrl** o **⌘** con la rueda, o los botones **−** y **+**. Arrastra para desplazar el mapa ampliado. Usa **Salir** o **Escape** para volver a la mesa de dibujo. En iPhone, la vista ocupa el área visible del navegador mediante una ventana fija.
2. Toca una zona para resaltar toda su capa, incluidas las partes separadas. La ficha muestra el color, su código hexadecimal, su valor de gris y el número de zonas. Alterna **Color** y **Grises** para ver el mismo mapa con la misma selección y las mismas marcas. Para cambiar el tipo o el número de capas, vuelve a **Configurar capas**.
3. Consulta la tinta disponible más parecida por ΔE2000 y hasta dos alternativas. Si la mejor tinta supera ΔE00 12, el cuentagotas busca una mezcla de dos tintas de **Mis tintas**. La proporción se estima en CIELAB, por ejemplo **2:1** significa dos partes del primer bote y una del segundo. Las mezclas y los tonos de catálogo son referencias digitales aproximadas. Elige el producto o la combinación que usaste en **Tinta o mezcla usada**. [Detalle del catálogo](docs/CATALOGO.md).
4. Pulsa **Hecho**. El mapa pinta en rojo claro translúcido todas las zonas de la capa. El contador avanza y muestra qué capa seguir, de oscuro a claro. Toca la siguiente con el cuentagotas. Al terminar aparece **¡Diseño completo!**. Para recuperar los estados anteriores de una capa, selecciónala y pulsa **Deshacer**.
5. Abre **Registro de esta sesión** para consultar la capa, sus zonas, la tinta o mezcla anotada y la hora local de Viena. El registro incluye las marcas deshechas. IndexedDB conserva las marcas, el registro y la opción de deshacer al recargar.

## Trabajar por zonas y caps

La guía de cinco pasos permite trabajar zona por zona. Al tocar una zona en la mesa de dibujo, la ficha muestra su identificador, tono o color y superficie en mm². Alterna **Dibujo original** y **Mapa** para comparar con el mismo encuadre. Puedes asignar una tinta, preparar un **Nuevo cap** o marcar **Reserva de piel**. Usa **Añadir tinta** o **Importar ficha** para incorporar productos manualmente o desde un JSON o CSV. Elige **Pendiente**, **Trabajando** o **Terminado** para la zona seleccionada o pasa a la **Siguiente zona pendiente**. El progreso por zona y por capa se calcula sobre el mismo mapa.

Grises admite 2, 3, 5, 7 u 11 tonos. En la escala de gris, 0 es el tono más claro y 10 el más oscuro. Color permite de 2 a 40 colores y fusiona los que tienen ΔE2000 menor que 3. El ancho inicial de **7 cm** corresponde a la imagen completa tras aplicar la orientación EXIF. Recorta los márgenes antes de cargar si quieres medir solo el dibujo.

Cuando veas **Guardado en este dispositivo**, puedes recargar para continuar con el mapa, el modo, el aviso de detección y el progreso. La selección, el progreso, los caps y el registro se guardan por separado de la imagen y del mapa. Una elección manual se aplica al proyecto actual. Si la detección difiere, **Usar Color** o **Usar Grises** aplica la sugerencia. Se pide confirmación si el cambio descartaría asignaciones o estados o si reemplazas el proyecto. Si cancelas, se conserva la sesión. Los mapas guardados antes del selector Automático se abren en su modo original.

La detección se ejecuta en segundo plano sobre una miniatura de hasta 256 px por lado. Estima la dominante de color del papel a partir del borde y excluye el fondo conectado al borde para analizar el dibujo. Las fotos sepia y otros virados de bajo croma suelen abrirse en Grises. Puedes usar **Usar Color** para conservar el virado. Los dibujos de un solo tono saturado, como una rosa roja, se abren en Color si el color ocupa al menos el 4 % del dibujo. En Automático, una mancha de color de al menos 1 mm² puede conservarse dentro del mapa gris si el color ocupa entre el 0,3 % y menos del 4 % del dibujo.

## Más opciones

El suavizado de Grises empieza desactivado. En Color, **Ignorar blanco del papel** excluye los píxeles claros conectados al borde que se parecen al papel estimado y conserva las zonas claras encerradas en el dibujo. Si el papel se detecta, la opción se activa al abrir o pasar el dibujo a Color. Puedes desactivarla en **Más opciones**. Los píxeles con alfa menor que 128 quedan fuera de ambos mapas. Para repetir el control de color, importa `test-assets/Control_tres_colores.png`, elige 3 colores y activa la opción de papel. A 7 cm, el punto carbón mide **2,64 mm²** y queda como zona propia.

La limpieza de motas está disponible en ambos modos y se activa en proyectos nuevos con un mínimo de **0,25 mm²** (un cuadrado de 0,5 mm de lado). Las zonas menores se integran en la vecina con la que comparten más borde. El cálculo usa los cuatro lados de cada píxel, desempata por el índice de paleta más bajo y repite las fusiones hasta estabilizar el mapa. Conserva las zonas aisladas y los píxeles transparentes o excluidos. En Grises se protege el valor **0** para conservar detalles claros como el brillo de un ojo o una reserva de piel. Estas zonas pueden absorber motas vecinas.

**Desactivado** equivale a 0 mm². Los proyectos guardados antes de introducir la limpieza se abren con su mapa original y la limpieza desactivada. Cambiar el ancho actualiza la superficie de las zonas. Si la limpieza o la recuperación de acentos dependen de la escala, también se recalcula el mapa. Se pide confirmación si se perderían asignaciones o estados.

En **Más opciones** también puedes ampliar, reducir o restablecer el zoom. Puedes pellizcar sobre el lienzo o usar Ctrl + rueda y arrastrar el dibujo ampliado para cambiar el encuadre. El encuadre se guarda al terminar el gesto o tras una pausa de 300 ms con la rueda y se recupera al recargar.

## Probar en el iPad (web publicada)

Abre **https://neptalitattoo-cloud.github.io/neptali-inklab/** en Safari. Puedes añadirla a la pantalla de inicio desde el botón de compartir. Las imágenes se quedan en el iPad.

Si prefieres no usar internet, sigue la prueba local de abajo.

## Probar en Safari en el iPad

1. Conecta el iPad y el ordenador a la misma Wi‑Fi.
2. En el ordenador, ejecuta `npm run dev -- --host`.
3. Abre `http://<IP-del-ordenador>:5173` en Safari en el iPad y prueba el cuentagotas en vertical y horizontal, incluido el zoom con dos dedos.
4. Para probar los archivos compilados, detén el servidor de desarrollo, ejecuta `npm run build` y luego `npm run preview -- --host`. Abre la misma dirección y puerto. Detén el servidor con Ctrl+C al terminar.

El navegador guarda el proyecto por origen. Al cambiar de dirección o puerto, abrirás otro espacio local. Las imágenes se procesan y guardan en el dispositivo donde abres la herramienta.

## Cómo probar

1. Carga la **payasa** y abre el cuentagotas. Toca un gris, marca **Hecho** y cambia a **Color**. Comprueba que se mantienen la selección y la marca roja. Sal y recarga. Vuelve a abrir el cuentagotas, revisa el registro y deshaz la marca.
2. Carga el **osito** y busca `RADEVO30-BARRED` en **Mis tintas**. Desmarca o reactiva el bote y comprueba las sugerencias del cuentagotas. Alterna **Color** y **Grises** y prueba el zoom sin cambiar la capa elegida.

```bash
npm run typecheck
npm test
npx playwright install chromium webkit
npm run e2e:all
npm run build
```

Playwright prueba Chromium y WebKit en iPad (834 × 1194), iPhone (390 × 844) y Android (412 × 915), en vertical y horizontal, además de escritorio (1440 × 900). WebKit usa un perfil temporal persistente por prueba para comprobar IndexedDB. `npm run e2e` y `npm run e2e:webkit` ejecutan solo los tamaños de iPad en Chromium o WebKit, respectivamente. Define `INKLAB_SCREENSHOTS` para guardar las capturas en una carpeta concreta.

Para capturar la selección y la marca roja en iPad, iPhone y escritorio, ejecuta el recorrido de los dos ejemplos.

```bash
INKLAB_SCREENSHOTS=/workspace/inklab/screenshots-cuentagotas npx playwright test --project=vertical --project=webkit-iphone-vertical --project=escritorio --grep 'cuentagotas con'
```

## Estado

- **Hecho.** Cuentagotas a pantalla completa con capas en Color y Grises, sugerencias de tintas propias y mezclas, marca roja, deshacer y registro local. La guía por zonas incluye caps y una calculadora que muestra gotas aproximadas cuando se indica la calibración del componente.
- **Pendiente.** Validación en un iPad físico, recorte y edición manual, guía de volumen, exportaciones y sugerencias basadas en muestras medidas. [Plan de color](docs/COLOR_PLAN.md). [Catálogo](docs/CATALOGO.md).

## Limitaciones

- Se guarda un proyecto activo por origen y navegador. Para el mapa, las imágenes grandes se reducen con suavizado de alta calidad a un máximo de 4 megapíxeles y 4096 px por lado. Se conserva el archivo original.
- La web carece de manifiesto PWA e icono para la pantalla de inicio. Quedan pendientes la solicitud de almacenamiento persistente y la exportación e importación de proyectos.
- El flujo de publicación en GitHub Pages carece de verificaciones automáticas con TypeScript, Vitest y Playwright.
- Los proyectos migrados a IndexedDB v4 requieren una versión de la web compatible con ese esquema.
