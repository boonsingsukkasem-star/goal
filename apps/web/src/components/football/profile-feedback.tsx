import { StatePanel } from "@/components/shared/state-panel";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { FootballProfilePage } from "./profile-shell";

export function ProfileFailure({ title, retry }: { title: string; retry?: () => void }) {
  return (
    <FootballProfilePage>
      <StatePanel
        className="mt-6 min-h-64"
        title={title}
        description={retry ? "กรุณาลองโหลดข้อมูลอีกครั้ง" : "กลับไปค้นหารายการอื่นได้ที่ Explore"}
        action={retry ? <Button onClick={retry}>ลองใหม่</Button> : undefined}
      />
    </FootballProfilePage>
  );
}

export function ProfileLoading() {
  return (
    <FootballProfilePage>
      <div role="status" className="mt-6 space-y-5">
        <span className="sr-only">กำลังโหลดโปรไฟล์…</span>
        <Skeleton className="h-64" />
        <Skeleton className="h-28" />
      </div>
    </FootballProfilePage>
  );
}
