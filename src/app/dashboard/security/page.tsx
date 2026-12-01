import { PageHeader } from "@/components/ui/design-system";
import { requireUserProfile } from "@/lib/auth/session";
import { SecurityPanel } from "./security-panel";

export default async function SecurityPage() {
  await requireUserProfile();
  return <div className="app-page"><PageHeader title="Seguridad personal" description="Administrá la verificación de ingreso de tu cuenta." /><SecurityPanel /></div>;
}
