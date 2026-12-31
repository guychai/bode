# import-in-the-middle: how its runner starts the tests, and what each of some tests costs with Node and with bode
node tools/suitetest.mjs --prepare import-in-the-middle 2>&1 | tail -2
node tools/suitetest.mjs --in import-in-the-middle bash -c '
ls node_modules/imhotap; cat package.json | grep -A14 "\"scripts\""; wc -l node_modules/imhotap/imhotap*; sed -n 1,140p $(ls node_modules/imhotap/imhotap* | head -1)' 2>&1 | awk '/^--- bode/{exit} 1' | cut -c1-200
node tools/suitetest.mjs --in import-in-the-middle bash -c 'shopt -s globstar; TIMEFORMAT="%R %U %S"; T=$(ls test/{hook,low-level,other,get-esm-exports,register,wrapper}/*.{js,mjs,cjs,ts} 2>/dev/null); s=$( { time npx imhotap --files $T > /tmp/o 2>&1; } 2>&1 ); echo "npx $s"
s=$( { time node node_modules/imhotap/imhotap --files $T > /tmp/o 2>&1; } 2>&1 ); echo "direct $s"
for f in $T; do s=$( { time node node_modules/imhotap/imhotap --files $f > /tmp/o 2>&1; } 2>&1 ); echo "$s $f"; done | sort -rn | sed -n "1,25p;80p;150p"' 2>&1
