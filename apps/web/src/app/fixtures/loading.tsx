import { Skeleton } from "@/components/ui/skeleton";

export default function FixturesLoading() {
  return (
    <main className="mx-auto min-h-screen w-full max-w-5xl px-4 py-8 sm:px-8 sm:py-12">
      <p className="sr-only" role="status">
        กำลังโหลดการแข่งขัน…
      </p>
      <Skeleton className="h-12 w-64" />
      <Skeleton className="mt-6 h-12" />
      <Skeleton className="mt-7 h-24" />
      <Skeleton className="mt-3 h-24" />
    </main>
  );
}
