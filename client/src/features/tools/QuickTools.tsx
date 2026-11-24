import { useState } from "react";
import { Link } from "wouter";
import { Calculator, ArrowUpRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { usePrefs } from "@/lib/prefs";
import { FeetInchCalculator } from "./FeetInchCalculator";
import { WeightCalculator } from "./WeightCalculator";
import { useToolState } from "./toolState";
type QuickTab = "length" | "weight";
/** No router changes occur on open/close. The underlying Model/Drawings page
 * stays mounted. Both calculators use their same keyed store on full pages.
 */
export function QuickToolsButton() {
  const { prefs } = usePrefs();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useToolState<QuickTab>(
    "sbp.quickTools.tab",
    () => "length",
    (v): v is QuickTab => v === "length" || v === "weight"
  );
  if (prefs.home.navHidden.includes("/tools")) return null;
  const href = tab === "length" ? "/tools/calculator" : "/tools/weight";
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <SheetTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-12 shrink-0"
              aria-label="Quick tools"
              title="Quick tools"
            >
              <Calculator className="size-5" />
            </Button>
          </SheetTrigger>
        </TooltipTrigger>
        <TooltipContent>Quick tools</TooltipContent>
      </Tooltip>
      <SheetContent
        side="right"
        className="ks-touch flex w-full max-w-full flex-col gap-0 border-l border-[var(--ks-rule)] bg-[var(--ks-paper)] p-0 text-[var(--ks-ink)] sm:max-w-[520px] [&>button:last-child]:top-2 [&>button:last-child]:right-2 [&>button:last-child]:grid [&>button:last-child]:size-12 [&>button:last-child]:place-items-center"
      >
        <SheetHeader className="border-b border-[var(--ks-rule)] px-4 py-4 pr-16">
          <SheetTitle className="text-xl">Quick tools</SheetTitle>
          <SheetDescription>
            Calculate without leaving this screen. Entries stay on this device.
          </SheetDescription>
        </SheetHeader>
        <Tabs
          value={tab}
          onValueChange={v => setTab(v as QuickTab)}
          className="min-h-0 flex-1 gap-0"
        >
          <TabsList className="mx-4 mt-3 grid h-14 w-auto shrink-0 grid-cols-2">
            <TabsTrigger value="length" className="min-h-12">
              Feet-inch
            </TabsTrigger>
            <TabsTrigger value="weight" className="min-h-12">
              Steel weight
            </TabsTrigger>
          </TabsList>
          <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4">
            <TabsContent value="length">
              <FeetInchCalculator compact />
            </TabsContent>
            <TabsContent value="weight">
              <WeightCalculator compact onHandoff={() => setOpen(false)} />
            </TabsContent>
          </div>
        </Tabs>
        <footer className="shrink-0 border-t border-[var(--ks-rule)] p-3">
          <Link
            href={href}
            onClick={() => setOpen(false)}
            className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-md border border-[var(--ks-rule)] text-sm font-medium hover:bg-[var(--ks-selection)]"
          >
            Open full {tab === "length" ? "calculator" : "weight calculator"}
            <ArrowUpRight className="size-4" />
          </Link>
        </footer>
      </SheetContent>
    </Sheet>
  );
}
