# pr-bot-watcher

> **DEPRECATED (2026-12-09)**: review-kit に移設済み。移行期間のため marketplace に残している。

pr-bot-watcher は [review-kit](../../review-kit/README.md) プラグインに移した。このプラグインは、今までどおり `/pr-bot-watcher` で呼ばれたときに review-kit へ案内するためだけに残している。

## 呼んだときの動き

- 今後のコマンド (`/review-kit:pr-bot-watcher`) と review-kit の入れ方、このプラグインの外し方を伝えて終わる。移行先は cron を登録するのでコマンドでしか呼べず、pr-review のように自動では引き継がない
- `stop` のときは、監視の cron をここで止めてから案内する (旧プラグインと review-kit で登録した監視のどちらも止まる)

## 移行

```bash
/plugin marketplace update kuu13580-marketplace
/plugin install review-kit@kuu13580-marketplace
/review-kit:pr-bot-watcher stop                        # 動くことを確かめる (監視は始まらない)
/plugin uninstall pr-bot-watcher@kuu13580-marketplace
```

監視の機能と移設時の変更点は [review-kit の README](../../review-kit/README.md) と [CHANGELOG](../../review-kit/CHANGELOG.md) を参照。
