import { Suspense } from "react";
import ViewerPage from "@/components/Viewer";

export default function Page() {
  return (
    <Suspense fallback={<p style={{ padding: 16 }}>Loading…</p>}>
      <ViewerPage />
    </Suspense>
  );
}
