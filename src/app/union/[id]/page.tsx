import { Suspense } from "react";
import StaffBidPage from "@/components/StaffBid";

export default function Page() {
  return (
    <Suspense fallback={<p style={{ padding: 16 }}>Loading…</p>}>
      <StaffBidPage role="union" />
    </Suspense>
  );
}
