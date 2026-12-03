#!/bin/bash
# opencode ユーザー設定のセットアップスクリプト
# Usage: ./agents/setup-opencode.sh

set -e

DOTFILES_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OPENCODE_DIR="$HOME/.config/opencode"
CONFIG_FILE="$OPENCODE_DIR/opencode.json"

source "$DOTFILES_DIR/agents/setup-lib.sh"

echo "🔗 opencode 設定をリンク中..."
mkdir -p "$OPENCODE_DIR"

# PC ごとのルールは Claude にだけ渡す。AGENTS.md を置くと、opencode は ~/.claude/CLAUDE.md を代わりに読まなくなる
link_config "$DOTFILES_DIR/agents/AGENTS.md" "$OPENCODE_DIR/AGENTS.md"

link_plugin_skills "$DOTFILES_DIR" "$OPENCODE_DIR/skills"

rules="$(dotfiles_path opencode/rules.md)"

if [ -f "$OPENCODE_DIR/opencode.jsonc" ] && [ ! -f "$CONFIG_FILE" ]; then
    echo "⚠️  opencode.jsonc はコメントを含むため自動で書き換えません。\"instructions\" に \"$rules\" を足してください"
else
    existed=false
    if [ -f "$CONFIG_FILE" ]; then
        existed=true
    else
        echo '{ "$schema": "https://opencode.ai/config.json" }' > "$CONFIG_FILE"
    fi
    temp_file=$(mktemp)
    jq --arg r "$rules" 'if any((.instructions // [])[]; . == $r) then . else .instructions = ((.instructions // []) + [$r]) end' "$CONFIG_FILE" > "$temp_file"
    if cmp -s <(jq . "$CONFIG_FILE") "$temp_file"; then
        rm "$temp_file"
        echo "✅ opencode.json は既に読み替えのルールを読み込んでいます"
    else
        if [ "$existed" = true ]; then
            cp "$CONFIG_FILE" "${CONFIG_FILE}.backup.$(date +%Y%m%d_%H%M%S)"
        fi
        cat "$temp_file" > "$CONFIG_FILE"
        rm "$temp_file"
        echo "✅ opencode.json の instructions に $rules を足しました"
    fi
fi

echo "🎉 opencode 設定のリンクが完了しました"
