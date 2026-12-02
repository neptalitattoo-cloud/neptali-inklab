# Neptali InkLab

Herramienta local para preparar una sesión de tatuaje por zonas. Convierte un dibujo en un mapa de grises o de color, elige la tinta de cada zona y registra lo que vas terminando con el dedo o el Apple Pencil. El navegador guarda un proyecto activo en IndexedDB, con la imagen original, las zonas, los caps, el progreso y la última selección.

## Arrancar en el ordenador

Necesitas Node.js 22.12 o posterior de la rama 22, o Node.js 24.

```bash
npm ci
npm run dev
```

Abre `http://localhost:5173`. **Cargar ejemplo** abre la imagen modelo aprobada del proyecto, [payasa_chicana.jpg](src/assets/payasa_chicana.jpg).

## Recorrido en cinco pasos

1. **Cargar dibujo.** Elige un PNG o JPEG, o toca **Cargar ejemplo**. El ancho inicial es de **7 cm** y corresponde al ancho completo de la imagen ya orientada. Recorta los márgenes antes de cargar si quieres medir solo el dibujo.
2. **Elegir grises o color.** Empieza con **5 tonos** en Grises. Puedes usar 2, 3, 5, 7 u 11. En la escala de la zona, 0 es el claro y 10 es el oscuro. En Color, puedes usar de 3 a 16 colores, con 8 de inicio. La cantidad que elijas es el máximo del mapa. Toca **Elegir una zona** para continuar.
3. **Tocar una zona.** La ficha muestra su identificador, tono o color y superficie en mm². Alterna **Dibujo original** y **Mapa** para comparar con el mismo encuadre.
4. **Asignar cap/tinta.** Elige un cap de la sesión o toca **Nuevo cap**. Puedes elegir una tinta del catálogo, calcular una mezcla propia en partes por volumen o guardar un color por nombre y código hex. **Reserva de piel** deja la zona sin tinta. Varias zonas pueden compartir el mismo cap.
5. **Marcar terminado.** Elige **Pendiente**, **Trabajando** o **Terminado** para la zona seleccionada. Mira el recuento y la superficie terminada en la barra superior. **Siguiente zona pendiente** selecciona otra zona pendiente.

Cuando veas **Guardado en este dispositivo**, puedes recargar para continuar la sesión. **Nuevo proyecto** elimina la sesión actual tras confirmarlo.

## Más opciones

El suavizado de Grises y la opción **Ignorar blanco del papel** de Color empiezan desactivados. En Color, ignorar el papel excluye el blanco puro conectado al borde y conserva el blanco encerrado en el dibujo. Para repetir el control de color, importa `test-assets/Control_tres_colores.png`, elige 3 colores y activa esa opción. A 7 cm, el punto carbón mide **2,64 mm²** y queda como zona propia.

La limpieza de motas está activa en ambos modos. Por defecto, las zonas menores de **0,25 mm²** (un cuadrado de 0,5 mm de lado) se integran en la zona vecina con la que comparten más borde. El cálculo usa los cuatro lados de cada píxel, desempata por el índice de paleta más bajo y conserva las zonas aisladas y los píxeles transparentes o excluidos. **Desactivado** equivale a 0 mm². Cambiar el ancho vuelve a calcular la limpieza y pide confirmación si se perderían asignaciones o estados. Los proyectos de la versión anterior conservan su mapa guardado al abrirse y tienen el mínimo predeterminado para el siguiente recálculo.

En **Más opciones** también puedes ampliar, reducir o restablecer el zoom. Arrastra el dibujo cuando esté ampliado para cambiar el encuadre.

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

Playwright usa Chromium táctil a 834 × 1194 y 1194 × 834. Las pruebas recorren la sesión con la imagen aprobada, miden las zonas con y sin limpieza y comprueban las sombras independientes, el punto carbón, la orientación EXIF y la restauración. Si ejecutas `npm run e2e` sin fijar `INKLAB_SCREENSHOTS`, las capturas quedan en los resultados de Playwright.

## Estado

- **Hecho.** Guía de cinco pasos, imagen modelo, orientación EXIF, mapas de grises y color, limpieza por tamaño real, caps, calculadora por volumen, progreso y autoguardado local. La calculadora muestra gotas aproximadas cuando se indica la calibración del componente.
- **Pendiente.** Validación en un iPad físico, recorte y edición manual de zonas, guía de volumen, exportaciones y sugerencias de tintas basadas en muestras. [Plan de color](docs/COLOR_PLAN.md).
- **Límites de la demo.** Un proyecto activo por origen y navegador. Hasta 4 megapíxeles y 4096 px por lado.
