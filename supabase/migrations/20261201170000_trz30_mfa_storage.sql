-- Las políticas permisivas existentes siguen verificando depósito, empresa,
-- chofer y ruta. La restricción se limita al bucket usado por TrazFlow.
create policy trz30_mfa_delivery_receipts on storage.objects
  as restrictive for all to authenticated
  using (bucket_id <> 'delivery-receipts' or (select public.mfa_assurance_satisfied()))
  with check (bucket_id <> 'delivery-receipts' or (select public.mfa_assurance_satisfied()));
