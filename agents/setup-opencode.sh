#!/bin/bash
# opencode ユーザー設定のセットアップスクリプト
# Usage: ./agents/setup-opencode.sh

set -e

DOTFILES_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OPENCODE_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/opencode"
CONFIG_FILE="$OPENCODE_DIR/opencode.json"

source "$DOTFILES_DIR/agents/setup-lib.sh"

echo "🔗 opencode 設定をリンク中..."
mkdir -p "$OPENCODE_DIR"

# PC ごとのルールは Claude にだけ渡す。AGENTS.md を置くと、opencode は ~/.claude/CLAUDE.md を代わりに読まなくなる
link_config "$DOTFILES_DIR/agents/AGENTS.md" "$OPENCODE_DIR/AGENTS.md"

link_plugin_skills "$DOTFILES_DIR" "$OPENCODE_DIR/skills"

rules="$(dotfiles_path opencode/rules.md)"

add_rules() {
    local filter='if any((.instructions // [])[]; . == $r) then . else .instructions = ((.instructions // []) + [$r]) end'
    local manual="opencode の設定に \"instructions\": [\"$rules\"] を手で足してください"

    if [ ! -f "$CONFIG_FILE" ] && [ -f "$OPENCODE_DIR/opencode.jsonc" ]; then
        echo "⚠️  opencode.jsonc は自動で書き換えません。$manual"
        return 0
    fi
    if [ ! -f "$CONFIG_FILE" ]; then
        jq -n --arg r "$rules" '{ "$schema": "https://opencode.ai/config.json", instructions: [$r] }' > "$CONFIG_FILE"
        echo "✅ opencode.json を作り、instructions に $rules を足しました"
        return 0
    fi
    # opencode は .json でもコメント・末尾カンマを許すので、jq で読めない・形の違う設定は書き換えない
    if ! jq -e 'type == "object" and ((.instructions // []) | type == "array")' "$CONFIG_FILE" > /dev/null 2>&1; then
        echo "⚠️  opencode.json を jq で解析できない (コメント・末尾カンマなど) ため自動で書き換えません。$manual"
        return 0
    fi

    local temp_file
    temp_file=$(mktemp)
    jq --arg r "$rules" "$filter" "$CONFIG_FILE" > "$temp_file"
    if cmp -s <(jq . "$CONFIG_FILE") "$temp_file"; then
        rm "$temp_file"
        echo "✅ opencode.json は既に読み替えのルールを読み込んでいます"
        return 0
    fi
    cp "$CONFIG_FILE" "${CONFIG_FILE}.backup.$(date +%Y%m%d_%H%M%S)"
    cat "$temp_file" > "$CONFIG_FILE"
    rm "$temp_file"
    echo "✅ opencode.json の instructions に $rules を足しました"
}

add_rules

echo "🎉 opencode 設定のリンクが完了しました"
