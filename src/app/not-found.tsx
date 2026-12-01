import Link from "next/link";
import { Button } from "@/ui/primitives/button";

export default function NotFound() {
  return (
    <div className="bg-background flex min-h-screen items-center justify-center p-6">
      <div className="border-border bg-card text-foreground flex w-full max-w-md flex-col gap-4 rounded-2xl border p-6 shadow-sm">
        <h1 className="text-lg font-semibold">Not found</h1>
        <p className="text-muted-foreground text-sm">
          That page doesn&rsquo;t exist, or you don&rsquo;t have access to it.
        </p>
        <Button asChild className="self-start">
          <Link href="/">Back to projects</Link>
        </Button>
      </div>
    </div>
  );
}
