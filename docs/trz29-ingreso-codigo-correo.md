# TRZ-29: ingreso mediante código por correo

El código de correo es un método nativo de **inicio de sesión**, alternativo a la contraseña. No es un segundo factor ni otorga por sí mismo AAL2. Si el usuario tiene un factor TOTP verificado, tras ingresar por correo debe completarlo en la pantalla existente antes de acceder a datos protegidos. Las políticas, RPC, Storage y restricciones por empresa y rol de TRZ-30 se conservan. El correo no recupera ni desactiva TOTP.

El cliente llama a `signInWithOtp` con `shouldCreateUser: false` y verifica con `verifyOtp` de tipo `email`. Supabase genera, almacena y valida el código; la aplicación no lo almacena. El flujo de respuesta genérica dificulta la enumeración desde la interfaz, pero la API de Auth y los límites de envío deben evaluarse también por separado. Acceder al buzón permite usar este método sin conocer la contraseña: la seguridad del correo es importante.

## Desarrollo local

Iniciar Supabase local y la aplicación. Se configura únicamente la plantilla `magic_link` en `supabase/config.toml`, usando `supabase/templates/magic-link.html` con `{{ .Token }}`; no se alteran las plantillas de registro y confirmación. Tras cambiar la configuración hay que reiniciar los servicios locales conservando los datos. Abrir Mailpit en `http://127.0.0.1:54324`, solicitar un código desde la pantalla de ingreso y consultar allí el mensaje. No compartir ni registrar códigos, tokens o credenciales.

El archivo local configura 6 dígitos, expiración de 3600 segundos y una frecuencia mínima de 1 segundo por dirección. `auth.rate_limit.email_sent = 2` se aplica cuando se habilita SMTP configurado; con Mailpit y SMTP personalizado deshabilitado, el contenedor observado utilizó `GOTRUE_RATE_LIMIT_EMAIL_SENT=360000` por hora. También hay límites por IP para solicitudes y verificaciones. Las pruebas anteriores pueden consumir estos límites o activar la frecuencia por dirección; un HTTP 429 no permite atribuir por sí solo cuál de ellos se alcanzó. Estas cifras son de desarrollo y no deben asumirse para el entorno remoto. Las pruebas automatizadas específicas se ejecutan con `npx playwright test --project=email-otp`; opcionalmente usar `TRAZFLOW_PLAYWRIGHT_CHANNEL=chrome`. La suite deshabilita video, capturas y trazas.

La prueba de integración usa Auth y Mailpit reales para los tres roles, código incorrecto y de uso único, reenvío, persistencia, TOTP y acceso directo a RLS y RPC con AAL1. La interfaz también se prueba con respuestas simuladas de vencimiento y límite. La expiración real se verifica con `node scripts/test-email-otp-expiry.mjs`: crea una instancia local aislada con vigencia de cinco segundos y puertos 55420–55429, comprueba recepción, 429 por frecuencia, vencimiento y reenvío, y elimina sus contenedores, volúmenes y archivos temporales. Requiere Docker y esos puertos libres; no cambia la configuración ni los datos de la instancia habitual. El caso de cuenta inexistente verifica que no se cree el usuario.

## Configuración en la nube

Configurar en el proyecto remoto la plantilla de acceso con `{{ .Token }}`, conservando las demás plantillas, y comprobar la configuración de autenticación, longitud de OTP de seis dígitos (la interfaz exige seis), vencimiento, límites y políticas del proveedor. Supabase recomienda SMTP propio: su correo predeterminado tiene restricciones de destinatarios y volumen y no está destinado a producción. Configurar credenciales fuera del repositorio y el dominio de envío.

Referencias: [Email OTP](https://supabase.com/docs/guides/auth/auth-email-passwordless), [SMTP](https://supabase.com/docs/guides/auth/auth-smtp), [pruebas locales](https://supabase.com/docs/guides/auth/testing-auth-flows).
