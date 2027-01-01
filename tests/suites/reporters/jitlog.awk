# Measure (not for main): sums up BODE_JIT=log while it is written
!/^jit: / { if (/^gc: /) { split($2, u, " "); gcn++; gcus += $2 } ; next }
{ all++ }
/^jit: drops [0-9]+ bytes/ { k = $0; sub(/[0-9]+/, "N", k); drops[k]++; t = systime(); if (!t0) t0 = t; when = when " " (t - t0); bytes += $3; next }
/^jit: code / { codes++; made += $4; ns += $(NF - 0); if ($5 == "#0") sidecode++; else main[$5]++; next }
/ changed: / { k = $0; gsub(/#?[0-9]+/, "N", k); k = substr(k, 1, 110); changed[k]++; next }
/^jit: could not/ { k = $0; gsub(/ at [0-9]+ of #[0-9]+/, "", k); sub(/, registers.*/, "", k); no[k]++; next }
/ functions, .* exits, epoch/ { last = $0; next }
/ grows$/ { grows++; next }
/starts over/ { over++; next }
/ after / { k = $0; sub(/^jit: /, "", k); ex[k]++; exits++; next }
{ k = $0; gsub(/#?[0-9]+/, "N", k); other[substr(k, 1, 60)]++ }
function top(a, n, title,   i, k, b) { print "== " title; for (i = 0; i < n; i++) { b = ""; for (k in a) if (b == "" || a[k] > a[b]) b = k; if (b == "") break; print "  " a[b] "  " substr(b, 1, 200); delete a[b] } }
END {
  print "LINES " all ", code pieces " codes " of which exits " sidecode ", bytes made " made ", grows " grows ", starts over " over ", exit lines " exits ", gc " gcn " " gcus / 1e6 " s"
  print last; top(drops, 8, "drops"); print "at s: " substr(when, 1, 600); top(changed, 12, "changed"); top(no, 8, "could not"); top(main, 12, "made most often"); top(ex, 30, "exits"); top(other, 12, "other")
}
