# Roles de TrazFlow

Cada persona tiene un rol y pertenece a una sola empresa. El destinatario de una orden no tiene cuenta.

| Rol | Nombre en el código | Qué puede hacer |
| --- | --- | --- |
| Responsable logístico | `logistics_manager` | Gestionar órdenes, pallets, lotes y depósitos; crear ubicaciones; contar inventario; asignar choferes; reingresar pallets; importar stock; aprobar accesos; configurar el ERP y el plan; consultar alertas, historial y pronósticos. |
| Operador de depósito | `warehouse_operator` | Armar, ubicar y validar pallets; confirmar despachos; crear ubicaciones; contar inventario y consultar el historial de pallets. |
| Chofer | `driver_operator` | Ver las entregas que tiene asignadas, escanear pallets, registrar diferencias, consultar el remito y subirlo firmado. |

## Permisos

- La base controla empresa, rol y accesos revocados. No depende solo de lo que muestra la pantalla.
- Solo el operador de depósito puede mover un pallet de ubicación.
- Solo logística puede asignar choferes y registrar reingresos.
- Un chofer ve únicamente sus órdenes.
- Al revocar un acceso, la persona deja de entrar, pero su historial se conserva.

## Registro

Una persona puede pedir el rol de operador de depósito o chofer, y logística aprueba o rechaza. Quien da de alta una
empresa queda como su responsable logístico. Ver [registro y accesos](onboarding.md).

## De la orden a la entrega

1. Logística asigna un chofer a la orden.
2. Depósito valida los pallets y confirma el despacho. La orden queda en tránsito.
3. El chofer escanea los pallets y registra el resultado.
4. La orden termina como entregada o entregada con diferencias. Si hay diferencias, logística las ve en la orden.

Ver [entregas y viajes](entregas-y-viajes.md).
