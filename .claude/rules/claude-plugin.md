---
paths:
  - "plugins/**"
  - ".claude-plugin/marketplace.json"
---

# プラグイン追加・編集時のルール

新しいプラグインを `plugins/` に追加するときは:

1. `.claude-plugin/marketplace.json` の `plugins` 配列に登録する (`name` / `source` / `description`)。
2. `plugins/README.md` の一覧に概要を追記する (1行サマリ + 主要コマンド/用途 + 個別 README へのリンク)。
3. プラグイン本体のディレクトリに個別 README を置く。

`plugin.json` の `description` は、自動で動くだけでエージェントが人に説明しなくてよいプラグイン (mod・hooks) では1文の要約にする (エージェントの文脈に載り、トークンを無駄に使うため)。条件や例外は個別 README に書く。`marketplace.json` の `description` は人が選ぶための説明なので、詳しくてよい。

ルート `README.md` は**編集不要**。プラグインの詳細は `plugins/README.md` に集約し、ルートからはそこへリンクするだけにする。

# プラグイン廃止時のルール

プラグインは**削除せず**、2段階で廃止する (段階の説明は `plugins/deprecated/README.md`)。移行先が無いときは移行期間を置かずに保管へ移す (移行期間の手順1・6・7と `plugins/README.md` のセクション削除を行い、保管の手順1を行い、`plugins/deprecated/README.md` の「保管」の表に「廃止日 / プラグイン名 / 理由」を1行追記する)。

廃止する (移行期間に入る):

1. `git mv plugins/<name> plugins/deprecated/<name>` で実体を移動する。中の相対リンクは移動先に合わせて直す。
2. `.claude-plugin/marketplace.json` の該当エントリは消さずに、`source` を移動先に変え、`displayName` を `<name> (deprecated)` にし、`description` の先頭に `(deprecated) ` を付ける。`name` は変えない (install の識別子なので、変えると入れている人に移行の案内が届かない)。
3. `plugin.json` にも同じ `displayName` と `description` の `(deprecated) ` を付け、バージョンを上げて CHANGELOG に書く。移行先があるときは、スキルを移行先へ案内するだけの内容にする。
4. `plugins/README.md` の一覧から該当セクションを削除し、移行先のセクションに移行案内を1文入れる。
5. `plugins/deprecated/README.md` の「移行期間」の表に「廃止日 / プラグイン名 / 移行先」を1行追記する。
6. 個別 README の先頭に廃止バナーを1行入れる。
7. `antigravity/skills.json` に該当プラグインがあれば外す (手で書くファイルなので setup では外れない)。opencode・antigravity の skills のリンクは `agents/setup-*.sh` の再実行で外れる。

完全に不要になったら (保管に移す):

1. `.claude-plugin/marketplace.json` から該当エントリを削除し、`renames` に `"<name>": null` を足す (入れている人の手元に marketplace から削除されたと表示される。`renames` は消さずに積む)。
2. `plugins/deprecated/README.md` の行を「保管」の表に移し、「移行先」を「理由」に書き換える。
3. 移行期間の手順4で入れた移行案内を消し、廃止バナーと移行先 README の「marketplace に残している」旨の記述を書き換える。

復活させるときは `git mv plugins/deprecated/<name> plugins/<name>` し、marketplace の `source`・`displayName`・`description` と `plugins/README.md`・`plugins/deprecated/README.md` を戻す (保管からなら marketplace に登録し直し、`renames` から外す)。
