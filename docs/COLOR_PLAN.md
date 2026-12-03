# Color en Neptali InkLab

## Implementado

- El proyecto distingue los modos `grises` y `color`. Cada fragmento referencia un índice de paleta. Una entrada de color guarda el hex sRGB y sus coordenadas CIELAB con blanco D65. El color de pantalla sirve como referencia digital.
- El worker parte de los colores exactos si ya caben en el límite elegido (de 2 a 40, con 10 por defecto). Para imágenes con más colores usa *median cut* ponderado en CIELAB y asigna por distancia euclídea en Lab. El histograma de 5 bits por canal limita el trabajo con fotografías. En ambos casos fusiona colores con ΔE2000 menor que 3 y conserva el representante con más píxeles.
- Automático analiza una miniatura de hasta 256 px por lado y corrige la dominante del papel. A partir del 4 % de píxeles con C* mayor que 18 elige Color, salvo si el virado concentra al menos el 95 % de esos píxeles en un intervalo de tono de 25° y su percentil 90 de C* es menor que 33. Por debajo del 4 %, los acentos de color de al menos 1 mm² siguen siendo recuperables si el color ocupa al menos el 0,3 % del dibujo.
- Los píxeles con alfa menor que 128 quedan fuera. Cuando se detecta papel claro y se activa su filtro, la máscara sigue los cuatro vecinos desde el borde y acepta píxeles con L* de al menos 80 y ΔE2000 menor que 7 respecto al papel estimado. Si falta una estimación, el filtro manual conserva el criterio de blanco casi neutro (L* de al menos 88 y C* menor que 6). Las zonas claras encerradas siguen disponibles para asignación manual.
- La segmentación, el área, la ficha, los caps y los estados funcionan igual que en Grises. IndexedDB guarda la imagen y el mapa por separado del estado de trabajo y del encuadre, y migra los proyectos anteriores al abrirlos. La leyenda indica un bote propio para el color si la mejor coincidencia tiene un ΔE2000 de hasta 12. Se pueden registrar tintas de color por nombre y hex, con fabricante y línea opcionales. El modelo admite muestras con Lab, soporte, acabado y fecha.
- El control de 640 × 640 reproduce `#24272A`, `#D84C41` y `#3D8C82` exactamente. El círculo y el punto carbón son dos zonas de una misma entrada de paleta. A 7 cm, el punto mide 2,64 mm² y se conserva con la limpieza predeterminada de 0,25 mm².
- La limpieza de motas vuelve a medir las zonas y sus bordes después de cada pasada hasta estabilizar el mapa. En Grises, las zonas del ancla de valor `0` se conservan aunque estén por debajo del mínimo. Pueden absorber motas vecinas, lo que protege detalles como brillos y reservas.

## Planificado

- Registrar muestras propias por producto y lote, con el soporte, acabado y condiciones de captura. Compararlas mediante ΔE00 cuando sean comparables y mostrar la procedencia de la medida.
- Añadir catálogos de color con referencias, fuentes y fechas. Distinguir las cartas digitales de las muestras propias y conservar la selección manual disponible.
- Investigar estimaciones de mezcla Kubelka–Munk con datos del sistema de pigmentos y del soporte. Validar las estimaciones contra muestras antes de usarlas para sugerir fórmulas.
