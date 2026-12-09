# setup-*.sh から source する共通関数 (呼ぶ側で DOTFILES_DIR を決めておく)

# dotfiles 内のパスを返す。~/dotfiles にあるときは、ほかの PC でも同じになる ~ 始まりの形にする
dotfiles_path() {
    if [ "$DOTFILES_DIR" = "$HOME/dotfiles" ]; then
        echo "~/dotfiles/$1"
    else
        echo "$DOTFILES_DIR/$1"
    fi
}

# src への symlink を dst に張る。既存のファイル・ディレクトリはバックアップしてから置き換える (symlink は張り替えるだけ)
link_config() {
    local src="$1"
    local dst="$2"

    if [ -L "$dst" ]; then
        if [ "$(readlink -f "$dst")" = "$(readlink -f "$src")" ]; then
            echo "✅ $(basename "$dst") は既にリンク済みです"
            return 0
        fi
        rm "$dst"
    elif [ -e "$dst" ]; then
        local backup="${dst}.backup.$(date +%Y%m%d_%H%M%S)"
        mv "$dst" "$backup"
        echo "📋 既存の $(basename "$dst") をバックアップしました (${backup##*/})"
    fi
    ln -s "$src" "$dst"
    echo "✅ $(basename "$dst") をリンクしました"
}

# plugins/*/skills/* を dst_dir/<スキル名> にリンクする (plugins/deprecated/<name>/skills/* は階層が深いので対象外)。
# plugins/ を指すリンクのうち対象外になったもの (廃止・削除・改名) は消す
link_plugin_skills() {
    local dotfiles_dir="$1"
    local dst_dir="$2"
    local skill_dir
    local -A skills=()

    # 同名のスキルは名前順で後のプラグインのものを使う (毎回同じリンクになり、張り替えが起きない)
    for skill_dir in "$dotfiles_dir"/plugins/*/skills/*; do
        if [ -d "$skill_dir" ] && [ -f "$skill_dir/SKILL.md" ]; then
            skills[$(basename "$skill_dir")]="$skill_dir"
        fi
    done

    mkdir -p "$dst_dir"
    local name
    for name in "${!skills[@]}"; do
        link_config "${skills[$name]}" "$dst_dir/$name"
    done

    local link
    local physical_dir
    physical_dir=$(cd "$dotfiles_dir" && pwd -P)
    for link in "$dst_dir"/*; do
        [ -L "$link" ] || continue
        name=$(basename "$link")
        [ -n "${skills[$name]:-}" ] && continue
        case "$(readlink "$link")" in
            "$dotfiles_dir"/plugins/* | "$physical_dir"/plugins/*)
                rm "$link"
                echo "🧹 対象外になった $name のリンクを外しました"
                ;;
        esac
    done
}
