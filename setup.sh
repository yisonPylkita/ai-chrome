#!/usr/bin/env bash
set -euo pipefail

: "${HOME:?HOME must be set}"

config_home="${XDG_CONFIG_HOME:-$HOME/.config}"
state_home="${XDG_STATE_HOME:-$HOME/.local/state}"
repo_dir="$(cd -P "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ai_chrome="$repo_dir/bin/ai-chrome"

require_command() {
	if ! command -v "$1" >/dev/null 2>&1; then
		printf 'Error: %s is required but was not found on PATH.\n' "$1" >&2
		exit 1
	fi
}

require_command mise
require_command opencode

if [[ ! -x "$ai_chrome" ]]; then
	printf 'Error: ai-chrome helper is missing or not executable: %s\n' "$ai_chrome" >&2
	exit 1
fi

mkdir -p "$HOME/.local/bin"
ln -sfn "$ai_chrome" "$HOME/.local/bin/ai-chrome"
ln -sfn "$repo_dir/bin/ai-window" "$HOME/.local/bin/ai-window"

mkdir -p "$HOME/.zfunc"
ln -sfn "$repo_dir/completions/_ai-chrome" "$HOME/.zfunc/_ai-chrome"
ln -sfn "$repo_dir/completions/_ai-window" "$HOME/.zfunc/_ai-window"

mise_data_dir="${MISE_DATA_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/mise}"
export PATH="$mise_data_dir/shims:$PATH"

if ! command -v chrome-devtools-mcp >/dev/null 2>&1 || ! command -v chrome-devtools >/dev/null 2>&1; then
	printf 'Error: Mise-managed chrome-devtools-mcp is not installed. Run bash ~/dotfiles/new.bash --gui first.\n' >&2
	exit 1
fi
server="$(command -v chrome-devtools-mcp)"
if [[ ! -x "${server%/*}/chrome-devtools" ]]; then
	printf 'Error: expected both chrome-devtools-mcp and chrome-devtools in the same bin directory.\n' >&2
	exit 1
fi
if ! install_dir="$(mise where npm:chrome-devtools-mcp 2>/dev/null)"; then
	printf 'Error: chrome-devtools-mcp is not installed by Mise.\n' >&2
	exit 1
fi
package_dir="$install_dir/node_modules/chrome-devtools-mcp"
if [[ ! -d "$package_dir/skills" ]]; then
	printf 'Error: chrome-devtools-mcp skills directory is missing: %s\n' "$package_dir/skills" >&2
	exit 1
fi

skill_names=(
	chrome-devtools
	chrome-devtools-cli
	a11y-debugging
	cookie-debugging
	debug-optimize-lcp
	inspect-in-devtools
	memory-leak-debugging
	troubleshooting
)
skills_home="$config_home/opencode/skills"
mkdir -p "$skills_home"
backup_root=''

for skill_name in "${skill_names[@]}"; do
	official_skill="$package_dir/skills/$skill_name"
	installed_skill="$skills_home/$skill_name"
	if [[ ! -d "$official_skill" ]]; then
		printf 'Warning: official skill is missing: %s\n' "$skill_name" >&2
		continue
	fi
	if [[ -d "$installed_skill" ]] && diff -qr "$official_skill" "$installed_skill" >/dev/null 2>&1; then
		printf 'Skill is current: %s\n' "$skill_name"
		continue
	fi
	if [[ -e "$installed_skill" || -L "$installed_skill" ]]; then
		if [[ -z "$backup_root" ]]; then
			backup_root="$state_home/ai-chrome/skills-backup-$(date '+%Y%m%d-%H%M%S')"
			mkdir -p "$backup_root"
			chmod 700 "$backup_root"
		fi
		mv "$installed_skill" "$backup_root/$skill_name"
		printf 'Backed up existing skill: %s -> %s\n' "$skill_name" "$backup_root/$skill_name"
	fi
	if ! cp -R "$official_skill" "$installed_skill"; then
		printf 'Error: failed to install skill: %s\n' "$skill_name" >&2
		exit 1
	fi
	printf 'Installed skill: %s\n' "$skill_name"
done

cd "$HOME"

if ! opencode mcp add chrome-devtools --global -- "$ai_chrome" mcp; then
	printf 'Error: failed to register the chrome-devtools MCP server.\n' >&2
	exit 1
fi

if command -v codex >/dev/null 2>&1; then
	if ! codex mcp add chrome-devtools -- "$ai_chrome" mcp; then
		printf 'Error: failed to register the Codex chrome-devtools MCP server.\n' >&2
		exit 1
	fi
fi

printf 'Chrome browser access uses a dedicated persistent agent Chrome profile per repository, managed by %s; no debugging approval prompt is needed.\n' "$ai_chrome"
