# Ubicaciones de pallets

Una empresa puede tener varios depósitos en `warehouses`; cada ubicación guarda empresa, código de depósito, código propio y coordenadas. La relación con el depósito se valida por empresa. `DEP-01` es el código inicial de empresas existentes, no una restricción del modelo. Logística los administra desde **Ubicaciones → Administrar depósitos**.

## Distribución configurable y generación (TRZ-115)

Cada depósito tiene su propia plantilla `warehouses.layout`: un array JSONB ordenado de uno a cuatro objetos con `label` no vacío. Los niveles se guardan, en orden, en las columnas existentes `aisle`, `rack`, `level` y `position`; `aisle` es obligatorio y los niveles que no se usan son NULL. Se reutilizaron estas columnas para conservar los UUID, códigos, referencias de pallets, QR `TRZLOC:<uuid>` e historial existentes. Este documento describe la implementación; no registra una aprobación arquitectónica del equipo ni reemplaza un ADR.

La distribución inicial es Pasillo → Estantería → Nivel → Posición. En **Depósitos → Configurar distribución** Logística puede editar las etiquetas o aplicar los presets **Estanterías** y **Almacenamiento en piso** (Sector → Hilera → Posición). Si ya existen ubicaciones, se permite cambiar etiquetas pero no la cantidad de niveles; la base también protege esta regla frente a operaciones concurrentes. Los depósitos de origen ERP permiten configurar su distribución física; sus datos administrados por ERP conservan las restricciones de TRZ-116.

En **Ubicaciones**, el alta individual presenta solo los niveles del depósito elegido y comprueba coordenadas obligatorias y sobrantes. `logistics_manager` y `warehouse_operator` activos pueden crear individualmente; solo Logística puede generar en masa y configurar layouts. El operador conserva consulta, asignación y movimiento de pallets. Los permisos y las referencias se limitan a la empresa; no se admiten altas en depósitos inactivos. La creación individual y la desactivación se serializan con un bloqueo del depósito.

La generación masiva acepta rangos de una letra A–Z o números ascendentes, conserva ceros iniciales, muestra cantidad y ejemplos y solicita confirmación. La acción y la RPC limitan cada operación a 2.000 combinaciones. La RPC transaccional bloquea el depósito y valida su estado y layout; cuenta por separado ubicaciones creadas, coordenadas existentes omitidas y códigos en conflicto rechazados. Los errores inesperados revierten la operación. Los códigos son únicos por empresa y las coordenadas por empresa y depósito, con NULL tratados como iguales.

El catálogo, el selector de destino y la etiqueta QR muestran las coordenadas con los nombres configurados y sin niveles inexistentes. La barra fija permite navegar por las secciones disponibles según el rol; los selectores buscan sin distinguir mayúsculas ni acentos por depósito, pallet o ubicación. El rendimiento de esos selectores con miles de coincidencias todavía no fue medido. La validación de carga conserva la referencia `depósito / código` y muestra debajo las coordenadas con las etiquetas del depósito; si falta el layout conserva la referencia sin inventar etiquetas, y si no hay ubicación indica «Sin ubicación». Inventario conserva la referencia estable sin mostrar etiquetas personalizadas.

**Consultas de Ubicaciones:** la configuración local de Supabase fija `max_rows = 1000`. Para evitar el truncamiento, esta pantalla consulta ubicaciones y pallets por páginas de 500 filas, con orden por código o QR y UUID como desempate. Si falla una página, se informa el error sin presentar una lista incompleta como resultado completo. En una base local aislada se verificaron 1.000, 1.001 y 2.000 ubicaciones sin omisiones ni duplicados en datos estables. La consulta compartida de pallets usada por otras pantallas no se modificó y conserva su límite; corresponde coordinar cualquier cambio con su responsable. Las páginas no forman una instantánea única: cambios simultáneos durante la lectura pueden alterar el conjunto obtenido. Además, la pantalla carga todas las filas y aún no se midió su rendimiento con miles de coincidencias.

## Capacidad y sugerencia de ubicación (TRZ-67)

TRZ-67 ayuda al operador a ubicar un pallet físicamente presente que todavía no tiene ubicación, incluidos los reingresos elegibles. La sugerencia se presenta en «Asignar o cambiar ubicación» y respeta la empresa y el depósito activo del pallet. Los movimientos de pallets ya ubicados conservan el flujo existente y no generan una sugerencia de recepción.

### Configuración y ocupación

- La capacidad es opcional, se expresa en cantidad máxima de pallets y debe ser un entero positivo. `NULL` significa que no se configuró: no significa capacidad infinita ni confirma que exista espacio físico.
- Logística puede definirla al crear una ubicación, editarla o quitarla, tanto en depósitos manuales como ERP. El operador conserva el alta individual sin capacidad y puede consultar ocupación y mover pallets. La base restringe la configuración de capacidad a Logística de la misma empresa; la edición comprueba el valor anterior para detectar cambios concurrentes.
- En la generación masiva, Logística puede indicar una capacidad común para las ubicaciones nuevas. Las ubicaciones omitidas por coordenadas duplicadas conservan su capacidad. Se mantiene el límite de 2.000 combinaciones de TRZ-115.
- Se cuentan solo pallets `in_warehouse` o `assigned` cuyo `current_location_id` corresponde a la ubicación. El mapa se calcula con los pallets paginados de la pantalla, sin una consulta por ubicación ni contador persistido.
- Con capacidad conocida: vacía es 0; disponible es mayor a 0% y menor a 80%; casi completa va de 80% a menos de 100%; completa es 100%; excedida es más de 100%. Se muestra el porcentaje real y la barra se limita visualmente al 100%. Sin capacidad se muestra la cantidad, sin porcentaje ni barra.
- La capacidad es **orientativa, no restrictiva**. Puede reducirse por debajo de la ocupación con advertencia y confirmación, sin cambiar pallets ni historial. Seleccionar manualmente una ubicación completa o excedida muestra una advertencia, pero no bloquea un movimiento válido.

### Sugerencia y confirmación

Entre las ubicaciones del mismo depósito y empresa, se priorizan las que tienen capacidad conocida y espacio, por menor porcentaje de ocupación; el código y luego el UUID resuelven empates. Las ubicaciones completas o excedidas no se sugieren. Si no hay candidatas conocidas disponibles, se propone una sin capacidad configurada con la menor cantidad de pallets, advirtiendo que debe comprobarse físicamente el espacio; los empates usan el mismo orden. Si todas tienen capacidad conocida y están completas, o el depósito no tiene ubicaciones, se informa que no hay sugerencia.

Aceptar solo selecciona el destino: el operador puede elegir otro y debe confirmar para ejecutar la asignación existente. Actualizar datos recalcula la sugerencia y conserva una selección manual válida. La recomendación **no reserva espacio** y la ocupación puede quedar desactualizada por operaciones simultáneas; debe actualizarse y verificarse antes de decidir. No se modificó `assign_pallet_location` ni se agregaron reservas o bloqueos por capacidad.

## Reglas

- Depósito y Logística pueden crear y consultar ubicaciones. Solo `warehouse_operator` activo registra movimientos; Logística consulta el historial. Choferes no acceden al catálogo.
- Se reutilizan `movements` y `traceability_events`: no se crea `pallet_location_events`.
- `current_location_id` es la referencia actual; FK compuesta impide referencias entre empresas. `current_location` conserva una descripción compatible con inventario y trazabilidad existentes.
- Códigos únicos por empresa, normalizados a mayúsculas desde la aplicación. Coordenadas también únicas. No hay edición ni eliminación de ubicaciones: etiquetas y referencias permanecen estables.
- QR: `TRZLOC:<uuid>`. El lector también acepta el código de ubicación. El catálogo muestra código legible, depósito y coordenadas; permite impresión desde el navegador.
- Pallets existentes no requieren migración de datos ni ERP: su texto histórico se conserva hasta la primera asignación explícita.
- Se admiten `in_warehouse` y `assigned`, estados anteriores al despacho. `in_transit` y estados de entrega se rechazan. El trigger de salida elimina la referencia física activa al confirmar el despacho y conserva el historial. El reingreso es un flujo separado de Logística (TRZ-24): devuelve el pallet entregado a `in_warehouse` con motivo auditado; después puede ubicarse otra vez. Ver [pallets y reingreso](persona3-pallets.md).
- RPC atómica: bloquea la fila con `FOR UPDATE`, compara la ubicación esperada por el cliente, valida empresa/rol/estado y escribe ubicación, movimiento y evento. Una confirmación obsoleta devuelve conflicto; requiere actualizar la pantalla. Reasignar al mismo lugar no genera eventos.
- Se retira la edición de ubicación libre del formulario general y su privilegio UPDATE directo. Las escrituras normales de lote, cantidad y asociación de órdenes conservan sus columnas autorizadas.

## Demostración desde la interfaz

1. Usar una empresa con pallets existentes y un operador activo.
2. Como Logística u operador, abrir **Ubicaciones**. Crear `A01` con pasillo `A`, estantería `1`, nivel `1`, posición `1`. Crear `A02` con posición `2`.
3. Abrir **QR / Imprimir** para ver e imprimir la etiqueta. Permitir ventanas emergentes si el navegador las bloquea.
4. Como operador, seleccionar un pallet en depósito, o usar **Escanear pallet** con su etiqueta actual.
5. Seleccionar `A01`, o usar **Escanear ubicación**. Revisar origen/destino y pulsar **Confirmar ubicación**.
6. Comprobar ubicación actual `DEP-01 / A01`. Abrir **Ver ficha e historial**: aparece asignación, usuario y fecha; también aparece en el historial logístico existente.
7. Volver, seleccionar `A02` y confirmar. Deben conservarse ambos movimientos.
8. Como Logística, consultar el mismo pallet. Debe verse el historial y no aparecer confirmación de movimiento.

La cámara requiere localhost o HTTPS y permiso del navegador. La selección manual permite demostrar todo el flujo sin cámara ni ERP.

## Pruebas

`npm test` prueba las reglas de la app y `npm run test:sql`, las de la base. Los tests no sustituyen la lectura de un QR impreso con una cámara real.
