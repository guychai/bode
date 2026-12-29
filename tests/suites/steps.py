# Runs the steps of a suite one after the other inside its sandbox, whatever they end with: the program under test should not run itself.
import json, os, subprocess, sys
for i, command in enumerate(json.load(open(sys.argv[1]))):
    at = "/out/%d" % i
    with open(at + ".txt", "wb") as out:
        code = subprocess.run(command, stdin=subprocess.DEVNULL, stdout=out, stderr=subprocess.STDOUT,
                              env=dict(os.environ, SUITE_RESULTS=at + ".results")).returncode
    with open(at + ".exit", "w") as f:
        f.write(str(code))
