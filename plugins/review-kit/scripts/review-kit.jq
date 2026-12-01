# 自分の PR では本人の指示と Claude の返信が同じアカウントから出るため、reply-thread.sh が返信に付ける目印で見分ける
def reply_marker: "<!-- review-kit -->";

# . はスレッドの最後の発言。$own は自分が立てたスレッドか。下書き (PENDING) は相手に見えないので返信に数えない
def replied($me; $own):
  .author.login == $me and .state != "PENDING"
  and (($own | not) or ((.body // "") | contains(reply_marker)));
