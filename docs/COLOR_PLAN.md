# Color en Neptali InkLab

## Implementado

- El proyecto distingue los modos `grises` y `color`. Cada fragmento referencia un índice de paleta. Una entrada de color guarda el hex sRGB y sus coordenadas CIELAB con blanco D65. El color de pantalla sirve como referencia digital.
- El worker conserva exactamente la paleta de dibujos que ya caben en el límite. Para imágenes con más colores usa *median cut* ponderado en CIELAB y asigna por distancia euclídea en Lab. El histograma de 5 bits por canal limita el trabajo con fotografías. El resultado tiene como máximo la cantidad elegida (de 3 a 16). Los desempates siguen el orden fijo de canales, cajas y centros.
- El alfa cero queda fuera. La máscara opcional excluye blanco puro conectado al borde por cuatro vecinos, con paso por píxeles transparentes. Los blancos encerrados siguen disponibles para asignación manual.
- La segmentación, el área, la ficha, los caps, los estados y la restauración funcionan igual que en grises. Se pueden registrar tintas de color por nombre y hex, con fabricante y línea opcionales. El modelo admite muestras con Lab, soporte, acabado y fecha.
- El control de 640 × 640 reproduce `#24272A`, `#D84C41` y `#3D8C82` exactamente. El círculo y el punto carbón son dos zonas de una misma entrada de paleta. A 7 cm, el punto mide 2,64 mm² y se conserva con la limpieza predeterminada de 0,25 mm².
- La limpieza de motas vuelve a medir las zonas y sus bordes después de cada pasada hasta estabilizar el mapa. En Grises, las zonas del ancla de valor `0` se conservan aunque estén por debajo del mínimo. Pueden absorber motas vecinas, lo que protege detalles como brillos y reservas.

## Planificado

- Registrar muestras propias por producto y lote, con el soporte, acabado y condiciones de captura. Compararlas mediante ΔE00 cuando sean comparables y mostrar la procedencia de la medida.
- Añadir catálogos de color con referencias, fuentes y fechas. Distinguir las cartas digitales de las muestras propias y conservar la selección manual disponible.
- Investigar estimaciones de mezcla Kubelka–Munk con datos del sistema de pigmentos y del soporte. Validar las estimaciones contra muestras antes de usarlas para sugerir fórmulas.
