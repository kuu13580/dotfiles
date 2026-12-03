#!/bin/bash
# Antigravity 設定のシンボリックリンク作成スクリプト
# Usage: ./agents/setup-antigravity.sh

set -e

DOTFILES_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
GEMINI_CONFIG_DIR="$HOME/.gemini/config"

echo "🔗 Antigravity 設定をリンク中..."

mkdir -p "$GEMINI_CONFIG_DIR"
chmod +x "$DOTFILES_DIR/antigravity/scripts/"*.sh 2>/dev/null || true

source "$DOTFILES_DIR/agents/setup-lib.sh"

# 配置先が ~/dotfiles 以外（devcontainer等）の場合はパスを適応
if [ "$DOTFILES_DIR" != "$HOME/dotfiles" ]; then
    for f in AGENTS.md skills.json hooks.json; do
        dst="$GEMINI_CONFIG_DIR/$f"
        temp_file=$(mktemp)
        sed "s|~/dotfiles|$DOTFILES_DIR|g" "$DOTFILES_DIR/antigravity/$f" > "$temp_file"
        if [ -f "$dst" ] && [ ! -L "$dst" ] && cmp -s "$temp_file" "$dst"; then
            rm "$temp_file"
            echo "✅ $f は既に最新です"
            continue
        fi
        # 前回のリンクが残っていると、リンク先 (リポジトリのファイル) を書き換えてしまう
        if [ -L "$dst" ]; then
            rm "$dst"
        elif [ -e "$dst" ]; then
            mv "$dst" "${dst}.backup.$(date +%Y%m%d_%H%M%S)"
            echo "📋 既存の $f をバックアップしました"
        fi
        mv "$temp_file" "$dst"
        chmod 644 "$dst"
        echo "✅ $f を配置先に合わせて生成しました (antigravity/ を直したら再実行する)"
    done
else
    link_config "$DOTFILES_DIR/antigravity/AGENTS.md" "$GEMINI_CONFIG_DIR/AGENTS.md"
    link_config "$DOTFILES_DIR/antigravity/skills.json" "$GEMINI_CONFIG_DIR/skills.json"
    link_config "$DOTFILES_DIR/antigravity/hooks.json" "$GEMINI_CONFIG_DIR/hooks.json"
fi

# 各スキルを ~/.gemini/config/skills/ へ直接リンク (UI・エージェント検出を確実にする)
link_plugin_skills "$DOTFILES_DIR" "$GEMINI_CONFIG_DIR/skills"

echo "🎉 Antigravity 設定のリンクが完了しました"
