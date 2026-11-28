#!/bin/sh
# Pinar installer.
#
# Contract (PIN-88):
#   * Official base is https://releases.pinar.dev/tray. PINAR_RELEASES_URL may
#     override it for test or custom channels and MUST be HTTPS.
#   * PINAR_REF selects the channel: "latest" (default) or a closed vX.Y.Z.
#     Anything else is rejected before any download.
#   * Downloads <base>/<ref>/install-manifest.txt ONCE into a private fresh
#     tempdir and parses it strictly:
#       line 1:  version vX.Y.Z
#       then 4 entries in sorted order, each "<sha256>  <basename>":
#         macos-arm64-Pinar.dmg, pinar-linux-arm64, pinar-linux-x64,
#         win-x64-Pinar-Setup.zip (64 lowercase hex, two spaces, no CR).
#   * Fetches the selected artifact from <base>/<manifest version>/<name>
#     (the immutable versioned prefix; nothing mutable is fetched twice).
#   * sha256 is checked BEFORE any chmod/open/execute or replacement of an
#     existing install. On download failure or hash mismatch the existing
#     install, data, shell profile and hooks are left untouched.
#   * The hash is integrity against the HTTPS official origin, not an
#     independent publisher signature.
#   * PINAR_HOME is the install prefix on Linux only (default $HOME/.pinar).
#     The verified DMG is retained as a unique download under the user's
#     Downloads and opened there (the OS launcher is asynchronous, so the
#     image must outlive the script); the private temp workspace is still
#     cleaned. Windows uses install.ps1.
#   * The legacy standalone channel and PINAR_BASE_URL are retired and no
#     longer honored.
#   * The Linux helper requires a glibc system (musl/Alpine unsupported);
#     known musl systems are refused by a preflight.
set -eu
LC_ALL=C
export LC_ALL

max_download_bytes=2147483648 # 2 GiB; curl supports --max-filesize, wget does not

ref="${PINAR_REF:-latest}"
releases_url="${PINAR_RELEASES_URL:-https://releases.pinar.dev/tray}"
workdir=""
staging=""

die() {
  echo "pinar: $1" >&2
  exit 1
}

cleanup() {
  # Only this installer's own unique tempdir (and its staging file) are
  # removed.
  if [ -n "$workdir" ] && [ -d "$workdir" ]; then
    rm -rf -- "$workdir" 2>/dev/null || :
  fi
  if [ -n "$staging" ]; then
    rm -f -- "$staging" 2>/dev/null || :
  fi
}
trap cleanup EXIT

# strict closed semver vX.Y.Z: digits only, no leading zeros, no prerelease
strict_version_ok() {
  case "$1" in
    v[0-9]*) ;;
    *) return 1 ;;
  esac
  ver="${1#v}"
  major="${ver%%.*}"
  case "$ver" in
    *.*) ver="${ver#*.}" ;;
    *) return 1 ;;
  esac
  minor="${ver%%.*}"
  case "$ver" in
    *.*) ver="${ver#*.}" ;;
    *) return 1 ;;
  esac
  patch="$ver"
  for seg in "$major" "$minor" "$patch"; do
    case "$seg" in
      '' | *[!0-9]*) return 1 ;;
    esac
    case "$seg" in
      0*) [ "$seg" = "0" ] || return 1 ;;
    esac
  done
  return 0
}

is_hex64() {
  case "$1" in
    '' | *[!0-9a-f]*) return 1 ;;
  esac
  [ "${#1}" -eq 64 ]
}

# Reject before any download: channel and base must be well-formed.
case "$ref" in
  latest) ;;
  *) strict_version_ok "$ref" || die "PINAR_REF must be 'latest' or a closed vX.Y.Z" ;;
esac

releases_url="${releases_url%/}"
case "$releases_url" in
  https://*) ;;
  *) die "PINAR_RELEASES_URL must be an HTTPS URL" ;;
esac

# Reject unsupported platforms/architectures before any fetch.
os="$(uname -s)" || die "uname is required"
arch="$(uname -m)" || die "uname is required"
case "$os" in
  Darwin)
    case "$arch" in
      arm64 | aarch64) artifact="macos-arm64-Pinar.dmg" ;;
      x86_64) die "the desktop download requires Apple silicon" ;;
      *) die "unsupported architecture $arch on macOS" ;;
    esac
    ;;
  Linux)
    case "$arch" in
      x86_64) artifact="pinar-linux-x64" ;;
      arm64 | aarch64) artifact="pinar-linux-arm64" ;;
      *) die "unsupported architecture $arch on Linux" ;;
    esac
    ;;
  *)
    die "unsupported OS $os. Use install.ps1 for Windows."
    ;;
esac

if command -v curl >/dev/null 2>&1; then
  fetch_file() {
    # --max-filesize bounds the response when the server declares a length.
    curl -fsSL --max-filesize "$max_download_bytes" "$1" -o "$2"
  }
elif command -v wget >/dev/null 2>&1; then
  fetch_file() { wget -q -O "$2" "$1"; }
else
  die "need curl or wget to download the installer"
fi

if command -v sha256sum >/dev/null 2>&1; then
  sha256_of() {
    line="$(sha256sum "$1")" || return 1
    printf '%s' "${line%% *}"
  }
elif command -v shasum >/dev/null 2>&1; then
  sha256_of() {
    line="$(shasum -a 256 "$1")" || return 1
    printf '%s' "${line%% *}"
  }
else
  die "need sha256sum or shasum to verify the download"
fi

manifest_version=""
h_dmg=""
h_larm=""
h_lx64=""
h_win=""

manifest_fail() {
  die "install-manifest.txt is invalid: $1"
}

parse_manifest() {
  file="$1"
  [ -s "$file" ] || manifest_fail "empty"
  # LF-only printable text: no CR, no NUL or other binary bytes.
  cr_count="$(LC_ALL=C tr -cd '\r' < "$file" | wc -c)"
  [ "$cr_count" -eq 0 ] || manifest_fail "CR bytes"
  stray_count="$(LC_ALL=C tr -d '[:print:][:space:]' < "$file" | wc -c)"
  [ "$stray_count" -eq 0 ] || manifest_fail "binary bytes"
  line_no=0
  while IFS= read -r line || [ -n "$line" ]; do
    line_no=$((line_no + 1))
    [ "$line_no" -le 5 ] || manifest_fail "more than 5 lines"
    if [ "$line_no" -eq 1 ]; then
      case "$line" in
        "version "*) ver_part="${line#version }" ;;
        *) manifest_fail "line 1 must be 'version vX.Y.Z'" ;;
      esac
      strict_version_ok "$ver_part" || manifest_fail "line 1 must be 'version vX.Y.Z'"
      manifest_version="$ver_part"
      continue
    fi
    case "$line_no" in
      2) want="macos-arm64-Pinar.dmg" ;;
      3) want="pinar-linux-arm64" ;;
      4) want="pinar-linux-x64" ;;
      5) want="win-x64-Pinar-Setup.zip" ;;
    esac
    # "<64 lowercase hex>  <basename>": exactly two spaces, exact names in
    # sorted order. Any missing, duplicate, unknown or traversal entry (or a
    # trailing injected line) fails the checks below.
    entry_hash="${line%%  *}"
    entry_name="${line#*  }"
    [ "$entry_name" = "$want" ] || manifest_fail "line $line_no must name '$want'"
    is_hex64 "$entry_hash" || manifest_fail "line $line_no hash must be 64 lowercase hex"
    case "$line_no" in
      2) h_dmg="$entry_hash" ;;
      3) h_larm="$entry_hash" ;;
      4) h_lx64="$entry_hash" ;;
      5) h_win="$entry_hash" ;;
    esac
  done < "$file"
  [ "$line_no" -eq 5 ] || manifest_fail "expected 5 lines, got $line_no"
}

# Private fresh tempdir; removed by the EXIT trap (only this installer's own
# directory).
if ! workdir="$(mktemp -d "${TMPDIR:-/tmp}/pinar-install.XXXXXX" 2>/dev/null)"; then
  die "could not create a private tempdir"
fi

manifest="${workdir}/install-manifest.txt"
echo "⚡ Downloading install manifest (${ref})..." >&2
if ! fetch_file "${releases_url}/${ref}/install-manifest.txt" "$manifest"; then
  die "could not download install-manifest.txt from ${releases_url}/${ref}/"
fi
parse_manifest "$manifest"
if [ "$ref" != "latest" ] && [ "$manifest_version" != "$ref" ]; then
  die "manifest version ${manifest_version} does not match PINAR_REF ${ref}"
fi

case "$artifact" in
  macos-arm64-Pinar.dmg) expected_hash="$h_dmg" ;;
  pinar-linux-arm64) expected_hash="$h_larm" ;;
  pinar-linux-x64) expected_hash="$h_lx64" ;;
  *) die "internal: unknown artifact $artifact" ;;
esac

# The artifact comes from the immutable versioned prefix named by the
# manifest, never from latest/ a second time.
downloaded="${workdir}/${artifact}"
echo "⚡ Downloading ${artifact} (${manifest_version})..." >&2
if ! fetch_file "${releases_url}/${manifest_version}/${artifact}" "$downloaded"; then
  die "could not download ${artifact} from ${releases_url}/${manifest_version}/"
fi

actual_hash="$(sha256_of "$downloaded")" || die "could not compute the sha256 of ${artifact}"
# Verified BEFORE any chmod/open/execute or replacement of an existing
# install: on mismatch nothing below ever runs.
[ "$actual_hash" = "$expected_hash" ] || die "sha256 mismatch for ${artifact}; nothing was installed"

if [ "$os" = Darwin ]; then
  # The OS disk-image launcher is asynchronous: it returns before the image
  # is finished mounting, so the verified DMG must outlive this script. The
  # DMG is retained as the intended download output under the user's
  # Downloads (a unique name, so an existing download is never overwritten)
  # and the retained copy is what gets opened. The private temp workspace is
  # still cleaned by the EXIT trap.
  downloads_dir="${HOME}/Downloads"
  if ! mkdir -p -- "$downloads_dir" 2>/dev/null; then
    downloads_dir="$HOME"
  fi
  retained="${downloads_dir}/${artifact}"
  n=1
  while [ -e "$retained" ]; do
    retained="${downloads_dir}/${artifact%.*}-$$-${n}.${artifact#*.}"
    n=$((n + 1))
    [ "$n" -le 100 ] || die "could not find a free download name in ${downloads_dir}"
  done
  if ! mv -f -- "$downloaded" "$retained"; then
    die "could not move the verified disk image to ${downloads_dir}"
  fi
  echo "✅ Pinar.app disk image saved at: ${retained}" >&2
  if ! open "$retained"; then
    die "could not open the disk image; open it manually: ${retained}"
  fi
  echo "✅ Open the disk image and drag Pinar.app to ~/Applications." >&2
  echo "The menu-bar app starts the local server. Shots stay in ${HOME}/.pinar/shots." >&2
  exit 0
fi

# Linux: glibc only (musl/Alpine unsupported). Best-effort preflight: known
# musl systems are refused before any download.
if command -v ldd >/dev/null 2>&1; then
  if ldd --version 2>&1 | grep -q "musl"; then
    die "musl libc detected; the Linux helper requires glibc (Alpine/musl unsupported)"
  fi
fi
for musl_loader in /lib/ld-musl-*.so* /usr/lib/ld-musl-*.so*; do
  if [ -e "$musl_loader" ]; then
    die "musl loader found (${musl_loader}); the Linux helper requires glibc"
  fi
done

prefix="${PINAR_HOME:-$HOME/.pinar}"

# Fail closed on control characters in the effective install prefix: they
# would let the profile marker or path span lines and inject commands into
# the shell profile. Spaces, quotes, $ and backticks are fine (the prefix is
# single-quoted below).
case "$prefix" in
  *[[:cntrl:]]*)
    die "the install prefix contains control characters; use a plain path (PINAR_HOME)"
    ;;
esac

bin_dir="${prefix}/bin"
mkdir -p -- "$bin_dir" "${prefix}/shots"

# All paths here are absolute, so no `--` separator is needed (BSD chmod
# rejects it).
chmod +x "$downloaded"

if [ -e "${bin_dir}/pinar" ] && [ ! -f "${bin_dir}/pinar" ]; then
  die "refusing to replace the non-file at ${bin_dir}/pinar"
fi

# Atomic install from the verified staging file: stage into the destination
# directory (same filesystem) and rename over the old helper. Any failure
# before the rename leaves the working helper, data and hooks untouched.
staging="${bin_dir}/.pinar.new.$$"
if ! cp -f -- "$downloaded" "$staging"; then
  die "could not stage the new helper"
fi
if ! "$staging" install-hooks; then
  die "install-hooks failed; the existing helper was kept"
fi
if ! mv -f -- "$staging" "${bin_dir}/pinar"; then
  die "could not replace the existing helper"
fi

# Shell profile: the prefix is single-quoted (with each single quote emitted
# as '\'') so spaces, double quotes, $ and backticks in PINAR_HOME can never
# become executable text. Existing profile lines are never rewritten or
# removed. Control characters in the prefix are rejected above.
Q="'"
sq_escape() {
  s=$1
  out=""
  while [ "${s#*"$Q"}" != "$s" ]; do
    out="${out}${s%%"$Q"*}$Q\\$Q$Q"
    s="${s#*"$Q"}"
  done
  out="${out}$s"
  printf '%s' "$out"
}

escaped_bin_dir="$(sq_escape "$bin_dir")"
marker="# pinar-path: ${escaped_bin_dir}"
# The quoted literal prefix is emitted separately from the existing PATH,
# which is expanded at runtime when the profile is sourced (never literal).
path_line="export PATH='${escaped_bin_dir}':\"\$PATH\""

profile=""
if [ -n "${ZSH_VERSION:-}" ] || [ -f "$HOME/.zshrc" ]; then
  profile="$HOME/.zshrc"
elif [ -f "$HOME/.bashrc" ]; then
  profile="$HOME/.bashrc"
elif [ -f "$HOME/.profile" ]; then
  profile="$HOME/.profile"
fi

if [ -n "$profile" ]; then
  if grep -F -q -- "$marker" "$profile" 2>/dev/null; then
    :
  elif ! { printf '\n%s\n%s\n' "$marker" "$path_line" >> "$profile"; } 2>/dev/null; then
    echo "⚠️  Could not update ${profile}. Add this to your shell profile instead:" >&2
    echo "  ${path_line}" >&2
  fi
fi

export PATH="${bin_dir}:${PATH}"
echo "✅ Pinar standalone binary installed at ${bin_dir}/pinar" >&2
echo "🎉 Visual Annotations ready for AI Agents!" >&2
