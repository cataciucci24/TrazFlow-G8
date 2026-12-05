import { PageHeader } from "@/components/ui/design-system";
import { requireUserProfile } from "@/lib/auth/session";
import { SecurityPanel } from "./security-panel";

export default async function SecurityPage() {
  const profile = await requireUserProfile();
  return <div className="app-page">
    <PageHeader title="Seguridad personal" description="Administrá la verificación de ingreso de tu cuenta." />
    <section className="surface p-5 sm:p-6" aria-labelledby="personal-details-title">
      <h2 id="personal-details-title" className="section-title">Tus datos</h2>
      <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
        <div><dt className="text-[var(--muted)]">Nombre</dt><dd className="mt-1 break-words font-semibold">{profile.name}</dd></div>
        <div><dt className="text-[var(--muted)]">Email</dt><dd className="mt-1 break-all font-semibold">{profile.email}</dd></div>
      </dl>
    </section>
    <SecurityPanel />
  </div>;
}
