# pair.sh SUITE : the time of a suite in its sandbox with Node, the bode of --base and this one, in turns
s=$1; node tools/suitetest.mjs --prepare $s | tail -1
case $s in
  import*) C='node node_modules/imhotap/imhotap --files $(ls test/{hook,low-level,other,get-esm-exports,register,wrapper}/*)' ;;
  post*) C='node --test src/__tests__/*.mjs' ;;
  *) C='node node_modules/tap/dist/esm/run.mjs run --reporter=tap --allow-empty-coverage --disable-coverage' ;;
esac
for i in 1 2 3; do for b in ./base/bode ./bode; do
  node tools/suitetest.mjs --bin $b --in $s bash -c "TIMEFORMAT='%R s, cpu %U + %S'; time { ( $C ) > /tmp/o 2>&1; }; grep -cE '^ok|✔' /tmp/o" 2>&1 | grep -v exit | tr '\n' ' '; echo "$s $b"
done; done
