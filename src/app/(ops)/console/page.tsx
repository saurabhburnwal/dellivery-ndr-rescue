import { Suspense } from "react";
import { Workspace } from "@/components/ops/Workspace";
import { Notice } from "@/components/ops/ui";

export default function ConversationsPage() {
  return (
    <Suspense fallback={<Notice>Loading workspace…</Notice>}>
      <Workspace />
    </Suspense>
  );
}
