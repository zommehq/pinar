import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, chmod, readFile, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { promisify } from "node:util";
import { describe, expect, test } from "bun:test";

const root = join(import.meta.dir, "..");

const LINUX_RUNNER = "${{ vars.CI_RUNNER || 'ubuntu-latest' }}";
const MACOS_RUNNER = "${{ vars.CI_RUNNER_MACOS || 'macos-latest' }}";
const WINDOWS_RUNNER = "${{ vars.CI_RUNNER_WINDOWS || 'windows-latest' }}";

const SMOKE_MARKER = "<<'PINAR_SMOKE'";
function linuxSmokeSource(workflowText: string) {
  const jobs = Bun.YAML.parse(workflowText).jobs;
  const steps: any[] = jobs["linux"]?.steps ?? [];
  const step = steps.find((item) => (item.run ?? "").includes("/api/health"));
  const run = step?.run ?? "";
  const start = run.indexOf(SMOKE_MARKER);
  if (start === -1) throw new Error("no PINAR_SMOKE supervisor heredoc in the Linux smoke step");
  const bodyStart = start + SMOKE_MARKER.length + 1;
  return run.slice(bodyStart, run.lastIndexOf("PINAR_SMOKE"));
}

describe("Pinar.app release workflow", () => {
  const workflow = readFileSync(join(root, ".github/workflows/release-app.yml"), "utf8");
  test("Linux listener lookup reads the socket inode, not the following reference count", async () => {
    // Kernel-documented /proc/net/tcp columns: uid, unanswered probes, inode,
    // reference count. Distinct values also protect the identical tcp6 shape.
    const source = linuxSmokeSource(workflow);
    const program = `import ast, io, json
module = ast.parse(${JSON.stringify(source)})
function = next(node for node in module.body if isinstance(node, ast.FunctionDef) and node.name == "listening_inodes")
header = "sl local_address rem_address st tx_queue rx_queue tr tm_when retrnsmt uid timeout inode\\n"
tables = {
  "/proc/net/tcp": header + "46: 0100007F:445B 00000000:0000 0A 00000150:00000000 01:00000019 00000000 1000 0 54165785 4 0 25 4 27 3 -1\\n",
  "/proc/net/tcp6": header + "47: 00000000000000000000000001000000:445B 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000 1001 0 54265786 7 0 25 4 27 3 -1\\n",
}
scope = {"open": lambda path: io.StringIO(tables[path])}
exec(compile(ast.Module(body=[function], type_ignores=[]), "<release-listener-lookup>", "exec"), scope)
print(json.dumps(sorted(scope["listening_inodes"](17499))))
`;
    const result = await promisify(execFile)("python3", ["-c", program], { timeout: 10_000 });
    expect(JSON.parse(result.stdout)).toEqual(["54165785", "54265786"]);
  });

  test("extracted smoke preserves failures, reaps exits, and refuses unverifiable cleanup", async () => {
    const source = linuxSmokeSource(workflow);
    const program = `import ast, io, signal, types
module = ast.parse(${JSON.stringify(source)})
module.body = [node for node in module.body if not isinstance(node, ast.Expr)]
namespace = {}
exec(compile(module, "<extracted-supervisor>", "exec"), namespace)
for case in ("mismatch", "missing-pid", "ownership", "health", "identity-missing", "identity-changed", "identity-command-changed", "cleanup-error", "early-exit", "success"):
    state = {"alive": True, "waits": 0, "signals": [], "clock": 0.0, "identity_reads": 0}
    class Child:
        pid = 12345
        returncode = None
        def poll(self):
            if case == "early-exit": state["alive"] = False; self.returncode = 3
            return None if state["alive"] else self.returncode
        def wait(self, timeout):
            assert not state["alive"]
            state["waits"] += 1
            return self.returncode
    child = Child()
    def kill(pid, sig):
        assert pid == child.pid
        if case == "cleanup-error": raise PermissionError("fixture cleanup denied")
        state["signals"].append(sig)
        state["alive"] = False
        child.returncode = -15
    def identity(pid):
        state["identity_reads"] += 1
        if case == "identity-missing": return None
        if case == "identity-changed" and state["identity_reads"] > 1: return ("changed", "command")
        if case == "identity-command-changed" and state["identity_reads"] > 1: return ("start", "changed-command")
        return ("start", "command")
    def sleep(seconds): state["clock"] += seconds
    namespace.update({
        "subprocess": types.SimpleNamespace(Popen=lambda *a, **k: child),
        "os": types.SimpleNamespace(environ={}, makedirs=lambda *a, **k: None, kill=kill,
            path=types.SimpleNamespace(join=lambda *a: "/".join(a), exists=lambda _: case != "missing-pid")),
        "time": types.SimpleNamespace(monotonic=lambda: state["clock"], sleep=sleep),
        "identity_of": identity,
        "pick_port": lambda *_: 19100,
        "socket_owner_matches": lambda *_: case != "ownership",
        "finite_health": lambda *a, **k: {"ok": True, "service": "pinar", "version": "wrong" if case == "health" else "9.9.9"},
        "open": lambda _: io.StringIO("12345" if case in ("ownership", "health", "success") else "999999999"),
    })
    try:
        namespace["smoke"]("fixture", "home", "9.9.9", 19100, 1)
        assert case == "success", case + ": failure became green"
    except SystemExit as error:
        assert case != "success" and error.code == 1, (case, error.code)
    if case in ("identity-missing", "identity-changed", "identity-command-changed", "cleanup-error"):
        assert state["alive"] and state["signals"] == [], (case, state)
    else:
        assert not state["alive"] and state["waits"] == 1, (case, state)
        assert state["signals"] == ([] if case == "early-exit" else [signal.SIGTERM]), (case, state)
    print("transition-proof " + case)
`;
    const result = await promisify(execFile)("python3", ["-c", program], { timeout: 10_000 });
    for (const name of ["mismatch", "missing-pid", "ownership", "health", "identity-missing", "identity-changed", "identity-command-changed", "cleanup-error", "early-exit", "success"]) {
      expect(result.stdout).toContain(`transition-proof ${name}`);
    }
    for (const error of ["does not match launched pid", "never appeared", "was never owned", "never reported service=pinar", "could not record", "exited early with code 3", "fixture cleanup denied"]) {
      expect(result.stderr).toContain(error);
    }
    expect(result.stdout).toContain("cleanup incomplete: surviving owned pid=12345");
  });

  test("smoke failure reaps the actual child and releases its socket", { timeout: 45_000 }, async () => {
    const source = linuxSmokeSource(workflow);
    const run = promisify(execFile);
    const interpreterProbe = `import os, subprocess, sys
if sys.platform == "linux":
    image = os.path.realpath("/proc/self/exe")
elif sys.platform == "darwin":
    image = subprocess.run(["ps", "-p", str(os.getpid()), "-o", "comm="], check=True, capture_output=True, text=True, timeout=5).stdout.strip()
else:
    raise RuntimeError("fixture actual-image probe requires Linux or macOS")
if not os.path.isabs(image) or not os.path.isfile(image) or not os.access(image, os.X_OK):
    raise RuntimeError(f"actual Python image is not executable: {image!r}")
print(image)
`;
    const interpreter = (await run("python3", ["-c", interpreterProbe], { timeout: 10_000 })).stdout.trim();
    // Use the running image, not sys.executable (which may itself be a macOS
    // framework launcher). Verify that direct execution reaches that same image.
    // Production must continue refusing any later command change.
    if (!interpreter.startsWith("/") || /\s/.test(interpreter)) {
      throw new Error(`fixture needs an unambiguous absolute interpreter path: ${interpreter}`);
    }
    const verified = await run(interpreter, ["-c", interpreterProbe], { timeout: 10_000 });
    expect(verified.stdout.trim()).toBe(interpreter);
    const dir = await mkdtemp(join(tmpdir(), "pinar-failure-cleanup-"));
    try {
      const fixture = join(dir, "helper.py");
      await writeFile(fixture, `#!${interpreter}
import os, signal
from http.server import BaseHTTPRequestHandler, HTTPServer
signal.alarm(12)
class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b'{"ok":true,"service":"pinar","version":"wrong"}')
    def log_message(self, *args): pass
server = HTTPServer(("127.0.0.1", int(os.environ["PINAR_PORT"])), Handler)
if os.environ["FAILURE_CASE"] != "missing-pid":
    with open(os.path.join(os.environ["PINAR_HOME"], "server.pid"), "w") as handle:
        handle.write("999999999" if os.environ["FAILURE_CASE"] == "mismatch" else str(os.getpid()))
server.serve_forever()
`);
      await chmod(fixture, 0o755);
      const program = `import ast, os, subprocess, sys, time
module = ast.parse(${JSON.stringify(source)})
module.body = [node for node in module.body if not isinstance(node, ast.Expr) or not isinstance(node.value, ast.Call) or not isinstance(node.value.func, ast.Name) or node.value.func.id != "main"]
# Shorten only smoke's long startup/health deadlines in this extracted harness.
class Deadlines(ast.NodeTransformer):
    def visit_Constant(self, node):
        return ast.copy_location(ast.Constant(2.0), node) if type(node.value) is float and node.value in (60.0, 90.0) else node
for node in module.body:
    if isinstance(node, ast.FunctionDef) and node.name == "smoke": Deadlines().visit(node)
namespace = {}
exec(compile(ast.fix_missing_locations(module), "<extracted-supervisor>", "exec"), namespace)
original_popen = subprocess.Popen
children = []
def launch(*args, **kwargs):
    child = original_popen(*args, **kwargs)
    if args[0][0] == ${JSON.stringify(fixture)}:
        recorded = namespace["identity_of"](child.pid)
        children.append([child, recorded])
        print(f"fixture-launch pid={child.pid} identity={recorded!r}", flush=True)
    return child
subprocess.Popen = launch
for case in ("mismatch", "missing-pid", "health", "ownership"):
    home = os.path.join(${JSON.stringify(dir)}, case)
    os.environ["FAILURE_CASE"] = case
    port = namespace["pick_port"](19100, 100)
    assert port is not None, "no bindable fixture port; check sandbox socket permissions"
    original_owner = namespace["socket_owner_matches"]
    if case == "ownership": namespace["socket_owner_matches"] = lambda *_: False
    try:
        try:
            namespace["smoke"](${JSON.stringify(fixture)}, home, "9.9.9", port, 1)
            raise AssertionError("failure became success: " + case)
        except SystemExit as error:
            assert error.code == 1, (case, error.code)
        child, recorded = children[-1]
        assert child.poll() is not None, f"{case}: ACTUAL owned child {child.pid} survived supervisor refusal"
        with namespace["socket"].socket() as probe:
            assert probe.connect_ex(("127.0.0.1", port)) != 0, f"{case}: socket {port} survived"
        print(f"cleanup-proof case={case} pid={child.pid} exit={child.returncode} port={port} released=true", flush=True)
    finally:
        namespace["socket_owner_matches"] = original_owner
        # Bound even the red regression. Only this harness's recorded child may
        # be signaled, using the production immediate identity checks.
        child, recorded = children[-1]
        if child.poll() is None and recorded is not None:
            namespace["stop_with_identity"](child.pid, recorded, lambda _: child.poll() is None)
        if child.poll() is None:
            # No unverifiable signals; the fixture alarm bounds its lifetime.
            child.wait(timeout=15)
`;
      const result = await promisify(execFile)("python3", ["-c", program], { timeout: 40_000 });
      for (const name of ["mismatch", "missing-pid", "health", "ownership"]) {
        expect(result.stdout).toContain(`cleanup-proof case=${name}`);
      }
      expect(result.stderr).toContain("does not match launched pid");
      expect(result.stderr).toContain("never appeared");
      expect(result.stderr).toContain("never reported service=pinar");
      expect(result.stderr).toContain("was never owned");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  const checkoutV7 = "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1";

  test("builds closed product tags on a macOS runner", () => {
    expect(workflow).toContain("workflow_dispatch:");
    expect(workflow).toContain('tags:\n      - "v*"');
    expect(workflow).toContain(checkoutV7);
    expect(workflow).toContain("bun scripts/release-tag.mjs --github-output");
    expect(workflow).toContain("needs.classify.outputs.kind == 'closed'");
    expect(workflow).toContain("ref: ${{ github.sha }}");
    expect(workflow).toContain("ref: ${{ needs.classify.outputs.tag }}");
    expect(workflow).toContain(`runs-on: ${MACOS_RUNNER}`);
    expect(workflow).toContain("uses: ./.github/actions/setup-hutch");
    expect(workflow).toContain("bun run release:check");
    expect(workflow).toContain("bun run build:tray");
  });

  test("installs pinned, checksum-verified Hutch with no secrets on the step", () => {
    const action = readFileSync(join(root, ".github/actions/setup-hutch/action.yml"), "utf8");
    // Pinned to the version the call sites install today; one file to bump.
    expect(action).toContain('version=0.28.1');
    expect(action).toContain('$version = "0.28.1"');
    // The three artifacts the installer downloads, digest-pinned in the action.
    expect(action).toContain("https://hutch.blackboard.sh/hutch/install.sh");
    expect(action).toContain("https://hutch.blackboard.sh/hutch/install.ps1");
    expect(action).toContain("https://hutch.blackboard.sh/hutch/releases/${version}/manifest.json");
    expect(action).toContain("ac0ad498dfb09d2bc80fc9a6a0254c183cd0f125c83dce32defff65a1cf793e7");
    expect(action).toContain("185cc615d3d1b6e7156c104beb902cce3f4b9f35cb3d14df047586aa432883e7");
    expect(action).toContain("fa4c2026912598dfcfb9a90679a4332b9c7e4acf280aad4b0b9cf277c10173b9");
    // Nothing piped straight into a shell, nothing executed unverified.
    expect(action).not.toMatch(/\|\s*sh(\s|$|-)/);
    expect(action).not.toContain("[scriptblock]::Create");
    expect(action).toContain("sha256sum --check");
    expect(action).toContain("Get-FileHash -Algorithm SHA256");
    // After verification, the installer must be pointed at the verified bytes
    // served from a loopback server — never at the public host.
    expect(action).toContain("http.server");
    expect(action).toMatch(/DASH_ARTIFACTS_BASE_URL="http:\/\/127\.0\.0\.1:\$\{port\}"\s+sh hutch-install\.sh/);
    expect(action).toMatch(/-ArtifactsBaseUrl\s+"http:\/\/127\.0\.0\.1:/);
    expect(action).toContain("127.0.0.1");
    expect(action).toMatch(/\$server_pid|Stop-Process/);
    // The workflows use the action and never the raw installer URL.
    for (const file of ["release-app.yml", "ci.yml"]) {
      const workflow = readFileSync(join(root, ".github/workflows", file), "utf8");
      expect(workflow).not.toContain("hutch/install.sh");
      expect(workflow).not.toContain("hutch/install.ps1");
      expect(workflow).not.toMatch(/hutch\.blackboard\.sh[^\n]*\|\s*sh/);
      expect(workflow).not.toContain("[scriptblock]::Create");
      expect(workflow).toContain("uses: ./.github/actions/setup-hutch");
    }
    // The signing job's Hutch step never carries secret env; the secrets stay
    // on the credentials step in the macOS job only.
    const jobs = Bun.YAML.parse(workflow).jobs;
    const macosSteps: any[] = jobs.macos.steps;
    const hutch = macosSteps.find((step: any) => step.name === "Install Hutch");
    expect(hutch.uses).toBe("./.github/actions/setup-hutch");
    expect(hutch.env).toBeUndefined();
    const windowsSteps: any[] = jobs.windows.steps;
    const windowsHutch = windowsSteps.find((step: any) => step.name === "Install Hutch");
    expect(windowsHutch.uses).toBe("./.github/actions/setup-hutch");
    expect(windowsHutch.env).toBeUndefined();
    const prepare = macosSteps.find((step: any) => step.name === "Prepare Developer ID and notarization credentials");
    expect(prepare.env.APPLE_API_ISSUER).toBe("${{ secrets.APPLE_API_ISSUER }}");
    expect(prepare.env.APPLE_API_KEY).toBe("${{ secrets.APPLE_API_KEY }}");
  });

  test("uses GitHub secrets for signing and notarization", () => {
    for (const secret of [
      "APPLE_CERTIFICATE",
      "APPLE_CERTIFICATE_PASSWORD",
      "APPLE_API_KEY_P8_BASE64",
      "APPLE_API_KEY",
      "APPLE_API_ISSUER",
    ]) {
      expect(workflow).toContain(`secrets.${secret}`);
    }
    expect(workflow).toContain("security create-keychain");
    expect(workflow).toContain("security import");
  });

  test("verifies artifacts before publishing the GitHub release", () => {
    expect(workflow).toContain("xcrun stapler validate");
    expect(workflow).toContain("spctl --assess");
    expect(workflow).toContain("macos-arm64-Pinar.dmg");
    expect(workflow).toContain("stable-macos-arm64-Pinar.app.tar.zst");
    expect(workflow).toContain("stable-macos-arm64-update.json");
    expect(workflow).toContain("gh release create");
    expect(workflow).toContain("--draft");
    expect(workflow).toContain("Publish R2 tray channel and finalize archive");
    expect(workflow).toContain("needs: [classify, macos, windows, linux, legal-sources]");
    expect(workflow).toContain('gh release edit "$RELEASE_TAG" --repo "$GITHUB_REPOSITORY" --draft=false --latest');
  });

  test("builds an unsigned Windows installer on a Windows runner", () => {
    expect(workflow).toContain(`runs-on: ${WINDOWS_RUNNER}`);
    expect(workflow).toContain("uses: ./.github/actions/setup-hutch");
    expect(workflow).toContain("win-x64-Pinar-Setup.zip");
    expect(workflow).not.toContain("win-x64-Pinar-Setup.exe");
    expect(workflow).toContain(".installer/");
    expect(workflow).toContain("Pinar-Setup.exe");
    expect(workflow).toContain("stable-win-x64-Pinar.tar.zst");
    expect(workflow).toContain("stable-win-x64-update.json");
    expect(workflow).toContain("ConvertFrom-Json");
    expect(workflow).toContain('$manifest.version -ne $expectedVersion');
    expect(workflow).not.toContain("signtool");
    expect(workflow).not.toContain("Get-AuthenticodeSignature");
  });

  test("copies the Windows installer after Electrobun packaging", () => {
    const config = readFileSync(join(root, "apps/tray/electrobun.config.ts"), "utf8");
    expect(config).toContain('postPackage: "scripts/post-build.mjs"');
  });

  test("uses variable runners with GitHub-hosted fallbacks", () => {
    const jobs = Bun.YAML.parse(workflow).jobs;
    expect(Object.fromEntries(Object.entries(jobs).map(([name, job]) => [name, (job as any)["runs-on"]]))).toEqual({
      classify: LINUX_RUNNER, "create-release": LINUX_RUNNER, linux: LINUX_RUNNER, macos: MACOS_RUNNER, windows: WINDOWS_RUNNER, finalize: LINUX_RUNNER, "legal-sources": LINUX_RUNNER,
    });
    const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
    expect(ci).toContain(`runs-on: ${LINUX_RUNNER}`);
    expect(ci).toContain(`runs-on: ${WINDOWS_RUNNER}`);
    for (const file of ["design-gate", "edger-artifact", "release-extension"]) {
      expect(readFileSync(join(root, `.github/workflows/${file}.yml`), "utf8")).toContain(`runs-on: ${LINUX_RUNNER}`);
    }
  });

  test("installs a checksum-verified pinned gh before every Linux gh consumer", () => {
    const action = readFileSync(join(root, ".github/actions/setup-gh/action.yml"), "utf8");
    expect(action).toContain("version=2.65.0");
    expect(action).toContain("https://github.com/cli/cli/releases/download/v${version}");
    expect(action).toContain("gh_${version}_checksums.txt");
    expect(action).toContain("gh_${version}_linux_amd64.tar.gz");
    expect(action).toContain("$RUNNER_TEMP/pinar-gh.XXXXXX");
    expect(action).toContain('echo "$dest/gh_${version}_linux_amd64/bin" >> "$GITHUB_PATH"');
    expect(action.indexOf("sha256sum --check")).toBeLessThan(action.indexOf("tar -xzf"));
    const jobs = Bun.YAML.parse(workflow).jobs;
    const extension = Bun.YAML.parse(readFileSync(join(root, ".github/workflows/release-extension.yml"), "utf8")).jobs.release;
    for (const job of [jobs["create-release"], jobs["linux"], jobs.finalize, extension]) {
      const install = job.steps.findIndex((step: any) => step.uses === "./.github/actions/setup-gh");
      const consumer = job.steps.findIndex((step: any) => /\bgh release\b/.test(step.run ?? ""));
      expect(install).toBeGreaterThanOrEqual(0);
      expect(install).toBeLessThan(consumer);
    }
  });

  test("builds and verifies Linux standalone binaries on the Linux runner", () => {
    const jobs = Bun.YAML.parse(workflow).jobs;
    const linux = jobs["linux"];
    expect(linux["runs-on"]).toBe(LINUX_RUNNER);
    expect(linux.needs).toEqual(["classify", "create-release"]);
    expect(linux.if).toBe("needs.classify.outputs.kind == 'closed'");
    const steps: any[] = linux.steps;
    expect(steps.some((step) => typeof step.uses === "string" && step.uses.startsWith("oven-sh/setup-bun") && step.with["bun-version"] === "1.4.0")).toBe(true);
    expect(steps.some((step) => typeof step.uses === "string" && step.uses.startsWith("actions/setup-node") && step.with["node-version"] === 24)).toBe(true);
    const runs = steps.map((step) => step.run ?? "");
    const build = runs.find((run) => run.includes("build:bin"));
    expect(build).toContain("bun run build:bin -- pinar-linux-x64 pinar-linux-arm64");
    // Only the two Linux targets are compiled; no unfiltered five-platform build.
    expect(runs.join("\n").match(/build:bin/g)?.length).toBe(1);
    expect(runs.join("\n")).not.toContain("bun run build:bin\n");
    const smoke = steps.find((step) => (step.run ?? "").includes("/api/health")).run;
    const source = linuxSmokeSource(workflow);
    expect(smoke).toContain('test "$(./dist/bin/pinar-linux-x64 --version)" = "pinar $version"');
    expect(smoke).toContain('mktemp -d "$RUNNER_TEMP/pinar-linux-smoke.XXXXXX"');
    expect(smoke).toContain("trap 'rm -rf \"$home\"' EXIT");
    expect(smoke).toContain(SMOKE_MARKER);
    // No swallowed failures or unverified pid liveness signaling in the shell.
    expect(smoke).not.toContain("|| true");
    expect(workflow).not.toContain('kill -0 "$serve_pid"');
    expect(workflow).not.toContain('wait "$serve_pid"');
    // The supervisor owns the child lifecycle with a recorded process identity.
    expect(source).toContain('env["PINAR_HOME"] = home');
    expect(source).toContain('env["PINAR_PORT"] = str(port)');
    expect(source).toContain("subprocess.Popen([binary, \"serve\"], env=env)");
    expect(source).toContain('ps_field(pid, "lstart")');
    expect(source).toContain('ps_field(pid, "comm")');
    expect(source).toContain("refusing to signal a possibly reused pid");
    expect(source).toContain("start time differs");
    expect(source).toContain("no signal sent");
    // Finite timeouts for the free-port probe and for the health fetch.
    expect(source).toContain("timeout=2.0");
    // Health is bound to the launched instance (pid file matches the launched
    // pid), to socket ownership of the port (launched pid owns the LISTEN socket),
    // and to the expected version, not to any preexisting service.
    expect(source).toContain("int(served) != pid");
    expect(source).toContain("/proc/net/tcp");
    expect(source).toContain('fields[3] == "0A"');
    expect(source).toContain("socket:[");
    expect(source).toContain("-sTCP:LISTEN");
    expect(source).toContain("was never owned by launched pid");
    expect(source).toContain("last.get(\"version\") == expected_version");
    // Stop is awaited and its outcome checked against the allowed exit codes.
    expect(source).toContain("(0, -15, 143)");
    expect(source).toContain("stop did not complete cleanly");
    const upload = steps.find((step) => (step.run ?? "").includes("gh release upload")).run;
    expect(upload).toContain('gh release upload "$RELEASE_TAG" --clobber');
    expect(upload).toContain("dist/bin/pinar-linux-x64");
    expect(upload).toContain("dist/bin/pinar-linux-arm64");
    const installGh = steps.findIndex((step) => step.uses === "./.github/actions/setup-gh");
    const uploadStep = steps.findIndex((step) => (step.run ?? "").includes("gh release upload"));
    expect(installGh).toBeGreaterThanOrEqual(0);
    expect(installGh).toBeLessThan(uploadStep);
  });

  test(
    "supervisor lifecycle with fixture children: normal stop, early failure, identity refusal",
    { timeout: 180_000 },
    async () => {
    const source = linuxSmokeSource(workflow);
    const smokeRun = Bun.YAML.parse(workflow).jobs.linux.steps.find((step: any) => (step.run ?? "").includes(SMOKE_MARKER)).run;
    const invocation = smokeRun.split("\n").find((line: string) => line.includes(SMOKE_MARKER)) ?? "";
    const smokeMode = invocation.match(/python3\s+-\s+(\S+)\s/)?.[1] ?? "";
    expect(smokeMode).toBe("smoke");
    const dir = await mkdtemp(join(tmpdir(), "pinar-supervisor-"));
    try {
      const supervisor = join(dir, "supervisor.py");
      await writeFile(supervisor, source);
      const server = join(dir, "smoke-server.py");
      await writeFile(server, [
        "#!/usr/bin/env python3",
        "import json, os",
        "from http.server import BaseHTTPRequestHandler, HTTPServer",
        "",
        "home, version = os.environ[\"PINAR_HOME\"], os.environ[\"PINAR_FIXTURE_VERSION\"]",
        "",
        "import signal",
        "class Handler(BaseHTTPRequestHandler):",
        "    def do_GET(self):",
        "        if self.path == \"/api/health\":",
        "            body = json.dumps({\"ok\": True, \"runtime\": \"local\", \"service\": \"pinar\", \"version\": version}).encode()",
        "            self.send_response(200)",
        "            self.send_header(\"Content-Type\", \"application/json\")",
        "            self.send_header(\"Content-Length\", str(len(body)))",
        "            self.end_headers()",
        "            self.wfile.write(body)",
        "        else:",
        "            self.send_response(404)",
        "            self.end_headers()",
        "",
        "    def log_message(self, *args):",
        "        pass",
        "",
        "os.makedirs(home, exist_ok=True)",
        "signal.alarm(60)",
        "with open(os.path.join(home, \"server.pid\"), \"w\") as handle:",
        "    handle.write(f\"{os.getpid()}\\n\")",
        "HTTPServer((\"127.0.0.1\", int(os.environ[\"PINAR_PORT\"])), Handler).serve_forever()",
        "",
      ].join("\n"));
      // The fixtures self-expire after 60s, so a failed/timed-out run cannot leave
      // an orphaned listener holding the fixture ports.
      const earlyFail = join(dir, "smoke-die.py");
      await writeFile(earlyFail, "#!/usr/bin/env python3\nimport sys\nsys.exit(3)\n");
      const sleepFixture = join(dir, "smoke-sleep.py");
      await writeFile(sleepFixture, "#!/usr/bin/env python3\nimport time\ntime.sleep(60)\n");
      for (const fixture of [server, earlyFail, sleepFixture]) {
        await chmod(fixture, 0o755);
      }
      const run = promisify(execFile);
      // Fixture ports are discovered dynamically: the machine running the tests may
      // hold arbitrary listeners (including real Pinar services), so no fixed port
      // may be assumed free. Wide, disjoint windows keep the runs from colliding.
      const { createConnection } = await import("node:net");
      const isFree = (port: number) =>
        new Promise<boolean>((resolve) => {
          const probe = createConnection(port, "127.0.0.1", () => {
            probe.destroy();
            resolve(false);
          });
          probe.once("error", () => resolve(true));
        });
      const findFreePort = async (start: number, count: number) => {
        for (let port = start; port < start + count; port++) {
          if (await isFree(port)) return port;
        }
        return null;
      };

      // Normal lifecycle: identity recorded at launch, health tied to the launched
      // instance and the expected version, stop awaited after an identity match.
      const home = await mkdtemp(join(dir, "home-"));
      const normal = await run("python3", [supervisor, smokeMode, server, home, "9.9.9", "18900", "50"], {
        env: { ...process.env, PINAR_FIXTURE_VERSION: "9.9.9" },
        timeout: 90_000,
      });
      expect(normal.stdout).toContain("stop awaited");
      const servedPid = Number((await readFile(join(home, "server.pid"), "utf8")).trim());
      expect(servedPid).toBeGreaterThan(0);
      await expect(run("python3", [supervisor, "identity", String(servedPid)], { timeout: 10_000 })).rejects.toThrow();

      // Early failure is never green: the child exits before the pid file appears.
      const failHome = await mkdtemp(join(dir, "fail-"));
      await expect(
        run("python3", [supervisor, smokeMode, earlyFail, failHome, "9.9.9", "18900", "50"], { timeout: 30_000 }),
      ).rejects.toThrow(/exited early with code 3/);

      // A live child whose recorded identity does not match is refused (no signal
      // is sent) and reported; the child stays alive for the caller to decide.
      const child = spawn("python3", [sleepFixture], { stdio: "ignore" });
      const childExited = new Promise<void>((resolve) => child.once("exit", resolve));
      await once(child, "spawn");
      const identityOut = await run("python3", [supervisor, "identity", String(child.pid)], { timeout: 10_000 });
      const [lstart, comm] = identityOut.stdout.trim().split("|");
      expect(lstart).toBeTruthy();
      // comm is the platform's ps representation (short name on Linux, full path on
      // macOS); the invariant is a non-empty, stable identity.
      expect(comm).toBeTruthy();
      for (const [expectedStart, expectedCommand] of [
        ["WRONG-START-TIME", comm],
        [lstart, "WRONG-COMMAND"],
      ]) {
        const refused = run("python3", [supervisor, "stop", String(child.pid), expectedStart, expectedCommand], { timeout: 30_000 });
        let refusedErr: any = null;
        try {
          await refused;
        } catch (err) {
          refusedErr = err;
        }
        expect(refusedErr).not.toBeNull();
        // Either changed identity component must refuse without signaling.
        expect(refusedErr.stdout).toContain("refusing to signal");
      }
      const stillThere = await run("python3", [supervisor, "identity", String(child.pid)], { timeout: 10_000 });
      expect(stillThere.stdout.trim()).toBe(`${lstart}|${comm}`);
      // The assertion above is the identity guard immediately before the signal:
      // it proves this pid still carries the recorded lstart|comm, and it is a
      // ChildProcess this test spawned. Any mismatch fails the test before the
      // kill, so nothing unverified is ever signaled.
      child.kill("SIGKILL");
      await childExited;

      // A matching identity is stopped with an awaited signal; the child is gone.
      // The exit listener is registered at spawn time so the await cannot race the
      // supervisor's own stop.
      const child2 = spawn("python3", [sleepFixture], { stdio: "ignore" });
      const child2Exited = new Promise<void>((resolve) => child2.once("exit", resolve));
      await once(child2, "spawn");
      const identity2Out = await run("python3", [supervisor, "identity", String(child2.pid)], { timeout: 10_000 });
      const [lstart2, comm2] = identity2Out.stdout.trim().split("|");
      const stopped = await run("python3", [supervisor, "stop", String(child2.pid), lstart2, comm2], { timeout: 30_000 });
      expect(stopped.stdout).toContain("stopped");
      await child2Exited; // parent reaped; the pid will not resolve via ps anymore
      await expect(run("python3", [supervisor, "identity", String(child2.pid)], { timeout: 10_000 })).rejects.toThrow();

      // An absent pid is a refused no-op: nothing is signaled, no error.
      const absent = await run("python3", [supervisor, "stop", "999999999", "x", "y"], { timeout: 10_000 });
      expect(absent.stdout).toContain("no signal sent");

      // A preexisting listener inside the probe range is never adopted: the probe
      // skips it and the smoke only succeeds on a port the launched child owns.
      const prePort = await findFreePort(18950, 50);
      expect(prePort).not.toBeNull();
      const preHome = await mkdtemp(join(dir, "pre-"));
      const pre = spawn("python3", [server], {
        stdio: "ignore",
        env: { ...process.env, PINAR_HOME: preHome, PINAR_PORT: String(prePort!), PINAR_FIXTURE_VERSION: "9.9.9" },
      });
      const preExited = new Promise<void>((resolve) => pre.once("exit", resolve));
      await once(pre, "spawn");
      const preIdentityAtSpawn = await run("python3", [supervisor, "identity", String(pre.pid)], { timeout: 10_000 });
      const preIdentityRecorded = preIdentityAtSpawn.stdout.trim();
      const preListening = await new Promise<boolean>((resolve) => {
        const startedAt = Date.now();
        const attempt = () => {
          const probe = createConnection(prePort!, "127.0.0.1", () => {
            probe.destroy();
            resolve(true);
          });
          probe.once("error", () => {
            if (Date.now() - startedAt > 5000) resolve(false);
            else setTimeout(attempt, 100);
          });
        };
        attempt();
      });
      expect(preListening).toBe(true);
      const skipHome = await mkdtemp(join(dir, "skip-"));
      const skipped = await run("python3", [supervisor, smokeMode, server, skipHome, "9.9.9", String(prePort!), "16"], {
        env: { ...process.env, PINAR_FIXTURE_VERSION: "9.9.9" },
        timeout: 90_000,
      });
      const chosenMatch = skipped.stdout.match(/port=(\d+)/);
      expect(chosenMatch).not.toBeNull();
      // The probe skipped the preexisting listener and picked a later port in the
      // window: the chosen port is the proof the preexisting service was not adopted.
      const chosenPort = Number(chosenMatch![1]);
      expect(chosenPort).toBeGreaterThan(prePort);
      expect(chosenPort).toBeLessThanOrEqual(prePort + 15);
      // `pre` is a ChildProcess this test spawned: re-verify the recorded identity
      // immediately before the signal; on any mismatch, do not signal and leave
      // it to the operator (the fixture's 60s alarm still bounds its lifetime).
      const preIdentityNow = await run("python3", [supervisor, "identity", String(pre.pid)], { timeout: 10_000 });
      if (preIdentityNow.stdout.trim() !== preIdentityRecorded) {
        console.log(`test: pre listener pid ${pre.pid} identity changed since spawn (${preIdentityNow.stdout.trim()} vs ${preIdentityRecorded}); not signaling, left for the operator`);
      } else {
        pre.kill("SIGKILL");
        await preExited;
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("finalize waits for the Linux binaries before publishing the R2 channel", () => {
    const jobs = Bun.YAML.parse(workflow).jobs;
    expect(jobs.finalize.needs).toEqual(["classify", "macos", "windows", "linux", "legal-sources"]);
    const steps: any[] = jobs.finalize.steps;
    const publication = steps.find((step) => (step.run ?? "").includes("bun scripts/publish-release-r2.mjs"));
    expect(publication.run).toContain('gh release download "$RELEASE_TAG"');
    expect(publication.run).toContain('--tag "$RELEASE_TAG" --dir "$assets"');
  });

  test("publishes and verifies R2 before the archive becomes Latest", () => {
    const steps = Bun.YAML.parse(workflow).jobs.finalize.steps;
    const publication = steps.findIndex((step: any) => step.run?.includes("bun scripts/publish-release-r2.mjs"));
    const finalize = steps.findIndex((step: any) => step.run?.includes("gh release edit"));
    expect(publication).toBeGreaterThanOrEqual(0);
    expect(publication).toBeLessThan(finalize);
    const step = steps[publication];
    expect(step.run).toContain("set -euo pipefail");
    expect(step.run.indexOf("gh release download")).toBeLessThan(step.run.indexOf("bun scripts/publish-release-r2.mjs"));
    expect(step.run).toContain('--tag "$RELEASE_TAG" --dir "$assets"');
    expect(step.env.R2_RELEASES_ACCESS_KEY_ID).toBe("${{ secrets.R2_RELEASES_ACCESS_KEY_ID }}");
    expect(step.env.R2_RELEASES_SECRET_ACCESS_KEY).toBe("${{ secrets.R2_RELEASES_SECRET_ACCESS_KEY }}");
    expect(step.env.R2_RELEASES_ENDPOINT).toBe("https://1427e570ac9806fcc2626c20e0d38b3d.r2.cloudflarestorage.com");
    expect(step.env.R2_RELEASES_BUCKET).toBe("pinar-releases");
    expect(step.env.PINAR_RELEASES_PUBLIC_URL).toBe("https://releases.pinar.dev");
  });
});

describe("pre-release native verification", () => {
  const ciText = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
  const jobs = Bun.YAML.parse(ciText).jobs;

  test("runs mandatory Windows fixtures on the existing native runner without publication credentials", () => {
    const windows = jobs["windows-installer"];
    expect(windows["runs-on"]).toBe(WINDOWS_RUNNER);
    // The only way to skip it is the explicit repository switch for an
    // unavailable runner; any other condition would silently drop the gate.
    expect(windows.if).toBe("${{ vars.WINDOWS_RUNNER != 'off' }}");
    expect(windows.env.PINAR_REQUIRE_PWSH).toBe("1");
    const step = windows.steps.find((item: any) => item.run?.includes("scripts/install-powershell.test.ts"));
    expect(step.shell).toBe("pwsh");
    expect(step.run).toContain("Get-Command pwsh -ErrorAction Stop");
    expect(step.run).toContain("bun test --timeout 60000 scripts/install-powershell.test.ts");
    expect(step.run).toContain("if ($LASTEXITCODE -ne 0)");
    expect(ciText).not.toContain("secrets.");
    expect(ciText).not.toContain("gh release");
    expect(ciText).not.toContain("edger:install");
  });

  test("prepares the helper legal materials natively on the Windows runner (PIN-148)", () => {
    const steps: any[] = jobs["windows-installer"].steps;
    const fixtures = steps.findIndex((step: any) => step.run?.includes("scripts/install-powershell.test.ts"));
    const legal = steps.findIndex((step: any) => step.run?.includes("prepare-legal-assets.mjs"));
    expect(fixtures).toBeGreaterThanOrEqual(0);
    expect(legal, "the helper legal preparation step must exist").toBeGreaterThan(fixtures);
    const step = steps[legal];
    expect(step.shell).toBe("pwsh");
    expect(step.run).toContain('$ErrorActionPreference = "Stop"');
    expect(step.run).toContain("bun scripts/prepare-legal-assets.mjs --scope helper");
    expect(step.run).toContain('--dist "$env:RUNNER_TEMP/');
    expect(step.run).toContain('if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }');
  });

  test("the actual CI emitter produces the release supervisor byte-for-byte", async () => {
    const prepare = jobs.test.steps.find((item: any) => item.id === "helper-smoke");
    const dir = await mkdtemp(join(tmpdir(), "pinar-ci-smoke-source-"));
    try {
      const output = join(dir, "output");
      await promisify(execFile)("bash", ["--noprofile", "--norc", "-c", prepare.run], {
        cwd: root,
        env: { ...process.env, RUNNER_TEMP: dir, GITHUB_OUTPUT: output },
      });
      const emitted = (await readFile(output, "utf8")).trim();
      expect(emitted.startsWith(`path=${dir}/`)).toBe(true);
      const path = emitted.slice("path=".length);
      const source = await readFile(path, "utf8");
      const release = readFileSync(join(root, ".github/workflows/release-app.yml"), "utf8");
      expect(source).toBe(linuxSmokeSource(release).trimEnd());
      const smoke = jobs.test.steps.find((item: any) => item.name === "Smoke the native Linux helper");
      expect(smoke.run).toContain('python3 "$PINAR_SMOKE_SCRIPT" smoke');
      expect(smoke.run).toContain("18600 50");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
