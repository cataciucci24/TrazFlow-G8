"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { Factor } from "@supabase/supabase-js";
import { InlineAlert, SectionHeader } from "@/components/ui/design-system";
import { createClient } from "@/lib/supabase/client";
import { readAuthState } from "@/lib/auth/mfa";

type Setup = { id: string; qr: string; secret: string };

export function SecurityPanel() {
  const router = useRouter();
  const locked = useRef(false);
  const [factors, setFactors] = useState<Factor[]>([]);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [selected, setSelected] = useState("");
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    const { data, error } = await createClient().auth.mfa.listFactors();
    if (error || !data) throw error ?? new Error("Sin factores");
    setFactors(data.all);
    return data.all;
  }, []);
  useEffect(() => {
    let active = true;
    createClient().auth.mfa.listFactors().then(({ data, error }) => {
      if (!active) return;
      if (error || !data) setError("No pudimos consultar tu seguridad. Recargá la página.");
      else setFactors(data.all);
      setLoading(false);
    }).catch(() => { if (active) { setError("No pudimos consultar tu seguridad. Recargá la página."); setLoading(false); } });
    return () => { active = false; };
  }, []);
  const verified = factors.filter(f => f.factor_type === "totp" && f.status === "verified");
  const pendingFactors = factors.filter(f => f.factor_type === "totp" && f.status === "unverified");

  async function run(action: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true; setBusy(true); setError(null); setNotice(null);
    try { await action(); } catch { setError("No pudimos completar la operación. Revisá el código o intentá nuevamente."); }
    finally { locked.current = false; setBusy(false); }
  }
  function start() { void run(async () => {
    const client = createClient();
    const current = await refresh();
    if (current.some(f => f.status === "verified")) throw new Error("Ya existe un factor");
    for (const factor of current.filter(f => f.factor_type === "totp" && f.status === "unverified")) {
      const removed = await client.auth.mfa.unenroll({ factorId: factor.id });
      if (removed.error) throw removed.error;
    }
    const result = await client.auth.mfa.enroll({ factorType: "totp", friendlyName: "Aplicación autenticadora" });
    if (result.error) throw result.error;
    setSetup({ id: result.data.id, qr: result.data.totp.qr_code, secret: result.data.totp.secret });
    setCode("");
  }); }
  function cancel() { void run(async () => {
    if (setup) { const result = await createClient().auth.mfa.unenroll({ factorId: setup.id }); if (result.error) throw result.error; }
    setSetup(null); setCode(""); await refresh(); setNotice("Configuración cancelada.");
  }); }
  function enable() { void run(async () => {
    if (!setup || !/^\d{6}$/.test(code)) throw new Error("Código inválido");
    const client = createClient();
    const challenge = await client.auth.mfa.challenge({ factorId: setup.id });
    if (challenge.error) throw challenge.error;
    const result = await client.auth.mfa.verify({ factorId: setup.id, challengeId: challenge.data.id, code });
    if (result.error) throw result.error;
    const state = await readAuthState(client);
    if (!state || state.aal !== "aal2") throw new Error("Sesión no verificada");
    setSetup(null); setCode(""); await refresh(); setNotice("La verificación en dos pasos está activada."); router.refresh();
  }); }
  function disable() { void run(async () => {
    if (!selected || !/^\d{6}$/.test(code)) throw new Error("Código inválido");
    const client = createClient();
    const challenge = await client.auth.mfa.challenge({ factorId: selected });
    if (challenge.error) throw challenge.error;
    const startTime = performance.now();
    const verification = await client.auth.mfa.verify({ factorId: selected, challengeId: challenge.data.id, code });
    if (verification.error) throw verification.error;
    const state = await readAuthState(client);
    if (!state || state.aal !== "aal2" || performance.now() - startTime >= 300_000) throw new Error("Verificación vencida");
    const result = await client.auth.mfa.unenroll({ factorId: selected });
    if (result.error) throw result.error;
    const refreshed = await client.auth.refreshSession();
    if (refreshed.error) throw refreshed.error;
    setSelected(""); setCode(""); const remaining = await refresh();
    setNotice("Se eliminó el autenticador.");
    if (remaining.some(f => f.status === "verified")) { router.replace("/auth/verify?next=%2Fdashboard%2Fsecurity"); }
    router.refresh();
  }); }

  return <section className="surface space-y-5 p-5 sm:p-6" aria-busy={loading || busy}>
    <SectionHeader title="Aplicación autenticadora" description="Agregá una verificación adicional a tu contraseña." />
    {loading ? <p>Cargando seguridad…</p> : <>
      {notice && <InlineAlert variant="success">{notice}</InlineAlert>}
      {error && <InlineAlert variant="danger">{error}</InlineAlert>}
      {!setup && !selected && <>
        {verified.length ? <><p>La verificación está activada.</p><ul className="space-y-2">{verified.map((f, i) => <li className="flex flex-wrap items-center justify-between gap-3" key={f.id}><span>{f.friendly_name || `Autenticador ${i + 1}`}</span><button type="button" className="button-secondary" disabled={busy} onClick={() => { setSelected(f.id); setCode(""); setError(null); }}>Desactivar</button></li>)}</ul></> : <><p>La verificación en dos pasos no está activada.</p>{pendingFactors.length > 0 && <p className="text-sm text-[var(--ink-2)]">Hay una configuración pendiente. Al comenzar de nuevo se eliminará.</p>}<button type="button" className="button-primary" disabled={busy || factors.some(f => f.status === "verified")} onClick={start}>Activar verificación</button></>}
      </>}
      {setup && <div className="space-y-4"><p>Escaneá este código con tu aplicación o ingresá la clave manualmente.</p>
        {/* El QR es un data URL sensible y no debe enviarse a un optimizador de imágenes. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={setup.qr} alt="Código QR para configurar el autenticador" width={220} height={220} />
        <p className="break-all text-sm">Clave: <code>{setup.secret}</code></p><CodeInput code={code} setCode={setCode} disabled={busy} /><div className="flex flex-wrap gap-3"><button className="button-primary" disabled={busy || code.length !== 6} onClick={enable}>Confirmar activación</button><button className="button-secondary" disabled={busy} onClick={cancel}>Cancelar</button></div></div>}
      {selected && <div className="space-y-4"><p>Para desactivar este método, ingresá un código actual de tu aplicación.</p><CodeInput code={code} setCode={setCode} disabled={busy} /><div className="flex flex-wrap gap-3"><button className="button-primary" disabled={busy || code.length !== 6} onClick={disable}>Confirmar desactivación</button><button className="button-secondary" disabled={busy} onClick={() => { setSelected(""); setCode(""); }}>Cancelar</button></div></div>}
    </>}
  </section>;
}

function CodeInput({ code, setCode, disabled }: { code: string; setCode: (value: string) => void; disabled: boolean }) {
  return <div><label htmlFor="security-code" className="text-sm font-semibold">Código de seis dígitos</label><input id="security-code" className="form-control mt-1" value={code} onChange={e => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" maxLength={6} disabled={disabled} /></div>;
}
