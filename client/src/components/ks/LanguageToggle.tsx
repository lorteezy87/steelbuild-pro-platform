import { Languages } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePrefs } from "@/lib/prefs";

/**
 * One tap between English and Spanish, where the field works. Saved as the person's language setting.
 * Each label is written in its own language so a person who reads only that one can find it.
 */
export function LanguageToggle() {
  const { prefs, update } = usePrefs();
  const es = prefs.formats.language === "es";
  return (
    <Button
      size="sm"
      variant="outline"
      lang={es ? "en" : "es"}
      onClick={() => void update({ formats: { language: es ? "en" : "es" } })}
    >
      <Languages aria-hidden className="size-4" />
      {es ? "English" : "Español"}
    </Button>
  );
}
