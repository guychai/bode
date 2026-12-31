# Runs the steps of a suite one after the other inside its sandbox, whatever they end with: the program under test should not run itself.
import json, os, resource, subprocess, sys
# (what the shell before this copied counts as a child too)
before = resource.getrusage(resource.RUSAGE_CHILDREN)
for i, command in enumerate(json.load(open(sys.argv[1]))):
    at = "/out/%d" % i
    with open(at + ".txt", "wb") as out:
        code = subprocess.run(command, stdin=subprocess.DEVNULL, stdout=out, stderr=subprocess.STDOUT,
                              env=dict(os.environ, SUITE_RESULTS=at + ".results")).returncode
    with open(at + ".exit", "w") as f:
        f.write(str(code))
# (processor time of all that was waited for, for `--turns`)
used = resource.getrusage(resource.RUSAGE_CHILDREN)
with open("/out/processor", "w") as f:
    f.write("%.3f %.3f" % (used.ru_utime - before.ru_utime, used.ru_stime - before.ru_stime))
