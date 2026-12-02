# Neptali InkLab

Demo local para preparar una sesión de tatuaje por fragmentos. Importa un PNG o JPEG, ajusta el ancho real del motivo y convierte la imagen en un mapa de grises o de color. Toca cada zona con el dedo o Apple Pencil para consultar su superficie, asignar un cap y registrar su estado. El navegador guarda un proyecto activo en IndexedDB, incluido el original y el último fragmento seleccionado.

## Arrancar en el ordenador

Necesitas Node.js 22.12 o posterior de la rama 22, o Node.js 24.

```bash
npm ci
npm run dev
```

Abre `http://localhost:5173`. Puedes usar **Probar con un motivo de ejemplo** para cargar una polilla de cinco valores sin buscar un archivo.

## Probar en Safari en el iPad

1. Conecta el iPad y el ordenador a la misma Wi‑Fi.
2. En el ordenador, ejecuta `npm run dev -- --host`.
3. Abre `http://<IP-del-ordenador>:5173` en Safari en el iPad. Mantén abierto el servidor en el ordenador.
4. Si prefieres probar los archivos compilados, ejecuta `npm run build` y luego `npm run preview -- --host`. Usa la misma dirección y puerto tras detener el servidor de desarrollo.

La selección de archivos, IndexedDB y el worker de esta demo funcionan con HTTP dentro de la red local. El navegador guarda el proyecto por origen. Al cambiar de dirección o puerto, abrirás otro espacio local. Las imágenes se procesan y guardan en el dispositivo donde abres la demo.

## Recorrido de la demo

1. Importa un diseño. El ancho inicial es de **7 cm** y corresponde al ancho completo de la imagen orientada. El mapa muestra la escala en mm por píxel y la ficha muestra el área en mm². Recorta los márgenes antes de importar si quieres medir el motivo sin márgenes.
2. En **Grises**, elige un máximo de 2, 3, 5, 7 u 11 valores. El valor 0 es el claro y el 10 es el oscuro. El suavizado leve está desactivado inicialmente. Alterna **Mapa** y **Original** para comparar con el mismo encuadre. Usa los botones de zoom y arrastra el lienzo cuando esté ampliado.
3. Toca un fragmento y crea o elige un cap. Puedes elegir un frasco del catálogo, calcular una fórmula propia o agregar una tinta de color por nombre y hex. El catálogo incluye referencias sin muestras medidas. También puedes marcar una zona como **Reserva de piel** con consumo de 0 ml.
4. Marca **Pendiente**, **En curso** o **Hecho**. El progreso se registra por fragmento y los fragmentos hechos se traman en verde. Puedes compartir el mismo cap entre zonas separadas.
5. Cuando aparezca **Guardado en este dispositivo**, recarga para comprobar que se recupera la sesión. **Nuevo proyecto** elimina la sesión actual tras confirmarlo.

En **Color**, elige entre 3 y 16 colores (8 de inicio). **Ignorar blanco del papel** quita el blanco puro conectado al borde y conserva el blanco encerrado en el dibujo. Para repetir el control, importa `test-assets/Control_tres_colores.png` y usa un máximo de 3 con esa opción activa.

## Pruebas

```bash
npm test
npx playwright install chromium
npm run e2e
npm run typecheck
npm run build
```

Playwright usa Chromium táctil con tamaños de iPad de 834 × 1194 y 1194 × 834. Las capturas se escriben en los resultados de Playwright. Para guardarlas directamente en la carpeta de la entrega, usa `INKLAB_SCREENSHOTS=/workspace/inklab/screenshots-demo npm run e2e`.

## Estado

- **Hecho.** Importación con orientación EXIF, grises y color, fragmentos de cuatro vecinos, escalado, comparación, caps y calculadora por volumen, progreso y autoguardado local. La calculadora muestra gotas aproximadas cuando se indica la calibración del componente.
- **Pendiente.** Validación en un iPad físico, recorte y edición manual de fragmentos, simplificación de motas, guía de volumen, exportaciones y sugerencias de tintas basadas en muestras. Consulta el [plan de color](docs/COLOR_PLAN.md).
- **Límites de la demo.** Un proyecto activo por origen y navegador. Hasta 4 megapíxeles y 4096 px por lado. Zoom por botones con desplazamiento al ampliar. Los ajustes que cambian fragmentos con trabajo guardado piden confirmación antes de quitar sus asignaciones o estados.
