# Verificación en dos pasos (2FA)

La verificación en dos pasos es opcional. Pide un código de una aplicación autenticadora al iniciar sesión.

## Cómo se usa

1. Abrí **Seguridad personal** y activá la aplicación autenticadora.
2. Escaneá el QR o copiá la clave, y escribí el código.
3. En los próximos ingresos, escribí el código después de la contraseña o del código por correo.

Para desactivarla, hay que escribir un código vigente.

## Cómo protege los datos

- Si una persona activó 2FA, la app y la base exigen completarla antes de mostrar o cambiar datos.
- El control abarca tablas, funciones y archivos de remitos firmados. La comprobación común es
  `mfa_assurance_satisfied`.
- `get_registration_companies` y `get_signup_plans` no la exigen porque se usan al registrarse.
- El ingreso con código por correo no reemplaza el 2FA.

Los detalles están en las migraciones `20261201120000` a `20261201180000`.

## Límites

- No hay una recuperación propia si se pierde la aplicación autenticadora.
- La interfaz admite una sola aplicación por persona.
- Cerrar sesión no invalida de inmediato un token que ya se había emitido.

## Pruebas

Con Supabase local iniciado: `npx playwright test --project=mfa` y `npm run test:sql`.
