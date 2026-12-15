#!/usr/bin/env python3
"""Install locked dependencies via a restricted proxy and run CI without egress."""
import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time
from urllib.parse import urlsplit
from uuid import uuid4

NODE = {
    "22": "docker.io/library/node@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070",
    "24": "docker.io/library/node@sha256:2eff7bfe375e165896a9398f15ec98647a1882909c9fb31fca16dd3e1dfe3624",
}
PG_CALC = "docker.io/library/postgres@sha256:00bc86618629af00d2937fdc5a5d63db3ff8450acf52f0636ec813c7f4902929"
PG_CCEE = "docker.io/library/postgres@sha256:1eff563f6c868b9b433566e9f3cf6e5c79fbd3b95bf70ec7277d376cdbfc50d7"
SHEETJS = "https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz"
SANDBOX = ["--cap-drop", "ALL", "--security-opt", "no-new-privileges"]
RUN_AS = ["--user", f"{os.getuid()}:{os.getgid()}"]
CCEE = {"ccee-dri-lab-market-ci", "ccee-dri-lab-ci"}
CALC_PORTS = {
    "CALCULATION_AUTOFILL_TEST_PG_PORT", "CONTRACT_INDEX_TEST_PG_PORT",
    "EVA_PUBLICATIONS_TEST_PG_PORT", "EVA_CLOSING_TEST_PG_PORT",
    "EVA_TARIFF_TEST_PG_PORT", "EVA_CHANGES_TEST_PG_PORT",
}

def command(*args, **kwargs):
    return subprocess.run(args, check=True, **kwargs)

def mount(source, destination, readonly=False):
    return ["--mount", f"type=bind,source={source},target={destination}" + (",readonly" if readonly else "")]

def environment(values):
    return [item for name, value in values.items() for item in ("-e", f"{name}={value}")]

def verify_lock(path, package, allow_sheetjs):
    lock = json.loads(path.read_text())
    root = lock["packages"][""]
    assert lock["lockfileVersion"] == 3 and not package.get("workspaces")
    def check_override(value):
        if isinstance(value, dict):
            for selector, child in value.items():
                assert re.fullmatch(r"[@a-zA-Z0-9_./-]+", selector), selector
                check_override(child)
        else:
            assert re.fullmatch(r"[0-9xX*^~<>=| +.\-]+", value), value
    check_override(package.get("overrides", {}))
    for field in ("dependencies", "devDependencies", "optionalDependencies", "peerDependencies"):
        declared = package.get(field, {})
        assert declared == root.get(field, {})
        for name, value in declared.items():
            if name == "xlsx":
                assert allow_sheetjs and value == SHEETJS
            else:
                assert re.fullmatch(r"[0-9xX*^~<>=| +.\-]+", value), name
    for name, entry in lock["packages"].items():
        if name:
            resolved = entry.get("resolved", "")
            url = urlsplit(resolved)
            assert name.startswith("node_modules/") and not entry.get("link"), name
            assert re.fullmatch(r"sha512-[A-Za-z0-9+/]{86}==", entry.get("integrity", "")), name
            assert url.scheme == "https" and (
                url.netloc == "registry.npmjs.org"
                or (allow_sheetjs and name == "node_modules/xlsx" and resolved == SHEETJS)
            ), name

def archive(repo, source):
    with tempfile.TemporaryFile() as content:
        command("git", "-C", str(repo), "archive", "HEAD", stdout=content)
        content.seek(0)
        command("tar", "-xf", "-", "-C", str(source), stdin=content)
    for env_file in source.rglob(".env*"):
        if env_file.is_symlink() or env_file.is_file():
            env_file.unlink()

def write_fixture_shim(destination):
    destination.write_text("""#!/bin/sh
set -eu
test "$#" -eq 13
test "$1" = exec
test "$2" = "$ENERGYOS_CCEE_FIXTURE"
test "$3" = psql
shift 3
test "$1 $2 $3 $4 $5 $6 $7 $8" = "-X -qAt -v ON_ERROR_STOP=1 -U postgres -d postgres"
test "$9" = -c
exec psql -h 127.0.0.1 -p 5432 "$@"
""")
    destination.chmod(0o755)

@contextmanager
def npm_runner(image, stage, allow_sheetjs=False):
    network = f"energyos-legacy-npm-{uuid4().hex}"
    proxy = network + "-proxy"
    mode = "npm-sheetjs" if allow_sheetjs else "npm"
    source = Path(__file__).with_name("registry-proxy.cjs").resolve(strict=True)
    proxy_url = "http://registry-proxy:3128"
    npm_env = environment({
        "HOME": "/tmp", "NPM_CONFIG_USERCONFIG": "/tmp/energyos-user.npmrc",
        "NPM_CONFIG_GLOBALCONFIG": "/dev/null", "NPM_CONFIG_REGISTRY": "https://registry.npmjs.org/",
        "NPM_CONFIG_IGNORE_SCRIPTS": "true", "NPM_CONFIG_UPDATE_NOTIFIER": "false",
        "HTTPS_PROXY": proxy_url, "https_proxy": proxy_url, "HTTP_PROXY": proxy_url,
        "http_proxy": proxy_url, "ALL_PROXY": "", "all_proxy": "", "NO_PROXY": "", "no_proxy": "",
    })
    command("docker", "network", "create", "--internal", "--ipv6=false",
            "--opt", "com.docker.network.bridge.gateway_mode_ipv4=isolated", network,
            stdout=subprocess.DEVNULL)
    started = False
    try:
        command("docker", "run", "-d", "--pull", "never", "--name", proxy, "--network", network,
                "--network-alias", "registry-proxy", *SANDBOX, *RUN_AS,
                *mount(source, "/registry-proxy.cjs", readonly=True), image,
                "node", "/registry-proxy.cjs", "--serve", mode, stdout=subprocess.DEVNULL)
        started = True
        command("docker", "network", "connect", "bridge", proxy)
        client = ["docker", "run", "--rm", "--pull", "never", "--network", network,
                  "--dns", "127.0.0.1", *SANDBOX, *RUN_AS]
        command(*client, *mount(source, "/registry-proxy.cjs", readonly=True), image,
                "node", "/registry-proxy.cjs", "--probe", mode)
        yield [*client, *mount(stage, "/deps"), "-w", "/deps", *npm_env, image]
    finally:
        if started:
            command("docker", "rm", "-f", proxy, stdout=subprocess.DEVNULL)
        command("docker", "network", "rm", network, stdout=subprocess.DEVNULL)


def install_locked(image, project, stage, *, allow_sheetjs=False, audit=False):
    stage.mkdir()
    for filename in ("package.json", "package-lock.json"):
        shutil.copyfile(project / filename, stage / filename)
    package = json.loads((stage / "package.json").read_text())
    lock_path = stage / "package-lock.json"
    verify_lock(lock_path, package, allow_sheetjs)
    locked = lock_path.read_bytes()
    with npm_runner(image, stage, allow_sheetjs) as base:
        command(*base, "npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund")
        if audit:
            command(*base, "npm", "audit", "--omit=dev", "--audit-level=low")
    assert lock_path.read_bytes() == locked, "npm ci changed the lockfile"


def install(opts, state, repo):
    state.mkdir(mode=0o700)
    source = state / "src"
    source.mkdir()
    archive(repo, source)
    image = NODE[opts.node]
    command("docker", "pull", image)
    for module in opts.modules:
        project = source / module
        stage = state / (module + "-deps")
        install_locked(image, project, stage, allow_sheetjs=module == "backend")
        if opts.jsdom and module == "frontend":
            locked = json.loads((stage / "package-lock.json").read_text())
            installed = json.loads((stage / "node_modules/jsdom/package.json").read_text())
            assert locked["packages"]["node_modules/jsdom"]["version"] == installed["version"] == "26.1.0"
        shutil.move(stage / "node_modules", project / "node_modules")
    if opts.fixture == "calculation":
        pg = source / ".github/ci/fixtures/calculation-pg"
        assert json.loads((pg / "package.json").read_text())["dependencies"] == {"pg": "8.16.3"}
        install_locked(image, pg, state / "driver", audit=True)
        command("docker", "pull", PG_CALC)
        clear_fixture(state)
        start_fixture(state, PG_CALC, "55484")
    elif opts.fixture == "ccee":
        command("docker", "pull", PG_CCEE)
        write_fixture_shim(state / "docker")
        # Run the existing CCEE Node tests with PostgreSQL's psql. Both base images
        # are pinned Debian Bookworm images, and no Docker socket enters the test.
        donor = command("docker", "create", "--pull", "never", "--network", "none",
                        image, "node", "--version", stdout=subprocess.PIPE, text=True).stdout.strip()
        assert re.fullmatch(r"[a-f0-9]{64}", donor)
        try:
            command("docker", "cp", donor + ":/usr/local/bin/node", str(state / "node"))
        finally:
            command("docker", "rm", "-v", donor)


def start_fixture(state, image, port):
    result = command("docker", "run", "--detach", "--pull", "never", "--network", "none",
                     "--label", "energyos.legacy.pg=" + state.name,
                     "-e", "POSTGRES_HOST_AUTH_METHOD=trust", image,
                     "postgres", "-p", port, "-c", "listen_addresses=127.0.0.1",
                     stdout=subprocess.PIPE, text=True)
    identifier = result.stdout.strip()
    assert re.fullmatch(r"[a-f0-9]{64}", identifier)
    (state / "fixture").write_text(identifier)
    for _ in range(30):
        status = subprocess.run(["docker", "exec", identifier, "pg_isready", "-h", "127.0.0.1",
                                 "-p", port, "-U", "postgres"], stdout=subprocess.DEVNULL).returncode
        if status == 0:
            return identifier
        time.sleep(1)
    raise RuntimeError("PostgreSQL fixture was not ready")

def clear_fixture(state):
    file = state / "fixture"
    if file.is_file():
        identifier = file.read_text().strip()
        assert re.fullmatch(r"[a-f0-9]{64}", identifier)
        label = command("docker", "inspect", "--format", '{{index .Config.Labels "energyos.legacy.pg"}}',
                        identifier, stdout=subprocess.PIPE, text=True).stdout.strip()
        assert label == state.name
        command("docker", "rm", "-f", "-v", identifier)
        file.unlink()

def run(opts, state, repo):
    current = Path.cwd().resolve().relative_to(repo)
    assert not current.parts or current.parts[0] in ("frontend", "backend")
    source = state / "src"
    assert (source / current).is_dir()
    step = Path(opts.step).resolve(strict=True)
    assert step.is_relative_to(Path(os.environ["RUNNER_TEMP"]).resolve())
    image = NODE[opts.node]
    variables = {
        "CI": "true", "HOME": "/tmp", "NEXT_TELEMETRY_DISABLED": "1",
        "NEXT_PUBLIC_API_URL": "https://api.energyos-ci.invalid",
        "NEXT_PUBLIC_SUPABASE_URL": "https://supabase.energyos-ci.invalid",
        "NEXT_PUBLIC_SUPABASE_ANON_KEY": "energyos-ci-placeholder",
    }
    options = []
    network = "none"
    calc_env = {k: os.environ[k] for k in CALC_PORTS if k in os.environ}
    ccee = os.environ.get("ENERGYOS_CCEE_FIXTURE")
    if calc_env:
        assert opts.fixture == "calculation" and all(v == "55484" for v in calc_env.values()) and not ccee
        fixture = (state / "fixture").read_text()
        assert re.fullmatch(r"[a-f0-9]{64}", fixture)
        network = "container:" + fixture
        options += mount(state / "driver", "/tmp/calculation-pg-driver", readonly=True)
        variables.update(calc_env, NODE_PATH="/tmp/calculation-pg-driver/node_modules")
    try:
        if ccee:
            assert opts.fixture == "ccee" and ccee in CCEE and not calc_env
            fixture = start_fixture(state, PG_CCEE, "5432")
            network = "container:" + fixture
            image = PG_CCEE
            options += mount(state / "node", "/usr/local/bin/node", readonly=True)
            options += mount(state / "docker", "/usr/local/bin/docker", readonly=True)
            variables["ENERGYOS_CCEE_FIXTURE"] = ccee
            selector = "CCEE_MARKET_TEST_CONTAINER" if ccee.endswith("-market-ci") else "CCEE_DRI_TEST_CONTAINER"
            variables[selector] = ccee
        args = ["docker", "run", "--rm", "--pull", "never", "--network", network, *SANDBOX, *RUN_AS,
                *mount(source, "/src"), *mount(step, "/legacy-step.sh", readonly=True), *options,
                "-w", str(Path("/src") / current), *environment(variables), "--entrypoint", "bash", image,
                "--noprofile", "--norc", "-eo", "pipefail", "/legacy-step.sh"]
        command(*args)
    finally:
        if ccee and (state / "fixture").exists():
            clear_fixture(state)

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("phase", choices=("prepare", "run", "cleanup"))
    parser.add_argument("--node", choices=NODE, required=True)
    parser.add_argument("--key", required=True)
    parser.add_argument("--modules", nargs="+", choices=("backend", "frontend"))
    parser.add_argument("--fixture", choices=("none", "calculation", "ccee"), default="none")
    parser.add_argument("--jsdom", action="store_true")
    parser.add_argument("--step")
    opts = parser.parse_args()
    assert re.fullmatch(r"[a-z][a-z0-9-]{0,70}", opts.key)
    repo = Path(os.environ["GITHUB_WORKSPACE"]).resolve(strict=True)
    state = Path(os.environ["RUNNER_TEMP"]).resolve(strict=True) / ("energyos-legacy-" + opts.key)
    if opts.phase == "prepare":
        install(opts, state, repo)
    elif opts.phase == "run":
        run(opts, state, repo)
    elif state.exists():
        clear_fixture(state)
        shutil.rmtree(state)

if __name__ == "__main__":
    main()
