# dotfiles

個人用のシェル設定・開発環境の設定ファイル管理リポジトリ

## セットアップ

```bash
git clone <repo-url> ~/dotfiles
cd ~/dotfiles
./install.sh
```

## 管理方針

### 1. Symlink Only

`install.sh`は`cp`ではなく`ln -sf`でシンボリックリンクを作成する。
`$HOME`側の変更が即座にリポジトリに反映され、Single Source of Truthを維持する。

### 2. 環境固有設定の分離 (Local Files)

OS固有の設定や秘密情報は`.zshrc`本体に記述せず、`~/.local.zshrc`に分離する。
`.zshrc`末尾で自動的にsourceされる。`.local.*`は`.gitignore`に含まれる。

```zsh
# 例: ~/.local.zshrc
export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && source "$NVM_DIR/nvm.sh"
```

### 3. 設定の肥大化防止

- `typeset -U path PATH` でPATHの重複を防止
- `[[ -f ... ]] && source ...` でオプショナルなプラグインの存在チェック
- `(( $+commands[cmd] ))` で未インストールコマンドの設定をガード

## 検証環境 (Docker)

`install.sh`の動作をクリーンなUbuntu 24.04環境で検証できる。

### VSCode Dev Containers (推奨)

1. VSCodeで「Dev Containers」拡張機能をインストール
2. このリポジトリを開き、`Ctrl+Shift+P` → `Dev Containers: Reopen in Container`
3. コンテナ起動時に`install.sh`が自動実行される

### CLIで検証

```bash
# ビルド
docker build -t dotfiles-test .

# install.sh実行 + symlink確認
docker run --rm -v "$(pwd):/home/testuser/dotfiles" dotfiles-test \
  bash -c "cd ~/dotfiles && bash install.sh && ls -la ~/.zshrc ~/.p10k.zsh"

# zshを対話的に試す
docker run --rm -it -v "$(pwd):/home/testuser/dotfiles" dotfiles-test \
  bash -c "cd ~/dotfiles && bash install.sh && zsh"
```

## フォント設定

### エディタフォント (推奨): PlemolJP

プログラミング向け日英対応フォント。[PlemolJP](https://github.com/yuru7/PlemolJP)のReleasesからインストールし、VSCodeの設定に追加:

```json
"editor.fontFamily": "PlemolJP Console NF"
```

### ターミナルフォント: MesloLGS NF

Powerlevel10kの表示に必要。[こちら](https://github.com/romkatv/powerlevel10k?tab=readme-ov-file#fonts)から4つのttfファイルをダウンロードしてインストールし、VSCodeの設定に追加:

```json
"terminal.integrated.fontFamily": "MesloLGS NF"
```

## Claude Code プラグイン

`plugins/` に個人用の Claude Code プラグインを置き、`.claude-plugin/marketplace.json` でマーケットプレイスとして束ねる。

- `plugins/` — 各プラグイン本体 (skill / agent / hook / script)。プラグインごとに README を同梱。
- `.claude-plugin/marketplace.json` — プラグイン一覧を登録するマーケットプレイス定義。

各プラグインの概要は [plugins/README.md](plugins/README.md) を参照。

## コーディングエージェントの共通ルール

共通ルールの本文は `agents/AGENTS.md` の1か所に置き、各エージェントはそれを読み込む。エージェント・PC ごとの違いは別のファイルに書いて重ねる。セットアップは `agents/setup-<エージェント>.sh`。`install.sh` は `setup-claude.sh` を必ず呼び、Antigravity・opencode の分は入っているときだけ呼ぶ (どれも単独で実行できる)。

| エージェント | 共通ルールの読み方 | エージェント別 | PC ごと (dotfiles の外) |
| --- | --- | --- | --- |
| Claude Code | `~/.claude/CLAUDE.md` の `@` 行で import | なし | `~/.claude/CLAUDE.md` の本文 |
| Antigravity | `antigravity/AGENTS.md` の `@[](…)` で import | `antigravity/AGENTS.md` | なし |
| opencode | `~/.config/opencode/AGENTS.md` を symlink | `opencode/rules.md` (`instructions`) | なし |

- `~/.claude/CLAUDE.md` は PC ごとのルールを持つ通常ファイルなので、symlink にせず import の行だけ足す
- 共通ルールを入れる前からある `~/.claude/CLAUDE.md` は、`agents/AGENTS.md` と同じ節を手で消す (PC ごとのルールだけ残す)。残すと古いルールと食い違う
- このリポジトリ専用のルール (公開範囲) はルートの `CLAUDE.md` に置く。ルートの `AGENTS.md` はその symlink で、Claude 以外のエージェントもこのリポジトリで読む

## Orca の worktree で Claude を起動 (`wto`)

`dotfiles/wto.zsh` の `wto [-r <repo>] [<query>]` は、Orca の worktree を fzf で選び、`orca agent launch --agent claude --focus` で Claude を起動する。`.zshrc` 末尾から source される。

- `-r <repo>`: REPO 列で絞る (`-r .` は今いるディレクトリのリポジトリ)。`<query>`: fzf の初期クエリ
- Orca CLI は `$ORCA_CLI_COMMAND` → `~/.orca/cli/bin/orca` の順に探す (Linux の素の `orca` は画面読み上げのことがあるため使わない)
- 依存: fzf / jq / column。テスト: `zsh dotfiles/wto.test.zsh`

## リポジトリの置き場所 (ghq)

本体は `ghq get <owner>/<repo>` で `~/src/github.com/<owner>/<repo>` に clone し (`ghq.root` は `setup-git.sh` で設定)、`orca repo add --path <clone先>` で Orca に登録する。

- Orca は worktree を `~/orca/workspaces/<本体のフォルダ名>/` に切る。ghq ならフォルダ名がリポジトリ名になるので、owner 違いの同名リポジトリ以外は混ざらない
- `repo [<query>]`: ghq のリポジトリを fzf で選んで `cd` する (`.zshrc`)。ghq 管理外 (`~/src` の外) のリポジトリは出ない

## Windows Terminal キー設定

Windows Terminal は Shift+Enter を Enter と区別して送らないため、`windows-terminal.json` の内容を Windows Terminal の `settings.json` の `actions` / `keybindings` に手動でマージする (Shift+Enter で `ESC[13;2u` を送り、Claude Code で改行になる)。

この設定は全プロファイルに効くため、CSI u 非対応のアプリ (zsh のプロンプトなど) では Shift+Enter が Enter として動かなくなる。

## ファイル一覧

| ファイル             | 説明                                                 |
| -------------------- | ---------------------------------------------------- |
| `dotfiles/.zshrc`    | Zsh設定 (oh-my-zsh + powerlevel10k)                  |
| `dotfiles/.p10k.zsh` | Powerlevel10kプロンプト設定                          |
| `.wslconfig`         | WSL2設定 (`C:\Users\<user>\.wslconfig` に手動コピー) |
| `config`             | SSH configテンプレート (手動コピー)                  |
| `custom_keymap.txt`  | Google日本語入力カスタムキーマップ                   |
| `extensions.json`    | VSCode推奨拡張機能                                   |
| `setup-git.sh`       | Git共通設定スクリプト (user設定除く)                 |
| `install.sh`         | セットアップスクリプト                               |
| `agents/AGENTS.md`   | どのエージェント・リポジトリでも通じる共通ルール     |
| `agents/setup-*.sh` | エージェントごとのセットアップ (claude: settings のマージと共通ルールの import / antigravity・opencode: 共通ルール・スキル・読み替えのリンク)。共通関数は `agents/setup-lib.sh` |
| `antigravity/`       | Antigravity (Gemini) 設定・アダプタ                 |
| `claude/`            | Claude Code ユーザー設定のベース                    |
| `windows-terminal.json` | Windows Terminal 設定の差分 (手動マージ)          |
| `dotfiles/wto.zsh`   | Orca の worktree を選んで Claude を起動 (`wto`、`.zshrc` から source) |
| `dotfiles/wto.test.zsh` | `wto.zsh` のテスト                               |
