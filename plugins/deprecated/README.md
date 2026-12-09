# deprecated

廃止したプラグインの置き場。廃止は2段階で進める。

```mermaid
flowchart LR
  A["plugins/&lt;name&gt;<br>配布中"] -->|"廃止"| B["移行期間<br>plugins/deprecated/&lt;name&gt;<br>marketplace に (deprecated) として残す"]
  B -->|"完全に不要になったら"| C["保管<br>plugins/deprecated/&lt;name&gt;<br>marketplace から外す"]
```

- 移行期間: 入れている人が、呼んだときに移行先の案内を受けられるように marketplace に残す。表示名 (`displayName`) と description に `(deprecated)` を付ける。`name` は install の識別子 (`<name>@kuu13580-marketplace`) なので変えない
- 保管: 配布・ロードはされない。参照・復活用に実体だけ残す。marketplace の `renames` で `null` にし、入れている人に削除されたことを知らせる
- 移行先が無いプラグインは、移行期間を置かずに保管に移す
- opencode・antigravity には、どちらの段階でもスキルをリンクしない (導入状態を持たないので、移行の案内が要らない)

## 移行期間

| 廃止日 | プラグイン | 移行先 |
| --- | --- | --- |
| 2026-11-18 | pr-review (v0.8.1) | review-kit の pr-review |
| 2026-11-18 | check-review-validity (v2.0.1) | review-kit の check-review-validity |
| 2026-12-09 | pr-bot-watcher (v0.4.0) | review-kit の pr-bot-watcher |

## 保管

| 廃止日 | プラグイン | 理由 |
| --- | --- | --- |
| 2026-08-26 | html-output-generator (v1.0.0) | Claude Code 標準の Artifact 機能で代替可能になったため |
| 2026-11-30 | wt-manager (v1.11.1) | worktree の作成・管理を Orca で代替可能になったため |

手順は [.claude/rules/claude-plugin.md](../../.claude/rules/claude-plugin.md)。
