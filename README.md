# Caudal

App personal para registrar y consultar tu patrimonio: activos, deudas, suscripciones y gastos
(también compartidos, con lo que te deben y lo que debes).
HTML, CSS y módulos ES, sin paso de compilación. Funciona **sin cuenta** (todo en el
navegador) o, si lo configuras, con una **cuenta opcional** que sincroniza tus datos
entre dispositivos usando Supabase.

```bash
npm install      # instala supabase-js (y copia js/vendor/supabase.js) y las herramientas de prueba
npm start        # → http://localhost:5173
npm test         # pruebas de sincronización y seguridad contra Postgres real (PGlite)
```

(Los módulos ES necesitan servirse por http; abrir `index.html` con doble clic no funciona.)

## Qué no hace

- No se conecta a bancos, brókers ni exchanges.
- No compra ni vende nada. Solo **consulta** cotizaciones públicas por símbolo.
- No estima precios: si no hay cotización, el activo se marca «Sin cotización» y no suma al total.

## Estructura

```
index.html, css/styles.css
server.mjs               servidor estático; sirve /js/env.js con la config PÚBLICA de Supabase desde .env
manifest.webmanifest     datos de la app instalable (nombre, iconos, colores)
sw.js                    service worker: la app abre y funciona sin conexión
icons/                   iconos de la app
scripts/build.mjs        genera dist/ para publicar; scripts/deploy.mjs lo sube a GitHub Pages
supabase/schema.sql      tablas records y keyrings, reglas RLS, disparadores de integridad y cifrado, eliminar cuenta
js/
  app.js                 arranque, rutas y acciones (une todas las capas)
  config.js              valores por defecto (moneda, intervalos, proveedores)
  store.js               almacén local: espacios por cuenta, cola de cambios pendientes, claves aparte
  crypto/e2ee.js         cifrado de extremo a extremo con libsodium (Argon2id + XChaCha20-Poly1305)
  valuation.js           lógica pura: valoración, totales, distribución, suscripciones, histórico
  movements.js           lógica pura de movimientos: gastos, ingresos, traspasos, saldos, flujo mensual, cargos pendientes
  investments.js         lógica pura de inversiones: posición (compras y ventas a coste medio) y rendimiento
  demo.js                datos de demostración (todos con demo: true; nunca se sincronizan)
  sync/
    account.js           cuenta opcional: sesión, cambio de espacio, cerrar sesión, eliminar cuenta
    syncEngine.js        subida/bajada de cambios, sin conexión, reintentos (independiente del proveedor)
    supabaseBackend.js   adaptador de Supabase (Auth + tablas records y keyrings + tiempo real)
    e2eeLayer.js         capa entre el motor y el servidor: cifra al subir, descifra y verifica al bajar
    e2eeControl.js       activar, desbloquear, cambiar frase, nuevo código, desactivar, restablecer
  prices/                cotizaciones (proveedores intercambiables) y tipos de cambio
  ui/                    vistas, formularios, gráfica, formato
tests/
  sync.test.mjs          dos dispositivos, dos personas, sin conexión, conflictos, RLS, borrado de cuenta
  e2ee.test.mjs          cifrado con dos dispositivos: bloqueo, frase, código, manipulación, desactivar
  movements.test.mjs     gastos compartidos, saldos, cobros, pagos, importes y sincronización
  finance.test.mjs       rendimiento, posiciones sin coste, compras y ventas, ingresos en cuentas, flujo mensual
  subscriptions.test.mjs cobros automáticos de suscripciones desde una cuenta
  pgBackend.mjs          Postgres en memoria con el esquema real e imitación de auth.uid()
  supabase-stub.mjs      SIMULADOR de Supabase solo para probar la app en local (no seguro)
```

## Gastos y gastos compartidos

- **Lo pagué yo**: sale de la cuenta elegida. Si es compartido, indica cuántos sois o tu parte
  exacta (y, si quieres, los nombres). Tu gasto del mes cuenta **solo tu parte**; el resto
  aparece en **Te deben** y suma a tus activos hasta que lo cobras. Al marcar «Cobrado»
  (por ejemplo, al llegar un Bizum), el dinero vuelve a la cuenta con la que pagaste.
- **Lo pagó otra persona**: le debes tu parte. Cuenta como tu gasto y como deuda en **Debes**;
  al marcar «Pagado» sale de la cuenta que elijas.
- Los saldos no se reescriben: saldo de la cuenta = saldo que fijaste a mano + movimientos
  apuntados **después**. Si escribes el saldo real del banco, lo anterior queda incluido y no
  se cuenta dos veces.

### Ingresos, traspasos y flujo mensual

- **Ingreso**: concepto, importe, fecha, categoría, cuenta y nota. Se suma a la cuenta con la
  misma regla que los gastos (solo si es posterior al último saldo que fijaste a mano).
- **Traspaso** entre tus cuentas: resta de una y suma a la otra; no es ingreso ni gasto.
- **Gastos › Flujo mensual**: ingresos, gastos y balance neto de este mes (o de los últimos 6),
  evolución de 6 meses y gastos por categoría. Gastos = tu parte de cada gasto + lo que debes.
  No cuentan traspasos, compras o ventas de inversiones ni lo que te devuelven de un gasto
  compartido. Una suscripción **solo cuenta cuando se registra el pago**; hasta entonces
  aparece aparte en Próximos cargos.
- **Cobro automático de suscripciones**: si en la suscripción eliges «Se cobra de» una cuenta,
  cada fecha de cobro se apunta sola como gasto (categoría Suscripciones) y se descuenta de esa
  cuenta. Empieza desde que eliges la cuenta (no cobra fechas anteriores); si borras un cobro
  no vuelve a aparecer; un pago registrado a mano no se cobra dos veces; y el id fijo de cada
  cobro evita duplicados aunque dos dispositivos lo apunten a la vez. Sin cuenta, se registra
  a mano con «Registrar pago».

## Rendimiento de inversiones (Patrimonio › Rendimiento)

- En cada acción, fondo o cripto puedes indicar el **coste de compra total** (opcional).
- **Compra o venta**: una compra suma cantidad (o valor, si es manual) y coste, y el dinero sale
  de la cuenta elegida; una venta resta coste a **precio medio** y la diferencia con lo cobrado
  es la **ganancia realizada**. No son gastos ni ingresos.
- Valor de la cartera = inversiones con precio. Aportado, ganancia y % = solo las que tienen
  coste: `ganancia = valor − coste`, `% = ganancia / coste`. Sin coste → «Rentabilidad
  pendiente» (su valor sigue contando en el patrimonio). Sin cotización → no se suma ni se
  estima. La gráfica compara valor y capital aportado con un punto diario del histórico.

### Apple Pay (atajo de iPhone)

Caudal no se conecta a Apple Pay ni al banco. Una automatización de **Atajos › Transacción**
abre `…/#/pago?importe=…&comercio=…&tarjeta=…` y Caudal apunta el gasto (la guía paso a paso
está en Ajustes › Pagos con Apple Pay). El atajo abre Safari, que guarda sus datos aparte de la
app instalada: inicia sesión en Safari una vez para que los pagos lleguen a todos tus
dispositivos. Si la misma dirección se abre dos veces en menos de 2 minutos, se apunta una vez.

Si ya tenías el proyecto de Supabase creado, vuelve a ejecutar `supabase/schema.sql` (es
idempotente) para que el servidor acepte la colección `movements`.

## Sincronización (opcional)

### Qué se sincroniza

| Se sincroniza | No se sincroniza |
|---|---|
| Activos, deudas, suscripciones, gastos | Claves API de CoinGecko, Finnhub y Twelve Data |
| Histórico diario del patrimonio | Datos de demostración |
| Preferencias: moneda, intervalos, proveedores activados | Caché de cotizaciones |

Cada elemento es una fila en `public.records`. Si el mismo elemento se cambia en dos
dispositivos, gana el cambio más reciente (según la hora del dispositivo; el servidor
ignora escrituras más antiguas y no acepta horas futuras).

### Sin conexión

El almacén local es siempre la fuente de verdad en el dispositivo: sin red puedes seguir
consultando, añadiendo, editando y borrando. Los cambios quedan en cola (y sobreviven a
recargar la página) y se suben solos al recuperar la conexión, al volver a la pestaña o
cada minuto. La interfaz muestra «Sin conexión · N cambios pendientes», «Error de
sincronización» (con reintentos automáticos) o «Sesión caducada».

### Seguridad y privacidad

- **Autenticación**: Supabase Auth (correo y contraseña, flujo PKCE). Recuperación con enlace por correo.
- **Separación de datos en el servidor**: Row Level Security en Postgres. Cada fila
  pertenece a `auth.uid()`; ninguna sesión puede leer, crear, modificar ni borrar filas
  ajenas, aunque haga peticiones a mano con la clave pública. Las pruebas lo comprueban
  atacando directamente la base de datos con la sesión de otra persona.
- **Sin secretos en el navegador**: solo se usa la clave pública (anon / publishable).
  `server.mjs` y la app se niegan a usar una clave `service_role` / `sb_secret_…`.
- **Eliminar cuenta**: la función `delete_my_account()` borra los datos y el usuario de
  quien la llama, y de nadie más.
- **Claves de precios**: solo en el dispositivo (`localStorage`, separadas por cuenta),
  excluidas de la sincronización y de la copia JSON. Además, el servidor rechaza
  cualquier fila que contenga un campo `apiKey`.
- **Cerrar sesión** borra del dispositivo la copia local de la cuenta.

**Qué puede ver el proveedor sin cifrado de extremo a extremo.** Los datos viajan
cifrados (HTTPS) y Supabase los guarda cifrados en disco, pero quien administre el
proyecto (tú, desde el panel de Supabase) y Supabase como proveedor, por ejemplo por una
orden judicial o un error interno, podrían leer nombres, importes y fechas. Para evitarlo
está el cifrado de extremo a extremo opcional.

### Cifrado de extremo a extremo (opcional)

Se activa en **Ajustes → Cuenta y sincronización → Cifrado de extremo a extremo**. A partir
de ahí el contenido de cada elemento se cifra en tus dispositivos antes de subirlo; el
servidor solo guarda sobres ilegibles.

**Cómo funciona** (`js/crypto/e2ee.js`, solo primitivas de libsodium, sin criptografía propia):

- Al activarlo se genera una **clave de datos** aleatoria de 256 bits. Cada elemento se
  cifra con XChaCha20-Poly1305 usando como datos asociados la colección y el
  identificador, así que el servidor no puede cambiar un sobre de sitio ni alterarlo sin
  que se detecte. Los elementos que no se pueden descifrar se ignoran y se avisa.
- La clave de datos se guarda en el servidor (tabla `keyrings`) **protegida dos veces**:
  con tu **frase de cifrado** (derivada con Argon2id, 3 pasadas y 64 MiB) y con un
  **código de recuperación** aleatorio de 160 bits que se muestra una sola vez.
  La app rechaza un anillo de claves con parámetros de Argon2 rebajados.
- Cambiar la frase o generar un código nuevo solo vuelve a proteger la misma clave: no
  hay que volver a cifrar los datos y los demás dispositivos siguen funcionando.
- El servidor **lo impone**: si la cuenta tiene anillo de claves, rechaza cualquier dato
  sin cifrar o cifrado con otra clave; si no lo tiene, rechaza sobres cifrados. Así, un
  dispositivo desactualizado no puede volver a subir datos en claro.

**En el día a día**

- En cada dispositivo nuevo, tras iniciar sesión, la app muestra «Falta tu frase de
  cifrado» y pide la frase una vez. Mientras tanto los datos locales siguen disponibles,
  pero no se sincroniza.
- La clave de datos se recuerda en ese navegador (`localStorage`, separada por cuenta) y
  se borra al cerrar sesión.
- Si olvidas la frase, desbloquea con el código de recuperación y elige una frase nueva.
- Si pierdes **la frase y el código**, nadie puede descifrar los datos del servidor. La
  opción «He perdido la frase y el código» borra los datos cifrados del servidor y vuelve
  a subir, sin cifrar, los que tenga ese dispositivo. Después puedes activar el cifrado
  otra vez.
- Desactivarlo (con la frase) descarga todo, lo descifra y lo vuelve a subir sin cifrar.

**Lo que el cifrado no oculta**

- Metadatos: tu correo, cuántos elementos hay de cada tipo (activos, deudas,
  suscripciones, histórico), sus identificadores (en el histórico, **las fechas**),
  cuándo cambian, qué elementos se borran y el tamaño aproximado de cada uno.
- El servidor puede **borrar, retener o devolver versiones antiguas** de tus datos. No
  puede leerlos ni fabricarlos.
- En tus dispositivos los datos están **en claro** en el navegador, igual que sin cuenta.
  Quien controle el dispositivo, o un script malicioso en la página, puede leerlos junto
  con la clave guardada.
- Si tenías datos sincronizados **antes** de activarlo, las copias de seguridad del
  proveedor (y su registro de transacciones) pueden conservar esa versión en claro
  durante su periodo de retención.
- Si alguien controla el servidor **y** el código de la página (por ejemplo, quien aloja
  la app), podría servir una versión modificada que capture la frase. El cifrado protege
  frente a la base de datos, no frente a quien te entrega el código.

Las claves de precios **no** se sincronizan ni con el cifrado activo: siguen solo en cada
dispositivo.

### Configuración con Supabase (producción o uso real)

1. Crea un proyecto gratuito en https://supabase.com.
2. En **SQL Editor**, ejecuta `supabase/schema.sql` completo. Si ya lo ejecutaste con una
   versión anterior, vuelve a ejecutarlo entero: es idempotente y añade la tabla `keyrings`.
3. En **Authentication → URL Configuration**, pon como *Site URL* la dirección donde
   abrirás Caudal (p. ej. `http://localhost:5173`) y añádela también en *Redirect URLs*.
   Así funcionan los enlaces de confirmación y de recuperación.
4. Recomendado, en **Authentication → Providers → Email**: deja activada *Confirm email* y sube la
   longitud mínima de contraseña a 10 o más.
5. Copia `.env.example` como `.env` y rellena con los valores de **Project Settings → API**:
   - `SUPABASE_URL`: la URL del proyecto.
   - `SUPABASE_ANON_KEY`: la clave **pública** (anon o publishable). **Nunca** la `service_role` / secret.
6. `npm start`. En **Ajustes → Cuenta y sincronización** podrás crear la cuenta.

Para alojarlo como web estática, consulta «Usarla en el móvil» más abajo.

Los enlaces de confirmación y de recuperación (flujo PKCE) deben abrirse **en el mismo
navegador** en que se pidieron.

### Probar en local sin crear un proyecto

```bash
npm run stub     # simulador de Supabase en http://127.0.0.1:54321 (datos en memoria)
```

Con `.env` así:

```
SUPABASE_URL=http://127.0.0.1:54321
SUPABASE_ANON_KEY=stub-anon-key
```

Arranca `npm start` y abre la app en `http://localhost:5173` y en `http://127.0.0.1:5173`.
Son dos orígenes con almacenamiento separado, como dos dispositivos. El simulador usa el
esquema y las reglas reales sobre PGlite, pero **no** comprueba contraseñas de forma
segura, no envía correos y no tiene tiempo real (la app recurre a la consulta
periódica). Úsalo solo con datos ficticios. Supabase local de verdad (`supabase start`)
requiere Docker.

## Usarla en el móvil (app instalable, gratis)

Caudal es una app web instalable (PWA): se añade a la pantalla de inicio, se abre a
pantalla completa con su icono y funciona sin conexión. No pasa por ninguna tienda de
apps ni cuesta nada.

### Publicarla en GitHub Pages

```bash
npm run build    # genera dist/ con la app y js/env.js (solo la configuración PÚBLICA de .env)
npm run deploy   # sube dist/ a la rama gh-pages del repositorio
```

En GitHub: **Settings → Pages → Source: Deploy from a branch → gh-pages / (root)**.
La app queda en `https://<usuario>.github.io/<repositorio>/`.

En Supabase, **Authentication → URL Configuration**: pon esa dirección como *Site URL* y
añade `https://<usuario>.github.io/<repositorio>/**` en *Redirect URLs*.

`npm run build` se niega a continuar si `SUPABASE_ANON_KEY` es una clave secreta. En
`dist/` nunca van `.env`, `node_modules`, `tests` ni `supabase/`.

### Instalarla

- **iPhone (Safari):** abre la dirección → botón Compartir → **Añadir a pantalla de inicio**.
- **Android (Chrome):** abre la dirección → menú ⋮ → **Instalar app** (o «Añadir a pantalla de inicio»).

Después inicia sesión en Ajustes y, si usas cifrado, escribe tu frase una vez.

### Cómo funciona sin conexión

`sw.js` (service worker) guarda una copia de todos los archivos de la app en la primera
visita. Con conexión usa siempre la versión más reciente; sin ella, la copia. Las
peticiones a Supabase y a los proveedores de precios no pasan por esa copia. Los datos
siguen en el almacenamiento local del dispositivo y los cambios se sincronizan al volver
la red.

En iPhone, los datos de una app añadida a la pantalla de inicio son **independientes de
Safari**: si también usas Caudal en una pestaña de Safari, son dos copias (que se
sincronizan entre sí si inicias sesión en ambas).

## Precios

| Estado            | Significado |
|-------------------|-------------|
| En tiempo real    | Operación recibida por WebSocket hace menos de 2 min |
| Actualizado HH:MM | Precio por consulta periódica, con la hora del dato del proveedor |
| Último precio: …  | El último precio real conocido es más antiguo que el umbral configurado (p. ej. mercado cerrado) |
| Sin cotización    | Proveedor desactivado, sin clave, símbolo inexistente o error; el motivo aparece en la fila |

Claves (se introducen en **Ajustes**; se guardan solo en este dispositivo; no se sincronizan ni se exportan):

- **CoinGecko**: opcional. Sin clave funciona con el límite público. Clave «Demo» gratuita: https://www.coingecko.com/en/api/pricing
- **Finnhub**: obligatoria, gratuita: https://finnhub.io/register (plan gratuito: mercado de EE. UU.)
- **Twelve Data**: obligatoria, gratuita: https://twelvedata.com/pricing (8 consultas/min; mercados europeos con `SIMBOLO:MERCADO`, p. ej. `SAN:BME`)
- **Tipos de cambio** (Frankfurter, BCE): sin clave.
