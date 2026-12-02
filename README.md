# Neptali InkLab

Herramienta local para preparar una sesión de tatuaje por zonas. Convierte un dibujo en un mapa de grises o de color, elige la tinta de cada zona y registra lo que vas terminando con el dedo o el Apple Pencil. El navegador guarda un proyecto activo en IndexedDB, con la imagen original, las zonas, los caps, el progreso y la última selección.

## Arrancar en el ordenador

Necesitas Node.js 22.12 o posterior de la rama 22, o Node.js 24.

```bash
npm ci
npm run dev
```

Abre `http://localhost:5173`. **Cargar ejemplo** abre [payasa_chicana.jpg](src/assets/payasa_chicana.jpg) en Grises y [osito_color.jpg](src/assets/osito_color.jpg) en Color. Elige el modo en el paso 2 antes de cargar el ejemplo si quieres el osito.

## Recorrido en cinco pasos

1. **Cargar dibujo.** Elige un PNG o JPEG, o toca **Cargar ejemplo**. En Grises el ejemplo es la payasa; en Color, el osito de gominola. El ancho inicial es de **7 cm** y corresponde al ancho completo de la imagen ya orientada. Recorta los márgenes antes de cargar si quieres medir solo el dibujo.
2. **Elegir grises o color.** Empieza con **5 tonos** en Grises. Puedes usar 2, 3, 5, 7 u 11. En la escala de la zona, 0 es el claro y 10 es el oscuro. En Color, puedes usar de 3 a 16 colores, con 8 de inicio. La cantidad que elijas es el máximo del mapa. Toca **Elegir una zona** para continuar.
3. **Tocar una zona.** La ficha muestra su identificador, tono o color y superficie en mm². Alterna **Dibujo original** y **Mapa** para comparar con el mismo encuadre.
4. **Asignar cap/tinta.** Elige una tinta de **Mis tintas** (los botes que ya tienes de Killer Ink, las mezclas de lavado o una tinta que hayas añadido). La app te sugiere un bote o una mezcla para la zona. Si no hay un bote cercano, aparece **Tinta nueva recomendada** en una lista aparte, **Por comprar en Killer Ink**, con un enlace de búsqueda a killerinktattoo.de. Puedes **Añadir tinta** o **Importar ficha** (JSON o CSV). El **Registro de esta sesión** guarda zona, tinta y hora. El cap es opcional: toca **Nuevo cap** si preparas un recipiente. **Reserva de piel** deja la zona sin tinta. Los colores del catálogo son aproximados por el nombre, no muestras de laboratorio. [Detalle del catálogo](docs/CATALOGO.md).
5. **Marcar terminado.** Elige **Pendiente**, **Trabajando** o **Terminado** para la zona seleccionada. Mira el recuento y la superficie terminada en la barra superior. **Siguiente zona pendiente** selecciona otra zona pendiente.

Cuando veas **Guardado en este dispositivo**, puedes recargar para continuar la sesión. Con un proyecto abierto, **Nuevo proyecto**, **Cargar ejemplo** y **Elegir imagen** piden confirmación antes de reemplazarlo. Si cancelas, conservas las zonas, los caps y el progreso. Si las dimensiones de la imagen guardada y del mapa difieren al recargar, la aplicación muestra un error y conserva el registro local.

## Más opciones

El suavizado de Grises y la opción **Ignorar blanco del papel** de Color empiezan desactivados. En Color, ignorar el papel excluye el blanco puro conectado al borde y conserva el blanco encerrado en el dibujo. Para repetir el control de color, importa `test-assets/Control_tres_colores.png`, elige 3 colores y activa esa opción. A 7 cm, el punto carbón mide **2,64 mm²** y queda como zona propia.

La limpieza de motas está disponible en ambos modos y se activa en proyectos nuevos con un mínimo de **0,25 mm²** (un cuadrado de 0,5 mm de lado). Las zonas menores se integran en la vecina con la que comparten más borde. El cálculo usa los cuatro lados de cada píxel, desempata por el índice de paleta más bajo y repite las fusiones hasta estabilizar el mapa. Conserva las zonas aisladas y los píxeles transparentes o excluidos. En Grises se protege el valor **0** para conservar detalles claros como el brillo de un ojo o una reserva de piel. Estas zonas pueden absorber motas vecinas.

**Desactivado** equivale a 0 mm². Los proyectos guardados antes de introducir la limpieza se abren con su mapa original y la limpieza desactivada. Si cambias el ancho con la limpieza desactivada, solo se actualizan las superficies de las zonas y se conserva el progreso. Con la limpieza activa se recalculan las zonas y se pide confirmación si se perderían asignaciones o estados.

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

## Pruebas

```bash
npm run typecheck
npm test
npx playwright install chromium
INKLAB_SCREENSHOTS=/workspace/inklab/screenshots-demo-v2 npm run e2e
npm run build
```

Playwright usa Chromium táctil a 834 × 1194 y 1194 × 834. Las pruebas recorren la sesión con la imagen aprobada, miden las zonas con y sin limpieza y comprueban las sombras independientes, el punto carbón, la orientación EXIF, la confirmación de reemplazo y la restauración del proyecto y del zoom. Si ejecutas `npm run e2e` sin fijar `INKLAB_SCREENSHOTS`, las capturas quedan en los resultados de Playwright.

Para ejecutar las mismas pruebas con WebKit, instala el navegador con `npx playwright install webkit` y ejecuta `npm run e2e:webkit`. Usa las mismas dos resoluciones táctiles y un perfil temporal persistente por prueba para comprobar el guardado real en IndexedDB. Se ejecuta por separado de Chromium.

## Estado

- **Hecho.** Guía de cinco pasos, imágenes modelo (payasa en Grises, osito en Color), orientación EXIF, mapas de grises y color, limpieza por tamaño real, inventario Killer Ink, recomendaciones de botes propios y de tintas por comprar, alta e importación de fichas, registro de sesión, caps, calculadora por volumen, progreso y autoguardado local. La calculadora muestra gotas aproximadas cuando se indica la calibración del componente.
- **Pendiente.** Validación en un iPad físico, recorte y edición manual de zonas, guía de volumen, exportaciones y sugerencias de tintas basadas en muestras medidas. [Plan de color](docs/COLOR_PLAN.md). [Catálogo](docs/CATALOGO.md).
- **Límites de la demo.** Un proyecto activo por origen y navegador. Hasta 4 megapíxeles y 4096 px por lado.
