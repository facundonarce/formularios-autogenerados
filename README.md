# Carestino BI · Auditoría Autogestionada (prototipo)

Formularios sorpresa que completa el encargado de cada tienda desde la tablet, con tomas de video en vivo
evaluadas por IA, y un panel para seguir puntajes, reenviar formularios y revisar respuestas.

- **Frontend:** React + Vite + Tailwind (design system Carestino BI) · `src/`
- **Backend:** funciones serverless de Vercel · `api/`
- **Base de datos:** Google Sheets (una pestaña por tabla) · `api/_lib/sheets.js`
- **Videos:** Google Drive, en una carpeta de una unidad compartida (la tablet sube en partes de 2,5 MB vía `/api/upload`)
- **IA:** Gemini, que analiza el video completo · `api/_lib/gemini.js`
- **Avisos:** pantalla fija en la tablet de cada tienda (`/t/<clave>`) que suena cuando llega un formulario. El bot de Slack (`api/_lib/slack.js`) queda listo para la etapa 2: sin `SLACK_BOT_TOKEN` no manda nada.
- **Lógica compartida y testeada:** puntaje, sorteo de tomas, franjas y zonas horarias · `shared/`

## Probar sin configurar nada (modo demo)

```bash
npm install
npm run dev:demo
```

Abre el panel con datos de ejemplo (30 tiendas, 7 semanas). La pantalla de la tablet está en `/#/t/demo`.

## Estructura

```
api/
  admin.js        GET dataset del panel · POST reenviar, no_realizado, revisar, cruce, programar_ahora
  captura.js      GET ?respuesta=<id> → JPG de la captura de una incidencia (la genera si falta)
  form.js         GET abrir (token de un solo uso) · GET ?tienda=<clave> (pantalla de espera) · POST toma, terminar, cancelar
                  (al registrar una toma responde enseguida y la evalúa con IA en segundo plano con waitUntil)
  upload.js       subida del video a Google Drive en partes (sesión reanudable)
  cron.js         tarea programada cada 5 min: programa, envía, recuerda, vence y cierra
  _lib/           sheets, drive, auth (Google), slack, gemini, servicio (reglas de negocio)
shared/
  catalog.js      tomas, configuración por defecto, usuarios, estructura del Sheet
  catalog-data.js 74 preguntas con módulo, impacto, toma y texto de incidencia; 30 tiendas
  logic.js        puntaje, sorteo de tomas y productos, programación por franja y zona horaria
src/
  pages/          Resumen, Formularios, Reenvíos, Revisión, Programación, Tiendas, Preguntas, Tablet, Espera
  components/     Shell (sidebar + header), UI kit, detalle de formulario
scripts/
  seed-sheet.mjs       crea las pestañas y carga el catálogo inicial en el Sheet
  apps-script-cron.gs  disparador cada 5 minutos desde Apps Script
tests/                 node --test (lógica + servicio con Sheet en memoria)
```

## Control de stock

Formulario aparte de la auditoría (link `/conteo/<token>`), sin puntaje. Se genera desde Programación o Control de stock:
se cargan hasta 3 SKUs con su cantidad esperada (`max_productos_stock`) y se eligen los sectores a mostrar. La tienda graba en video:

1. **Sectores por tipo de producto:** cartel y grupo de productos juntos; la IA dice si el cartel está arriba, abajo, a la izquierda o a la derecha.
2. **Sectores por estado:** cartel y lo que hay en cada uno.
3. **Conteo, uno por SKU:** todas las unidades juntas y después la etiqueta de cada una.

Los sectores se filman en el depósito. Es incidencia filmar en otro lugar, un cartel que falta o que no está fijo y visible,
y, en Reservas, un producto sin su remito pegado. En el conteo la IA lista las cajas bajadas y se cuentan las que tienen la
etiqueta leída, para no sumar las que quedan alrededor. Desde el panel se puede reevaluar cada parte con los mismos videos.

La cantidad esperada no va a la tablet ni al prompt de la IA. El resultado es OK, alerta (falta, sobra u otra etiqueta) o para revisar.
Cada parte es una fila de la pestaña Conteos. Reglas en `shared/stock.js`, servicio en `api/_lib/stock.js`.

## Cómo funciona

1. **Programación** (`/api/cron`, cada 5 min): cada lunes sortea para cada tienda un día hábil y un minuto dentro
   de las franjas 10–11 o 14–15 (hora local), dejando 25 min para que todo entre en la franja. No repite el día
   de la semana anterior ni manda dos con menos de 2 días. Una vez por mes programa el relevamiento mensual.
2. **Envío:** a la hora sorteada recién se eligen las tomas (T3 casi siempre; el resto ponderado por las fallas de la
   tienda), los productos de T3 y el token. La pantalla de espera de la tablet lo detecta
   (consulta cada 60 s), suena y muestra "Empezar ahora". En la etapa 2 se suma el aviso por Slack.
3. **Tablet:** 15 min para abrir (recordatorio a los 10). Al abrir el link: (1) DNI, (2) selfie con la cámara frontal
   (se guarda en Drive) y (3) directo a las tomas: recién ahí empiezan los 15 min para completar. Si en 15 min desde
   que se abrió no se carga el DNI y la selfie, queda "vencido" y se puede reenviar.
   Cada video hasta 2 min (se corta solo). Solo cámara en vivo, sin galería.
   Cada toma muestra la lista de lo que hay que filmar (columna `mostrar` de Tomas; en T3 se suman los productos
   sorteados). Cuando solo queda la última toma, el tiempo total pasa a `ventana_ultima_toma_min` (20). Si se termina
   el tiempo, lo grabado se envía igual antes de cerrar. Las tomas que faltaron quedan en `tomas_faltantes` y el panel
   las muestra en Reenvíos → "Formularios incompletos", con un botón para reenviar solo esas tomas.
   El documento no tiene formato fijo (3 a 20 letras o números); más adelante se validará contra una planilla.
   Sorteo: lo que salió en el último envío a la tienda casi no se repite (tomas y productos).
   En cada toma se pueden grabar uno o varios videos (hasta 6), sin duración mínima; se pueden mirar y borrar
   antes de enviar. La vista de la cámara respeta la orientación
   real (vertical u horizontal) y muestra el cuadro completo, igual a lo que se graba.
4. **IA:** la tablet sube los videos y sigue con la próxima toma sin esperar. Gemini evalúa en segundo plano todos los
   videos de la toma juntos, con sus preguntas (`waitUntil` de Vercel). Si se corta o falla, la tarea programada la
   retoma a los 3 minutos y reintenta hasta 6 veces; también está el botón "Reevaluar con IA" del panel.
   Respuestas con confianza < 70 quedan "pendientes" y no suman hasta que alguien las revisa.
   El prompt pide marcar una incidencia solo si se ve con claridad (ante reflejos, distancia o dudas, no se marca) y
   recibe la duración de cada video; un segundo que se pasa del largo del video se descarta.
   Preguntas con `tratamiento = excluida` en el Sheet quedan fuera de la auditoría: no se le piden a la IA ni suman.
   Preguntas con `producto` (p. ej. la 108, "butaca para auto") solo se evalúan si ese producto salió sorteado.
   La columna `criterio` de Preguntas agrega instrucciones para la IA (p. ej. la 132 exige todos los sectores).
   Lo que estaba en la lista para mostrar y no aparece en el video cuenta como incidencia ("No se mostró …").

**Tarea programada:** `.github/workflows/tarea-programada.yml` llama a `/api/cron` cada 5 minutos (GitHub Actions).
Necesita el secreto `CRON_SECRET` en el repo de GitHub. Con `envio_automatico = NO` en Config (pruebas) solo hace
mantenimiento (vencer, cerrar, reintentar IA y reportes); con `SI` también programa los formularios.
   **Capturas:** por cada incidencia la función saca con ffmpeg (paquete `ffmpeg-static`) el cuadro del video en el
   segundo que marcó la IA, lo guarda como JPG en la misma carpeta de Drive y anota su id en `Respuestas.captura`.
   El panel las muestra como miniatura en el motivo (tocándola se ve en grande) vía `GET /api/captura?respuesta=<id>`;
   si una respuesta no tiene captura (las anteriores a esta función), ese endpoint la genera en el momento.
5. **Cancelar:** si entra un cliente, el encargado cancela. Un responsable decide desde **Reenvíos** si reenvía
   (ahora o en la próxima franja), siempre con otras tomas y productos. Máximo 2 reenvíos; si nadie lo reenvía en
   72 h queda *No realizado*.
6. **Cruce con cámaras:** el 25% de los formularios completados aparece en **Revisión** para cotejar con la grabación.
   Si no coincide, el administrador lo anula.
7. **Puntaje:** por módulo = 1 − descuentos ÷ pesos de las preguntas evaluadas (Alto 0,6 · Medio 0,3 · Bajo 0,1;
   Regular y Mala descuentan). Total = promedio de módulos. El mensual acumula todos los formularios del mes.

## Puesta en marcha

### 1. Proyecto de Google Cloud y cuenta de servicio
1. Entrá a https://console.cloud.google.com, creá un proyecto (ej. `carestino-auditoria`).
2. *APIs y servicios → Biblioteca*: habilitá **Google Sheets API** y **Google Drive API**.
3. *IAM y administración → Cuentas de servicio → Crear cuenta de servicio* (ej. `auditoria-app`). No hace falta darle roles.
4. Entrá a la cuenta creada → *Claves → Agregar clave → JSON*. Se descarga un archivo: ese contenido va en
   `GOOGLE_SERVICE_ACCOUNT_JSON`. Anotá el email de la cuenta (termina en `iam.gserviceaccount.com`).

### 2. Google Sheet
1. Compartí el Sheet con el email de la cuenta de servicio como **Editor**.
2. Cargá la estructura y el catálogo. Lo más simple, con la app ya publicada en Vercel: abrí una vez
   `https://<tu-app>.vercel.app/api/setup?secret=<CRON_SECRET>` (también verifica el acceso a la carpeta de Drive).
   O desde tu computadora:
   ```bash
   SHEET_ID=1iPrFot9cloWPBidueNQdu3NKd1cH3PMSS0lWMHBM3q8 GOOGLE_SERVICE_ACCOUNT_JSON="$(cat clave.json)" npm run seed
   ```
   Crea las pestañas Config, Tiendas, Preguntas, Tomas, Formularios, Evidencias, Respuestas y Usuarios, y le genera a
   cada tienda una `clave` para el link de su tablet.

### 3. Carpeta de videos en Google Drive
La cuenta de servicio no tiene espacio propio, así que los videos tienen que ir a una **unidad compartida**:
1. En Drive → *Unidades compartidas → Nueva* (ej. `Auditoría autogestionada`). Adentro, creá una carpeta `Videos`.
2. *Administrar miembros* de la unidad: agregá el email de la cuenta de servicio como **Administrador de contenido**.
   Sumá también a quienes revisan (para poder abrir los videos desde el panel).
3. Abrí la carpeta `Videos` y copiá su ID de la URL (`drive.google.com/drive/folders/<ID>`) en `DRIVE_FOLDER_ID`.

### 4. ID de cliente de Google (ingreso al panel)
1. En el mismo proyecto: *APIs y servicios → Pantalla de consentimiento de OAuth*. Tipo de usuario **Interno** si
   todos los usuarios son del mismo Google Workspace; si no, **Externo** y agregalos como usuarios de prueba.
   Completá nombre de la app y email de soporte; no hace falta agregar permisos (scopes).
2. *APIs y servicios → Credenciales → Crear credenciales → ID de cliente de OAuth*.
3. Tipo de aplicación: **Aplicación web**. Nombre: `Panel auditoría`.
4. *Orígenes de JavaScript autorizados*: la URL de Vercel (ej. `https://auditoria-carestino.vercel.app`) y
   `http://localhost:5173`. No hace falta cargar URIs de redireccionamiento.
5. Crear. Copiá el **ID de cliente** (termina en `.apps.googleusercontent.com`) en `GOOGLE_CLIENT_ID` y
   `VITE_GOOGLE_CLIENT_ID`. El secreto del cliente no se usa.

### 5. Gemini
Generá una API key en https://aistudio.google.com/apikey y cargala en `GEMINI_API_KEY`.

### 6. GitHub + Vercel
1. Subí el repo a GitHub e importalo en Vercel (framework: Vite).
2. Cargá las variables de `.env.example`.
3. Deploy. Si la URL final cambia, agregala en los orígenes autorizados del ID de cliente.

### 7. Tarea programada cada 5 minutos
En el plan Hobby de Vercel los crons son diarios, así que se dispara desde Apps Script:
pegá `scripts/apps-script-cron.gs`, cargá `APP_URL` y `CRON_SECRET` en las propiedades del script y ejecutá
`crearDisparador()` una vez. (Con Vercel Pro se puede usar `crons` en `vercel.json` con `*/5 * * * *`.)

### 8. Tablets y prueba
1. En el panel → **Tiendas** → *Copiar link* de cada tienda y abrilo una vez en su tablet. Conviene dejarla en esa
   pantalla (y agregarla a la pantalla de inicio). Ahí aparece cada formulario nuevo.
2. **Programación** → *Enviar formulario de prueba* (solo administrador) manda uno en el momento y muestra su link.

### Etapa 2: Slack
Crear una app en api.slack.com con scope de bot `chat:write`, instalarla, invitar el bot a los canales y cargar
`SLACK_BOT_TOKEN`, `SLACK_AUDIT_CHANNEL` y el ID de canal de cada tienda en la columna `slack_channel`.

**Reporte PDF a Slack:** cuando un formulario está completado y la IA terminó de evaluar todas sus tomas, se arma un PDF
(`api/_lib/reporte.js`, con pdfkit: DNI, selfie, puntaje por módulo y una tabla por toma con las capturas de las
incidencias) y se sube al canal `SLACK_REPORTES_CHANNEL` (ID del canal) con el título
"Resultado de auditoría - <tienda>". Necesita `SLACK_BOT_TOKEN` con los scopes `chat:write` y `files:write`, y el bot
invitado a ese canal. Sale una sola vez por formulario (columna `reporte_at`); si falla, la tarea programada lo
reintenta durante 48 h. Sin token o sin canal no se manda ni se marca. El panel tiene "Descargar PDF" (`GET /api/reporte`).

## Tests

```bash
npm test
```

## Pendientes conocidos del prototipo
- Penalidad de un formulario *No realizado*: hoy queda registrado pero no descuenta puntaje.
- Volcado al Sheet de auditoría actual (formato ancho de `audit_retail_v2_base`): las respuestas quedan en formato
  largo en la pestaña Respuestas; falta el script de integración.
- Google Sheets no maneja bien escrituras simultáneas; para el volumen de 30 tiendas alcanza, pero la plataforma
  central conviene montarla sobre una base de datos.
- Los videos se ven desde el panel con el link de Drive: hace falta ser miembro de la unidad compartida.
- La sesión de Google dura 1 hora; después pide ingresar de nuevo.
