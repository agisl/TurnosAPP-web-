# Turnos Bot (Web / PWA para Android)

Versión web de **Turnos Bot** portada desde la app Android (Kotlin) para correr directo en **Chrome en tu Android**, sin compilar ni instalar APK. Funciona sobre **GitHub Pages** (interfaz estática gratuita) más un **Cloudflare Worker** gratuito de muy pocas líneas (necesario como puente para saltar bloqueos CORS y reenviar cookies/headers de CEMIC y Swiss Medical).

## Qué contiene este paquete
- `index.html`, `styles.css`, `app.js`: la app web completa con las 3 pestañas (**Inicio**, **CEMIC**, **Swiss Medical**), filtros, búsqueda por médico/especialidad/práctica/sedes, modo avanzado, notificaciones web y auto-chequeo en pestaña.
- `manifest.json`, `sw.js`, `icon.svg`, `icon-192.png`, `icon-512.png`: soporte PWA para agregarla a la pantalla de inicio de Android sin barra de navegador.
- `.nojekyll`: evita procesamiento innecesario en GitHub Pages.
- `cloudflare-worker/worker.js` y `wrangler.toml`: proxy stateless restringido únicamente a `portaldeautogestion.cemic.edu.ar` y `mobile.swissmedical.com.ar`. No guarda ni registra contraseñas.

## Paso 1: Crear el proxy gratuito en Cloudflare Workers (sin instalar nada)
1. Entrá a Cloudflare (plan gratuito) → **Workers & Pages** → **Create** → **Create Worker**.
2. Poné un nombre (ej. `turnos-bot-proxy`) y dale a **Deploy**.
3. Tocá **Edit code**, borrá el ejemplo y pegá completo el contenido de `cloudflare-worker/worker.js`. Tocá **Deploy**.
4. Copiá la URL que te da Cloudflare (tipo `https://turnos-bot-proxy.tu-usuario.workers.dev`).
5. **(Muy recomendado por seguridad)** Entrá a **Settings → Variables and Secrets** del Worker y agregá:
   - `PROXY_KEY` (Secret): una clave larga inventada por vos (evita que terceros usen tu Worker).
   - `ALLOWED_ORIGIN` (Text): la URL exacta de tu GitHub Pages sin barra final, ej. `https://tu-usuario.github.io` (ojo: sin el `/nombre-repo`, porque el `Origin` del navegador solo incluye esquema y dominio).

## Paso 2: Publicar la web en GitHub Pages
1. Creá un repositorio nuevo en GitHub (puede ser público: **no pongas contraseñas ni DNI en ningún archivo**).
2. Subí los archivos de la raíz de esta carpeta (`index.html`, `styles.css`, `app.js`, `manifest.json`, `sw.js`, `icon.svg`, `icon-192.png`, `icon-512.png`, `.nojekyll`).
3. Entrá a **Settings → Pages → Build and deployment**:
   - **Source**: *Deploy from a branch*
   - **Branch**: `main` y carpeta `/ (root)` → **Save**.
4. En unos minutos tu web va a estar lista en `https://tu-usuario.github.io/nombre-del-repo/`.

## Paso 3: Usarla en tu Android (sin APK)
1. Abrí esa URL en Chrome en tu Android.
2. Si querés ícono propio, tocá el menú `⋮` → **Agregar a la pantalla principal** (o **Instalar app**).
3. En **Inicio → Conexión (Proxy Cloudflare Worker)** pegá la URL de tu Worker (y tu `PROXY_KEY` si la configuraste) y tocá **Probar proxy**.
4. Configurá **CEMIC** y/o **Swiss Medical** igual que en la app original, activá los switches y probá con **Buscar ahora**.

## Notas importantes y límites
- **Credenciales locales:** se guardan solo en `localStorage` de tu celular (a diferencia del APK que usaba `EncryptedSharedPreferences`). No las subas nunca a GitHub y no uses esta web en computadoras compartidas.
- **Segundo plano:** en Android, Chrome pausa pestañas y PWA cuando bloqueás la pantalla o cambiás de app. El toggle **Buscar automáticamente** funciona mientras la página está abierta (y podés sumar *Mantener pantalla encendida* si dejás el celular vigilando en un cargador).
- **Si querés avisos con la pantalla apagada:** el mismo repositorio de GitHub puede correr un script periódico con **GitHub Actions** (cron) que guarde tus credenciales en *GitHub Secrets* y te mande mensajes por bot de Telegram o email cuando aparezca un turno nuevo.
- **Notificaciones en Android Chrome:** requieren que se haya registrado `sw.js` (automático sobre HTTPS en GitHub Pages) y que toques **Permitir notificaciones**.
- **CEMIC:** toma la primera prestación disponible de cada profesional (igual que la app Android original). No reserva turnos solo.
