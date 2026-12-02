# Cómo publicar InkLab para probarla en el iPad

Este documento explica cómo se publica una versión de prueba en HTTPS para Safari, y por qué todavía no hay un enlace estable.

## Cómo lo hace el bot Buscador (Moldeador 3D)

Buscador publica [Moldeador 3D](https://neptalitattoo-cloud.github.io/moldeador-3d/) con **GitHub Pages**:

- Repositorio **público**: [neptalitattoo-cloud/moldeador-3d](https://github.com/neptalitattoo-cloud/moldeador-3d)
- Origen de Pages: rama `main`, carpeta `/` (sitio estático en el propio repositorio)
- URL: `https://neptalitattoo-cloud.github.io/moldeador-3d/`
- HTTPS forzado

En el plan gratuito de GitHub, Pages solo funciona si el repositorio es público. Neptali lo autorizó expresamente para el Moldeador.

## Por qué InkLab no se publicó igual (2 de diciembre de 2026)

El repositorio [neptali-inklab](https://github.com/neptalitattoo-cloud/neptali-inklab) es **privado** y no se hace público solo para usar Pages. En la cuenta gratuita `neptalitattoo-cloud` no hay GitHub Pages para repositorios privados.

Se intentó un túnel HTTPS temporal (Cloudflare Quick Tunnel, sin cuenta) desde el entorno de desarrollo hacia `npm run preview`. El túnel obtuvo una URL en `trycloudflare.com`, pero la red del servidor no puede conectar con los bordes de Cloudflare (error 530, HTTP/2 y QUIC bloqueados). **No hay URL temporal activa.**

La app es un build estático de Vite: todo el procesamiento corre en el navegador. Las imágenes no se suben a ningún servidor.

## Cómo obtener un enlace HTTPS estable

Elige una de estas opciones y avisa para que se publique la rama `demo/mapa-grises-ipad`.

### A. GitHub Pages, igual que el Moldeador

Solo si aceptas que este repositorio pase a **público** (se ve el código; las fotos de tus clientes no se suben, se procesan en el iPad):

1. Confirma que podemos hacerlo público.
2. En Vite se pondrá `base: '/neptali-inklab/'`.
3. Se publicará el contenido de `dist/` (rama `gh-pages` o un flujo de GitHub Actions).
4. URL prevista: `https://neptalitattoo-cloud.github.io/neptali-inklab/`

### B. Vercel o Netlify (el repositorio puede seguir privado)

Crea una cuenta gratuita y conéctala a este repositorio, o inicia sesión en el ordenador del bot. El enlace de la web será público (quien lo tenga puede abrir la app), pero el código en GitHub sigue privado.

### C. GitHub Pro (de pago)

Permite Pages en repositorios privados. La URL sería la misma forma que en A.

## Cómo volver a publicar (cuando haya un destino)

Desde la rama que quieras publicar:

```bash
git checkout demo/mapa-grises-ipad
npm ci
npm run build
```

- **GitHub Pages** (opción A, con `base` configurado): subir `dist/` a la rama de Pages o dejar que Actions lo haga, y comprobar `https://neptalitattoo-cloud.github.io/neptali-inklab/`.
- **Vercel / Netlify** (opción B): `npx vercel --prod` o `npx netlify deploy --prod --dir=dist` con la cuenta ya conectada. El comando exacto queda en este archivo cuando exista la cuenta.
- **Prueba local** (mismo Wi‑Fi que el iPad, sin internet público):

```bash
npm run preview -- --host
```

Abre `http://<IP-del-ordenador>:5173` en Safari.

No actives GitHub Pages, no hagas público el repositorio y no despliegues a un servicio de pago sin confirmación de Neptali.
