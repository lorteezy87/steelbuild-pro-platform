import {
  buildBatches,
  buildTransfers,
  type BuildInput,
  type BuildResult,
} from "./buildBatches";

export type BuildResponse = { result: BuildResult } | { error: string };
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<BuildInput>) => void) | null;
  postMessage: (message: BuildResponse, transfer?: ArrayBuffer[]) => void;
};
scope.onmessage = event => {
  try {
    const result = buildBatches(event.data);
    scope.postMessage({ result }, buildTransfers(result));
  } catch (error) {
    scope.postMessage({
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
