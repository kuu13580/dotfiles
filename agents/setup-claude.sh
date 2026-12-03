#!/bin/bash
# Claude Code ユーザー設定のセットアップスクリプト
# Usage: ./agents/setup-claude.sh

set -e

DOTFILES_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BASE_FILE="$DOTFILES_DIR/claude/settings.base.json"
SETTINGS_FILE="$HOME/.claude/settings.json"
MEMORY_FILE="$HOME/.claude/CLAUDE.md"

source "$DOTFILES_DIR/agents/setup-lib.sh"

mkdir -p "$HOME/.claude"

merge_settings() {
    echo "🔗 Claude Code 設定をマージ中..."
    if [ ! -f "$SETTINGS_FILE" ]; then
        echo '{}' > "$SETTINGS_FILE"
    fi

    # settings.json は Claude Code 自身も書き換えるため、symlink ではなくマージする
    # base のキーを優先し、permissions.allow だけは既存ルールと和集合にする
    local temp_file
    temp_file=$(mktemp)
    jq -s '
      .[0] as $cur | .[1] as $base
      | ($cur * $base)
      | .permissions.allow = ((($cur.permissions.allow // []) + ($base.permissions.allow // [])) | unique)
    ' "$SETTINGS_FILE" "$BASE_FILE" > "$temp_file"

    if cmp -s "$temp_file" "$SETTINGS_FILE"; then
        rm "$temp_file"
        echo "✅ settings.json は既に最新です"
        return 0
    fi

    if [ "$(jq -c . "$SETTINGS_FILE")" != "{}" ]; then
        local backup="${SETTINGS_FILE}.backup.$(date +%Y%m%d_%H%M%S)"
        cp "$SETTINGS_FILE" "$backup"
        echo "📋 既存の settings.json をバックアップしました (${backup##*/})"
    fi
    mv "$temp_file" "$SETTINGS_FILE"
    chmod 600 "$SETTINGS_FILE"
    echo "✅ settings.json にマージしました"
}

# ~/.claude/CLAUDE.md は PC ごとのルールを書く通常ファイルのまま、共通ルールを import する行だけ足す
import_agents_md() {
    local line
    line="@$(dotfiles_path agents/AGENTS.md)"

    if [ -f "$MEMORY_FILE" ] && grep -qxF "$line" "$MEMORY_FILE"; then
        echo "✅ CLAUDE.md は共通ルールを読み込み済みです"
        return 0
    fi

    local temp_file
    temp_file=$(mktemp)
    if [ -f "$MEMORY_FILE" ] && grep -qx '@.*/agents/AGENTS\.md' "$MEMORY_FILE"; then
        # dotfiles の置き場所が変わったときは、古いパスの行を差し替える
        awk -v l="$line" '/^@.*\/agents\/AGENTS\.md$/{print l; next} {print}' "$MEMORY_FILE" > "$temp_file"
    else
        printf '%s\n\n' "$line" > "$temp_file"
        if [ -f "$MEMORY_FILE" ]; then
            cat "$MEMORY_FILE" >> "$temp_file"
        fi
    fi
    if [ -f "$MEMORY_FILE" ]; then
        cp "$MEMORY_FILE" "${MEMORY_FILE}.backup.$(date +%Y%m%d_%H%M%S)"
    fi
    cat "$temp_file" > "$MEMORY_FILE"
    rm "$temp_file"
    echo "✅ CLAUDE.md に共通ルールの読み込み ($line) を足しました"
}

merge_settings
import_agents_md
