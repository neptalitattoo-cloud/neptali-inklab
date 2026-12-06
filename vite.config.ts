import { defineConfig, type Plugin } from 'vitest/config'

/**
 * Política de seguridad de contenido (B16) solo en el build publicado: en desarrollo Vite inyecta estilos y
 * usa un websocket para recargar, que esta política bloquearía. Todo se sirve desde el propio origen; las
 * imágenes del usuario se leen como blob: y la carta se guarda con data:/blob:.
 */
export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' blob: data:",
  "worker-src 'self' blob:",
  "connect-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ')

function contentSecurityPolicy(): Plugin {
  return {
    name: 'inklab-csp',
    apply: 'build',
    transformIndexHtml: (html) => html.replace('<meta charset="UTF-8" />',
      `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
  }
}

export default defineConfig({
  base: process.env.BASE_PATH || '/',
  build: { target: 'safari15.4' },
  plugins: [contentSecurityPolicy()],
  server: { strictPort: true },
  test: { include: ['tests/**/*.test.ts'] },
})
