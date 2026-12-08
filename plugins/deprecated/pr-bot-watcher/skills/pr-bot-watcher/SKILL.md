---
name: pr-bot-watcher
description: "旧 pr-bot-watcher プラグインの入口。pr-bot-watcher は review-kit プラグインに移ったため、review-kit のコマンドを案内する。stop のときだけ監視の cron をここで止める。"
argument-hint: "[<PR番号> | start | stop]"
allowed-tools: CronList, CronDelete
disable-model-invocation: true
---

# pr-bot-watcher (review-kit へ移設済み)

pr-bot-watcher は review-kit プラグインに移った。このスキルは監視を始めない。移行先の `review-kit:pr-bot-watcher` は cron を登録するためコマンドでしか呼べず、Skill ツールから引き継げないので、コマンドを案内する。

1. `$ARGUMENTS` が `stop` なら、CronList でプロンプトに `[pr-bot-watcher-cron]` を含むジョブを探して CronDelete で消し、消したかどうかを伝える (旧プラグインと review-kit のどちらで登録した監視も同じタグなので、ここで止まる)
2. 次を伝えて終了する
   > pr-bot-watcher は review-kit プラグインに移りました。`/review-kit:pr-bot-watcher <今回の引数>` で呼んでください。
   > review-kit が無ければ `/plugin marketplace update kuu13580-marketplace` → `/plugin install review-kit@kuu13580-marketplace` で入れ、`/plugin uninstall pr-bot-watcher@kuu13580-marketplace` で旧プラグインを外してください。
