import type { Client, Config } from "@libsql/client";
import type { MigrateLibsqlOptions, MigrateLibsqlResult } from "../migrate-libsql.ts";
export type { MigrateLibsqlOptions, MigrateLibsqlResult } from "../migrate-libsql.ts";

export const ENV_GROUPS = [
  "database", "auth", "app", "stripe", "ai", "ai-config",
  "ai-gateway", "storage", "email", "billing",
] as const;
export type VaultGroup = (typeof ENV_GROUPS)[number] | "edger";
export type PrdCommand = "install" | "smoke" | "promote" | "migrate";
/** HTTP call contract; runtime-specific static helpers such as Bun preconnect are not required. */
export type HttpFetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface PrdArgs {
  command: PrdCommand;
  version?: string;
  checkout?: string;
  wslCheckout?: string;
  migrationsDir?: string;
  dryRun: boolean;
  noBuild: boolean;
  cronGuard: boolean;
}

export interface ProductionConfig {
  /** OpenBao node: holds the token file and serves the Bao tunnel. */
  nodeHost: string;
  /** SSH destination of the sqld service node; defaults to nodeHost. */
  sqldNodeHost: string;
  baoAddress: string;
  tokenFile: string;
  baoPort: number;
  sqldPort: number;
  sqldNamespace: string;
  sqldService: string;
  sqldHost: string;
  kubeconfig?: string;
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
  sqld?: { url: string; fetcher: HttpFetcher };
  redact(text: string): string;
  close(): Promise<void>;
}
export interface SessionOptions {
  runner: ProcessRunner;
  fetcher?: HttpFetcher;
  sleep?: (ms: number) => Promise<void>;
  signal?: AbortSignal;
  sqld?: boolean;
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
}
export interface OperationDependencies {
  openSession: (sqld: boolean) => Promise<ProductionSession>;
  runner: ProcessRunner;
  withFiles: WithInstallFiles;
  platform: NodeJS.Platform;
  log: (message: string) => void;
  fetcher?: HttpFetcher;
  signal?: AbortSignal;
  checkRelease?: (checkout: string, version: string) => Promise<string>;
  createClient?: (config: Config) => Promise<Client> | Client;
  migrate?: (client: Client, dir: string, options?: MigrateLibsqlOptions) => Promise<MigrateLibsqlResult>;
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
  createClient?: OperationDependencies["createClient"];
  migrate?: OperationDependencies["migrate"];
}

/** Messages must be controlled text and must never contain raw remote/child output. */
export class PrdError extends Error {
  constructor(message: string, public readonly exitCode = 1) {
    super(message);
    this.name = "PrdError";
  }
}
