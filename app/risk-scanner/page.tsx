import { Suspense } from "react";
import { RiskScanner } from "@/components/risk-scanner/risk-scanner";

export const dynamic = "force-dynamic";

export default function RiskScannerPage() {
  return (
    <Suspense fallback={null}>
      <RiskScanner />
    </Suspense>
  );
}
