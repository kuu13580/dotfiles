# japanese-reply

会話の途中で Claude が急に英語で回答する状態を防ぐプラグインです。プロンプトを送るたびに、`UserPromptSubmit` hook が「回答は日本語で行うこと」という指示を文脈に足します。

## 使い方

```bash
/plugin install japanese-reply@kuu13580-marketplace
```

設定は不要です。入れたあとに `/reload-plugins` を実行するか、セッションを開き直すと効きます。

## 仕組み

`scripts/inject-japanese.sh` が指示を stdout に出し、Claude Code がそれを文脈に足します。プロンプトはブロックも書き換えもしません。

- Claude Code の `language` 設定はシステムプロンプトに1回入るだけなので、長い会話では効きが落ちることがある。このプラグインは毎ターン足して補う
- 1ターンあたり数十トークン、文脈が増える
- サブエージェントのプロンプトには足されない
