# Cómo publicar InkLab en GitHub Pages

InkLab se prueba en Safari en el iPad en:

**https://neptalitattoo-cloud.github.io/neptali-inklab/**

Es el mismo sistema que el Moldeador 3D: GitHub Pages en la cuenta `neptalitattoo-cloud`, con HTTPS. Este repositorio es **público** (Neptali lo autorizó el 2 de diciembre de 2026). Las fotos y los diseños que abras en la app **no se suben**: el procesamiento y el guardado ocurren en el dispositivo.

## Qué se publica

Cada push a `demo/mapa-grises-ipad` o a `main` lanza el flujo `.github/workflows/pages.yml`:

1. `npm ci` y `npm run build` con `BASE_PATH=/neptali-inklab/`
2. Se publica el contenido de `dist/` en GitHub Pages (Actions, no la rama `main` en crudo)

El desarrollo local sigue usando la raíz `/` (`npm run dev` o `npm run preview`), para que las pruebas no dependan del subdirectorio de Pages.

## Cómo volver a publicar

```bash
git checkout demo/mapa-grises-ipad
# …tus cambios…
git push origin demo/mapa-grises-ipad
```

O, en GitHub: Actions → **pages** → Run workflow. En unos minutos recarga la URL. Si Safari muestra una versión vieja, recarga forzada o cierra la pestaña.

## Prueba local (sin publicar)

```bash
npm ci
npm run preview -- --host
```

Abre `http://<IP-del-ordenador>:5173` en Safari, en la misma Wi‑Fi.

No desactives HTTPS en Pages ni uses un dominio personal sin confirmación de Neptali.
