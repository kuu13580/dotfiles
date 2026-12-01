# 自分の PR では本人の指示と Claude の返信が同じアカウントから出るため、reply-thread.sh が返信に付ける目印で見分ける
def reply_marker: "<!-- review-kit -->";

# 下書き (PENDING) は相手に見えないので、スレッドの最後の発言は下書きを除いて決める。. はコメントの配列
def last_submitted: map(select(.state != "PENDING")) | last;

# . はスレッドの最後の発言 (last_submitted)。$own は自分が立てたスレッドか
def replied($me; $own):
  . != null and .author.login == $me
  and (($own | not) or ((.body // "") | contains(reply_marker)));
