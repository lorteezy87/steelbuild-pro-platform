import { IfcAPI, LogLevel } from "web-ifc";
import wasmUrl from "web-ifc/web-ifc.wasm?url";
import { parseIfc } from "./parseIfc";
import { importTransfers } from "./batches";
import type { IfcWorkerResponse } from "./types";
const scope = self as unknown as {
  location: Location;
  onmessage:
    | ((event: MessageEvent<{ file: Blob; importId: number }>) => void)
    | null;
  postMessage(message: IfcWorkerResponse, transfer?: ArrayBuffer[]): void;
};
scope.onmessage = async event => {
  const api = new IfcAPI();
  try {
    scope.postMessage({ progress: { stage: "reading", percent: 0 } });
    const url = new URL(wasmUrl, scope.location.href).href;
    api.SetWasmPath(url.slice(0, url.lastIndexOf("/") + 1), true);
    // Single-thread WASM avoids COOP/COEP requirements and works in hosted Preview and offline local mode.
    await api.Init(() => url, true);
    api.SetLogLevel(LogLevel.LOG_LEVEL_ERROR);
    const bytes = new Uint8Array(await event.data.file.arrayBuffer());
    scope.postMessage({ progress: { stage: "reading", percent: 100 } });
    const result = parseIfc(api, bytes, event.data.importId, progress =>
      scope.postMessage({ progress })
    );
    scope.postMessage({ result }, importTransfers(result));
  } catch (e) {
    scope.postMessage({
      error: (e instanceof Error
        ? e.message
        : "This IFC file could not be read."
      ).slice(0, 500),
    });
  } finally {
    api.Dispose();
  }
};
