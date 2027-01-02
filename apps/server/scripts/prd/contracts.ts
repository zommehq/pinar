export const ENV_GROUPS = [
  "database", "auth", "app", "stripe", "ai", "ai-config",
  "ai-gateway", "storage", "email", "billing",
] as const;
/** The EdgeR control-plane key group, per environment. */
export const EDGER_KEY_GROUPS: Record<PrdEnvName, VaultGroup> = {
  production: "edger-workerd",
  staging: "edger-workerd-stg",
};
export type VaultGroup = (typeof ENV_GROUPS)[number] | "edger-workerd" | "edger-workerd-stg";
export type PrdCommand = "install" | "smoke" | "promote";
export type PrdEnvName = "production" | "staging";
/** HTTP call contract; runtime-specific static helpers such as Bun preconnect are not required. */
export type HttpFetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface PrdArgs {
  command: PrdCommand;
  env: PrdEnvName;
  version?: string;
  expect?: string;
  checkout?: string;
  wslCheckout?: string;
  dryRun: boolean;
  noBuild: boolean;
  cronGuard: boolean;
  stagingChecked: boolean;
}

export interface ProductionConfig {
  /** OpenBao node: holds the token file and serves the Bao tunnel. */
  nodeHost: string;
  baoAddress: string;
  tokenFile: string;
  baoPort: number;
  wslDistro?: string;
}

export interface ProcessSpec {
  command: string;
  args: string[];
  cwd?: string;
  stdin?: string;
  timeoutMs: number;
  signal?: AbortSignal;
}
export interface ProcessResult {
  code: number;
  stdout: string;
  stderr: string;
}
export interface ManagedProcess {
  result: Promise<ProcessResult>;
  stop(): Promise<void>;
}
export interface ProcessRunner {
  run(spec: ProcessSpec): Promise<ProcessResult>;
  start(spec: ProcessSpec): ManagedProcess;
}

export interface ProductionSession {
  config: ProductionConfig;
  kv(group: VaultGroup): Promise<Record<string, unknown>>;
  redact(text: string): string;
  close(): Promise<void>;
}
export interface SessionOptions {
  runner: ProcessRunner;
  fetcher?: HttpFetcher;
  sleep?: (ms: number) => Promise<void>;
  signal?: AbortSignal;
}

export interface InstallSecrets {
  env: Record<string, string>;
  apiKey: string;
}
export interface InstallFiles {
  envFile: string;
  apiKeyFile: string;
}
export type WithInstallFiles = (
  material: InstallSecrets,
  use: (files: InstallFiles) => Promise<void>,
) => Promise<void>;

export interface InstallPayload extends InstallSecrets {
  version: string;
  checkout: string;
  expectedCommit: string;
  edgerUrl: string;
  noBuild: boolean;
  envName: PrdEnvName;
}
export interface OperationDependencies {
  openSession: () => Promise<ProductionSession>;
  runner: ProcessRunner;
  withFiles: WithInstallFiles;
  platform: NodeJS.Platform;
  log: (message: string) => void;
  fetcher?: HttpFetcher;
  signal?: AbortSignal;
  checkRelease?: (checkout: string, version: string) => Promise<string>;
  /** Injectable wait for the promote health wait; defaults to a real timer. */
  sleep?: (ms: number) => Promise<void>;
  /** Injectable clock for the promote health wait; defaults to Date.now. */
  now?: () => number;
}

export interface ReceiverDependencies {
  runner: ProcessRunner;
  withFiles: WithInstallFiles;
  platform: NodeJS.Platform;
  signal?: AbortSignal;
  checkRelease?: (checkout: string, version: string) => Promise<string>;
  log?: (message: string) => void;
}

export type ParsedPrdArgs = PrdArgs | { help: true };
export interface CliDependencies {
  env?: NodeJS.ProcessEnv;
  log?: (message: string) => void;
  error?: (message: string) => void;
  platform?: NodeJS.Platform;
  runner?: ProcessRunner;
  withFiles?: WithInstallFiles;
  openSession?: OperationDependencies["openSession"];
  fetcher?: HttpFetcher;
  signal?: AbortSignal;
  checkRelease?: OperationDependencies["checkRelease"];
  sleep?: OperationDependencies["sleep"];
  now?: OperationDependencies["now"];
}

/** Messages must be controlled text and must never contain raw remote/child output. */
export class PrdError extends Error {
  constructor(message: string, public readonly exitCode = 1) {
    super(message);
    this.name = "PrdError";
  }
}
