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
2. Abre **Mis tintas** y marca los productos que tienes a mano. El inventario empieza con los botes y diluyentes de Killer Ink. Busca `RADEVO30-BARRED`, `barred` o `Barcelona Red` para encontrar el mismo bote. Puedes marcarlo en la lista o usar **Añadir tinta por SKU**. Si hay varias coincidencias, escribe el SKU exacto o marca el bote en la lista. Si el código falta en el catálogo, el botón abre una ficha con ese código listo para completar. **Por comprar** contiene las recomendaciones de compra en un desplegable propio. La disponibilidad se conserva al recargar o empezar otro proyecto y se aplica a las sugerencias y a los nuevos caps.
3. En **Configurar capas**, elige **Automático**, **Grises** o **Color**. La cantidad automática parte de un máximo de 5 tonos o 10 colores. El mapa cuenta las capas con zonas después de cuantizar y limpiar. Puedes elegir otro máximo y volver a la cantidad automática. Las capas aparecen debajo del mapa, de oscuro a claro, con su muestra, porcentaje del dibujo, número de zonas y estado. La leyenda indica el bote disponible más cercano a cada color si su ΔE2000 es como máximo 12 y muestra **sin bote cercano** en los demás casos. Una capa se muestra como **Hecha** cuando todas sus zonas están terminadas. **Gris 0** se muestra como **Reserva** y queda fuera del contador de capas del cuentagotas.

## Trabajar con el cuentagotas

1. Abre **Pantalla completa · Cuentagotas** (en iPad y escritorio el botón se lee **Cuentagotas**). Amplía con dos dedos, el gesto de zoom del trackpad, **Ctrl** o **⌘** con la rueda, o los botones **−** y **+**. Arrastra para desplazar el mapa ampliado. Usa **Salir** o **Escape** para volver a la mesa de dibujo. En iPhone, la vista ocupa el área visible del navegador mediante una ventana fija.
2. Gira el mapa libremente: con dos dedos, con el gesto de giro del trackpad en Safari, con **Mayús** y la rueda, con las teclas **[** y **]** (15°) o con los botones **↺ 15** / **↻ 15** y **↶ 90** / **↷ 90**. Con dos dedos, el giro empieza cuando los dedos giran más de 10° y, si están a menos de 80 px, cuando además recorren un arco de al menos 25 px; así un pellizco con los dedos juntos o con temblor no tuerce la imagen. El gesto se evalúa una vez por fotograma, con los dos dedos al día. Un giro con botón o tecla durante un pellizco o un arrastre se conserva. El botón central muestra el ángulo, por ejemplo **45°**, y lo pone a **0°** al pulsarlo. Los lectores de pantalla anuncian el ángulo nuevo tras un botón, una tecla o el final de un gesto. A **100 %** la imagen girada cabe entera. El zoom con dos dedos se hace alrededor del punto medio de los dedos. La selección, el resaltado y las marcas rojas giran con la imagen. El giro y el zoom se conservan al cambiar entre **Color** y **Grises** y vuelven a 0° y 100 % al abrir de nuevo la pantalla completa.
3. Mantén pulsado **Ver original** (o mantén **Espacio** o **Intro** con el botón enfocado) para ver la imagen subida, sin mapa ni marcas, con el mismo zoom, giro y encuadre. Al soltar vuelve el mapa. Con la tecla mantenida puedes tocar o hacer clic en el mapa: el original sigue visible hasta que sueltas la tecla. Mientras se ve el original, tocar el lienzo no selecciona capas ni marca nada. Con un lector de pantalla o el control por voz, que solo envían «clic», al activar el botón el original queda fijo; se suelta al activarlo otra vez, con **Escape** (la pantalla sigue abierta) o al cambiar de ventana.
4. Toca una zona o despliega **Elegir capa** para seleccionar una capa con el teclado o VoiceOver. Se resaltan todas sus zonas, con contorno y un velo claro en las capas oscuras. Alterna **Color** y **Grises** para ver el mismo mapa con la misma selección y las mismas marcas. Para cambiar el tipo o el número de capas, vuelve a **Configurar capas**.
5. Para grises y colores de croma bajo (C* < 8), las sugerencias usan negros, blancos y lavados de negro con diluyente. En **Gris 0** aparece primero **Reserva de piel**. Para las demás capas, el cuentagotas compara los botes por ΔE00. Puede estimar una mezcla entre tonos separados por menos de 60° o con negro, blanco o diluyente con referencia de color. La muestra si mejora el mejor bote disponible en al menos 3 ΔE00. Si el mejor bote supera 20 ΔE00 y falta una mezcla que lo mejore lo suficiente, aparece **Sin tinta cercana**. [Detalle del catálogo](docs/CATALOGO.md).
6. En **Tinta o mezcla usada**, elige lo que aplicaste, incluido un lavado o una reserva. El campo empieza en **Sin tinta registrada** o recupera la última elección disponible de esa capa. Confirma la elección junto a **Hecho**. Al pulsarlo, el mapa marca la capa en rojo translúcido y el foco pasa a **Siguiente capa** si queda otra pendiente. Pulsa ese botón para seleccionarla. Al terminar aparece **¡Diseño completo!**. **Deshacer** recupera los estados anteriores de la capa.
7. Usa el menú **Mapa · Original · Mis tintas · Catálogo** encima del mapa para comparar (ver [Comparar con Mis tintas y con el catálogo](#comparar-con-mis-tintas-y-con-el-catálogo)).
8. Abre **Registro de esta sesión** para consultar la capa, sus zonas, la tinta o mezcla anotada y la hora local de Viena. El registro incluye las marcas deshechas. IndexedDB conserva las marcas, el registro y la opción de deshacer al recargar.

## Comparar con Mis tintas y con el catálogo

El menú **Original · Mis tintas · Catálogo Killer Ink** muestra cómo se vería el dibujo con las tintas que tienes y con todo el catálogo de Killer Ink. Está en la mesa de dibujo (junto a **Mapa**; se lee «Original · Mapa · Mis tintas · Catálogo») y en el cuentagotas, en una barra encima del mapa con **Mapa** para volver a las capas.

- **Original:** la imagen subida, con el mismo zoom y giro. Como con **Ver original**, tocarla no elige capas ni marca nada.
- **Mis tintas:** cada capa pintada con lo que anotaste: la tinta o mezcla de **Tinta o mezcla usada** al marcarla como hecha o, si no hay, la tinta asignada a sus zonas (si difieren, la que cubre más superficie). Sin anotación, usa la sugerencia del cuentagotas: el bote o la mezcla con menor ΔE00 en color, y lavados, blancos y negros en las capas grises. **Gris 0** queda como reserva de piel.
- **Catálogo Killer Ink:** cada capa pintada con el bote más cercano por ΔE00 entre tus botes disponibles y las 665 tintas del catálogo de las marcas activas. No usa mezclas, así que una capa con un lavado o una mezcla propia puede quedar mejor en **Mis tintas**. Una tinta del catálogo que ya tienes se muestra con tu bote y nunca como **Por comprar**.

Debajo del menú aparece **Fidelidad: ΔE medio X,X** con una etiqueta: **muy fiel** (≤ 3), **aceptable** (≤ 8) o **lejos**. Es el ΔE00 medio de las capas frente al color de cada capa en el mapa, ponderado por sus píxeles, no una comparación píxel a píxel con la foto. En **Mapa** se ven las dos cifras juntas. Con el osito de ejemplo y todas las tintas marcadas sale **Mis tintas ΔE 11,5 · lejos** y **Catálogo ΔE 4,7 · aceptable**.

Al elegir una capa (en **Mapa**, **Mis tintas** o **Catálogo**), la tarjeta **Mis tintas frente al catálogo** indica la mejor opción propia y la del catálogo con su ΔE00, la mejora, **Por comprar**, **confianza baja** (color deducido solo de la familia), **sin stock** y **Ver en la tienda ↗**, que abre la búsqueda en otra pestaña. **Marcas del catálogo** permite desactivar marcas (con **Todas** y **Ninguna**). Se guarda en este navegador (`localStorage`), no en el proyecto. La vista elegida no se guarda: el cuentagotas se abre en **Mapa** y la mesa de dibujo vuelve a **Mapa** o **Dibujo original** al recargar.

**Color** y **Grises** siguen funcionando: en **Grises**, **Mis tintas** y **Catálogo** pintan cada tinta con el gris de su misma luminosidad. La selección, el velo, la marca roja de **Hecho**, el giro, el zoom, **Ver original** y **Escape** funcionan igual en las vistas de tintas.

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

1. Carga la **payasa** y abre el cuentagotas. Selecciona **Capa 2 · Gris 7,5** desde **Elegir capa** o tocando el mapa. Comprueba el contorno, el velo y los lavados sugeridos. Elige un lavado en **Tinta o mezcla usada** y vuelve a tocar la misma capa. Comprueba que la elección sigue junto a **Hecho**. Marca la capa, cambia la vista a **Color** y pulsa **Siguiente capa**. Sal, recarga y comprueba la marca roja y el nombre de la capa en el registro. Selecciónala y pulsa **Deshacer**. Selecciona **Gris 0** para comprobar que se muestra como reserva y queda fuera del total.
2. Carga el **osito** y busca `RADEVO30-BARRED` en **Mis tintas**. Desmarca el bote y vuelve a activarlo con **Añadir tinta por SKU**. Repite la acción para ver el aviso de que ya está disponible. En el cuentagotas, elige una capa de color y comprueba que las mezclas sugeridas se indican como aproximadas. Prueba el zoom sobre el mapa y un pellizco sobre la barra o el inspector. En Safari, comprueba que las barras del navegador quedan accesibles.
3. En el cuentagotas, gira el mapa con dos dedos unos 40° y comprueba que la página no se amplía, que el ángulo de la barra cambia y que un pellizco sin girar solo cambia el zoom. Pulsa **↷ 90**, toca una zona y comprueba que se elige la capa que hay bajo el dedo. Marca **Hecho** y comprueba que la marca roja aparece girada sobre esa zona. Cambia a **Grises** y vuelve a **Color**: el ángulo y el zoom se mantienen. En el ordenador, prueba **[**, **]** y **Mayús** con la rueda. Pulsa el ángulo para volver a **0°**.
4. Mantén pulsado **Ver original** con el dedo durante unos segundos: debe verse el dibujo subido con el mismo giro y zoom, sin lupa, menú contextual ni selección de texto. Al levantar el dedo vuelve el mapa. Repite con el ratón (al salir del botón se suelta) y con **Espacio** con el botón enfocado: con Espacio mantenido, haz clic con el ratón en el mapa y comprueba que el original sigue visible hasta soltar la tecla. Comprueba que al tocar el lienzo mientras se ve el original no cambia la capa elegida. Con VoiceOver, activa **Ver original** (queda fijo) y vuelve a activarlo para soltarlo. **Escape** y **Salir** siguen cerrando la pantalla.
5. Comparar: carga el **osito** y abre el cuentagotas. Tras un instante, la barra encima del mapa muestra **Mis tintas ΔE … · Catálogo ΔE …**. Pulsa **Original**, **Mis tintas** y **Catálogo** y comprueba que el mapa cambia y que la línea **Fidelidad: ΔE medio** tiene una cifra menor o igual en **Catálogo**. Toca una capa naranja o marrón: la tarjeta **Mis tintas frente al catálogo** debe mostrar **Por comprar** y **Ver en la tienda ↗**. En **Marcas del catálogo**, desmarca la marca de esa tinta: la sugerencia cambia. Recarga y comprueba que la marca sigue desmarcada; pulsa **Todas**. En **Catálogo**, gira 90°, marca **Hecho** y mantén **Ver original**: la marca roja y el giro se conservan. Repite con la **payasa** (lavados en **Mis tintas**) y en la mesa de dibujo con **Mis tintas** y **Catálogo**.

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

Para el giro y **Ver original** (en cualquier proyecto, la prueba de la barra mide también 375 × 812, 360 × 780 y 844 × 390 con márgenes seguros de 47 px por lado, y cuenta las filas por la posición de los botones):

```bash
npx vitest run tests/view-transform.test.ts tests/canvas.test.ts
npx playwright test --project=vertical --project=webkit-iphone-vertical --project=iphone-horizontal --project=escritorio --project=webkit-horizontal -g "cuentagotas|giro|original"
```

Para la comparación (pruebas unitarias del cálculo y recorrido en iPad, iPhone y escritorio; las capturas se llaman `comparar-osito-original`, `comparar-osito-mis-tintas`, `comparar-osito-catalogo`, `comparar-payasa-…` y `comparar-osito-mesa-catalogo`):

```bash
npx vitest run tests/compare.test.ts
INKLAB_SCREENSHOTS=/workspace/inklab/screenshots-comparar npx playwright test --project=vertical --project=webkit-iphone-vertical --project=escritorio -g "compar"
```

Sin `INKLAB_SCREENSHOTS`, las capturas quedan en la carpeta de resultados de cada prueba (`test-results/`).

Playwright carece de un gesto táctil de giro: las pruebas giran con los botones, con las teclas y con eventos Pointer sintéticos de dos dedos, con un fotograma entre pasos. En Chromium también envían toques reales mediante CDP, incluido un pellizco con los dedos juntos y temblor que no debe girar. La matemática del encuadre está en `src/view-transform.ts` y se prueba sin navegador.

## Estado

- **Hecho.** Cuentagotas a pantalla completa con capas en Color y Grises, giro libre, **Ver original** de mantener pulsado, sugerencias de tintas propias y mezclas, marca roja, deshacer y registro local. Comparación **Original · Mis tintas · Catálogo Killer Ink** con puntuación de fidelidad, tarjeta por capa y filtro de marcas. La guía por zonas incluye caps y una calculadora que muestra gotas aproximadas cuando se indica la calibración del componente.
- **Pendiente.** Validación en un iPad físico, recorte y edición manual, guía de volumen, exportaciones y sugerencias basadas en muestras medidas. [Plan de color](docs/COLOR_PLAN.md). [Catálogo](docs/CATALOGO.md).

## Limitaciones

- Se guarda un proyecto activo por origen y navegador. Para el mapa, las imágenes grandes se reducen con suavizado de alta calidad a un máximo de 4 megapíxeles y 4096 px por lado. Se conserva el archivo original.
- En el iPhone, el cuentagotas usa un diálogo fijo y Safari puede mantener sus barras visibles. Una futura instalación en modo autónomo requeriría un manifiesto con `display: standalone` y tendría su propio almacenamiento IndexedDB, separado del de Safari.
- Los tonos de catálogo y las proporciones CIELAB son referencias digitales aproximadas. Una proporción **2:1** representa dos partes del primer componente por una del segundo. El resultado en piel depende del pigmento, el soporte y la aplicación.
- La web carece de manifiesto PWA e icono para la pantalla de inicio. Quedan pendientes la solicitud de almacenamiento persistente y la exportación e importación de proyectos.
- El flujo de publicación en GitHub Pages carece de verificaciones automáticas con TypeScript, Vitest y Playwright.
- Los proyectos migrados a IndexedDB v4 requieren una versión de la web compatible con ese esquema.
- El giro solo existe en la pantalla completa del cuentagotas. No se guarda: al abrirla de nuevo, el mapa vuelve a 0° y 100 %, igual que el zoom. La mesa de dibujo no gira.
- El giro con dos dedos y la pulsación larga de **Ver original** se han probado con eventos simulados en Chromium y WebKit para Linux. Falta comprobarlos en Safari de un iPhone y un iPad físicos, y el giro con el trackpad en Safari para macOS.
- Por debajo de 360 px de ancho (p. ej. 320 px), la barra superior ocupa hasta cuatro renglones y el mapa queda más bajo. No hay desplazamiento horizontal. Por debajo de 381 px y en teléfonos en horizontal, el botón se lee «original» (su nombre accesible sigue siendo «Ver original»).
- Con zoom alto (escala mayor de 2×), la imagen se dibuja sin suavizado, como antes. Girada, los bordes de las zonas se ven escalonados.
- **Ver original** se mantiene con puntero o teclado. Una tecnología de apoyo que solo envía «clic» (un clic sin puntero, `detail` 0) lo deja fijo en lugar de mantenerlo. Si envía un clic de puntero (`detail` ≥ 1), como puede hacer VoiceOver en iOS, solo se ve un instante; en ese caso, usa el doble toque mantenido.
- La comparación usa colores **aproximados por el nombre** (catálogo y Mis tintas), no muestras medidas: el ΔE indica qué opción se acerca más en pantalla, no cómo cicatriza en piel. Las 70 tintas con **confianza baja** solo tienen el color típico de su familia. Los grises del catálogo son grises neutros digitales, por eso la payasa sale casi perfecta en **Catálogo** (ΔE 0,1 frente a 3,0 en **Mis tintas**); un greywash real no es neutro.
- La fidelidad se calcula por capa (color medio de la capa frente a la tinta), no píxel a píxel contra la foto: no incluye el error de reducir la imagen a capas, que es igual en las dos vistas. El color de un lavado sale de un modelo simple (con una fracción f de pigmento, L* = 100 − (100 − L*) · √f).
- La vista **Catálogo** no prueba mezclas de tintas del catálogo ni prefiere las que están en stock (solo lo indica). Si desmarcas todas las marcas, usa solo tus botes.
- El catálogo completo se descarga aparte (≈ 22 kB comprimido) la primera vez que se abre el cuentagotas o la vista **Catálogo**. Sin conexión y sin caché del navegador, la vista **Catálogo** muestra un aviso de error.
- Las teclas **[** y **]** son atajos de un solo carácter activos en todo el diálogo (WCAG 2.1.4). El riesgo es bajo porque el diálogo es modal y se ignoran en campos de texto y listas, pero no se pueden desactivar.
