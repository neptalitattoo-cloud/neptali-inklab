# Mapa de grises por fragmentos

Especificación funcional y técnica para Grokbot · Neptali.tattoo · 2 de diciembre de 2026.

## Uso en el estudio

Especificación para una aplicación web en español, pensada para Neptali.tattoo, Safari en iPad y Procreate. La primera versión cubre desde la imagen original hasta el mapa corregido, el cap asignado y el seguimiento por área.

> **Un gesto que define el producto.** Toco una sombra del pómulo izquierdo. Veo su contorno sobre el original, su valor, el frasco o la fórmula y el cap. La marco como hecha. La sombra del otro pómulo conserva su estado aunque ambas compartan el mismo gris.

### Cuatro cosas que la aplicación debe distinguir

| Concepto | Significado operativo |
| --- | --- |
| Valor | Claridad u oscuridad del dibujo. La escala va de 0, el extremo claro, a 10, el extremo oscuro. Cada valor puede aparecer muchas veces. |
| Fragmento | Una región conectada con identidad y estado propios. Dos sombras separadas del mismo tono son dos fragmentos. |
| Tinta o fórmula | Un frasco preparado o una composición con ingredientes identificados. El vínculo con el valor se basa en una muestra o en la decisión del artista. |
| Cap | El recipiente de trabajo. Guarda su capacidad útil y el volumen que se desea preparar. Un mismo cap puede servir a varios fragmentos. |

### Qué aportan las diez referencias que enviaste

| Capturas IMG | Decisión de diseño |
| --- | --- |
| 6394 y 6396 | Las versiones de dos, tres y cinco valores inspiran la comparación instantánea con el mismo encuadre. |
| 6392 y 6393 | Los planos numerados y la división luz, medio y sombra inspiran el mapa relleno y el esténcil lineal. |
| 6388 a 6391 | La malla azul sigue la forma del rostro. Se conserva como guía de volumen dibujable y ocultable en una capa independiente. |
| 6384 | H, HB, 2B, 4B y 8B son marcas de lápiz. Pueden servir como notas personales. La equivalencia de un frasco se toma de su propia muestra. |
| 6383 | La ilustración muestra un cap de negro y cuatro mezclas, algunas con azul. Inspira la vista de recipientes. Sus gotas y proporciones carecen de volumen útil y de una validación para tus productos. |

## Del dibujo al mapa tonal

Usa 5 valores como inicio. Ofrece 2, 3, 5, 7 y 11, umbrales editables y comparación con el original. El número elegido actúa como máximo estricto e incluye la reserva cuando se utiliza. Un dibujo con menos tonos puede ocupar menos niveles.

La edición ilustrada muestra el ojo original junto con las versiones de dos, tres y cinco valores. Al alternar la complejidad, la app debe mantener el encuadre y permitir comparar pupila, iris y párpado.

### Una escala que se puede comprobar

Tras interpretar el perfil de la imagen y convertirla a sRGB, calcula luminosidad perceptual L* con una referencia de blanco documentada. Define el valor artístico v = 10 × (1 − L*/100). En el modo fijo, asigna cada píxel al ancla más cercana. Un empate usa siempre la misma regla. [[12]](https://www.w3.org/TR/css-color-4/)

| Valor artístico | L* objetivo | Muestra sRGB neutra |
| --- | --- | --- |
| 0 | 100 | #FFFFFF |
| 2,5 | 75 | #B9B9B9 |
| 5 | 50 | #777777 |
| 7,5 | 25 | #3B3B3B |
| 10 | 0 | #000000 |

### De un valor a un fragmento editable

- **Preparar.** Importar PNG o JPEG, aplicar orientación y dejar recortar o enmascarar el motivo. El alfa cero queda fuera. La selección de fondo conserva los blancos interiores que el artista proteja.
- **Fragmentar.** Suavizar respetando bordes y cuantizar al final. Crear regiones conectadas por sus cuatro lados. Regular el detalle por superficie real en mm². La escala sale del ancho del motivo seleccionado en milímetros dividido por su ancho en píxeles.
- **Corregir.** Aislar, dividir con un trazo, unir vecinos, reasignar un valor y proteger detalles como el brillo del ojo. Ofrecer deshacer y rehacer. Mantener el original y la malla de volumen en capas independientes.

> **Volumen y luz en un retrato.** Puedes trazar una curva sobre el pómulo para recordar cómo gira la cara. Una sombra proyectada puede cruzar esa curva. Mover la guía debe conservar las sombras y el progreso. En transiciones suaves puedes ocultar un borde en el esténcil y seguir viendo la región numerada en pantalla.

## Qué frasco corresponde al gris

Una zona admite reserva de piel, frasco preparado o fórmula propia. Un greywash diluye el negro. Añadir blanco aporta pigmento y cambia la opacidad. Un brillo puede quedar reservado o recibir blanco por decisión del artista. La reserva consume cero tinta. [[1]](https://ftwiamink.com/iamink-tattoo-ink-compliant-with-the-eu-reach-regulation/) [[5]](https://quantumtattooink.eu/blog-everything-you-need-to-know-about-organic-tattoo-inks/a-stepbystep-guide-to-creating-the-perfect-gray-wash/)

| Familia comprobada | Qué documenta la marca | Cómo usarla en la app |
| --- | --- | --- |
| IAMINK · SUMI 1–4 [[1]](https://ftwiamink.com/iamink-tattoo-ink-compliant-with-the-eu-reach-regulation/) | Cuatro gradaciones basadas en su #6 True Pigment Black. | Cuatro referencias de greywash. Registrar el número comercial y enlazar su muestra individual. |
| IAMINK · Silver 1–3 [[1]](https://ftwiamink.com/iamink-tattoo-ink-compliant-with-the-eu-reach-regulation/) | Tres mezclas de fábrica de negro y blanco. | Ofrecer como familia de grises con blanco. Guardar una calibración independiente de la gama SUMI. |
| Panthera · Light y Dark Sumy UE [[2]](https://pantheraink.it/products/light-sumy-eu-reach-conform/) [[3]](https://pantheraink.it/products/dark-sumy-eu-reach-conform/) | La marca distingue el tono claro y describe Dark Sumy como sombreado de intensidad media. | Permitir comparar las dos muestras. La palabra «Dark» no fija un valor 10 en el dibujo. |
| Quantum · Gold Label, Revenge of the Sith [[4]](https://quantumtattooink.eu/gray-wash/revenge-of-the-sith-gray-wash-set-gold-label/) | Cuatro frascos graduados como ultraclaro, claro, medio y oscuro. | Cargar los nombres y su orden relativo. El valor del estudio se completa al registrar la muestra. |

### Cómo proponer una tinta o una combinación

- **Registrar la evidencia.** Guardar marca, línea, referencia exacta o SKU, familia, lote si procede, fuente, fecha y medio de la muestra. Distinguir carta digital, muestra del estudio en soporte de práctica y asignación manual. Una foto lleva condiciones de luz y, cuando exista, referencia neutra.
- **Comparar con el objetivo.** Filtrar por inventario y por acabado, greywash o gris con blanco. Ordenar por la diferencia absoluta entre el L* objetivo y el de cada muestra comparable. Mostrar lecturas y procedencia. La comparación describe el soporte donde se midió. Si solo existe un nombre comercial, ofrecer selección manual.
- **Aprender una mezcla.** Buscar primero fórmulas ya registradas con esos frascos. Para explorar entre dos muestras de la misma serie con una sola proporción variable, proponer un ensayo intermedio y registrar el valor observado. Con tres componentes, usar combinaciones medidas de esos mismos productos. Una propuesta en estudio pasa al catálogo calibrado al asociarle una muestra.

> **Ejemplo de asignación.** Para un objetivo L* 40, dos muestras comparables de L* 43 y 55 quedarían a 3 y 15 unidades. La primera sería la propuesta inicial y tú podrías cambiarla. Son valores ficticios para probar el algoritmo.

## Calculadora de caps

Cada cap tiene una capacidad útil medida y un volumen objetivo de llenado V en mililitros. El motor calcula cuánto corresponde a cada ingrediente de una fórmula elegida. El gris de pantalla por sí solo resulta insuficiente para deducir esa fórmula.

> **Regla de cálculo.** Para cada componente, volumen = V × partes del componente / suma de partes. Aceptar partes por volumen o porcentajes que sumen 100. Permitir negro, blanco y un diluyente identificado, incluido el tipo «agua estéril» cuando lo admitan las instrucciones del producto.

Quantum EU publica una parte de negro y tres de solución como ejemplo de greywash. Recomienda su Holy Water Gold Label. También menciona añadir blanco sin cuantificarlo. Es una fórmula de referencia para registrar y contrastar con una muestra del sistema elegido. [[5]](https://quantumtattooink.eu/blog-everything-you-need-to-know-about-organic-tattoo-inks/a-stepbystep-guide-to-creating-the-perfect-gray-wash/) [[6]](https://quantumtattooink.eu/miscellaneous/holy-water-mixing-solution-gold-label/)

| Caso | Llenado | Negro | Blanco | Solución |
| --- | --- | --- | --- | --- |
| Quantum · proporción 1 a 3 | 0,60 ml | 0,15 ml | 0,00 ml | 0,45 ml |
| Misma proporción | 0,80 ml | 0,20 ml | 0,00 ml | 0,60 ml |
| Misma proporción | 1,00 ml | 0,25 ml | 0,00 ml | 0,75 ml |
| Prueba ficticia 2 / 5 / 1 | 0,80 ml | 0,20 ml | 0,50 ml | 0,10 ml |

La última fila es exclusivamente un dato de prueba de software. Tiene origen «demostración», sin productos físicos ni tono asociado. Una fórmula personal necesita sus frascos, su base volumétrica, su procedencia y una muestra para sugerirla por luminosidad. Los 0,80 ml son un ejemplo de llenado. En el estudio se introduce la medida real del cap.

### Qué hacer con las gotas y el agua

Mostrar ml siempre. Para estimar gotas, admitir una calibración en ml/gota por líquido y boquilla. Enseñar gotas enteras, volumen resultante y desviación. Si faltan calibraciones o el redondeo rebasa la capacidad útil, conservar la salida en ml. Una relación publicada en gotas solo se convierte a ml con equivalencia volumétrica documentada.

El BfR especifica agua estéril para la dilución. La app debe identificar el diluyente compatible indicado por el fabricante y distinguir el agua estéril de una botella que solo indique «destilada». En Austria conviene enlazar la referencia de mercado y el lote del frasco con su documentación. [[7]](https://www.bfr.bund.de/en/service/frequently-asked-questions/topic/frequently-asked-questions-about-tattoo-inks/) [[8]](https://www.gesundheit.gv.at/leben/gesundheitsvorsorge/haut/tattoos.html) [[9]](https://echa.europa.eu/documents/10162/13641/75_18998_en.pdf/0fa98a4c-ff76-6d0b-d48a-8b94ccac9bae)

Comprobar V positivo y dentro de la capacidad, partes no negativas, suma positiva y unidades compatibles. El porcentaje de superficie del dibujo sirve para planificar el trabajo. El artista elige el volumen de llenado.

## Trabajar área por área

La pantalla de sesión pone el motivo en primer plano. Un toque o el Apple Pencil abre una ficha anclada al fragmento. Se puede aislar, atenuar los vecinos, comparar con el original y avanzar al siguiente pendiente.

| Acción | Respuesta que debe dar la versión inicial |
| --- | --- |
| Tocar una zona | Mostrar identificador, valor tonal, superficie, frasco o fórmula, cap y estado. En regiones diminutas, usar un indicador externo o zoom para mantener legible el número. |
| Registrar progreso | Estados pendiente, en curso y hecho. Cambiar solo el fragmento seleccionado. Ofrecer orden manual, oscuro a claro y filtro por cap. Mostrar recuento y superficie completada sobre las regiones de trabajo. |
| Retocar el mapa | Mantener los identificadores de regiones que no cambian. Al dividir, crear descendientes identificables. Si una unión mezcla estados o asignaciones, mostrar el conflicto. Permitir conservar o reiniciar el progreso afectado y deshacer la operación. |
| Cerrar y continuar | Autoguardado local tras cada edición. Al reabrir, restaurar original, límites, región activa, malla, caps, asignaciones y progreso. Ofrecer copia portable del proyecto con versión de formato. |

### Archivos de salida

- **Procreate.** PSD RGB de 8 bits con un plano transparente por valor, nombres legibles e identificadores de cap cuando sean únicos. Si un valor usa varios caps, conservar el detalle por fragmento en la leyenda. Original oculto, líneas y numeración en capas conmutables. Importación desde Galería → Importar. [[10]](https://help.procreate.com/procreate/handbook/actions/actions-add) [[11]](https://github.com/Agamnentzar/ag-psd)
- **Impresión.** PDF A4 con el motivo a tamaño real en cm, esténcil limpio y guía numerada en páginas separadas. Incluir regla de control de 10 mm. Para el caso de 7 cm, el motivo delimitado debe medir 70 mm con impresión al 100 %.
- **Intercambio.** ZIP con PNG transparentes alineados por valor. Incluir un mapa de ID por píxel y una leyenda CSV o JSON que enlace cada fragmento con su valor, cap, fórmula y estado. Las máscaras deben reconstruir el mapa tonal exportado.

> **Implementación local.** Aprovechar el repositorio autorizado y su arquitectura. Para un proyecto nuevo, TypeScript, Canvas, un Web Worker para el procesamiento e IndexedDB para proyectos son una base viable. Las fotos y los diseños se quedan en el dispositivo durante el flujo normal. Usar material original o con permiso para las pruebas del repositorio.

## Cuándo está lista la versión base

Grokbot coordina la entrega. Codex puede implementar y probar. Claude puede revisar el diseño técnico y contrastar los resultados. El bot principal integra las correcciones y entrega una versión ejecutable junto con las evidencias.

| Prueba reproducible | Resultado de aceptación |
| --- | --- |
| Paleta bloqueada | Tres parches amplios en blanco, #777777 y negro, con fondo transparente y K=3, deben conservar los tres valores dentro del motivo incluso al suavizar. El alfa exterior sigue intacto. Un motivo monocromo ocupa un único valor. |
| Dos sombras | Dos regiones separadas del mismo gris comparten cap y tienen identificadores distintos. Marcar una como hecha y recargar conserva ambos estados. Mostrar también una sombra dividida manualmente. |
| Detalle a 7 cm | En un retrato propio, proteger el brillo del ojo y simplificar motas cercanas. El detalle protegido sobrevive. El PDF impreso al 100 % conserva el ancho de 70 mm y la regla de 10 mm. |
| Motor de caps | Reproducir la tabla de cuatro casos. Duplicar el llenado duplica todos los ingredientes cuando cabe. Rechazar exceso de capacidad, valores negativos y suma cero. Las gotas dependen de la calibración individual. |
| Evidencia de mezcla | Una carta sin muestra medible queda como referencia de catálogo. Un cap de reserva consume cero. Una fórmula de demostración queda fuera de las sugerencias para sesión. |
| Persistencia y archivos | Reabrir el proyecto con el mismo mapa, caps y progreso. Superponer los PNG y compararlos píxel a píxel con el mapa exportado. Abrir el PSD con un lector independiente y registrar una prueba en Procreate real cuando se disponga del iPad. |

### Tres entregas verificables

- **Primera.** Recorrido completo con un motivo propio de demostración. Cargar → 5 valores → tocar una región → asignar cap → marcar hecha → recargar.
- **Segunda.** Inventario documentado, fórmulas graduadas por procedencia, calculadora de dos y tres componentes y edición manual de regiones.
- **Tercera.** Exportaciones, pruebas de regresión, revisión independiente y correcciones. Entregar rama o PR, instrucciones de arranque, vista previa si está autorizada y cuadro de pruebas realizadas.

Para personalizar la demo se necesitan los frascos y el diluyente concretos, el volumen útil y de llenado de tus caps y la calibración de boquilla si usas gotas. Confirmar el repositorio de destino cuando sea ambiguo. Pedir cada dato cuando desbloquee su tarea.

## Qué aporta cada referencia

El estudio de Tinta Exacta distingue el perro de Instagram y la rosa de prueba de la web. Las alternativas aportan tres decisiones concretas para el editor que va a construir Grokbot.

| Referencia | Qué se pudo observar | Aplicación al proyecto |
| --- | --- | --- |
| Tinta Exacta [[13]](https://osiristattoo.art/inkstation/tinta-exacta/) [[14]](https://www.instagram.com/reel/DfVrAXjPKvw/) | En las capturas del perro se anuncian 27 zonas, nombres de tinta y un PSD para Procreate. En la rosa de prueba, el PSD contenía diez capas de color y una de líneas. | Usar capas por valor para Procreate y dar identidad propia a cada fragmento en la web. En el perro, 27 zonas no implica 27 superficies conectadas. |
| Tattoo Pack [[15]](https://tattoopack.app/tattoo-ink-color-matching) | El proveedor describe una leyenda común al mapa de tonos y al de frascos. Señala cuándo un color carece de equivalente cercano. | Conservar el ID de la región al alternar vistas. Cuando el catálogo carezca de una muestra comparable, permitir elegir a mano o guardar un ensayo. |
| TattStencil [[16]](https://www.tattstencil.com/app-guide) | Su guía muestra dos vistas sincronizadas y edición del esténcil con Apple Pencil. | Mantener alineados original, mapa y esténcil al ampliar un ojo para corregir su contorno. |
| Value Study [[17]](https://apps.apple.com/at/app/value-study/id1546616127) | La ficha permite pasar de dos valores a más y resaltar las áreas que comparten un valor. | Alternar entre ver todas las sombras de un valor y seleccionar una sola para registrar el progreso. |

### Enlaces para el equipo

13. Entrada al servicio de Diego Patiño y a su manual. [Tinta Exacta · Aplicación de Ink Station](https://osiristattoo.art/inkstation/tinta-exacta/)
14. Las capturas del perro ilustran la separación en capas y los nombres de tintas. [Reel de @diegops.art aportado por Neptali](https://www.instagram.com/reel/DfVrAXjPKvw/)
15. Documentación del proveedor sobre familias, grupos numerados y muestras. [Tattoo Pack · Mapa de tintas](https://tattoopack.app/tattoo-ink-color-matching)
16. Edición con Apple Pencil, vistas sincronizadas y aislamiento de color. [TattStencil · Guía de la aplicación](https://www.tattstencil.com/app-guide)
17. La ficha describe el análisis por número de valores y el resaltado de zonas. [Value Study · Ficha de Austria](https://apps.apple.com/at/app/value-study/id1546616127)

## Fuentes para el desarrollo

Consulta documental del 2 de diciembre de 2026. Las referencias comerciales identifican familias, nombres y proporciones expresamente publicadas. El valor medido que el estudio asigna a cada material se conserva como un dato aparte.

1. Catálogo del fabricante. Distingue las diluciones de negro y las mezclas preparadas de negro y blanco. [IAMINK · SUMI 1–4 y Silver Washes 1–3](https://ftwiamink.com/iamink-tattoo-ink-compliant-with-the-eu-reach-regulation/)
2. Ficha de la variante para el mercado europeo y uso tonal declarado. [Panthera Ink · Light Sumy UE](https://pantheraink.it/products/light-sumy-eu-reach-conform/)
3. El fabricante describe esta referencia como sombreado de intensidad media. [Panthera Ink · Dark Sumy UE](https://pantheraink.it/products/dark-sumy-eu-reach-conform/)
4. Cuatro greywash preparados. Su clasificación va de ultraclaro a oscuro. [Quantum EU · Set Gold Label Revenge of the Sith](https://quantumtattooink.eu/gray-wash/revenge-of-the-sith-gray-wash-set-gold-label/)
5. Ejemplo de una parte de negro y tres de solución. El texto también menciona el blanco sin fijar una proporción. [Quantum EU · Guía de greywash](https://quantumtattooink.eu/blog-everything-you-need-to-know-about-organic-tattoo-inks/a-stepbystep-guide-to-creating-the-perfect-gray-wash/)
6. Ficha del diluyente de la marca citado en la guía. [Quantum EU · Holy Water Gold Label](https://quantumtattooink.eu/miscellaneous/holy-water-mixing-solution-gold-label/)
7. Preguntas sobre tintas. La sección de higiene especifica agua estéril para diluir colorantes. [Instituto Federal Alemán de Evaluación de Riesgos (BfR)](https://www.bfr.bund.de/en/service/frequently-asked-questions/topic/frequently-asked-questions-about-tattoo-inks/)
8. Información austríaca sobre identificación de frascos, lotes y documentación. [Portal sanitario de Austria · Tattoos und Gesundheit](https://www.gesundheit.gv.at/leben/gesundheitsvorsorge/haut/tattoos.html)
9. Condiciones europeas para mezclas destinadas a tatuajes, incluido el etiquetado de lote. [ECHA · REACH, anexo XVII, entrada 75](https://echa.europa.eu/documents/10162/13641/75_18998_en.pdf/0fa98a4c-ff76-6d0b-d48a-8b94ccac9bae)
10. Cómo conservar las capas de un PSD en el iPad. [Procreate Handbook · Importar desde Galería](https://help.procreate.com/procreate/handbook/actions/actions-add)
11. Biblioteca de JavaScript para escribir y leer archivos PSD. [ag-psd · Proyecto y documentación](https://github.com/Agamnentzar/ag-psd)
12. Conversión entre espacios, luz lineal y espacios perceptuales. La escala artística 0–10 es una decisión del proyecto. [W3C · CSS Color 4](https://www.w3.org/TR/css-color-4/)

> **Base de la especificación.** El análisis previo de la rosa contó 375 manchas en diez capas, incluyendo vecinos diagonales. Para que dos manchas que se tocan por una esquina puedan seleccionarse por separado, la versión propuesta usa cuatro vecinos. El ojo de la página 2 es un ejemplo digital original. Las muestras físicas y la apertura en el iPad del estudio quedan para validar durante el desarrollo.
