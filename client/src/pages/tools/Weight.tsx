import { Link } from "wouter";
import { PageHeader } from "@/components/ks/Layout";
import { WeightCalculator } from "@/features/tools/WeightCalculator";
export default function WeightPage() {
  return (
    <div className="min-h-full">
      <PageHeader
        eyebrow="Field tools"
        title="Steel weight calculator"
        subtitle="Nominal section weights for erection planning. Confirm actual supplier weights before lifting."
        actions={
          <Link
            href="/tools"
            className="inline-flex min-h-12 items-center rounded-md border border-[var(--ks-rule)] px-4 text-sm font-medium"
          >
            All tools
          </Link>
        }
      />
      <div className="p-3 sm:p-6">
        <WeightCalculator />
      </div>
    </div>
  );
}
