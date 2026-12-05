import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Home, SearchX } from "lucide-react";
import { useEffect } from "react";
import { useLocation } from "wouter";

// Hosting answers this path with HTTP 404 while still serving the app.
const NOT_FOUND_PATH = "/404";

// Render for unknown routes and for items the server confirmed missing (e.g. `/page/:id`).
// The redirect is irreversible: never render while loading, on other errors, or before auth resolves.
export default function NotFound() {
  const [, setLocation] = useLocation();

  useEffect(() => {
    const robots = document.createElement("meta");
    robots.name = "robots";
    robots.content = "noindex";
    document.head.appendChild(robots);

    // Full-page navigation: a client-side route change sends no request, so no 404 status.
    if (window.location.pathname.replace(/\/$/, "") !== NOT_FOUND_PATH) {
      window.location.replace(NOT_FOUND_PATH);
    }

    return () => robots.remove();
  }, []);

  const handleGoHome = () => {
    setLocation("/");
  };

  return (
    <div className="flex min-h-screen w-full items-center justify-center bg-[var(--ks-bone)] p-4">
      <Card className="w-full max-w-md border border-[var(--ks-rule)] bg-[var(--ks-paper)] shadow-none">
        <CardContent className="py-8 text-center">
          <SearchX
            aria-hidden
            className="mx-auto mb-4 size-8 text-[var(--ks-muted)]"
          />
          <h1 className="mb-2 text-xl font-semibold text-[var(--ks-ink)]">
            Page not found
          </h1>
          <p className="mb-6 text-sm leading-relaxed text-[var(--ks-muted)]">
            This address does not match a page. It may have been moved or
            deleted. Go to the portfolio to find the job or record.
          </p>
          <Button onClick={handleGoHome}>
            <Home className="size-4" />
            Go to portfolio
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
