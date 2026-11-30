# open-editor

`/open [code|zed]` で、セッションの worktree をエディタで開く mod。

| 項目 | 動作 |
| --- | --- |
| 開く場所 | セッションの cwd の worktree ルート (`git rev-parse --show-toplevel`)。git の外なら cwd |
| エディタ | 引数で `code` か `zed` を指定する。省略時は前回起動に成功したエディタ (初回は `code`) |
| 失敗時 | エディタの起動に失敗したら理由を返し、前回のエディタは更新しない |

`code` / `zed` コマンドが PATH にあることが前提。

テスト: `claude plugin test plugins/open-editor`
