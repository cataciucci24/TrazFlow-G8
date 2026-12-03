# TRZ-15: inventarios persistentes

El operador de depósito o logística inicia un inventario por depósito y ubicación opcional. Las sesiones abiertas se pueden recuperar desde la pantalla después de recargar o volver a ingresar. Cada escaneo se guarda antes de confirmarlo, y un cierre explícito congela la clasificación y el indicador de revisión de cada pallet. Las sesiones cerradas se pueden consultar sin recalcular sus resultados. El conteo no modifica pallets, ubicaciones, movimientos, despachos, stock ni ERP.

## Datos y concurrencia

`inventory_count_sessions` guarda empresa, alcance, responsables y fechas; `inventory_count_items` guarda la fotografía esperada y las lecturas, con contenido canónico de `pallet_contents` serializado para preservar la presentación histórica. La clave primaria `(session_id, pallet_id)` impide duplicados. Las tablas permiten únicamente lectura autenticada con RLS de empresa, rol y MFA; las escrituras pasan por RPC con identidad y MFA comprobados. No se acepta `company_id` del cliente.

`inventory_count_start` registra la hora de PostgreSQL inmediatamente antes de crear la sesión y captura el conjunto esperado y sus contenidos con una sola sentencia `INSERT … SELECT`. Bajo `READ COMMITTED` esa sentencia ve una instantánea MVCC única; si falla, se revierte toda la RPC, incluida la sesión. `captured_at` marca el fin de la carga. El inicio es una referencia conservadora anterior a la captura; no es un timestamp exacto del snapshot MVCC. No se bloquean los pallets durante la captura.

`inventory_count_scan` y `inventory_count_close` bloquean la fila de sesión para serializar escaneos y cierres. El escaneo también toma un bloqueo compartido breve del pallet para que no cambie entre validación y captura. Dos lecturas simultáneas producen un guardado y un duplicado; dos cierres devuelven cerrado y ya cerrado. Un escaneo posterior al cierre falla. Si una respuesta de red se pierde, repetir el código informa duplicado si ya se guardó.

## Movimientos y límites

Durante una sesión abierta se consultan en lotes el estado actual, `movements` y los eventos por pallet `location_assigned`, `location_changed`, `pallet_returned`, `reception` y `delivery_confirmed` posteriores a la referencia. `qr_scan` no es un movimiento físico. La confirmación de despacho puede quedar a nivel de orden, por lo que también se compara el estado actual. Una discrepancia, un movimiento registrado o un estado cambiado se marca para revisión; la ausencia de eventos no demuestra que no hubo movimientos. La revisión abierta admite hasta 10.000 identificadores; si se supera o falla la consulta, la interfaz indica que el historial no se pudo confirmar.

Al cerrar, PostgreSQL conserva la clasificación y revisión usando la información visible durante el cálculo del cierre. El historial de eventos puede ser incompleto; un cambio que se revierte sin evento individual, o una transacción que comenzó antes de la referencia y confirmó después, puede no detectarse. Cambios concurrentes posteriores a la instantánea del cálculo del cierre tampoco forman parte del resultado congelado. No se afirma que un pendiente esté físicamente perdido.

Las pruebas locales usan una empresa y usuarios temporales y los eliminan al finalizar: `TRAZFLOW_PLAYWRIGHT_CHANNEL=chrome npx playwright test --project=inventory-count`. La cámara reutilizada se abre en la prueba, pero no se comprueba la lectura óptica de un QR físico. Las migraciones `20261201190000` y `20261201200000` deben aplicarse al destino como parte de un despliegue autorizado; no se aplicaron al entorno remoto.
