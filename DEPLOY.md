# Cómo publicar InkLab en GitHub Pages

InkLab se prueba en Safari en el iPad en:

**https://neptalitattoo-cloud.github.io/neptali-inklab/**

Es el mismo sistema que el Moldeador 3D: GitHub Pages en la cuenta `neptalitattoo-cloud`, con HTTPS. Este repositorio es **público** (Neptali lo autorizó el 2 de diciembre de 2026). Las fotos y los diseños que abras en la app **no se suben**: el procesamiento y el guardado ocurren en el dispositivo.

## Se publica solo desde `main`

Cada push a `main` lanza el flujo `.github/workflows/pages.yml`:

1. `npm ci`, `npm run typecheck` y `npm test`: si algo falla, **no se publica**.
2. `npm run build` con `BASE_PATH=/neptali-inklab/` (la política de seguridad de contenido, CSP, solo se añade en este build).
3. Se publica el contenido de `dist/` en GitHub Pages (Actions, no la rama `main` en crudo).

**No publiques desde otra rama.** La rama `demo/mapa-grises-ipad` es antigua (abre la base de datos en la versión 2): si se publicara, la web volvería a la versión del 2 de diciembre y los proyectos guardados con la versión actual (base v4) no se podrían abrir ni guardar (`VersionError`) hasta volver a publicar `main`. Por eso el flujo ya no la escucha, y **Run workflow** sobre cualquier rama que no sea `main` no publica nada (los dos jobs exigen `refs/heads/main`). Si ya no se usa, se puede borrar la rama.

Endurecimiento del flujo:

- Permisos por job: el build solo lee el repositorio (`contents: read`); el despliegue solo tiene `pages: write` e `id-token: write`.
- Acciones fijadas por SHA (con la versión en un comentario): `actions/checkout` v4.4.0, `actions/setup-node` v4.4.0, `actions/upload-pages-artifact` v3.0.1 y `actions/deploy-pages` v4.0.5. Hay versiones mayores más nuevas (checkout v7, setup-node v7, upload-pages-artifact v5, deploy-pages v5); antes de cambiar, lee sus notas de versión y actualiza el SHA con `git ls-remote https://github.com/actions/<repo> refs/tags/<versión>`.
- Un despliegue en curso no se cancela a medias.

### Recomendado: proteger el entorno `github-pages`

En GitHub: **Settings → Environments → github-pages → Deployment branches and tags → Selected branches and tags → añadir `main`** (y quitar cualquier otra regla). Así, aunque alguien cambie el flujo, GitHub rechaza desplegar desde otra rama. Opcional: **Settings → Branches** con una regla para `main` que exija que pase el flujo antes de fusionar.

## Cómo volver a publicar

```bash
git checkout main
git pull
# …fusiona tus cambios (por ejemplo, un pull request) en main…
git push origin main
```

O, en GitHub: Actions → **pages** → Run workflow, **con la rama `main` seleccionada**. En unos minutos recarga la URL. Si Safari muestra una versión vieja, recarga forzada o cierra la pestaña.

## Prueba local (sin publicar)

```bash
npm ci
npm run preview -- --host
```

Abre `http://<IP-del-ordenador>:5173` en Safari, en la misma Wi‑Fi.

No desactives HTTPS en Pages ni uses un dominio personal sin confirmación de Neptali.
