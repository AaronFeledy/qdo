export type Env = Readonly<Record<string, string | undefined>>;

export type ShellName = "bash" | "zsh" | "fish";

export type ModelRequest =
  | { readonly kind: "fast" }
  | { readonly kind: "deep" }
  | { readonly kind: "spec"; readonly spec: string };

export interface AskOptions {
  readonly continueSession: boolean;
  readonly session: string | null;
  readonly backend: string | null;
  readonly modelRequest: ModelRequest | null;
  readonly files: readonly string[];
  readonly screen: boolean;
  readonly raw: boolean;
  readonly ask: boolean;
  readonly dryRun: boolean;
  readonly yes: boolean;
  readonly explain: boolean;
  readonly copy: boolean;
  readonly open: boolean;
  readonly mini: boolean;
  readonly debug: boolean;
  readonly help: boolean;
  readonly prompt: string;
}

export interface InitOptions {
  readonly shell: ShellName;
  readonly cmd: string;
  readonly continueCmd: string;
  readonly aliases: boolean;
}

export interface SetupOptions {
  readonly backend: string | null;
  readonly model: string | null;
  readonly force: boolean;
}

export type CliCommand =
  | { readonly kind: "ask"; readonly options: AskOptions }
  | { readonly kind: "init"; readonly options: InitOptions }
  | { readonly kind: "setup"; readonly options: SetupOptions }
  | { readonly kind: "help" }
  | { readonly kind: "version" };

export type ParseCommandResult =
  | { readonly ok: true; readonly command: CliCommand }
  | { readonly ok: false; readonly error: string };

export type ParsedResponse =
  | { readonly kind: "command"; readonly command: string; readonly note: string; readonly danger: string | null }
  | { readonly kind: "answer"; readonly text: string };

export type CommandResponse = Extract<ParsedResponse, { readonly kind: "command" }>;

export type CommandAction =
  | { readonly kind: "answer"; readonly formatted: boolean }
  | { readonly kind: "copy" }
  | { readonly kind: "print"; readonly showNote: boolean }
  | { readonly kind: "execute"; readonly showNote: boolean; readonly showDanger: boolean }
  | {
      readonly kind: "preview";
      readonly dangerous: boolean;
      readonly showNote: boolean;
      readonly showMissing: boolean;
    };

export interface QdoModelsConfig {
  readonly fast?: string;
  readonly deep?: string;
  readonly aliases?: Readonly<Record<string, string>>;
}

export interface QdoConfig {
  readonly backend?: string;
  readonly model?: string;
  readonly models?: QdoModelsConfig;
}

export interface SessionRecord {
  readonly backend: string;
  readonly sessionId: string;
  readonly updatedAt: number;
  readonly cwd: string | null;
}

export interface Palette {
  readonly purple: string;
  readonly cyan: string;
  readonly yellow: string;
  readonly gray: string;
  readonly dim: string;
  readonly bold: string;
  readonly reset: string;
}
