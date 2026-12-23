#!/usr/bin/env python3
"""Enable restricted uDocker/ucompose routing only after live smoke tests pass."""
from __future__ import annotations

import sys
import stat
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def require_replace(label: str, source: str, old: str, new: str, expected: int = 1) -> str:
    found = source.count(old)
    if found == 0:
        if source.count(new) >= expected:
            return source  # Idempotent even when the new text exists elsewhere already.
        raise RuntimeError(f"{label}: neither the old nor new block was found")
    if found != expected:
        raise RuntimeError(f"{label}: expected {expected} matching block(s), found {found}")
    return source.replace(old, new)


def main() -> int:
    files: dict[Path, str] = {}

    apps_path = ROOT / "packages/umbreld/source/modules/apps/apps.ts"
    apps = apps_path.read_text()
    apps = require_replace(
        "apps import",
        apps,
        "import {isAndroidTermux} from '../../platforms/android-termux.ts'",
        "import {isAndroidTermux, isKaggleNative} from '../../platforms/android-termux.ts'",
    )
    apps = require_replace(
        "Docker-only install/start guards",
        apps,
        "if (isAndroidTermux && !manifest.runtimeComponents?.length) {",
        "if (isAndroidTermux && !isKaggleNative && !manifest.runtimeComponents?.length) {",
        expected=3,
    )
    apps = require_replace(
        "Kaggle app environment startup",
        apps,
        "if (!isAndroidTermux || !manifest.runtimeComponents?.length) await appEnvironment(this.#umbreld, 'up')",
        "if (!isAndroidTermux) await appEnvironment(this.#umbreld, 'up')",
    )
    apps = require_replace(
        "Docker-only update guard",
        apps,
        """		if (isAndroidTermux) {
			if (!manifest.runtimeComponents?.length) {
				throw new Error(`App '${appId}' is Docker-only and cannot be updated on Android Termux`)
			}
			return app.update({runtimeTemplatePath: appTemplatePath})
		}
		return app.update()""",
        """		if (isAndroidTermux && !isKaggleNative) {
			if (!manifest.runtimeComponents?.length) {
				throw new Error(`App '${appId}' is Docker-only and cannot be updated on Android Termux`)
			}
			return app.update({runtimeTemplatePath: appTemplatePath})
		}
		return app.update()""",
    )
    files[apps_path] = apps

    app_path = ROOT / "packages/umbreld/source/modules/apps/app.ts"
    app = app_path.read_text()
    app = require_replace(
        "app runtime import",
        app,
        "import {isAndroidTermux} from '../../platforms/android-termux.ts'",
        "import {isAndroidTermux, isKaggleNative} from '../../platforms/android-termux.ts'",
    )
    app = require_replace(
        "Kaggle container address",
        app,
        "async getContainerIp(service: string) {\n\t\t// Retrieve the container name from the compose file",
        "async getContainerIp(service: string) {\n\t\t// uDocker shares the host network; the app gateway reaches the service on loopback.\n\t\tif (isKaggleNative) return '127.0.0.1'\n\n\t\t// Retrieve the container name from the compose file",
    )
    files[app_path] = app

    script_path = ROOT / "packages/umbreld/source/modules/apps/legacy-compat/app-script"
    script = script_path.read_text()
    script = require_replace(
        "Kaggle Compose dispatcher",
        script,
        """if [[ "${UMBREL_ANDROID_TERMUX:-0}" == "1" ]]; then
  docker() {
    if [[ "${1:-}" != "compose" ]]; then
      >&2 echo "Android Termux supports Docker commands only through termux-compose"
      return 127
    fi
    shift
    termux-compose --data "${UMBREL_ENGINE_DATA_DIR:?UMBREL_ENGINE_DATA_DIR is required}" "$@"
  }
  check_dependencies termux-compose jq yq openssl envsubst
else
  check_dependencies docker jq yq openssl envsubst
fi""",
        """if [[ "${UMBREL_KAGGLE_NATIVE:-0}" == "1" ]]; then
  docker() {
    if [[ "${1:-}" != "compose" ]]; then
      >&2 echo "Umbrel Kaggle userland mode supports Compose commands only"
      return 127
    fi
    shift
    ucompose "$@"
  }
  check_dependencies ucompose jq yq openssl envsubst
elif [[ "${UMBREL_ANDROID_TERMUX:-0}" == "1" ]]; then
  docker() {
    if [[ "${1:-}" != "compose" ]]; then
      >&2 echo "Android Termux supports Docker commands only through termux-compose"
      return 127
    fi
    shift
    termux-compose --data "${UMBREL_ENGINE_DATA_DIR:?UMBREL_ENGINE_DATA_DIR is required}" "$@"
  }
  check_dependencies termux-compose jq yq openssl envsubst
else
  check_dependencies docker jq yq openssl envsubst
fi""",
    )
    script = require_replace(
        "Kaggle Tor sidecar disable",
        script,
        """  else
    source_app "${app}"
  fi

  # Define support compose files""",
        """  else
    source_app "${app}"
  fi

  # uDocker has no per-app Docker networks or Tor sidecars.
  if [[ "${UMBREL_KAGGLE_NATIVE:-0}" == "1" ]]; then
    REMOTE_TOR_ACCESS=false
  fi

  # Define support compose files""",
    )
    script = require_replace(
        "Kaggle Compose compatibility gate",
        script,
        """  local app_runtime_compose_file="${app_compose_file}"

  local -r umbrel_env_file="${UMBREL_ROOT}/.env""",
        """  local app_runtime_compose_file="${app_compose_file}"

  # The userland runtime has one shared host network; fail early instead of
  # pretending that multi-service Compose networking, privileged features, or
  # Docker-only lifecycle controls are available.
  if [[ "${UMBREL_KAGGLE_NATIVE:-0}" == "1" && "${command}" != "images" ]]; then
    local kaggle_service_count
    kaggle_service_count="$(yq '.services | del(.app_proxy) | length' "${app_compose_file}")"
    if [[ "${kaggle_service_count}" != "1" ]]; then
      >&2 echo "Kaggle userland mode supports one non-app_proxy service per app; found ${kaggle_service_count}."
      return 78
    fi
    if ! yq -e '(.services | del(.app_proxy) | to_entries[0].value.image) != null' "${app_compose_file}" >/dev/null 2>&1; then
      >&2 echo "Kaggle userland mode requires a prebuilt image: field; image builds are unavailable."
      return 78
    fi
    for unsupported_key in networks depends_on build restart healthcheck dns hostname tmpfs ulimits privileged devices network_mode cap_add cap_drop ipc pid sysctls security_opt secrets configs; do
      if yq -e ".services | del(.app_proxy) | to_entries[] | .value | has(\\"${unsupported_key}\\")" "${app_compose_file}" >/dev/null 2>&1; then
        >&2 echo "Kaggle userland mode does not support Compose service key: ${unsupported_key}."
        return 78
      fi
    done
    if yq -e 'has("networks")' "${app_compose_file}" >/dev/null 2>&1; then
      >&2 echo "Kaggle userland mode does not support custom Compose networks."
      return 78
    fi
  fi

  local -r umbrel_env_file="${UMBREL_ROOT}/.env"""
    )
    script = require_replace(
        "Kaggle omit Docker network fragment",
        script,
        """  compose_files+=( "--file" "${common_compose_file}" )
  compose_files+=( "--file" "${app_runtime_compose_file}" )""",
        """  if [[ "${UMBREL_KAGGLE_NATIVE:-0}" == "1" ]]; then
    # uDocker shares the host network, so do not pass the external Docker network.
    compose_files+=( "--file" "${app_runtime_compose_file}" )
  else
    compose_files+=( "--file" "${common_compose_file}" )
    compose_files+=( "--file" "${app_runtime_compose_file}" )
  fi""",
    )
    script = require_replace(
        "Kaggle disable Tor before app startup",
        script,
        """  # Source env.
  source_app "${app}"

  # Now apply templates""",
        """  # Source env.
  source_app "${app}"

  if [[ "${UMBREL_KAGGLE_NATIVE:-0}" == "1" ]]; then
    REMOTE_TOR_ACCESS=false
  fi

  # Now apply templates""",
        expected=2,
    )
    script = require_replace(
        "Kaggle app gateway loopback",
        script,
        """      mv "${app_gateway_config_temp_file}" "${app_gateway_config_file}" """.rstrip(),
        """      if [[ "${UMBREL_KAGGLE_NATIVE:-0}" == "1" ]]; then
        jq '.APP_HOST = "127.0.0.1"' "${app_gateway_config_temp_file}" > "${app_gateway_config_temp_file}.loopback"
        mv "${app_gateway_config_temp_file}.loopback" "${app_gateway_config_temp_file}"
      fi
      mv "${app_gateway_config_temp_file}" "${app_gateway_config_file}" """.rstrip(),
    )
    script = require_replace(
        "Kaggle build flag removal",
        script,
        """  compose_args=("${compose_files[@]}" "${@}")

  # TODO: We removed the .env source, we probs need to add that back in somehow""",
        """  compose_args=("${compose_files[@]}" "${@}")

  # ucompose runs prebuilt images and cannot perform Docker image builds.
  if [[ "${UMBREL_KAGGLE_NATIVE:-0}" == "1" ]]; then
    local -a kaggle_compose_args=()
    for arg in "${compose_args[@]}"; do
      [[ "$arg" == "--build" ]] || kaggle_compose_args+=("$arg")
    done
    compose_args=("${kaggle_compose_args[@]}")
  fi

  # TODO: We removed the .env source, we probs need to add that back in somehow""",
    )
    files[script_path] = script

    staged: list[tuple[Path, Path]] = []
    try:
        for path, value in files.items():
            temporary = path.with_name(path.name + ".kaggle-tmp")
            temporary.write_text(value)
            temporary.chmod(stat.S_IMODE(path.stat().st_mode))
            staged.append((path, temporary))
        for path, temporary in staged:
            temporary.replace(path)
            print(f"patched: {path.relative_to(ROOT)}")
    finally:
        for _, temporary in staged:
            temporary.unlink(missing_ok=True)

    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as error:
        print(f"Kaggle userland patch failed: {error}", file=sys.stderr)
        raise SystemExit(1)
