# Calificador OMR Pro 2.0 — Guía de Despliegue (GitHub + Cloudflare Pages + D1)

## Estructura del paquete
- `index.html`: Aplicación web completa (Login, Panel Admin, Lector OMR, Padrón, Resultados y Bitácora).
- `schema.sql`: Esquema de tablas SQL para la base de datos Cloudflare D1.
- `wrangler.toml`: Configuración de enlace entre Cloudflare Pages y D1.
- `functions/api/[[path]].js`: Backend serverless en Cloudflare Pages Functions (autenticación, caducidad, re-autenticación, sincronización y bitácora).

## Paso a paso de instalación

### 1. Crear la Base de Datos D1 en Cloudflare
1. Entra a **Cloudflare Dashboard** (`dash.cloudflare.com`) > **Storage & Databases** > **D1 SQL Database**.
2. Haz clic en **Create**, escribe `omr_pro_db` y crea la base de datos.
3. Copia el **Database ID** generado.
4. Abre la pestaña **Console** dentro de `omr_pro_db`, pega el contenido de `schema.sql` y haz clic en **Execute**.

### 2. Configurar `wrangler.toml` y subir a GitHub
1. Abre `wrangler.toml` y reemplaza `PEGA_AQUI_TU_DATABASE_ID` con el ID copiado en el paso anterior.
2. Crea un repositorio nuevo en GitHub y sube todos los archivos de este ZIP manteniendo la estructura de carpetas (`functions/api/[[path]].js` en la raíz).

### 3. Desplegar en Cloudflare Pages
1. En Cloudflare Dashboard ve a **Workers & Pages** > **Create** > **Pages** > **Connect to Git**.
2. Selecciona tu repositorio.
3. En **Build settings**:
   - **Framework preset:** `None`
   - **Build command:** *(vacío)*
   - **Build output directory:** `.`
4. Haz clic en **Save and Deploy**.

### 4. Vincular D1 y variables de entorno
1. En tu proyecto de Pages ve a **Settings** > **Bindings** (o **Functions** > **D1 database bindings**):
   - **Variable name:** `DB`
   - **D1 database:** `omr_pro_db`
2. Ve a **Settings** > **Environment variables** (Production) y agrega:
   - `ADMIN_USER` = `ADMIN`
   - `ADMIN_PASS` = *(tu contraseña maestra de administrador)*
   - `JWT_SECRET` = *(una cadena larga aleatoria para firmar sesiones)*
3. Ve a **Deployments** > tres puntos `...` del último despliegue > **Retry deployment**.
