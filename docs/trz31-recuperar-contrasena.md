# TRZ-31: recuperar contraseña

Disponible para todos los roles. No requiere migración.

## Flujo

1. En `/login`, **¿Olvidaste tu contraseña?** abre `/forgot-password`.
2. La persona escribe su email. La respuesta es la misma, exista o no la cuenta.
3. Ingresa el código de 6 dígitos que recibe por correo. Puede pedir otro.
4. Si tiene TOTP verificado, ingresa también el código de su aplicación. Supabase lo exige para cambiar la contraseña.
5. Elige una contraseña de al menos 8 caracteres y la repite.
6. Se cierran todas las sesiones y vuelve a `/login` con un mensaje de éxito.

Los pasos se guardan solo en memoria. Si se recarga la página, hay que empezar de nuevo con otro código. Tener una sesión abierta no alcanza para cambiar la contraseña desde esta pantalla: siempre se pide un código, que reemplaza la sesión de ese navegador.

Si la contraseña cambió pero no se pudieron cerrar las sesiones, la pantalla lo dice y permite reintentar. Para el cierre se usa `auth.admin.signOut(token, "global")` con el token de la propia persona (no una clave de administración): `auth.signOut()` ignora los errores 401, 403 y 404, y borra la sesión local aunque falle, por lo que un reintento parecería exitoso.

## Límites

- Un token de acceso ya emitido puede servir hasta vencer (1 hora en la configuración local), aunque la sesión esté cerrada.
- El código abre una sesión antes del cambio de contraseña, igual que el ingreso por correo de TRZ-29. Está aceptado. Si se abandona después del código, esa sesión sigue abierta.
- No recupera una aplicación de 2FA perdida.
- La espera entre correos se muestra con la respuesta genérica: Supabase solo la aplica a cuentas existentes y mostrarla las revelaría. Por eso, si se pide otro código antes de tiempo, no llega y sigue valiendo el anterior.
- La respuesta igual de la pantalla no oculta las diferencias de la API de Auth (tiempos de respuesta, códigos de error). Una falla del servicio de correo también puede responder distinto para una cuenta existente.
- El mínimo de 8 caracteres lo controla la aplicación. En `config.toml` Auth sigue aceptando 6, como en el registro.

## Prueba local

La plantilla se toma de `supabase/templates/recovery.html`. Después de cambiar `config.toml` hay que reiniciar Supabase local conservando los datos (`npx supabase stop` y `npx supabase start`; nunca `db reset` ni `--no-backup`). Los correos llegan a Mailpit: `http://127.0.0.1:54324`.

Prueba automática, con Supabase local iniciado:

```sh
npx playwright test --project=password-recovery
```

No guarda capturas, video ni trazas. El vencimiento y los límites se simulan en el navegador.

## Pasos para la nube

1. En Authentication → Email Templates → **Reset password**, cargar el asunto y el contenido de `recovery.html`, con `{{ .Token }}` y sin enlace. No cambiar las otras plantillas.
2. Confirmar que el código tenga 6 dígitos y revisar su vencimiento (local: 3600 segundos).
3. Configurar un SMTP propio, con sus credenciales fuera del repositorio. El correo gratuito de Supabase solo llega a miembros del equipo.
4. Revisar los límites de envío y verificación.
