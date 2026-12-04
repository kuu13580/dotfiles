#!/usr/bin/env bash
# UserPromptSubmit フック: 毎ターン「回答は日本語で」を文脈に足す。
# 注入は stdout を使う (プラグイン同梱 hook の additionalContext が渡らない不具合を避ける。anthropics/claude-code#16538)。
echo "ユーザーが別の言語を指定しない限り、回答は日本語で行うこと。コード・識別子・コマンド・ログの引用は原文のままでよい。"
