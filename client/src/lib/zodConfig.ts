import { z } from "zod";

// zod compiles validators with `new Function` when the browser allows it, and probes for that on first use.
// Both are refused (and reported) under a Content-Security-Policy without 'unsafe-eval'. The interpreted path
// gives identical results; the app's forms are far too small for the difference to show.
// Imported first in main.tsx so it applies before any schema is used.
z.config({ jitless: true });
