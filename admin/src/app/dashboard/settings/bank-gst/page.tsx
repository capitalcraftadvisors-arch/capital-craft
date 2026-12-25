"use client";

// Settings → Bank & GST (0171): the EPC's GSTR-3B returns (each read on upload for its period
// and taxable value, as the Capital Craft team's are) and its last 12 months' bank statements.
// Asked here, any time, instead of in onboarding (25/12/2026); the Capital Craft team sees
// them on the EPC's profile. The Owner's and Admins' (the Settings rule; the database's too).

import FileUpload from "@/components/FileUpload";
import GstR3bSection from "@/components/GstR3bSection";
import { Card } from "@/components/partner/SettingsKit";
import { getBusiness } from "@/lib/auth";

export default function BankGstSettings() {
  const id = getBusiness()?.id;
  if (!id) return null;
  return (
    <>
      <Card title="GSTR-3B returns">
        <GstR3bSection businessId={id} epc />
      </Card>
      <Card title="Bank statements">
        <FileUpload businessId={id} table="epc_documents" category="bank_statement" maxFiles={Infinity} uploadedBy="epc" dedupe
          label="Last 12 months’ bank statements" hint="One file or as many as you need. Duplicate files are skipped automatically."
          uploadHint="PDF or image" />
      </Card>
    </>
  );
}
