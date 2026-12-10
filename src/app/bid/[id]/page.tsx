import { Suspense } from "react";
import EmployeeBidPage from "@/components/EmployeeBid";

export default function Page() {
  return (
    <Suspense fallback={<p style={{ padding: 16 }}>Loading…</p>}>
      <EmployeeBidPage />
    </Suspense>
  );
}
