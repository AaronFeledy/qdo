import type { Spinner } from "../spinner";
import type { Env, Palette } from "../types";

export interface BackendRunRequest {
  readonly env: Env;
  readonly sessionId: string | null;
  readonly prompt: string;
  readonly contextBlock: string;
  readonly title: string | null;
  readonly model: string | null;
  readonly files: readonly string[];
  readonly debug: boolean;
  readonly interactiveTty: boolean;
  readonly palette: Palette | null;
  readonly spinner: Spinner;
}

export interface BackendTurnResult {
  readonly sessionId: string | null;
  readonly text: string;
  readonly error: string | null;
}

export interface BackendOpenRequest {
  readonly env: Env;
  readonly sessionId: string;
  readonly mini: boolean;
}

export type OpenSessionResult =
  | { readonly ok: true; readonly exitCode: number }
  | { readonly ok: false; readonly error: string };

export interface BackendSetupRequest {
  readonly env: Env;
  readonly model: string | null;
  readonly force: boolean;
}

export type BackendSetupResult =
  | { readonly ok: true; readonly path: string; readonly created: boolean }
  | { readonly ok: false; readonly error: string };

export interface Backend {
  readonly id: string;
  readonly displayName: string;
  isAvailable(env: Env): boolean;
  listModels(env: Env): Promise<readonly string[]>;
  runTurn(request: BackendRunRequest): Promise<BackendTurnResult>;
  promoteAndOpen(request: BackendOpenRequest): Promise<OpenSessionResult>;
  setup(request: BackendSetupRequest): BackendSetupResult;
  cancel(): void;
}
