# Claude Code 向けスキルの読み替え

`~/.config/opencode/skills/` のスキルの多くは、dotfiles の `plugins/` にある Claude Code 向けのプラグインのものです。実行するときは次のとおり読み替える。

- スキル内の `${CLAUDE_PLUGIN_ROOT}` は、そのスキルが入っているプラグインのディレクトリに読み替える。スキルのディレクトリは `plugins/<プラグイン名>/skills/<スキル名>` への symlink なので、リンク先から2つ上がプラグインのディレクトリになる
- Claude Code のツール名は opencode のツールに読み替える: `Bash` → `shell`、`Read` → `read`、`Edit` → `edit`、`Write` → `write`、`Grep` → `grep`、`Glob` → `glob`、`WebFetch` → `webfetch`、`WebSearch` → `websearch`、`AskUserQuestion` → `question`、`Skill` → `skill`、`Agent` → `subagent`
- 対応するツールが無いもの (`CronCreate` など) は、スキルのその手順を飛ばしたことを報告に書く
