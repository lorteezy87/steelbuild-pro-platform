import { Link } from "wouter";
import { PageHeader } from "@/components/ks/Layout";
import { FeetInchCalculator } from "@/features/tools/FeetInchCalculator";
export default function CalculatorPage() {
  return (
    <div className="min-h-full">
      <PageHeader
        eyebrow="Field tools"
        title="Feet-inch calculator"
        subtitle="Lengths, areas, ratios, and right-triangle geometry."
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
        <FeetInchCalculator />
      </div>
    </div>
  );
}
