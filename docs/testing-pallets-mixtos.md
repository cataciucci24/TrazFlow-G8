# Pruebas de pallets mixtos

```sh
npm ci
npx playwright install chromium
npm run test:e2e:pallets
```

La prueba usa datos simulados: no necesita Docker ni se conecta a la nube. Los puertos `3100` y `54329` tienen que
estar libres.

## Qué comprueba

- Armar un pallet con dos productos y un solo QR.
- Detectar diferencias antes del despacho y bloquearlo.
- Despachar, recibir y registrar diferencias por ítem.
- Reingresar el pallet con un motivo, sin borrar su historial.
- Volver a usarlo en otra orden.

## Qué no comprueba

No prueba PostgreSQL, permisos, separación entre empresas ni operaciones simultáneas. Para la base, usá
`npm run test:sql`, con Supabase local iniciado. El escenario está en `scripts/e2e-pallets-scenario.mjs`.
