import { can } from "@mibia/core";
import { requireUser } from "@/lib/auth";
import { getClientOr404 } from "@/lib/clients";
import { BrandForm, type BrandColor } from "./brand-form";
import { VisualLibrary } from "./visual-library";

export default async function BrandPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser("client.read");
  const client = await getClientOr404(user, id);
  const b = client.brand;
  return (
    <div className="space-y-10">
    <BrandForm
      clientId={client.id}
      canEdit={can(user.role, "brand.write")}
      defaults={{
        colors: (Array.isArray(b?.colors) ? b.colors : []) as unknown as BrandColor[],
        primaryFont: b?.primaryFont ?? "",
        secondaryFont: b?.secondaryFont ?? "",
        graphicStyle: b?.graphicStyle ?? "",
        photographicStyle: b?.photographicStyle ?? "",
        visualGuidelines: b?.visualGuidelines ?? "",
      }}
    />
    <VisualLibrary clientId={client.id} canEdit={can(user.role, "asset.write")} />
    </div>
  );
}
